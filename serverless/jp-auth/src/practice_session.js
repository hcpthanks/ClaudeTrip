'use strict';

/* 四智能体练习 P2（会话 / attempt / 续练 / 并发槽）：
   - GET  /practice/session?active=1 | ?id=   恢复最近一轮（阶段、分数摘要、attempt 时间线、当前句）
   - POST /practice/session                   阶段快照（只收 stage/resume_stage/active_sentence_id/sentence_queue/context_stack/ended_reason，
                                              未提交输入 / 草稿类字段一律忽略，不落库）
   - POST /practice/attempt                   写即保存 + 幂等（attempt_id = sha256(uid|session|sentence|attempt_no)）；访客不写
   - practice_inflight                        同用户并发 2 槽（AI 出句用），TTL 到期自动回收
   状态机：idle → planning → generating → ready(await_speak) → scoring → await_writing → grading → reported；
   任意状态 → asking → reported(弹栈)；任意状态 → abandoned；超时 planning 8s / generating 6s / scoring 4s / grading 4s。 */

import PRESET from './preset_60.json' with { type: 'json' };
import { clip, ctxOf, gateFlags, SESSION_MS, SESSION_ID_RE } from './practice_util.js';
import { sentenceGet } from './practice_cache.js';
import { signedPracticeAudioPath, PRACTICE_AUDIO_SIGN_TTL_SEC } from './ingest_ext.js';
import { scoreWrite, combineScores } from './practice_write.js';

export const STAGES = [
  'idle', 'planning', 'generating', 'retry', 'ready', 'scoring', 'await_writing', 'grading', 'reported',
  'asking', 'abandoned', 'failed'
];
export const RESUME_STAGES = ['', 'await_speak', 'await_writing'];
export const ENDED_REASONS = ['', 'timeout', 'abandoned', 'user', 'done'];
export const STAGE_TIMEOUTS = { planning: 8000, generating: 6000, scoring: 4000, grading: 4000 };
export const SLOT_MAX = 2;
export const SLOT_TTL_MS = 30000;
export const MAX_ATTEMPTS = 50;
const SID_RE = /^[A-Za-z0-9_:-]{1,40}$/;

const TRANSITIONS = {
  idle: ['planning', 'abandoned'],
  planning: ['generating', 'ready', 'failed', 'abandoned', 'asking'],
  generating: ['ready', 'retry', 'failed', 'abandoned', 'asking'],
  retry: ['generating', 'failed'],
  ready: ['scoring', 'await_writing', 'abandoned', 'asking'],
  scoring: ['await_writing', 'failed', 'abandoned', 'asking'],
  await_writing: ['grading', 'reported', 'abandoned', 'asking'],
  grading: ['reported', 'await_writing', 'failed', 'abandoned', 'asking'],
  reported: ['planning', 'grading', 'abandoned', 'asking'],
  asking: ['reported', 'abandoned'],
  failed: ['planning', 'abandoned'],
  abandoned: ['planning', 'idle']
};

export function canTransition(from, to) {
  const list = TRANSITIONS[String(from || '')];
  return !!list && list.indexOf(String(to || '')) >= 0;
}

export function stageTimeout(stage) {
  return STAGE_TIMEOUTS[String(stage || '')] || 0;
}

export function publicSentence(it) {
  return {
    id: it.id, level: it.level, topic: it.topic, ja: it.ja, kana: it.kana, zh: it.zh,
    terms: it.terms || {}, audio: it.audio || '', audio_key: it.audio_key || ''
  };
}

function presetById(id) {
  const items = (PRESET && Array.isArray(PRESET.items)) ? PRESET.items : [];
  return items.find(function (x) { return x.id === id; }) || null;
}

export async function resolveSentence(env, deps, id) {
  if (!id || !SID_RE.test(String(id))) return null;
  const hit = presetById(id);
  if (hit) return publicSentence(hit);
  const row = await sentenceGet(env, deps, id);
  return row ? publicSentence(row) : null;
}

function parseJson(s, fallback) {
  try {
    const v = JSON.parse(String(s == null ? '' : s));
    return (v && typeof v === 'object') ? v : fallback;
  } catch (e) { return fallback; }
}

