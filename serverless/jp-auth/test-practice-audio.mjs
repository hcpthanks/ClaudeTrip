'use strict';

/* P3 跟读录音（上传 / 打分 / 7 天保留 / 删除 / 清理 / 对账 / 签名 / 410）自测：node --test test-practice-audio.mjs（不联网） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import PRESET from './src/preset_60.json' with { type: 'json' };
import worker from './src/index.js';
import {
  handlePracticeAudio, handlePracticeAudioDel, cleanupPracticeAudio, reconcilePracticeR2, practiceAudioState,
  AUDIO_TTL_MS, AUDIO_MAX_BYTES
} from './src/practice_audio.js';
import { handlePracticeSessionSave, handlePracticeSessionGet } from './src/practice_session.js';
import { signedPracticeAudioPath, signedMediaPath, mediaAccessOk } from './src/ingest_ext.js';

const P0 = PRESET.items[0];
const SID = P0.id;

function norm(sql) { return String(sql).replace(/\s+/g, ' ').trim(); }

function makeEnv(store) {
  const s = store;
  s.sessions = s.sessions || {};
  s.attempts = s.attempts || {};
  s.usage = s.usage || {};
  s.flags = s.flags || [];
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
    if (sql.includes('SELECT sentence_json FROM practice_attempts WHERE session_id = ? AND sentence_id = ?')) {
      const r = Object.values(s.attempts).filter(x => x.session_id === a[0] && x.sentence_id === a[1] && x.user_id === a[2] && x.sentence_json && x.sentence_json !== '{}')
        .sort((x, y) => y.created_at - x.created_at)[0];
      return r ? { sentence_json: r.sentence_json } : null;
    }
    if (sql.includes('SELECT attempt_id, user_id, audio_gone, audio_expire_at FROM practice_attempts WHERE audio_key = ?')) {
      const r = Object.values(s.attempts).find(x => x.audio_key === a[0]);
      return r ? { attempt_id: r.attempt_id, user_id: r.user_id, audio_gone: r.audio_gone, audio_expire_at: r.audio_expire_at } : null;
    }
    if (sql.includes('SELECT COUNT(*) AS n FROM practice_attempts WHERE user_id = ? AND created_at >=')) {
      return { n: Object.values(s.attempts).filter(r => r.user_id === a[0] && r.created_at >= a[1]).length };
    }
    if (sql.includes('SELECT COUNT(*) AS n FROM practice_attempts')) {
      return { n: Object.values(s.attempts).filter(r => r.session_id === a[0] && r.user_id === a[1]).length };
    }
    if (sql.includes('SELECT n FROM ai_usage')) return null;
    if (sql.includes('FROM users')) return s.users[a[0]] || null;
    if (sql.includes('FROM app_config')) return null;
    if (sql.includes('FROM ai_cache')) return null;
    return null;
  }
  function all(st) {
    const sql = st.sql, a = st.args;
    if (sql.includes('FROM practice_attempts WHERE session_id = ? AND user_id = ? ORDER BY')) {
      const rows = Object.values(s.attempts).filter(r => r.session_id === a[0] && r.user_id === a[1]);
      rows.sort((x, y) => (x.created_at - y.created_at) || (x.attempt_no - y.attempt_no));
      return { results: rows.map(r => Object.assign({}, r)) };
    }
    if (sql.includes("FROM practice_attempts WHERE audio_key != '' AND audio_gone = 0 AND audio_expire_at > 0")) {
      const rows = Object.values(s.attempts).filter(r => r.audio_key && !r.audio_gone && r.audio_expire_at > 0 && r.audio_expire_at <= a[0]);
      return { results: rows.slice(0, a[1]).map(r => Object.assign({}, r)) };
    }
    if (sql.includes("FROM practice_attempts WHERE attempt_id = ? AND user_id = ? AND audio_key != ''")) {
      const r = s.attempts[a[0]];
      return { results: r && r.user_id === a[1] && r.audio_key ? [Object.assign({}, r)] : [] };
    }
    if (sql.includes("FROM practice_attempts WHERE session_id = ? AND user_id = ? AND audio_key != ''")) {
      return { results: Object.values(s.attempts).filter(r => r.session_id === a[0] && r.user_id === a[1] && r.audio_key && !r.audio_gone).map(r => Object.assign({}, r)) };
    }
    if (sql.includes("FROM practice_attempts WHERE user_id = ? AND audio_key != ''")) {
      return { results: Object.values(s.attempts).filter(r => r.user_id === a[0] && r.audio_key && !r.audio_gone).map(r => Object.assign({}, r)) };
    }
    if (sql.includes("FROM practice_attempts WHERE audio_key != ''")) {
      if (s.failReconcile) throw new Error('d1 down');
      return { results: Object.values(s.attempts).filter(r => r.audio_key).map(r => Object.assign({}, r)) };
    }
    return { results: [] };
  }
  function run(st) {
    const sql = st.sql, a = st.args;
    if (sql.includes('INSERT INTO practice_sessions (id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason)')) {
      const [id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason] = a;
      if (s.sessions[id]) return { meta: { changes: 0 } };
      s.sessions[id] = { id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason };
      return { meta: { changes: 1 } };
    }
    if (sql.includes('UPDATE practice_sessions SET stage = ?')) {
      const [stage, resume_stage, active_sentence_id, sentence_queue, context_stack, ended_reason, updated_at, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      Object.assign(r, { stage, resume_stage, active_sentence_id, sentence_queue, context_stack, ended_reason, updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE practice_sessions SET active_sentence_id = ?, stage = 'reported'")) {
      const [active_sentence_id, scores, updated_at, exp, id, user_id] = a;
      const r = s.sessions[id];
      if (!r || r.user_id !== user_id) return { meta: { changes: 0 } };
      Object.assign(r, { active_sentence_id, stage: 'reported', resume_stage: '', scores, updated_at });
      if (exp === 1 && r.ended_reason === '') r.ended_reason = 'timeout';
      return { meta: { changes: 1 } };
    }
    if (sql === 'UPDATE practice_sessions SET scores = ?, updated_at = ? WHERE id = ? AND user_id = ?') {
      const r = s.sessions[a[2]];
      if (!r || r.user_id !== a[3]) return { meta: { changes: 0 } };
      Object.assign(r, { scores: a[0], updated_at: a[1] });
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
    if (sql.startsWith('UPDATE practice_attempts SET audio_gone = 1')) {
      const isUser = sql.includes('AND user_id = ?');
      const id = a[isUser ? 1 : 1], uid = a[2];
      const r = s.attempts[id];
      if (!r || (isUser && r.user_id !== uid)) return { meta: { changes: 0 } };
      r.audio_gone = 1; r.updated_at = a[0];
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith('UPDATE practice_attempts SET transcript = ?')) {
      const [transcript, speak_score, error_items, low_conf, score_version, duration_ms, updated_at, aid, uid] = a;
      const r = s.attempts[aid];
      if (!r || r.user_id !== uid) return { meta: { changes: 0 } };
      Object.assign(r, { transcript, speak_score, error_items, low_conf, score_version, duration_ms, updated_at });
      return { meta: { changes: 1 } };
    }
    if (sql === 'DELETE FROM practice_attempts WHERE attempt_id = ?') {
      const had = !!s.attempts[a[0]];
      delete s.attempts[a[0]];
      return { meta: { changes: had ? 1 : 0 } };
    }
    throw new Error('unexpected run: ' + sql);
  }
  return {
    AUTH_SECRET: 'test-secret', ADMIN_KEY: 'adm', DASHSCOPE_API_KEY: 'test-key', PRACTICE_ANON_DAILY: '3',
    DB: {
      prepare(sql) {
        const st = { sql: norm(sql), args: [] };
        const exec = { bind(...args) { st.args = args; return exec; }, all: async () => all(st), first: async () => first(st), run: async () => run(st) };
        return exec;
      }
    }
  };
}

function makeR2() {
  const objs = {};
  return {
    objs,
    async put(key, body, opt) {
      let n = 0;
      try {
        if (body && typeof body.getReader === 'function') {
          const rd = body.getReader();
          for (;;) {
            const r = await rd.read();
            if (r.done) break;
            n += (r.value && r.value.byteLength) || 0;
          }
        } else if (typeof body === 'string') n = body.length;
        else if (body && typeof body.byteLength === 'number') n = body.byteLength;
        else if (body && typeof body.size === 'number') n = body.size;
      } catch (e) { n = 0; }
      objs[key] = { key, bytes: n, type: (opt && opt.httpMetadata && opt.httpMetadata.contentType) || '', uploaded: Date.now() };
    },
    async delete(key) { delete objs[key]; },
    async get(key) { return objs[key] ? { body: objs[key].bytes, size: objs[key].bytes, httpMetadata: { contentType: objs[key].type }, range: null } : null; },
    async head(key) { return objs[key] ? { size: objs[key].bytes } : null; },
    async list(opt) {
      const prefix = (opt && opt.prefix) || '';
      return {
        objects: Object.keys(objs).filter(k => k.indexOf(prefix) === 0).sort().map(k => ({ key: k, uploaded: objs[k].uploaded || 0 })),
        truncated: !!objs.__truncated
      };
    }
  };
}

function makeDeps(store, env) {
  const u = store.usage;
  store.calls = store.calls || { asr: 0 };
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
    rateLimited: (msg, ra, ex) => new Response(JSON.stringify(Object.assign({ ok: false, error: msg }, ex || {})), { status: 429 }),
    aiClientIp: () => '1.2.3.4',
    loadUser: async (e, uid) => (store.users || {})[uid] || null,
    dayInShanghai: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10),
    aiLimit: lim,
    aiUsed: async (e, uid, day, kind) => u[uid + '|' + day + '|' + kind] || 0,
    aiReserve: async (e, uid, day, kind, limit, tier, n) => {
      if (kind === 'practice_sec') {
        store.secReserved = (store.secReserved || 0) + n;
        if (store.secDeny) return { ok: false, reason: 'limit' };
      }
      return { ok: true };
    },
    aiRelease: async (e, uid, day, kind, n) => {
      if (kind === 'practice_sec') store.secReleased = (store.secReleased || 0) + n;
    },
    aiSettle: async () => {},
    aiBump: async (e, uid, day, kind, o) => {
      const k = uid + '|' + day + '|' + kind;
      u[k] = (u[k] || 0) + ((o && o.n) || 1);
      store.cost = (store.cost || 0) + ((o && o.cost) || 0);
    },
    aiAfterSpend: async () => {},
    aiCostMicro: (e, pt, ct) => (pt || 0) + (ct || 0),
    aiBudgetOpen: async () => true,
    loadFlags: async () => ({ 'practice.enabled': '1' }),
    flagOn: (v) => ['1', 'true', 'on', 'yes'].includes(String(v).trim().toLowerCase()),
    sha256Hex: async (t) => createHash('sha256').update(String(t)).digest('hex'),
    modelFor: async () => ({ model: 'm1', fallback: '' }),
    defaultModel: 'm1',
    loadActiveOverrides: async () => null,
    aiCacheGet: async () => null,
    aiCachePut: async () => {},
    asrSync: async (e, audioUrl, key) => {
      store.calls.asr += 1;
      store.lastAsrUrl = audioUrl;
      if (store.asr) return store.asr;
      return { text: P0.kana, durationMs: 3200 };
    }
  };
}

function audioReq(qs, opt) {
  const o = opt || {};
  const headers = Object.assign({
    'Content-Type': 'audio/webm', 'Content-Length': String(o.len || 128), Authorization: 'Bearer tok'
  }, o.headers || {});
  return new Request('https://api.test/practice/audio?' + qs, { method: 'POST', headers, body: o.body !== undefined ? o.body : new Uint8Array(128) });
}

async function callAudio(fn, env, deps, request, uid) {
  const url = new URL(request.url);
  const r = await fn(env, request, url, {}, uid === undefined ? 'u1' : uid, deps);
  return { status: r.status, j: await r.json() };
}

async function newSession(env, deps, queue) {
  const deps2 = Object.assign({}, deps, {
    json: deps.json, withCors: deps.withCors, rateLimited: deps.rateLimited
  });
  const r = await handlePracticeSessionSave(env, { stage: 'ready', resume_stage: 'await_speak', active_sentence_id: SID, sentence_queue: queue || [SID] }, {}, new Request('https://api.test/practice/session', { method: 'POST' }), 'u1', deps2);
  return (await r.json()).session_id;
}

test('访客上传录音 401 login；flag.agent_off=listen 时 503', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const anon = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=ps_abcdefgh&sentence_id=' + SID + '&attempt_no=1&duration_ms=1000'), '');
  assert.equal(anon.status, 401);
  assert.equal(anon.j.code, 'login');
  assert.equal(Object.keys(env.SONG_R2.objs).length, 0);
  const depsOff = Object.assign({}, deps, { loadFlags: async () => ({ 'practice.enabled': '1', 'flag.agent_off': 'listen' }) });
  const off = await callAudio(handlePracticeAudio, env, depsOff, audioReq('session_id=ps_abcdefgh&sentence_id=' + SID + '&attempt_no=1&duration_ms=1000'), 'u1');
  assert.equal(off.status, 503);
  assert.equal(off.j.code, 'agent_off');
});

test('上传 → ASR → 打分 → 写 attempt：键路径 / 7 天到期 / practice_asr 记账 / 短签名播放路径', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  const before = Date.now();
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=3200'));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.equal(r.j.replay, false);
  assert.equal(r.j.score.score, 100);
  assert.equal(r.j.score.low_conf, false);
  assert.equal(r.j.score.score_version, 1);
  assert.equal(r.j.score.transcript, P0.kana);
  assert.equal(r.j.attempt.speak_score, 100);
  assert.equal(r.j.attempt.source, 'speak');
  assert.equal(r.j.attempt.has_audio, true);
  assert.ok(r.j.attempt.audio_expire_at >= before + AUDIO_TTL_MS - 5000);
  assert.ok(r.j.attempt.audio_expire_at <= Date.now() + AUDIO_TTL_MS + 5000);
  const keys = Object.keys(env.SONG_R2.objs);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^practice\/\d{4}\/\d{2}\/\d{2}\/u1\/pa_[0-9a-f]{30}\.webm$/);
  assert.equal(env.SONG_R2.objs[keys[0]].type, 'audio/webm');
  assert.match(r.j.audio_url, /^\/song-audio\/practice\/.*\?e=\d+&u=u1&s=/);
  assert.equal(s.calls.asr, 1);
  /* ASR 取文件用的是通用媒体签名（24h 默认，这里 600 秒） */
  assert.match(s.lastAsrUrl, /^https:\/\/api\.test\/song-audio\/practice\/.*\?e=\d+&s=/);
  const day = deps.dayInShanghai(Date.now());
  assert.equal(s.usage['u1|' + day + '|practice_asr'], 1);
  assert.ok(s.cost > 0);
  assert.equal(s.sessions[sid].stage, 'reported');
  assert.ok(s.sessions[sid].scores.includes('"count":1'));
});

