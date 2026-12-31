'use strict';

/* P2（会话 / attempt / 续练 / 并发槽）自测：node --test test-practice-session.mjs（不联网） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import worker from './src/index.js';
import { handlePracticePlan, handlePracticeRead } from './src/practice.js';
import {
  STAGE_TIMEOUTS, SLOT_TTL_MS, canTransition, stageTimeout, sanitizeSession,
  acquireSlot, releaseSlot, handlePracticeSessionGet, handlePracticeSessionSave, handlePracticeAttempt, attemptIdFor
} from './src/practice_session.js';
import { SESSION_MS } from './src/practice_util.js';

function norm(sql) { return String(sql).replace(/\s+/g, ' ').trim(); }

function makeEnv(store) {
  const s = store;
  s.sessions = s.sessions || {};
  s.attempts = s.attempts || {};
  s.inflight = s.inflight || [];
  s.usage = s.usage || {};
  s.flags = s.flags || [];
  s.cache = s.cache || {};
  s.users = s.users || { u1: { id: 'u1', trial_ends_at: 0, access_until: 0, practice_until: 0 } };
  function first(st) {
    const sql = st.sql, a = st.args;
    if (sql.includes('FROM practice_sessions WHERE id = ? AND user_id = ?')) {
      const r = s.sessions[a[0]];
      return r && r.user_id === a[1] ? Object.assign({}, r) : null;
    }
    if (sql.includes('SELECT id FROM practice_sessions WHERE id = ?')) {
      const r = s.sessions[a[0]];
      return r ? { id: r.id } : null;
    }
    if (sql.includes("FROM practice_sessions WHERE user_id = ? AND ended_reason = ''")) {
      const list = Object.values(s.sessions).filter(r => r.user_id === a[0] && r.ended_reason === '');
      list.sort((x, y) => y.updated_at - x.updated_at);
      return list[0] ? Object.assign({}, list[0]) : null;
    }
    if (sql.includes('SELECT started_at, ended_reason FROM practice_sessions WHERE id = ? AND user_id = ?')) {
      const r = s.sessions[a[0]];
      return r && r.user_id === a[1] ? { started_at: r.started_at, ended_reason: r.ended_reason } : null;
    }
    if (sql.includes('FROM practice_attempts WHERE attempt_id = ?')) {
      const r = s.attempts[a[0]];
      return r ? Object.assign({}, r) : null;
    }
    if (sql.includes('SELECT attempt_id FROM practice_attempts WHERE session_id = ? AND sentence_id = ?')) {
      const r = Object.values(s.attempts).find(x => x.session_id === a[0] && x.sentence_id === a[1]);
      return r ? { attempt_id: r.attempt_id } : null;
    }
    if (sql.includes('SELECT COUNT(*) AS n FROM practice_attempts WHERE user_id = ? AND created_at >=')) {
      const n = Object.values(s.attempts).filter(r => r.user_id === a[0] && r.created_at >= a[1]).length;
      return { n: n };
    }
    if (sql.includes('SELECT COUNT(*) AS n FROM practice_attempts')) {
      const n = Object.values(s.attempts).filter(r => r.session_id === a[0] && r.user_id === a[1]).length;
      return { n: n };
    }
    if (sql.includes('SELECT n FROM ai_usage')) {
      const n = s.usage[a[0] + '|' + a[1] + '|' + a[2]];
      return n != null ? { n: n } : null;
    }
    if (sql.includes('FROM users')) return s.users[a[0]] || null;
    if (sql.includes('FROM app_config')) return null;
    if (sql.includes('FROM ai_cache')) {
      const b = s.cache[a[0]];
      return b != null ? { body: b } : null;
    }
    if (sql.includes('FROM practice_anon')) return null;
    return null;
  }
  function all(st) {
    const sql = st.sql, a = st.args;
    if (sql.includes('FROM feature_flags')) return { results: s.flags };
    if (sql.includes('FROM reading_overrides') || sql.includes('FROM reading_suggestions')) return { results: [] };
    if (sql.includes('FROM practice_attempts WHERE session_id = ? AND user_id = ?')) {
      const rows = Object.values(s.attempts).filter(r => r.session_id === a[0] && r.user_id === a[1]);
      rows.sort((x, y) => (x.created_at - y.created_at) || (x.attempt_no - y.attempt_no));
      return { results: rows.map(r => Object.assign({}, r)) };
    }
    return { results: [] };
  }
  function run(st) {
    const sql = st.sql, a = st.args;
    if (sql === 'DELETE FROM practice_inflight WHERE user_id = ? AND expires_at <= ?') {
      const before = s.inflight.length;
      s.inflight = s.inflight.filter(r => !(r.user_id === a[0] && r.expires_at <= a[1]));
      return { meta: { changes: before - s.inflight.length } };
    }
    if (sql.includes('INSERT INTO practice_inflight')) {
      const [uid, slot, token, exp, now] = a;
      const cur = s.inflight.find(r => r.user_id === uid && r.slot === slot);
      if (cur && cur.expires_at > now) return { meta: { changes: 0 } };
      if (cur) { cur.token = token; cur.expires_at = exp; } else { s.inflight.push({ user_id: uid, slot, token, expires_at: exp }); }
      return { meta: { changes: 1 } };
    }
    if (sql === 'DELETE FROM practice_inflight WHERE user_id = ? AND slot = ? AND token = ?') {
      const before = s.inflight.length;
      s.inflight = s.inflight.filter(r => !(r.user_id === a[0] && r.slot === a[1] && r.token === a[2]));
      return { meta: { changes: before - s.inflight.length } };
    }
    if (sql.includes('INSERT INTO practice_sessions (id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason)')) {
      const [id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason] = a;
      if (s.sessions[id]) return { meta: { changes: 0 } };
      s.sessions[id] = { id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason };
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO practice_sessions (id, user_id, active_sentence_id, stage, resume_stage, started_at, updated_at)')) {
      const [id, user_id, active_sentence_id, stage, resume_stage, started_at, updated_at] = a;
      const cur = s.sessions[id];
      if (cur && cur.user_id !== user_id) return { meta: { changes: 0 } };
      if (cur) {
        cur.active_sentence_id = active_sentence_id; cur.stage = 'ready'; cur.resume_stage = 'await_speak';
        cur.ended_reason = ''; cur.updated_at = updated_at;
      } else {
        s.sessions[id] = { id, user_id, active_sentence_id, sentence_queue: '[]', stage, resume_stage, scores: '{}', context_stack: '[]', started_at, updated_at, ended_reason: '' };
      }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('UPDATE practice_sessions SET stage = ?')) {
      const [stage, resume_stage, active_sentence_id, sentence_queue, context_stack, ended_reason, updated_at, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      Object.assign(r, { stage, resume_stage, active_sentence_id, sentence_queue, context_stack, ended_reason, updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE practice_sessions SET started_at = ?, ended_reason = ''")) {
      const [started_at, updated_at, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      Object.assign(r, { started_at, ended_reason: '', updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql === 'UPDATE practice_sessions SET scores = ?, updated_at = ? WHERE id = ? AND user_id = ?') {
      const [scores, updated_at, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      Object.assign(r, { scores, updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('UPDATE practice_sessions SET active_sentence_id = ?, stage = \'reported\'')) {
      const [active_sentence_id, scores, updated_at, exp, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      r.active_sentence_id = active_sentence_id; r.stage = 'reported'; r.resume_stage = '';
      r.scores = scores; r.updated_at = updated_at;
      if (exp === 1 && r.ended_reason === '') r.ended_reason = 'timeout';
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO practice_attempts')) {
      const cols = sql.slice(sql.indexOf('(') + 1, sql.indexOf(')')).split(',').map(x => x.trim());
      const row = {};
      cols.forEach((c, i) => { row[c] = a[i]; });
      if (s.attempts[row.attempt_id]) return { meta: { changes: 0 } };
      s.attempts[row.attempt_id] = row;
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO ai_usage')) {
      const [uid, day, kind, n] = a;
      const k = uid + '|' + day + '|' + kind;
      s.usage[k] = (s.usage[k] || 0) + n;
      return { meta: { changes: 1 } };
    }
    if (sql.includes('UPDATE ai_usage')) {
      const [sub, , uid, day, kind] = a;
      const k = uid + '|' + day + '|' + kind;
      if (sql.includes('CASE WHEN n -')) s.usage[k] = Math.max(0, (s.usage[k] || 0) - sub);
      return { meta: { changes: 1 } };
    }
    if (sql.includes('INSERT INTO practice_anon')) return { meta: { changes: 1 } };
    throw new Error('unexpected run: ' + sql);
  }
  const db = {
    prepare(sql) {
      const st = { sql: norm(sql), args: [] };
      const exec = { bind(...args) { st.args = args; return exec; }, all: async () => all(st), first: async () => first(st), run: async () => run(st) };
      return exec;
    }
  };
  return { DB: db, AUTH_SECRET: 'test-secret', DASHSCOPE_API_KEY: 'test-key', PRACTICE_ANON_DAILY: '3' };
}

function makeDeps(store) {
  const u = store.usage;
  const lim = (e, kind, tier) => {
    const paid = tier === 'paid';
    if (kind === 'practice_sent') return paid ? 300 : 30;
    if (kind === 'practice_sec') return paid ? 18000 : 300;
    if (kind === 'practice_call') return paid ? 300 : 60;
    return 0;
  };
  return {
    json: (b, st) => new Response(JSON.stringify(b), { status: st || 200, headers: { 'Content-Type': 'application/json' } }),
    withCors: async (r) => r,
    rateLimited: (msg, ra, ex) => new Response(JSON.stringify(Object.assign({ ok: false, error: msg }, ex || {})), { status: 429, headers: { 'Retry-After': String(ra || 3600) } }),
    aiClientIp: () => '1.2.3.4',
    loadUser: async (e, uid) => (store.users || {})[uid] || null,
    dayInShanghai: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10),
    aiLimit: lim,
    aiUsed: async (e, uid, day, kind) => u[uid + '|' + day + '|' + kind] || 0,
    aiReserve: async (e, uid, day, kind, limit, tier, n) => {
      const k = uid + '|' + day + '|' + kind;
      const cur = u[k] || 0;
      if (cur + n > limit) return { ok: false, reason: 'limit' };
      u[k] = cur + n;
      return { ok: true };
    },
    aiRelease: async (e, uid, day, kind, n) => { const k = uid + '|' + day + '|' + kind; u[k] = Math.max(0, (u[k] || 0) - n); },
    aiSettle: async () => {},
    aiBump: async (e, uid, day, kind, o) => { const k = uid + '|' + day + '|' + kind; u[k] = (u[k] || 0) + ((o && o.n) || 1); },
    aiAfterSpend: async () => {},
    aiCostMicro: (e, pt, ct) => (pt || 0) + (ct || 0),
    aiBudgetOpen: async () => true,
    loadFlags: async () => ({ 'practice.enabled': '1' }),
    flagOn: (v) => ['1', 'true', 'on', 'yes'].includes(String(v).trim().toLowerCase()),
    sha256Hex: async (t) => createHash('sha256').update(String(t)).digest('hex'),
    modelFor: async () => ({ model: 'm1', fallback: '' }),
    defaultModel: 'm1',
    loadActiveOverrides: async () => null,
    aiChat: async () => ({ ok: true, reply: JSON.stringify({ ja: '今日は晴れです。', kana: 'きょうははれです。', zh: '今天晴。' }), pt: 9, ct: 6, model: 'm1' }),
    translateCore: async (e, cfg, o) => ({ ok: true, out: (o.texts || []).map(() => '译文'), pt: 1, ct: 1, model: 'm1' })
  };
}

function req(path, opt) {
  const o = opt || {};
  const headers = Object.assign({ 'CF-Connecting-IP': '1.2.3.4', 'User-Agent': 'node-test' }, o.headers || {});
  if (o.body) headers['Content-Type'] = 'application/json';
  return new Request('https://api.test' + path, { method: o.method || 'GET', headers, body: o.body ? JSON.stringify(o.body) : undefined });
}

async function call(fn, env, deps, body, uid) {
  const r = await fn(env, body, {}, req('/practice/x', { method: 'POST' }), uid === undefined ? 'u1' : uid, deps);
  return { status: r.status, j: await r.json() };
}

import PRESET from './src/preset_60.json' with { type: 'json' };
const P0 = PRESET.items[0];
const SENT = {
  id: P0.id, level: P0.level, topic: P0.topic,
  ja: P0.ja, kana: P0.kana, zh: P0.zh, terms: P0.terms || {}
};
const SID = P0.id;

test('状态机：合法 / 非法转换与超时常量', () => {
  assert.deepEqual(STAGE_TIMEOUTS, { planning: 8000, generating: 6000, scoring: 4000, grading: 4000 });
  assert.equal(stageTimeout('planning'), 8000);
  assert.equal(stageTimeout('ready'), 0);
  assert.equal(SESSION_MS, 180000);
  assert.equal(SLOT_TTL_MS, 30000);
  assert.equal(canTransition('idle', 'planning'), true);
  assert.equal(canTransition('planning', 'generating'), true);
  assert.equal(canTransition('generating', 'ready'), true);
  assert.equal(canTransition('ready', 'scoring'), true);
  assert.equal(canTransition('scoring', 'await_writing'), true);
  assert.equal(canTransition('await_writing', 'grading'), true);
  assert.equal(canTransition('grading', 'reported'), true);
  assert.equal(canTransition('reported', 'asking'), true);
  assert.equal(canTransition('asking', 'reported'), true);
  assert.equal(canTransition('await_writing', 'abandoned'), true);
  assert.equal(canTransition('reported', 'scoring'), false);
  assert.equal(canTransition('idle', 'reported'), false);
  assert.equal(canTransition('nope', 'idle'), false);
});

test('会话快照：新建 / 更新 / 未提交输入不落库', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', resume_stage: 'await_speak', active_sentence_id: SID, sentence_queue: [SID] });
  assert.equal(c.status, 200);
  assert.equal(c.j.created, true);
  assert.match(c.j.session_id, /^ps_/);
  const sid = c.j.session_id;
  const up = await call(handlePracticeSessionSave, env, deps, {
    session_id: sid, stage: 'await_writing', resume_stage: 'await_writing',
    input_text: '未提交的默写', draft: '草稿', typed: 'typed', sentence_queue: [SID, 'pn5-02']
  });
  assert.equal(up.j.saved, true);
  const row = s.sessions[sid];
  assert.equal(row.stage, 'await_writing');
  assert.equal(row.resume_stage, 'await_writing');
  assert.equal(row.sentence_queue, '["pn5-01","pn5-02"]');
  assert.equal(JSON.stringify(row).includes('未提交的默写'), false);
  assert.equal(JSON.stringify(row).includes('草稿'), false);
  assert.equal(Object.values(s.attempts).length, 0);
  const bad = await call(handlePracticeSessionSave, env, deps, { session_id: sid, stage: 'hacked' });
  assert.equal(bad.status, 400);
  assert.equal(sanitizeSession({ stage: 'ready', input_text: 'x' }).fields.input_text, undefined);
  const anon = await call(handlePracticeSessionSave, env, deps, { stage: 'ready' }, '');
  assert.equal(anon.status, 401);
});

test('GET 活跃会话：恢复阶段 / 当前句 / attempts 时间线；句 id 不在预置时回落 attempt 快照', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', resume_stage: 'await_speak', active_sentence_id: SID, sentence_queue: [SID] });
  const sid = c.j.session_id;
  const a1 = await call(handlePracticeAttempt, env, deps, {
    session_id: sid, sentence_id: SID, attempt_no: 1, sentence: SENT,
    write: { input_text: '今日はいい天気ですね', duration_ms: 1200 }
  });
  assert.equal(a1.j.ok, true);
  assert.equal(a1.j.saved, true);
  assert.equal(a1.j.replay, false);
  assert.equal(a1.j.attempt.input_text, '今日はいい天気ですね');
  const res = await handlePracticeSessionGet(env, req('/practice/session?active=1'), new URL('https://api.test/practice/session?active=1'), {}, 'u1', deps);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.session.id, sid);
  assert.equal(j.session.stage, 'reported');
  assert.equal(j.session.scores.count, 1);
  assert.equal(j.attempts.length, 1);
  assert.equal(j.attempts[0].attempt_no, 1);
  assert.equal(j.sentence.id, SID);
  assert.equal(j.sentence.ja, SENT.ja);
  /* 句 id 是缓存句但缓存里已经没有：用 attempt 的句子快照还原 */
  const c2 = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', resume_stage: 'await_speak', active_sentence_id: '' });
  s.sessions[sid].ended_reason = 'user';
  s.sessions[c2.j.session_id].active_sentence_id = 'gen:0123456789ab';
  await call(handlePracticeAttempt, env, deps, {
    session_id: c2.j.session_id, sentence_id: 'gen:0123456789ab', attempt_no: 1,
    sentence: { id: 'gen:0123456789ab', level: 'N3', topic: '日常', ja: '生成句です。', kana: 'せいせいぶんです。', zh: '生成句。' },
    write: { input_text: '生成句です' }
  });
  const r2 = await handlePracticeSessionGet(env, req('/practice/session?active=1'), new URL('https://api.test/practice/session?active=1'), {}, 'u1', deps);
  const j2 = await r2.json();
  assert.equal(j2.session.id, c2.j.session_id);
  assert.equal(j2.sentence.id, 'gen:0123456789ab');
  assert.equal(j2.sentence.ja, '生成句です。');
  /* 没登录：空结果，不报错 */
  const r3 = await handlePracticeSessionGet(env, req('/practice/session?active=1'), new URL('https://api.test/practice/session?active=1'), {}, '', deps);
  const j3 = await r3.json();
  assert.equal(j3.ok, true);
  assert.equal(j3.session, null);
});