function parseSession(row) {
  const q = parseJson(row.sentence_queue, []);
  const sc = parseJson(row.scores, {});
  const cs = parseJson(row.context_stack, []);
  return {
    id: row.id,
    active_sentence_id: row.active_sentence_id || '',
    sentence_queue: Array.isArray(q) ? q : [],
    stage: row.stage || 'idle',
    resume_stage: row.resume_stage || '',
    scores: (sc && !Array.isArray(sc)) ? sc : {},
    context_stack: Array.isArray(cs) ? cs : [],
    started_at: Number(row.started_at) || 0,
    updated_at: Number(row.updated_at) || 0,
    ended_reason: row.ended_reason || ''
  };
}

function numOrNull(v) { return v == null || v === '' ? null : Number(v); }

export function publicAttempt(row) {
  return {
    attempt_id: row.attempt_id, session_id: row.session_id, sentence_id: row.sentence_id,
    attempt_no: Number(row.attempt_no) || 1, source: row.source || '',
    text: row.text || '', reading: row.reading || '', translation: row.translation || '',
    speak_score: numOrNull(row.speak_score), write_score: numOrNull(row.write_score),
    combined_score: numOrNull(row.combined_score), transcript: row.transcript || '',
    input_text: row.input_text || '', error_items: parseJson(row.error_items, []),
    stage: row.stage || 'reported', duration_ms: Number(row.duration_ms) || 0,
    score_version: Number(row.score_version) || 0, low_conf: !!Number(row.low_conf),
    audio_expire_at: Number(row.audio_expire_at) || 0, audio_gone: !!Number(row.audio_gone),
    has_audio: !!row.audio_key,
    created_at: Number(row.created_at) || 0
  };
}

/* 句 id 是否属于该会话：当前句 / 队列内 / 本会话已有 attempt */
export async function sentenceBelongsToSession(env, sqRow, sentenceId) {
  if (!sqRow.active_sentence_id || sqRow.active_sentence_id === sentenceId) return true;
  const q = parseJson(sqRow.sentence_queue, []);
  if (Array.isArray(q) && q.indexOf(sentenceId) >= 0) return true;
  const past = await dbFirst(env, 'SELECT attempt_id FROM practice_attempts WHERE session_id = ? AND sentence_id = ? LIMIT 1', [sqRow.id, sentenceId]);
  return !!past.row;
}

/* 提交一次作答后更新会话：只有当前句才推进 stage / active_sentence_id；旧句（离线补交）只更新 scores */
export async function bumpSessionAfterAttempt(env, uid, sqRow, sentenceId, aid, attemptNo, now, expired) {
  const isCurrent = !sqRow.active_sentence_id || sqRow.active_sentence_id === sentenceId;
  const cq = await dbFirst(env, 'SELECT COUNT(*) AS n FROM practice_attempts WHERE session_id = ? AND user_id = ?', [sqRow.id, uid]);
  const count = Number((cq.row && cq.row.n) || 1);
  const scores = { count: count, last: { attempt_id: aid, sentence_id: sentenceId, attempt_no: attemptNo, created_at: now } };
  if (isCurrent) {
    await dbRun(env, SESSION_ATTEMPT_UPDATE, [sentenceId, JSON.stringify(scores), now, expired ? 1 : 0, sqRow.id, uid]);
  } else {
    await dbRun(env, 'UPDATE practice_sessions SET scores = ?, updated_at = ? WHERE id = ? AND user_id = ?', [JSON.stringify(scores), now, sqRow.id, uid]);
  }
  return {
    scores: scores, isCurrent: isCurrent,
    session: {
      id: sqRow.id, stage: isCurrent ? 'reported' : (sqRow.stage || ''),
      resume_stage: isCurrent ? '' : (sqRow.resume_stage || ''),
      active_sentence_id: isCurrent ? sentenceId : (sqRow.active_sentence_id || ''),
      started_at: Number(sqRow.started_at) || 0, scores: scores
    }
  };
}