test('ASR 转写差异 → 错误项与低置信度；未识别到声音 502 不写行不留对象', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  s.asr = { text: 'ぜんぜんちがうぶんしょうです', durationMs: 3000 };
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=3000'));
  assert.equal(r.status, 200);
  assert.ok(r.j.score.score <= 60);
  assert.equal(r.j.score.low_conf, true);
  assert.ok(r.j.score.error_items.length >= 1);
  assert.equal(r.j.attempt.low_conf, true);
  s.asr = { text: '', durationMs: 2000 };
  const keyCount = Object.keys(env.SONG_R2.objs).length;
  const r2 = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=2&duration_ms=2000'));
  assert.equal(r2.status, 502);
  assert.equal(r2.j.code, 'asr_failed');
  assert.equal(Object.keys(env.SONG_R2.objs).length, keyCount);
  assert.equal(Object.values(s.attempts).filter(a => a.attempt_no === 2).length, 0);
});

test('重放同 attempt_no：不再上传不再调 ASR，返回原结果 replay:true', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  const qs = 'session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=3200';
  const r1 = await callAudio(handlePracticeAudio, env, deps, audioReq(qs));
  assert.equal(r1.j.replay, false);
  const calls = s.calls.asr;
  const r2 = await callAudio(handlePracticeAudio, env, deps, audioReq(qs));
  assert.equal(r2.status, 200);
  assert.equal(r2.j.replay, true);
  assert.equal(r2.j.attempt.attempt_id, r1.j.attempt.attempt_id);
  assert.equal(s.calls.asr, calls);
  assert.equal(Object.keys(env.SONG_R2.objs).length, 1);
  assert.equal(Object.keys(s.attempts).length, 1);
});