test('attempt 幂等：同 attempt_no 重放只 1 行；换 attempt_no 2 行', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', active_sentence_id: SID });
  const sid = c.j.session_id;
  const body = { session_id: sid, sentence_id: SID, attempt_no: 1, sentence: SENT, write: { input_text: '第一遍' } };
  const r1 = await call(handlePracticeAttempt, env, deps, body);
  assert.equal(r1.j.saved, true);
  assert.equal(r1.j.replay, false);
  const r2 = await call(handlePracticeAttempt, env, deps, Object.assign({}, body, { write: { input_text: '改过的' } }));
  assert.equal(r2.status, 200);
  assert.equal(r2.j.replay, true);
  assert.equal(r2.j.duplicate, true);
  assert.equal(r2.j.attempt.attempt_id, r1.j.attempt.attempt_id);
  assert.equal(r2.j.attempt.input_text, '第一遍');
  assert.equal(Object.keys(s.attempts).length, 1);
  const r3 = await call(handlePracticeAttempt, env, deps, Object.assign({}, body, { attempt_no: 2, write: { input_text: '第二遍' } }));
  assert.equal(r3.j.replay, false);
  assert.equal(Object.keys(s.attempts).length, 2);
  assert.notEqual(r3.j.attempt.attempt_id, r1.j.attempt.attempt_id);
  assert.equal(s.sessions[sid].scores.includes('"count":2'), true);
  const aid = await attemptIdFor(deps, 'u1', sid, SID, 1);
  assert.match(aid, /^pa_[0-9a-f]{30}$/);
});

