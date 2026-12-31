'use strict';

/* 四智能体练习 P3：跟读录音（上传 → ASR 对照打分 → 7 天保留 / 清理 / 对账）。
   - POST /practice/audio      原始音频 body（≤5MB、≤60 秒；audio/webm | audio/mp4 | audio/ogg）
                               → R2 practice/{yyyy}/{mm}/{dd}/{uid}/{attempt_id}.{webm|mp4|ogg}
                               → 同步 ASR 转写 → practice_speak 打分 → 写 attempt（幂等）→ 回分数与短签名播放路径
   - POST /practice/audio-del  删本用户录音（attempt_id / session_id / all）
   - 播放：/song-audio/<key>?e=&u=&s=（HMAC 绑 uid，300 秒）；audio_gone 或已到期 → 410
   - cron：cleanupPracticeAudio（到期删对象置 audio_gone=1）；reconcilePracticeR2（孤儿删、空指针置 gone）
   - 访客不留录音（401）；ASR 失败不写行不扣分；flag.agent_off 含 listen 可关听 Agent。 */

import { signedMediaUrl, signedPracticeAudioPath, PRACTICE_AUDIO_SIGN_TTL_SEC } from './ingest_ext.js';
import { clip, ctxOf, gateFlags, SESSION_MS, SESSION_ID_RE, reserveSec, releaseSec, quotaFail } from './practice_util.js';
import {
  resolveSentence, publicSentence, publicAttempt, sentenceBelongsToSession, bumpSessionAfterAttempt,
  attemptIdFor, MAX_ATTEMPTS, ATTEMPT_COLS, ATTEMPT_INSERT
} from './practice_session.js';
import { scoreSpeak, SCORE_VERSION } from './practice_speak.js';

export const AUDIO_MAX_BYTES = 5 * 1024 * 1024;
export const AUDIO_MAX_MS = 60000;
export const AUDIO_TTL_MS = 7 * 24 * 3600 * 1000;
/* 对账宽限：刚上传 / 刚生成的孤儿对象不删，没上传时间的对象不删（宁可不删，不误删） */
export const RECONCILE_GRACE_MS = 3600 * 1000;
export const AUDIO_EXT = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg' };
const SID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
const ATTEMPT_SCORED_UPDATE = 'UPDATE practice_attempts SET transcript = ?, speak_score = ?, error_items = ?, low_conf = ?, score_version = ?, duration_ms = ?, updated_at = ? WHERE attempt_id = ? AND user_id = ?';

function parseJson(s, fallback) {
  try {
    const v = JSON.parse(String(s == null ? '' : s));
    return v && typeof v === 'object' ? v : fallback;
  } catch (e) { return fallback; }
}

async function dbFirst(env, sql, args) {
  try { return { row: await env.DB.prepare(sql).bind(...(args || [])).first() }; }
  catch (e) { return { row: null, err: String((e && e.message) || e) }; }
}

async function dbAll(env, sql, args) {
  try { return { rows: ((await env.DB.prepare(sql).bind(...(args || [])).all()) || {}).results || [] }; }
  catch (e) { return { rows: [], err: String((e && e.message) || e) }; }
}

async function dbRun(env, sql, args) {
  try { return { changes: Number(((await env.DB.prepare(sql).bind(...(args || [])).run()) || {}).meta?.changes || 0) }; }
  catch (e) { return { changes: 0, err: String((e && e.message) || e) }; }
}

function dbFail(deps, cors) {
  return deps.json({ ok: false, error: '练习记录暂时用不了，稍后再试', code: 'session_db' }, 503, cors);
}

async function deleteKey(env, key) {
  if (!env.SONG_R2 || !key) return;
  try { await env.SONG_R2.delete(key); } catch (e) { /* 清理失败由对账兜底 */ }
}

function asrRatePerHour(env) {
  const a = Number(env.PRACTICE_ASR_CNY_PER_HOUR);
  if (a > 0) return a;
  const b = Number(env.INGEST_ASR_CNY_PER_HOUR);
  return b > 0 ? b : 0.792;
}

/* ---------- 播放地址状态（/song-audio 用）：missing / gone / ok ---------- */

export async function practiceAudioState(env, key, now) {
  const q = await dbFirst(env, 'SELECT attempt_id, user_id, audio_gone, audio_expire_at FROM practice_attempts WHERE audio_key = ? LIMIT 1', [key]);
  if (q.err || !q.row) return { missing: true };
  const expired = Number(q.row.audio_expire_at) > 0 && Number(q.row.audio_expire_at) <= now;
  if (Number(q.row.audio_gone) || expired) return { gone: true, row: q.row };
  return { ok: true, row: q.row };
}