test('上限与格式：>60 秒 400 too_long；>5MB 413 too_big；audio/mpeg 415；ASR 时长超 60 秒删除对象并 400', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  const base = 'session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=';
  const long = await callAudio(handlePracticeAudio, env, deps, audioReq(base + '61000'));
  assert.equal(long.status, 400);
  assert.equal(long.j.code, 'too_long');
  const big = await callAudio(handlePracticeAudio, env, deps, audioReq(base + '1000', { len: AUDIO_MAX_BYTES + 1 }));
  assert.equal(big.status, 413);
  assert.equal(big.j.code, 'too_big');
  const bad = await callAudio(handlePracticeAudio, env, deps, audioReq(base + '1000', { headers: { 'Content-Type': 'audio/mpeg' } }));
  assert.equal(bad.status, 415);
  s.asr = { text: P0.kana, durationMs: 70000 };
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq(base + '1000'));
  assert.equal(r.status, 400);
  assert.equal(r.j.code, 'too_long');
  assert.equal(Object.keys(env.SONG_R2.objs).length, 0);
  assert.equal(Object.keys(s.attempts).length, 0);
});

test('删除接口与 410 状态：audio-del 删对象标 gone；到期也算 gone；GET session 带 / 不带 audio_path', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  const qs = 'session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=3200';
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq(qs));
  const aid = r.j.attempt.attempt_id;
  const key = Object.keys(env.SONG_R2.objs)[0];
  assert.deepEqual(await practiceAudioState(env, key, Date.now()), { ok: true, row: (await practiceAudioState(env, key, Date.now())).row });
  const url = new URL('https://api.test/practice/session?active=1');
  const g1 = await (await handlePracticeSessionGet(env, new Request('https://api.test/practice/session?active=1'), url, {}, 'u1', deps)).json();
  assert.equal(g1.attempts.length, 1);
  assert.match(g1.attempts[0].audio_path, /^\/song-audio\/practice\/.*&u=u1&s=/);
  assert.equal(g1.attempts[0].audio_gone, false);
  /* 删单条 */
  const reqD = new Request('https://api.test/practice/audio-del', { method: 'POST' });
  const dr = await handlePracticeAudioDel(env, { attempt_id: aid }, {}, reqD, 'u1', deps);
  const dj = await dr.json();
  assert.equal(dj.ok, true);
  assert.equal(dj.deleted, 1);
  assert.equal(Object.keys(env.SONG_R2.objs).length, 0);
  assert.equal(s.attempts[aid].audio_gone, 1);
  assert.equal((await practiceAudioState(env, key, Date.now())).gone, true);
  const g2 = await (await handlePracticeSessionGet(env, new Request('https://api.test/practice/session?active=1'), url, {}, 'u1', deps)).json();
  assert.equal(g2.attempts[0].audio_gone, true);
  assert.equal(g2.attempts[0].audio_path, '');
  /* 到期（未跑 cron）也算 gone */
  s.attempts[aid].audio_gone = 0;
  s.attempts[aid].audio_expire_at = Date.now() - 1000;
  assert.equal((await practiceAudioState(env, key, Date.now())).gone, true);
  /* 别人的 attempt 删不动 */
  const other = await handlePracticeAudioDel(env, { attempt_id: aid }, {}, reqD, 'u2', deps);
  const oj = await other.json();
  assert.equal(oj.deleted, 0);
});