test('attempt：访客不写、会话不存在 404、参数非法 400、flag.agent_off 拦截', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', active_sentence_id: SID });
  const sid = c.j.session_id;
  const base = { session_id: sid, sentence_id: SID, attempt_no: 1, sentence: SENT, write: { input_text: 'x' } };
  const anon = await call(handlePracticeAttempt, env, deps, base, '');
  assert.equal(anon.j.ok, true);
  assert.equal(anon.j.saved, false);
  assert.equal(anon.j.reason, 'anon');
  assert.equal(Object.keys(s.attempts).length, 0);
  const nf = await call(handlePracticeAttempt, env, deps, Object.assign({}, base, { session_id: 'ps_notfound1234' }));
  assert.equal(nf.status, 404);
  assert.equal(nf.j.code, 'session_not_found');
  const bad = await call(handlePracticeAttempt, env, deps, Object.assign({}, base, { attempt_no: 0 }));
  assert.equal(bad.status, 400);
  const bad2 = await call(handlePracticeAttempt, env, deps, Object.assign({}, base, { sentence_id: 'x y' }));
  assert.equal(bad2.status, 400);
  s.flags = [{ key: 'flag.agent_off', value: 'write' }];
  const depsOff = Object.assign({}, deps, { loadFlags: async () => ({ 'practice.enabled': '1', 'flag.agent_off': 'write' }) });
  const off = await call(handlePracticeAttempt, env, depsOff, base);
  assert.equal(off.status, 503);
  assert.equal(off.j.code, 'agent_off');
});