export async function practiceAudioOut(env, row, session, expired, replay, now) {
  const att = publicAttempt(row);
  const gone = !!Number(row.audio_gone) || (Number(row.audio_expire_at) > 0 && Number(row.audio_expire_at) <= now);
  att.audio_gone = gone;
  let audioUrl = '';
  if (row.audio_key && !gone) {
    try {
      audioUrl = await signedPracticeAudioPath(String(env.AUTH_SECRET || ''), row.audio_key, row.user_id, PRACTICE_AUDIO_SIGN_TTL_SEC, now);
    } catch (e) { audioUrl = ''; }
  }
  return {
    ok: true, saved: true, replay: !!replay, duplicate: !!replay, attempt: att,
    audio_url: audioUrl, expired: !!expired, session: session || null,
    score: {
      score: row.speak_score == null ? null : Number(row.speak_score),
      score_version: Number(row.score_version) || SCORE_VERSION,
      low_conf: !!Number(row.low_conf),
      transcript: row.transcript || '',
      error_items: parseJson(row.error_items, []),
      duration_ms: Number(row.duration_ms) || 0
    }
  };
}

async function referenceSentence(env, deps, sentenceId, sessionId, uid) {
  const s = await resolveSentence(env, deps, sentenceId);
  if (s) return s;
  const q = await dbFirst(env, "SELECT sentence_json FROM practice_attempts WHERE session_id = ? AND sentence_id = ? AND user_id = ? AND sentence_json != '{}' ORDER BY created_at DESC LIMIT 1", [sessionId, sentenceId, uid]);
  const snap = parseJson(q.row && q.row.sentence_json, null);
  return snap && snap.ja ? publicSentence(snap) : null;
}

async function buildAudioRow(env, o) {
  const ref = o.ref;
  const sc = o.sc;
  return {
    attempt_id: o.aid, user_id: o.uid, session_id: o.sessionId, sentence_id: o.sentenceId,
    sentence_json: JSON.stringify({ id: ref.id || o.sentenceId, level: ref.level || '', topic: ref.topic || '', ja: ref.ja || '', kana: ref.kana || '', zh: ref.zh || '', terms: ref.terms || {} }),
    attempt_no: o.attemptNo, source: 'speak',
    text: clip(ref.ja, 200), reading: clip(ref.kana, 300), translation: clip(ref.zh, 300),
    speak_score: sc.score == null ? null : sc.score, write_score: null, combined_score: null,
    transcript: clip(o.transcript, 500), input_text: '', error_items: JSON.stringify(sc.error_items || []),
    stage: 'reported', duration_ms: o.durMs,
    audio_key: o.key, audio_bytes: o.bytes, audio_expire_at: o.now + AUDIO_TTL_MS, audio_gone: 0,
    score_version: SCORE_VERSION, low_conf: sc.low_conf ? 1 : 0,
    created_at: o.now, updated_at: o.now
  };
}

function sessionBrief(sqRow) {
  return {
    id: sqRow.id, stage: sqRow.stage || '', resume_stage: sqRow.resume_stage || '',
    active_sentence_id: sqRow.active_sentence_id || '', started_at: Number(sqRow.started_at) || 0,
    scores: parseJson(sqRow.scores, {})
  };
}