test('cron：到期清理删对象置 gone；对账删孤儿、空指针置 gone', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const now = Date.now();
  s.attempts['pa_expired'] = { attempt_id: 'pa_expired', user_id: 'u1', session_id: 'ps_x12345678', sentence_id: SID, audio_key: 'practice/2026/12/01/u1/pa_expired.webm', audio_gone: 0, audio_expire_at: now - 1000, created_at: now - 8 * 86400000 };
  s.attempts['pa_missing'] = { attempt_id: 'pa_missing', user_id: 'u1', session_id: 'ps_x12345678', sentence_id: SID, audio_key: 'practice/2026/12/25/u1/pa_missing.webm', audio_gone: 0, audio_expire_at: now + 86400000, created_at: now - 86400000 };
  env.SONG_R2.objs['practice/2026/12/01/u1/pa_expired.webm'] = { key: 'practice/2026/12/01/u1/pa_expired.webm', bytes: 10, uploaded: now - 8 * 86400000 };
  env.SONG_R2.objs['practice/2026/12/30/u1/pa_orphan.webm'] = { key: 'practice/2026/12/30/u1/pa_orphan.webm', bytes: 10, uploaded: now - 3600000 * 2 };
  env.SONG_R2.objs['practice/2026/12/31/u1/pa_fresh.webm'] = { key: 'practice/2026/12/31/u1/pa_fresh.webm', bytes: 10, uploaded: now - 1000 };
  const c = await cleanupPracticeAudio(env, now, 100);
  assert.equal(c.removed, 1);
  assert.equal(s.attempts['pa_expired'].audio_gone, 1);
  assert.equal(!!env.SONG_R2.objs['practice/2026/12/01/u1/pa_expired.webm'], false);
  const rc = await reconcilePracticeR2(env, now);
  assert.equal(rc.deleted, 1); // 只删超过宽限期的孤儿
  assert.equal(rc.marked, 1); // pa_missing 行在对象不在（旧行）→ 置 gone
  assert.equal(!!env.SONG_R2.objs['practice/2026/12/30/u1/pa_orphan.webm'], false);
  assert.equal(!!env.SONG_R2.objs['practice/2026/12/31/u1/pa_fresh.webm'], true); // 宽限期内的新对象不删
  assert.equal(s.attempts['pa_missing'].audio_gone, 1);
  const rc2 = await reconcilePracticeR2(env, now);
  assert.equal(rc2.deleted, 0);
  assert.equal(rc2.marked, 0);
});