test('180 秒：超时仍保存 attempt、会话标 timeout；下次出句新开一轮', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', active_sentence_id: SID, sentence_queue: [SID] });
  const sid = c.j.session_id;
  const old = Date.now() - SESSION_MS - 20000;
  s.sessions[sid].started_at = old;
  const a = await call(handlePracticeAttempt, env, deps, {
    session_id: sid, sentence_id: SID, attempt_no: 1, sentence: SENT, write: { input_text: '超时提交' }
  });
  assert.equal(a.j.ok, true);
  assert.equal(a.j.saved, true);
  assert.equal(a.j.expired, true);
  assert.equal(Object.keys(s.attempts).length, 1);
  assert.equal(s.sessions[sid].ended_reason, 'timeout');
  const r = await handlePracticePlan(env, { level: 'N5', id: SID, session_id: sid }, {}, req('/practice/plan', { method: 'POST', body: { level: 'N5' } }), 'u1', deps);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.resume_stage, 'await_speak');
  assert.notEqual(j.session_id, sid);
  assert.match(j.session_id, /^ps_/);
  assert.ok(Number(j.session_started_at) > old);
  assert.equal(s.sessions[sid].ended_reason, 'timeout');
  assert.equal(s.sessions[j.session_id].started_at, j.session_started_at);
  /* 续练：resume 重置本轮计时并清掉 timeout */
  const rr = await call(handlePracticeSessionSave, env, deps, { action: 'resume', session_id: sid });
  assert.equal(rr.j.resumed, true);
  assert.equal(s.sessions[sid].ended_reason, '');
  assert.ok(s.sessions[sid].started_at > old);
});