function clampInt(v, lo, hi) {
  const n = Math.round(Number(v) || 0);
  return Math.max(lo, Math.min(hi, n));
}

async function dbFirst(env, sql, args) {
  try { return { row: await env.DB.prepare(sql).bind(...(args || [])).first() }; }
  catch (e) { return { row: null, err: String((e && e.message) || e) }; }
}

async function dbAll(env, sql, args) {
  try {
    const r = await env.DB.prepare(sql).bind(...(args || [])).all();
    return { rows: (r && r.results) || [] };
  } catch (e) { return { rows: [], err: String((e && e.message) || e) }; }
}

async function dbRun(env, sql, args) {
  try {
    const r = await env.DB.prepare(sql).bind(...(args || [])).run();
    return { changes: r && r.meta ? Number(r.meta.changes || 0) : 0 };
  } catch (e) { return { changes: 0, err: String((e && e.message) || e) }; }
}

function dbFail(deps, cors) {
  return deps.json({ ok: false, error: '练习记录暂时用不了，稍后再试', code: 'session_db' }, 503, cors);
}

/* ---------- 并发槽（AI 出句最多 2 并发；满是返回排队位次） ---------- */

export async function acquireSlot(env, uid, deps, now, ttlMs) {
  if (!uid) return { ok: true, slot: 0 };
  const t = now || Date.now();
  const ttl = ttlMs || SLOT_TTL_MS;
  try { await env.DB.prepare('DELETE FROM practice_inflight WHERE user_id = ? AND expires_at <= ?').bind(uid, t).run(); }
  catch (e) { /* 槽表不可用：放行，不阻断出句 */ }
  let token = '';
  try { token = String(await deps.sha256Hex(uid + '|' + t + '|' + Math.random())).slice(0, 16); }
  catch (e) { token = String(t); }
  for (let slot = 1; slot <= SLOT_MAX; slot++) {
    try {
      const r = await env.DB.prepare(
        'INSERT INTO practice_inflight (user_id, slot, token, expires_at) VALUES (?, ?, ?, ?) '
        + 'ON CONFLICT(user_id, slot) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at '
        + 'WHERE practice_inflight.expires_at <= ?'
      ).bind(uid, slot, token, t + ttl, t).run();
      if (r && r.meta) {
        if (Number(r.meta.changes) > 0) return { ok: true, slot: slot, token: token };
        continue;
      }
      return { ok: true, slot: 0, failOpen: true };
    } catch (e) { return { ok: true, slot: 0, failOpen: true }; }
  }
  return { ok: false, status: 429, reason: 'concurrency', position: 1, retry_after: 2, error: '上一句还在处理，稍等片刻' };
}

export async function releaseSlot(env, uid, slot, token) {
  if (!uid || !slot) return;
  try {
    await env.DB.prepare('DELETE FROM practice_inflight WHERE user_id = ? AND slot = ? AND token = ?').bind(uid, slot, token || '').run();
  } catch (e) { /* 槽释放失败由 TTL 兜底 */ }
}

/* ---------- 会话阶段快照 ---------- */

function sanitizeIds(v, max) {
  if (!Array.isArray(v)) return { err: '列表格式不对' };
  const out = [];
  for (let i = 0; i < v.length && i < max; i++) {
    const s = clip(v[i], 40);
    if (!s) continue;
    if (!SID_RE.test(s)) return { err: '列表里有不合法的句 id' };
    if (out.indexOf(s) < 0) out.push(s);
  }
  return { json: JSON.stringify(out) };
}