test('评审修正：对账 D1 失败 / list 截断都不动任何对象与行', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const now = Date.now();
  s.attempts['pa_keep'] = { attempt_id: 'pa_keep', user_id: 'u1', session_id: 'ps_x12345678', sentence_id: SID, audio_key: 'practice/2026/12/31/u1/pa_keep.webm', audio_gone: 0, audio_expire_at: now + 86400000, created_at: now - 86400000 };
  const k1 = 'practice/2026/12/31/u1/pa_keep.webm';
  const k2 = 'practice/2026/12/30/u1/pa_orphan2.webm';
  env.SONG_R2.objs[k1] = { key: k1, bytes: 10, uploaded: now - 86400000 };
  env.SONG_R2.objs[k2] = { key: k2, bytes: 10, uploaded: now - 86400000 };
  s.failReconcile = true;
  const r1 = await reconcilePracticeR2(env, now);
  assert.equal(r1.error, 'db');
  assert.equal(r1.deleted, 0);
  assert.equal(!!env.SONG_R2.objs[k1], true);
  assert.equal(!!env.SONG_R2.objs[k2], true);
  assert.equal(s.attempts['pa_keep'].audio_gone, 0);
  s.failReconcile = false;
  env.SONG_R2.objs.__truncated = true;
  const r2 = await reconcilePracticeR2(env, now);
  assert.equal(r2.skipped, 'list_truncated');
  assert.equal(!!env.SONG_R2.objs[k1], true);
  assert.equal(!!env.SONG_R2.objs[k2], true);
  assert.equal(s.attempts['pa_keep'].audio_gone, 0);
});