test('并发槽：同用户 2 槽，第 3 个排队位次；释放可再占；过期回收', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const now = Date.now();
  const a = await acquireSlot(env, 'u1', deps, now);
  const b = await acquireSlot(env, 'u1', deps, now);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.notEqual(a.slot, b.slot);
  const c = await acquireSlot(env, 'u1', deps, now);
  assert.equal(c.ok, false);
  assert.equal(c.reason, 'concurrency');
  assert.equal(c.position, 1);
  assert.equal(c.retry_after, 2);
  await releaseSlot(env, 'u1', a.slot, a.token);
  const d = await acquireSlot(env, 'u1', deps, now);
  assert.equal(d.ok, true);
  assert.equal(d.slot, a.slot);
  /* 过期槽自动回收（进程崩溃不会锁死） */
  const e = await acquireSlot(env, 'u1', deps, now + SLOT_TTL_MS + 1000);
  assert.equal(e.ok, true);
  /* 别的用户互不影响 */
  const other = await acquireSlot(env, 'u2', deps, now);
  assert.equal(other.ok, true);
});

test('出句并发满：/practice/plan 返回 429 concurrency + 排队位次，不扣额度；释放后恢复', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const now = Date.now();
  const a = await acquireSlot(env, 'u1', deps, now);
  const b = await acquireSlot(env, 'u1', deps, now);
  const r = await handlePracticePlan(env, { level: 'N3', generate: true }, {}, req('/practice/plan', { method: 'POST', body: { level: 'N3' } }), 'u1', deps);
  assert.equal(r.status, 429);
  const j = await r.json();
  assert.equal(j.ok, false);
  assert.equal(j.reason, 'concurrency');
  assert.equal(j.position, 1);
  assert.equal(r.headers.get('Retry-After'), '2');
  const day = deps.dayInShanghai(now);
  assert.equal(s.usage['u1|' + day + '|practice_sent'] || 0, 0);
  await releaseSlot(env, 'u1', a.slot, a.token);
  await releaseSlot(env, 'u1', b.slot, b.token);
  const r2 = await handlePracticePlan(env, { level: 'N3', generate: true }, {}, req('/practice/plan', { method: 'POST', body: { level: 'N3' } }), 'u1', deps);
  const j2 = await r2.json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'generated');
  assert.equal(s.inflight.length, 0); // 出句完成后槽已释放
});