/* 只挑白名单字段；input_text / draft / typed 等未提交输入一律忽略，不落库。 */
export function sanitizeSession(b) {
  const o = {};
  if (b.stage !== undefined) {
    if (STAGES.indexOf(String(b.stage)) < 0) return { err: '阶段不合法' };
    o.stage = String(b.stage);
  }
  if (b.resume_stage !== undefined) {
    if (RESUME_STAGES.indexOf(String(b.resume_stage)) < 0) return { err: '续练阶段不合法' };
    o.resume_stage = String(b.resume_stage);
  }
  if (b.active_sentence_id !== undefined) {
    const v = clip(b.active_sentence_id, 40);
    if (v && !SID_RE.test(v)) return { err: '句 id 不合法' };
    o.active_sentence_id = v;
  }
  if (b.sentence_queue !== undefined) {
    const r = sanitizeIds(b.sentence_queue, 60);
    if (r.err) return r;
    o.sentence_queue = r.json;
  }
  if (b.context_stack !== undefined) {
    if (!Array.isArray(b.context_stack) || b.context_stack.length > 5) return { err: '上下文栈不合法' };
    const json = JSON.stringify(b.context_stack);
    if (json.length > 4000) return { err: '上下文栈太长' };
    o.context_stack = json;
  }
  if (b.ended_reason !== undefined) {
    if (ENDED_REASONS.indexOf(String(b.ended_reason)) < 0) return { err: '结束原因不合法' };
    o.ended_reason = String(b.ended_reason);
  }
  return { fields: o };
}

const SESSION_INSERT = 'INSERT INTO practice_sessions (id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason) '
  + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const SESSION_UPDATE = 'UPDATE practice_sessions SET stage = ?, resume_stage = ?, active_sentence_id = ?, sentence_queue = ?, context_stack = ?, ended_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?';
const SESSION_ATTEMPT_UPDATE = "UPDATE practice_sessions SET active_sentence_id = ?, stage = 'reported', resume_stage = '', scores = ?, updated_at = ?, "
  + "ended_reason = CASE WHEN ? = 1 AND ended_reason = '' THEN 'timeout' ELSE ended_reason END WHERE id = ? AND user_id = ?";

async function createSession(env, uid, f, now, deps, cors) {
  let sid = f.id || '';
  if (!sid) sid = 'ps_' + String(await deps.sha256Hex(uid + '|' + now + '|' + Math.random())).slice(0, 24);
  const r = await dbRun(env, SESSION_INSERT, [
    sid, uid, f.active_sentence_id || '', f.sentence_queue || '[]', f.stage || 'ready',
    f.resume_stage !== undefined ? f.resume_stage : 'await_speak', '{}', f.context_stack || '[]', now, now, f.ended_reason || ''
  ]);
  if (r.err) return dbFail(deps, cors);
  if (r.changes === 0) return deps.json({ ok: false, error: '会话 id 已存在', code: 'session_exists' }, 409, cors);
  return deps.json({ ok: true, session_id: sid, created: true, started_at: now, updated_at: now }, 200, cors);
}

async function resumeSession(env, sid, uid, now, deps, cors) {
  if (!sid) return deps.json({ ok: false, error: '缺少会话 id', code: 'bad_session' }, 400, cors);
  const q = await dbFirst(env, 'SELECT id FROM practice_sessions WHERE id = ? AND user_id = ?', [sid, uid]);
  if (q.err) return dbFail(deps, cors);
  if (!q.row) return deps.json({ ok: false, error: '会话不存在', code: 'session_not_found' }, 404, cors);
  const r = await dbRun(env, "UPDATE practice_sessions SET started_at = ?, ended_reason = '', updated_at = ? WHERE id = ? AND user_id = ?", [now, now, sid, uid]);
  if (r.err) return dbFail(deps, cors);
  return deps.json({ ok: true, session_id: sid, started_at: now, resumed: true, updated_at: now }, 200, cors);
}