test('评审修正：时长以 ASR 为准；录音秒数计 practice_sec；额度不足删对象不写行但仍记 ASR 成本', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  s.asr = { text: P0.kana, durationMs: 4000 };
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=1000'));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.attempt.duration_ms, 4000); // 不是客户端伪造的 1000
  assert.equal(s.secReserved, 4);
  const day = deps.dayInShanghai(Date.now());
  assert.equal(s.usage['u1|' + day + '|practice_asr'], 1);
  /* 额度不足：429 quota，删对象、不写行、不扣秒（但 ASR 成本照记） */
  s.secReserve = null;
  s.secDeny = true;
  s.asr = { text: P0.kana, durationMs: 5000 };
  const r2 = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=2&duration_ms=5000'));
  assert.equal(r2.status, 429);
  assert.equal(r2.j.reason, 'quota');
  assert.equal(Object.values(s.attempts).filter(a => a.attempt_no === 2).length, 0);
  const keysAfter = Object.keys(env.SONG_R2.objs).filter(k => k.indexOf('pa_') > 0);
  assert.equal(keysAfter.length, 1); // 只剩第一次的
  assert.equal(s.usage['u1|' + day + '|practice_asr'], 2);
  assert.equal(s.secReleased || 0, 0);
});

test('评审修正：attempt_no 已被其它尝试占用 → 409 不覆盖、不上传', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const deps = makeDeps(s, env);
  const sid = await newSession(env, deps);
  const aid = await (async () => {
    const m = await import('./src/practice_session.js');
    return m.attemptIdFor(deps, 'u1', sid, SID, 1);
  })();
  s.attempts[aid] = { attempt_id: aid, user_id: 'u1', session_id: sid, sentence_id: SID, attempt_no: 1, audio_key: '', input_text: '默写', created_at: Date.now() };
  const r = await callAudio(handlePracticeAudio, env, deps, audioReq('session_id=' + sid + '&sentence_id=' + SID + '&attempt_no=1&duration_ms=1000'));
  assert.equal(r.status, 409);
  assert.equal(r.j.code, 'attempt_exists');
  assert.equal(Object.keys(env.SONG_R2.objs).length, 0);
  assert.equal(s.calls.asr, 0);
  assert.equal(s.attempts[aid].input_text, '默写');
});