test('评审修正：token 过期 401 login；句不属于会话 400；旧句补交不拉回当前句；每日上限', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const SID2 = PRESET.items[1].id;
  const c = await call(handlePracticeSessionSave, env, deps, { stage: 'ready', active_sentence_id: SID, sentence_queue: [SID, SID2] });
  const sid = c.j.session_id;
  /* 不属于会话的句 id 被拒 */
  const junk = await call(handlePracticeAttempt, env, deps, { session_id: sid, sentence_id: 'zzz-99', attempt_no: 1, write: { input_text: 'x' } });
  assert.equal(junk.status, 400);
  assert.equal(junk.j.code, 'sentence_not_in_session');
  /* 带失效 Authorization 但没有 uid → 401 login（前端保留待补交，不当访客丢） */
  const r401 = await handlePracticeAttempt(env, { session_id: sid, sentence_id: SID, attempt_no: 1, write: { input_text: 'x' } }, {},
    req('/practice/attempt', { method: 'POST', body: {}, headers: { Authorization: 'Bearer expired.token.sig' } }), '', deps);
  assert.equal(r401.status, 401);
  assert.equal((await r401.json()).code, 'login');
  /* 队列里的旧句（非当前 active）可以补交，但不改 active_sentence_id / stage */
  const old = await call(handlePracticeAttempt, env, deps, {
    session_id: sid, sentence_id: SID2, attempt_no: 1,
    sentence: { id: SID2, level: 'N5', topic: '日常', ja: '旧句です。', kana: 'きゅうくです。', zh: '旧句。' }, write: { input_text: '旧句' }
  });
  assert.equal(old.j.ok, true);
  assert.equal(old.j.session.active_sentence_id, SID);
  assert.equal(old.j.session.stage, 'ready');
  assert.equal(s.sessions[sid].active_sentence_id, SID);
  assert.equal(s.sessions[sid].stage, 'ready');
  assert.ok(s.sessions[sid].scores.includes('"count":1'));
  /* 当前句提交仍推进阶段 */
  const cur = await call(handlePracticeAttempt, env, deps, { session_id: sid, sentence_id: SID, attempt_no: 1, sentence: SENT, write: { input_text: 'x' } });
  assert.equal(cur.j.session.active_sentence_id, SID);
  assert.equal(cur.j.session.stage, 'reported');
  assert.equal(s.sessions[sid].stage, 'reported');
  /* 每日上限：到顶后新写 429，但同一 attempt 重放仍返回原行 */
  env.PRACTICE_ATTEMPT_DAILY = '2';
  const capped = await call(handlePracticeAttempt, env, deps, { session_id: sid, sentence_id: SID, attempt_no: 2, sentence: SENT, write: { input_text: 'y' } });
  assert.equal(capped.status, 429);
  assert.equal(capped.j.code, 'attempt_daily');
  const replay = await call(handlePracticeAttempt, env, deps, { session_id: sid, sentence_id: SID2, attempt_no: 1, write: { input_text: 'z' } });
  assert.equal(replay.j.ok, true);
  assert.equal(replay.j.replay, true);
});