export async function handlePracticeSessionSave(env, body, cors, request, uid, deps) {
  if (!uid) return deps.json({ ok: false, error: '登录已过期', code: 'login' }, 401, cors);
  const b = body || {};
  const act = clip(b.action, 16) || 'save';
  const sidIn = clip(b.session_id, 64);
  if (sidIn && !SESSION_ID_RE.test(sidIn)) return deps.json({ ok: false, error: '会话 id 不合法', code: 'bad_session' }, 400, cors);
  const now = Date.now();
  if (act === 'resume') return resumeSession(env, sidIn, uid, now, deps, cors);
  const san = sanitizeSession(b);
  if (san.err) return deps.json({ ok: false, error: san.err, code: 'bad_request' }, 400, cors);
  const f = san.fields;
  if (!sidIn) return createSession(env, uid, f, now, deps, cors);
  const q = await dbFirst(env, 'SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?', [sidIn, uid]);
  if (q.err) return dbFail(deps, cors);
  if (!q.row) {
    const other = await dbFirst(env, 'SELECT id FROM practice_sessions WHERE id = ?', [sidIn]);
    if (other.row) return deps.json({ ok: false, error: '没有权限', code: 'forbidden' }, 403, cors);
    return createSession(env, uid, Object.assign({ id: sidIn }, f), now, deps, cors);
  }
  const cur = q.row;
  const r = await dbRun(env, SESSION_UPDATE, [
    f.stage !== undefined ? f.stage : cur.stage,
    f.resume_stage !== undefined ? f.resume_stage : cur.resume_stage,
    f.active_sentence_id !== undefined ? f.active_sentence_id : cur.active_sentence_id,
    f.sentence_queue !== undefined ? f.sentence_queue : cur.sentence_queue,
    f.context_stack !== undefined ? f.context_stack : cur.context_stack,
    f.ended_reason !== undefined ? f.ended_reason : cur.ended_reason,
    now, sidIn, uid
  ]);
  if (r.err) return dbFail(deps, cors);
  return deps.json({ ok: true, session_id: sidIn, saved: true, updated_at: now }, 200, cors);
}

export async function handlePracticeSessionGet(env, request, url, cors, uid, deps) {
  if (!uid) return deps.json({ ok: true, session: null, sentence: null, attempts: [] }, 200, cors);
  const id = clip(url.searchParams.get('id') || '', 64);
  const q = (id && SESSION_ID_RE.test(id))
    ? await dbFirst(env, 'SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?', [id, uid])
    : await dbFirst(env, "SELECT * FROM practice_sessions WHERE user_id = ? AND ended_reason = '' ORDER BY updated_at DESC LIMIT 1", [uid]);
  if (q.err) return dbFail(deps, cors);
  if (!q.row) return deps.json({ ok: true, session: null, sentence: null, attempts: [] }, 200, cors);
  const session = parseSession(q.row);
  const at = await dbAll(env, 'SELECT * FROM practice_attempts WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC, attempt_no ASC LIMIT 100', [session.id, uid]);
  if (at.err) return dbFail(deps, cors);
  const rawRows = at.rows || [];
  const attempts = [];
  for (const r of rawRows) {
    const a = publicAttempt(r);
    const gone = a.audio_gone || (a.audio_expire_at > 0 && a.audio_expire_at <= Date.now());
    a.audio_gone = gone;
    a.audio_path = (r.audio_key && !gone)
      ? await signedPracticeAudioPath(String(env.AUTH_SECRET || ''), r.audio_key, uid, PRACTICE_AUDIO_SIGN_TTL_SEC)
      : '';
    attempts.push(a);
  }
  let sentence = await resolveSentence(env, deps, session.active_sentence_id);
  if (!sentence) {
    for (let i = rawRows.length - 1; i >= 0 && !sentence; i--) {
      const snap = parseJson(rawRows[i].sentence_json, null);
      if (snap && snap.ja) sentence = publicSentence(snap);
    }
  }
  const now = Date.now();
  session.elapsed_ms = Math.max(0, now - session.started_at);
  session.expired = session.elapsed_ms > SESSION_MS;
  return deps.json({ ok: true, session: session, sentence: sentence, attempts: attempts }, 200, cors);
}

/* ---------- attempt（写即保存 + 幂等） ---------- */

export const ATTEMPT_COLS = [
  'attempt_id', 'user_id', 'session_id', 'sentence_id', 'sentence_json', 'attempt_no', 'source',
  'text', 'reading', 'translation', 'speak_score', 'write_score', 'combined_score', 'transcript',
  'input_text', 'error_items', 'stage', 'duration_ms', 'audio_key', 'audio_bytes', 'audio_expire_at',
  'audio_gone', 'score_version', 'low_conf', 'created_at', 'updated_at'
];
export const ATTEMPT_INSERT = 'INSERT INTO practice_attempts (' + ATTEMPT_COLS.join(', ') + ') VALUES ('
  + ATTEMPT_COLS.map(function () { return '?'; }).join(', ') + ') ON CONFLICT(attempt_id) DO NOTHING';