test('签名：绑 uid 的短签名通过，换 uid 不通过；通用媒体签名仍可用于 practice/；未签名拒绝', async () => {
  const env = { AUTH_SECRET: 's3cret', ADMIN_KEY: '' };
  const key = 'practice/2026/12/31/u1/pa_' + 'a'.repeat(30) + '.webm';
  const p = await signedPracticeAudioPath('s3cret', key, 'u1', 300);
  const ok = await mediaAccessOk(env, key, new URL('https://api.test' + p), new Request('https://api.test/song-audio/x'));
  assert.equal(ok, true);
  const tampered = p.replace('u=u1', 'u=u2');
  const bad = await mediaAccessOk(env, key, new URL('https://api.test' + tampered), new Request('https://api.test/song-audio/x'));
  assert.equal(bad, false);
  const gen = await signedMediaPath('s3cret', key, 300);
  assert.equal(await mediaAccessOk(env, key, new URL('https://api.test' + gen), new Request('https://api.test/song-audio/x')), true);
  assert.equal(await mediaAccessOk(env, key, new URL('https://api.test/song-audio/' + key), new Request('https://api.test/song-audio/x')), false);
  assert.equal(await mediaAccessOk(env, 'demo/a.mp3', new URL('https://api.test/song-audio/demo/a.mp3'), new Request('https://api.test/x')), true);
});

test('路由挂载：未登录 POST /practice/audio 401（原始音频路由在 request.json 之前）；audio-del 401', async () => {
  const s = {};
  const env = makeEnv(s);
  env.SONG_R2 = makeR2();
  const r = await worker.fetch(audioReq('session_id=ps_abcdefgh&sentence_id=' + SID + '&attempt_no=1&duration_ms=1000', { headers: { Authorization: '' } }), env, {});
  assert.equal(r.status, 401);
  const j = await r.json();
  assert.equal(j.code, 'login');
  const d = await worker.fetch(new Request('https://api.test/practice/audio-del', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attempt_id: 'pa_x' })
  }), env, {});
  assert.equal(d.status, 401);
});