export async function handlePracticeAudio(env, request, url, cors, uid, deps) {
  const flags = await deps.loadFlags(env);
  const g = gateFlags(flags, 'listen', deps);
  if (g) return deps.json({ ok: false, error: g.error, code: g.code }, g.status, cors);
  const now = Date.now();
  if (!uid) return deps.json({ ok: false, error: '登录后才能录音打分，录音保留 7 天', code: 'login' }, 401, cors);
  if (!env.SONG_R2) return deps.json({ ok: false, error: '存储未配置' }, 503, cors);
  const ctx = await ctxOf(env, request, uid, '', deps, now);
  const q = url.searchParams;
  const sessionId = clip(q.get('session_id') || '', 64);
  const sentenceId = clip(q.get('sentence_id') || '', 40);
  const attemptNo = Math.round(Number(q.get('attempt_no')) || 0);
  const clientMs = Math.max(0, Math.round(Number(q.get('duration_ms')) || 0));
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = AUDIO_EXT[type] || '';
  if (!SESSION_ID_RE.test(sessionId)) return deps.json({ ok: false, error: '会话 id 不合法', code: 'bad_session' }, 400, cors);
  if (!SID_RE.test(sentenceId)) return deps.json({ ok: false, error: '句 id 不合法', code: 'bad_sentence' }, 400, cors);
  if (attemptNo < 1 || attemptNo > MAX_ATTEMPTS) return deps.json({ ok: false, error: '次数不合法', code: 'bad_attempt_no' }, 400, cors);
  if (clientMs > AUDIO_MAX_MS) return deps.json({ ok: false, code: 'too_long', error: '单次录音最多 60 秒' }, 400, cors);
  if (!ext) return deps.json({ ok: false, code: 'bad_type', error: '不支持这种录音格式' }, 415, cors);
  const len = Number(request.headers.get('Content-Length') || 0);
  if (!len) return deps.json({ ok: false, error: '缺少文件大小' }, 411, cors);
  if (len > AUDIO_MAX_BYTES) return deps.json({ ok: false, code: 'too_big', error: '录音最大 5MB，录短一点再试' }, 413, cors);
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
    if (ex.row.audio_key) {
      /* 同 attempt 重放：不再上传、不再调 ASR，直接回原结果 */
      return deps.json(await practiceAudioOut(env, ex.row, sessionBrief(sqRow), expired, true, now), 200, cors);
    }
    /* 这个 attempt_no 已被默写等其它尝试占用（例如页面状态过期）：不覆盖，让前端换下一个序号 */
    return deps.json({ ok: false, code: 'attempt_exists', error: '这一次已经记过了，重录一遍再试' }, 409, cors);
  }
  const dayStart = Date.parse(String(ctx.day || '') + 'T00:00:00+08:00') || (now - 86400000);
  const capRaw = parseInt(env.PRACTICE_ATTEMPT_DAILY, 10);
  const cap = capRaw > 0 ? capRaw : 500;
  const cqDay = await dbFirst(env, 'SELECT COUNT(*) AS n FROM practice_attempts WHERE user_id = ? AND created_at >= ?', [ctx.uid, dayStart]);
  if (Number((cqDay.row && cqDay.row.n) || 0) >= cap) {
    return deps.json({ ok: false, error: '今天记下的次数到上限了，明天再来', code: 'attempt_daily' }, 429, cors);
  }
  if (!(await deps.aiBudgetOpen(env, ctx.day))) {
    return deps.json({ ok: false, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' }, 429, cors);
  }
  /* 参考句先解析：找不到原文就不上传 */
  const ref = await referenceSentence(env, deps, sentenceId, sessionId, ctx.uid);
  if (!ref) return deps.json({ ok: false, code: 'bad_ref', error: '找不到这句的原文' }, 400, cors);
  const key = 'practice/' + String(ctx.day || '').split('-').join('/') + '/' + ctx.uid + '/' + aid + '.' + ext;
  try { await env.SONG_R2.put(key, request.body, { httpMetadata: { contentType: type } }); }
  catch (e) { return deps.json({ ok: false, error: '录音上传失败，再试一次' }, 502, cors); }
  /* 先写占位行（transcript 空）：ASR 取录音 URL 时 /song-audio 要查得到行，同时占住 attempt_id 防并发 */
  const base = await buildAudioRow(env, {
    uid: ctx.uid, sessionId: sessionId, sentenceId: sentenceId, attemptNo: attemptNo, aid: aid, ref: ref,
    transcript: '', durMs: clientMs, key: key, bytes: len, now: now, sc: { score: null, low_conf: false, error_items: [] }
  });
  const ins = await dbRun(env, ATTEMPT_INSERT, ATTEMPT_COLS.map(function (c) { return base[c]; }));
  if (ins.err) { await deleteKey(env, key); return dbFail(deps, cors); }
  if (ins.changes === 0) {
    const again = await dbFirst(env, 'SELECT * FROM practice_attempts WHERE attempt_id = ?', [aid]);
    const otherKey = !(again.row && again.row.audio_key === key);
    if (otherKey) await deleteKey(env, key);
    if (again.row && again.row.audio_key && again.row.transcript) {
      return deps.json(await practiceAudioOut(env, again.row, sessionBrief(sqRow), expired, true, now), 200, cors);
    }
    return deps.json({ ok: false, code: 'attempt_exists', error: '这一次正在处理或已经记过了，稍后再看' }, 409, cors);
  }
  /* 占位行写入后：失败 / 放弃一律删对象 + 删行，不留坏记录 */
  async function dropPlaceholder() {
    await deleteKey(env, key);
    await dbRun(env, 'DELETE FROM practice_attempts WHERE attempt_id = ?', [aid]);
  }
  const audioUrl = await signedMediaUrl(env, request, key, 600);
  let asr = null;
  try { asr = await deps.asrSync(env, audioUrl, key); } catch (e) { asr = null; }
  /* 时长以 ASR 返回为准；ASR 没回时长才用客户端值（客户端值只用于 UI 与上限校验） */
  const asrMs = Math.round(Number(asr && asr.durationMs) || 0);
  const durMs = asrMs > 0 ? asrMs : clientMs;
  if (durMs > AUDIO_MAX_MS) {
    await dropPlaceholder();
    return deps.json({ ok: false, code: 'too_long', error: '单次录音最多 60 秒' }, 400, cors);
  }
  const transcript = clip(asr && asr.text, 500);
  if (!transcript) {
    await dropPlaceholder();
    return deps.json({ ok: false, code: 'asr_failed', error: '没有识别到声音，再录一次试试' }, 502, cors);
  }
  /* ASR 已经调用并计费：按服务端时长记 practice_asr（之后无论写行成败都如实记账） */
  const costMicro = Math.round((durMs / 1000) * asrRatePerHour(env) * 1000000 / 3600);
  try {
    await deps.aiBump(env, ctx.uid, ctx.day, 'practice_asr', { n: 1, cost: costMicro, tier: ctx.tier });
    if (typeof deps.aiAfterSpend === 'function') await deps.aiAfterSpend(env, ctx.day);
  } catch (e) { /* 记账失败不挡用户 */ }
  /* 录音秒数计入 practice_sec（5 分钟额度按「麦克风录音时长」算；ASR 失败不计） */
  const sec = Math.max(1, Math.ceil(durMs / 1000));
  const rs = await reserveSec(env, ctx, sec, deps);
  if (!rs.ok) {
    await dropPlaceholder();
    if (rs.reason === 'db') return deps.json({ ok: false, error: '额度服务暂时不可用，请稍后再试', code: 'quota_db' }, 503, cors);
    return quotaFail(ctx, rs, deps, cors).resp;
  }
  const sc = scoreSpeak({ ja: ref.ja, kana: ref.kana, transcript: transcript, durationMs: durMs });
  const upd = await dbRun(env, ATTEMPT_SCORED_UPDATE, [
    transcript, sc.score == null ? null : sc.score, JSON.stringify(sc.error_items || []), sc.low_conf ? 1 : 0,
    SCORE_VERSION, durMs, now, aid, ctx.uid
  ]);
  if (upd.err) {
    await releaseSec(env, ctx, sec, deps);
    await dropPlaceholder();
    return dbFail(deps, cors);
  }
  const row = Object.assign({}, base, {
    transcript: transcript, speak_score: sc.score == null ? null : sc.score, error_items: JSON.stringify(sc.error_items || []),
    low_conf: sc.low_conf ? 1 : 0, score_version: SCORE_VERSION, duration_ms: durMs, updated_at: now
  });
  const after = await bumpSessionAfterAttempt(env, ctx.uid, sqRow, sentenceId, aid, attemptNo, now, expired);
  return deps.json(await practiceAudioOut(env, row, after.session, expired, false, now), 200, cors);
}

export async function handlePracticeAudioDel(env, body, cors, request, uid, deps) {
  const flags = await deps.loadFlags(env);
  const g = gateFlags(flags, 'listen', deps);
  if (g) return deps.json({ ok: false, error: g.error, code: g.code }, g.status, cors);
  if (!uid) return deps.json({ ok: false, error: '登录已过期', code: 'login' }, 401, cors);
  const b = body || {};
  const aid = clip(b.attempt_id, 64);
  const sidIn = clip(b.session_id, 64);
  const all = b.all === true || b.all === 1 || b.all === '1';
  let sql = '';
  let args = [];
  if (aid) {
    sql = "SELECT attempt_id, audio_key FROM practice_attempts WHERE attempt_id = ? AND user_id = ? AND audio_key != '' LIMIT 1";
    args = [aid, uid];
  } else if (sidIn && SESSION_ID_RE.test(sidIn)) {
    sql = "SELECT attempt_id, audio_key FROM practice_attempts WHERE session_id = ? AND user_id = ? AND audio_key != '' AND audio_gone = 0 LIMIT 100";
    args = [sidIn, uid];
  } else if (all) {
    sql = "SELECT attempt_id, audio_key FROM practice_attempts WHERE user_id = ? AND audio_key != '' AND audio_gone = 0 LIMIT 100";
    args = [uid];
  } else {
    return deps.json({ ok: false, error: '缺少要删的录音', code: 'bad_request' }, 400, cors);
  }
  const now = Date.now();
  let deleted = 0;
  let more = false;
  for (let round = 0; round < 20; round++) {
    const rows = (await dbAll(env, sql, args)).rows || [];
    for (const r of rows) {
      await deleteKey(env, r.audio_key);
      await dbRun(env, 'UPDATE practice_attempts SET audio_gone = 1, updated_at = ? WHERE attempt_id = ? AND user_id = ?', [now, r.attempt_id, uid]);
      deleted += 1;
    }
    more = rows.length >= 100;
    if (!more) break;
  }
  return deps.json({ ok: true, deleted: deleted, more: more }, 200, cors);
}

/* ---------- cron：到期清理 / R2 对账 ---------- */

export async function cleanupPracticeAudio(env, now, limit) {
  if (!env.SONG_R2) return { removed: 0 };
  const n = Math.max(1, Math.min(500, Number(limit) || 200));
  const q = await dbAll(env, "SELECT attempt_id, audio_key FROM practice_attempts WHERE audio_key != '' AND audio_gone = 0 AND audio_expire_at > 0 AND audio_expire_at <= ? LIMIT ?", [now, n]);
  let removed = 0;
  for (const r of q.rows || []) {
    await deleteKey(env, r.audio_key);
    await dbRun(env, 'UPDATE practice_attempts SET audio_gone = 1, updated_at = ? WHERE attempt_id = ?', [now, r.attempt_id]);
    removed += 1;
  }
  return { removed: removed };
}

/* R2 对账：宁可不删，不误删。
   - 先 list 后查 D1；D1 查询失败直接退出（不把对象全当孤儿）；
   - list 被截断（>5 页×1000）就整轮跳过；
   - 孤儿对象只删「上传时间 > 1 小时」的（刚上传还没写行 / 没上传时间的都不删）；
   - 行在对象不在：只标「创建 > 1 小时」的行，避免误标刚建行还没被 list 到的录音。 */
export async function reconcilePracticeR2(env, now) {
  if (!env.SONG_R2) return { listed: 0, deleted: 0, marked: 0 };
  const items = [];
  let truncated = false;
  try {
    let cursor;
    for (let page = 0; page < 5; page++) {
      const res = await env.SONG_R2.list({ prefix: 'practice/', cursor: cursor, limit: 1000 });
      for (const o of (res && res.objects) || []) items.push({ key: o.key, uploaded: Number(o.uploaded) || 0 });
      if (!res || !res.truncated) { truncated = false; break; }
      truncated = true;
      cursor = res.cursor;
    }
  } catch (e) {
    return { listed: 0, deleted: 0, marked: 0, error: String((e && e.message) || e) };
  }
  if (truncated) return { listed: items.length, deleted: 0, marked: 0, skipped: 'list_truncated' };
  const rowsQ = await dbAll(env, "SELECT attempt_id, audio_key, audio_gone, audio_expire_at, created_at FROM practice_attempts WHERE audio_key != ''");
  if (rowsQ.err) return { listed: items.length, deleted: 0, marked: 0, error: 'db' };
  const map = {};
  for (const r of rowsQ.rows || []) map[r.audio_key] = r;
  const grace = now - RECONCILE_GRACE_MS;
  let deleted = 0, marked = 0;
  const alive = {};
  for (const it of items) {
    const k = it.key;
    const r = map[k];
    if (!r) {
      if (it.uploaded > 0 && it.uploaded < grace) { await deleteKey(env, k); deleted += 1; }
      continue;
    }
    alive[k] = true;
    const expired = Number(r.audio_expire_at) > 0 && Number(r.audio_expire_at) <= now;
    if (Number(r.audio_gone) || expired) {
      await deleteKey(env, k);
      deleted += 1;
      if (!Number(r.audio_gone)) {
        await dbRun(env, 'UPDATE practice_attempts SET audio_gone = 1, updated_at = ? WHERE attempt_id = ?', [now, r.attempt_id]);
        marked += 1;
      }
    }
  }
  for (const k of Object.keys(map)) {
    const r = map[k];
    if (alive[k] || Number(r.audio_gone)) continue;
    if (Number(r.created_at) > grace) continue;
    await dbRun(env, 'UPDATE practice_attempts SET audio_gone = 1, updated_at = ? WHERE attempt_id = ?', [now, r.attempt_id]);
    marked += 1;
  }
  return { listed: items.length, deleted: deleted, marked: marked };
}