test('读 Agent 也占并发槽：占满 2 槽时 /practice/read 429 concurrency，释放后放行', async () => {
  const s = {};
  const env = makeEnv(s);
  const deps = makeDeps(s);
  const now = Date.now();
  const a = await acquireSlot(env, 'u1', deps, now);
  const b = await acquireSlot(env, 'u1', deps, now);
  const body = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }], stream: false };
  const r = await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST', body: body }), 'u1', deps);
  assert.equal(r.status, 429);
  const j = await r.json();
  assert.equal(j.reason, 'concurrency');
  assert.equal(j.position, 1);
  await releaseSlot(env, 'u1', a.slot, a.token);
  await releaseSlot(env, 'u1', b.slot, b.token);
  const r2 = await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST', body: body }), 'u1', deps);
  const j2 = await r2.json();
  assert.equal(r2.status, 200);
  assert.equal(j2.ok, true);
  assert.equal(s.inflight.length, 0);
});

test('路由挂载：/practice/session 与 /practice/attempt 未登录不放行写', async () => {
  const s = {};
  const env = makeEnv(s);
  const g = await worker.fetch(req('/practice/session?active=1'), env, {});
  const gj = await g.json();
  assert.equal(g.status, 200);
  assert.equal(gj.ok, true);
  assert.equal(gj.session, null);
  const p = await worker.fetch(req('/practice/session', { method: 'POST', body: { stage: 'ready' } }), env, {});
  assert.equal(p.status, 401);
  const a = await worker.fetch(req('/practice/attempt', { method: 'POST', body: { session_id: 'ps_abcdefgh', sentence_id: SID, attempt_no: 1 } }), env, {});
  const aj = await a.json();
  assert.equal(a.status, 200);
  assert.equal(aj.saved, false);
  assert.equal(aj.reason, 'anon');
});