export async function attemptIdFor(deps, uid, sessionId, sentenceId, attemptNo) {
  const h = await deps.sha256Hex(uid + '|' + sessionId + '|' + sentenceId + '|' + attemptNo);
  return 'pa_' + String(h || '').slice(0, 30);
}

function sanitizeSentenceSnapshot(v) {
  if (!v || typeof v !== 'object') return null;
  const ja = clip(v.ja, 200);
  if (!ja) return null;
  const terms = (v.terms && typeof v.terms === 'object' && !Array.isArray(v.terms)) ? v.terms : {};
  const clean = {};
  Object.keys(terms).slice(0, 12).forEach(function (k) { clean[clip(k, 20)] = clip(terms[k], 40); });
  return {
    id: clip(v.id, 40), level: clip(v.level, 4), topic: clip(v.topic, 8), ja: ja,
    kana: clip(v.kana, 300), zh: clip(v.zh, 300), terms: clean
  };
}

/* 参考句以服务端为准：预置 / 句子缓存 → 本会话同句已有 attempt 快照 → 最后才用客户端快照。
   客户端自带的「原文」只在服务端完全拿不到时才用，避免自造参考句刷 100 分。 */
async function resolveReference(env, deps, uid, sessionId, sentenceId, clientSnap) {
  let ref = await resolveSentence(env, deps, sentenceId);
  if (ref) return ref;
  const q = await dbFirst(env,
    "SELECT sentence_json FROM practice_attempts WHERE session_id = ? AND sentence_id = ? AND user_id = ? AND sentence_json != '{}' ORDER BY created_at DESC LIMIT 1",
    [sessionId, sentenceId, uid]);
  const snap = parseJson(q.row && q.row.sentence_json, null);
  if (snap && snap.ja) return publicSentence(snap);
  return sanitizeSentenceSnapshot(clientSnap);
}

async function buildAttemptRow(env, deps, b, uid, sessionId, sentenceId, attemptNo, aid, now) {
  let sentence = await resolveReference(env, deps, uid, sessionId, sentenceId, b.sentence);
  if (!sentence) sentence = sanitizeSentenceSnapshot(b.sentence);
  const write = (b.write && typeof b.write === 'object') ? b.write : {};
  const speak = (b.speak && typeof b.speak === 'object') ? b.speak : {};
  const dur = Math.min(SESSION_MS, clampInt(write.duration_ms, 0, SESSION_MS) + clampInt(speak.duration_ms, 0, SESSION_MS));
  const input = clip(write.input_text, 500);
  /* P4：写 Agent 批改（typing_engine 对齐；汉字 / 假名都接受，取分高的一边） */
  const grade = (input && sentence && sentence.ja) ? scoreWrite({ reference: sentence.ja, kana: sentence.kana || '', input: input }) : null;
  const writeScore = (grade && grade.score != null) ? grade.score : null;
  const row = {
    attempt_id: aid, user_id: uid, session_id: sessionId, sentence_id: sentenceId,
    sentence_json: JSON.stringify(sentence || {}), attempt_no: attemptNo,
    source: clip(b.source || 'practice', 20),
    text: sentence ? clip(sentence.ja, 200) : '',
    reading: sentence ? clip(sentence.kana, 300) : '',
    translation: sentence ? clip(sentence.zh, 300) : '',
    speak_score: null, write_score: writeScore, combined_score: null,
    transcript: '', input_text: input, error_items: JSON.stringify(grade ? grade.errors : []),
    stage: 'reported', duration_ms: dur,
    audio_key: '', audio_bytes: 0, audio_expire_at: 0, audio_gone: 0, score_version: 0, low_conf: 0,
    created_at: now, updated_at: now
  };
  row._grade = grade;
  return row;
}

/* P4 合并提交：找出本句的听 attempt（指定 speak_attempt_id 或最近一条有 speak_score 的）。 */
async function findSpeakAttempt(env, uid, sessionId, sentenceId, speakId) {
  if (speakId && /^[A-Za-z0-9_-]{8,64}$/.test(speakId)) {
    const q = await dbFirst(env,
      'SELECT * FROM practice_attempts WHERE attempt_id = ? AND user_id = ? AND session_id = ? AND sentence_id = ? AND speak_score IS NOT NULL LIMIT 1',
      [speakId, uid, sessionId, sentenceId]);
    if (q.row) return q.row;
  }
  const q2 = await dbFirst(env,
    "SELECT * FROM practice_attempts WHERE user_id = ? AND session_id = ? AND sentence_id = ? AND source = 'speak' AND speak_score IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    [uid, sessionId, sentenceId]);
  return q2.row || null;
}

/* 报告：听分 + 写分 + 合并分 + 各自错误项。 */
export async function buildReport(env, uid, row) {
  const grade = row.write_score != null && row.input_text
    ? scoreWrite({ reference: row.text || '', kana: row.reading || '', input: row.input_text || '' }) : null;
  const speakRow = await findSpeakAttempt(env, uid, row.session_id, row.sentence_id, '');
  const sp = (speakRow && speakRow.speak_score != null) ? Number(speakRow.speak_score) : null;
  const wr = (row.write_score != null) ? Number(row.write_score) : null;
  const combined = combineScores(sp, wr);
  return {
    speak_score: sp, write_score: wr, combined_score: combined,
    errors: parseJson(row.error_items, []),
    write: grade ? { against: grade.against, accuracy: grade.matched != null ? grade.score : null, matched: grade.matched, total: grade.total } : null,
    speak: speakRow ? {
      attempt_id: speakRow.attempt_id, speak_score: sp, transcript: speakRow.transcript || '',
      low_conf: !!Number(speakRow.low_conf), error_items: parseJson(speakRow.error_items, [])
    } : null
  };
}

function respondAttempt(request, cors, deps, payload) {
  const accept = String(request.headers.get('Accept') || '');
  if (accept.indexOf('text/event-stream') >= 0) {
    const rp = payload.report || {};
    const score = {
      speak_score: rp.speak_score == null ? null : rp.speak_score,
      write_score: rp.write_score == null ? null : rp.write_score,
      combined_score: rp.combined_score == null ? null : rp.combined_score,
      attempt_id: payload.attempt ? payload.attempt.attempt_id : ''
    };
    const body = 'event: score\ndata: ' + JSON.stringify(score) + '\n\nevent: report\ndata: ' + JSON.stringify(payload) + '\n\n';
    return new Response(body, {
      status: 200,
      headers: Object.assign({}, cors, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' })
    });
  }
  return deps.json(payload, 200, cors);
}

export async function handlePracticeAttempt(env, body, cors, request, uid, deps) {
  const b = body || {};
  const flags = await deps.loadFlags(env);
  const g = gateFlags(flags, 'write', deps);
  if (g) return deps.json({ ok: false, error: g.error, code: g.code }, g.status, cors);
  const now = Date.now();
  const ctx = await ctxOf(env, request, uid, b.fp, deps, now);
  if (!ctx.uid) {
    /* 带了 Authorization 但还是没有 uid：token 过期 / 无效 → 401，让前端保留待补交，不当访客丢掉 */
    if (String(request.headers.get('Authorization') || '').trim()) {
      return deps.json({ ok: false, error: '登录已过期，请重新登录', code: 'login' }, 401, cors);
    }
    return deps.json({ ok: true, saved: false, reason: 'anon' }, 200, cors);
  }
  const sessionId = clip(b.session_id, 64);
  const sentenceId = clip(b.sentence_id, 40);
  const attemptNo = Math.round(Number(b.attempt_no) || 0);
  if (!SESSION_ID_RE.test(sessionId)) return deps.json({ ok: false, error: '会话 id 不合法', code: 'bad_session' }, 400, cors);
  if (!SID_RE.test(sentenceId)) return deps.json({ ok: false, error: '句 id 不合法', code: 'bad_sentence' }, 400, cors);
  if (attemptNo < 1 || attemptNo > MAX_ATTEMPTS) return deps.json({ ok: false, error: '次数不合法', code: 'bad_attempt_no' }, 400, cors);
  const sq = await dbFirst(env, 'SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?', [sessionId, ctx.uid]);
  if (sq.err) return dbFail(deps, cors);
  if (!sq.row) return deps.json({ ok: false, error: '会话不存在，请重新开始练习', code: 'session_not_found' }, 404, cors);
  const sqRow = sq.row;
  if (!(await sentenceBelongsToSession(env, sqRow, sentenceId))) {
    return deps.json({ ok: false, error: '这句不属于当前会话', code: 'sentence_not_in_session' }, 400, cors);
  }
  const aid = await attemptIdFor(deps, ctx.uid, sessionId, sentenceId, attemptNo);
  const expired = now - Number(sqRow.started_at || 0) > SESSION_MS;
  const ex = await dbFirst(env, 'SELECT * FROM practice_attempts WHERE attempt_id = ?', [aid]);
  if (ex.err) return dbFail(deps, cors);
  if (ex.row) {
    const replayPayload = { ok: true, saved: true, replay: true, duplicate: true, attempt: publicAttempt(ex.row), expired: expired };
    replayPayload.report = await buildReport(env, ctx.uid, ex.row);
    return respondAttempt(request, cors, deps, replayPayload);
  }
  const dayStart = Date.parse(String(ctx.day || '') + 'T00:00:00+08:00') || (now - 86400000);
  const capRaw = parseInt(env.PRACTICE_ATTEMPT_DAILY, 10);
  const cap = capRaw > 0 ? capRaw : 500;
  const cqDay = await dbFirst(env, 'SELECT COUNT(*) AS n FROM practice_attempts WHERE user_id = ? AND created_at >= ?', [ctx.uid, dayStart]);
  if (Number((cqDay.row && cqDay.row.n) || 0) >= cap) {
    return deps.json({ ok: false, error: '今天记下的次数到上限了，明天再来', code: 'attempt_daily' }, 429, cors);
  }
  const row = await buildAttemptRow(env, deps, b, ctx.uid, sessionId, sentenceId, attemptNo, aid, now);
  const ins = await dbRun(env, ATTEMPT_INSERT, ATTEMPT_COLS.map(function (c) { return row[c]; }));
  if (ins.err) return dbFail(deps, cors);
  if (ins.changes === 0) {
    const again = await dbFirst(env, 'SELECT * FROM practice_attempts WHERE attempt_id = ?', [aid]);
    if (again.row) {
      const p2 = { ok: true, saved: true, replay: true, duplicate: true, attempt: publicAttempt(again.row), expired: expired };
      p2.report = await buildReport(env, ctx.uid, again.row);
      return respondAttempt(request, cors, deps, p2);
    }
  }
  const speakId = clip(b.speak_attempt_id || (b.speak && b.speak.attempt_id) || '', 64);
  const speakRow = await findSpeakAttempt(env, ctx.uid, sessionId, sentenceId, speakId);
  const sp = (speakRow && speakRow.speak_score != null) ? Number(speakRow.speak_score) : null;
  const combined = combineScores(sp, row.write_score != null ? Number(row.write_score) : null);
  if (combined !== row.combined_score) {
    row.combined_score = combined;
    try {
      await env.DB.prepare('UPDATE practice_attempts SET combined_score = ?, updated_at = ? WHERE attempt_id = ? AND user_id = ?')
        .bind(combined, now, aid, ctx.uid).run();
    } catch (e) { /* 合并分回写失败不阻断响应 */ }
  }
  const after = await bumpSessionAfterAttempt(env, ctx.uid, sqRow, sentenceId, aid, attemptNo, now, expired);
  const payload = {
    ok: true, saved: true, replay: false, duplicate: false, attempt: publicAttempt(row), expired: expired,
    session: after.session, report: await buildReport(env, ctx.uid, row)
  };
  if (payload.report && payload.report.write_score != null) payload.report.write = payload.report.write || null;
  return respondAttempt(request, cors, deps, payload);
}
