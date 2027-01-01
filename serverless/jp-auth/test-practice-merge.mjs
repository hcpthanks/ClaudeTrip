'use strict';

/* P4 合并提交（听 + 写 → 报告 / 合并分 / SSE）自测：node --test test-practice-merge.mjs（不联网） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import PRESET from './src/preset_60.json' with { type: 'json' };
import { handlePracticeAttempt } from './src/practice_session.js';

const P0 = PRESET.items[0];
const SENT = { id: P0.id, level: P0.level, topic: P0.topic, ja: P0.ja, kana: P0.kana, zh: P0.zh, terms: P0.terms || {} };
const SID = P0.id;
const SESS = 'ps_test_session_01';

const DDL = `
CREATE TABLE practice_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', active_sentence_id TEXT NOT NULL DEFAULT '',
  sentence_queue TEXT NOT NULL DEFAULT '[]', stage TEXT NOT NULL DEFAULT 'idle', resume_stage TEXT NOT NULL DEFAULT '',
  scores TEXT NOT NULL DEFAULT '{}', context_stack TEXT NOT NULL DEFAULT '[]', started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, ended_reason TEXT NOT NULL DEFAULT '');
CREATE TABLE practice_attempts (attempt_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, session_id TEXT NOT NULL,
  sentence_id TEXT NOT NULL, sentence_json TEXT NOT NULL DEFAULT '{}', attempt_no INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', reading TEXT NOT NULL DEFAULT '',
  translation TEXT NOT NULL DEFAULT '', speak_score INTEGER, write_score INTEGER, combined_score INTEGER,
  transcript TEXT NOT NULL DEFAULT '', input_text TEXT NOT NULL DEFAULT '', error_items TEXT NOT NULL DEFAULT '[]',
  stage TEXT NOT NULL DEFAULT 'reported', duration_ms INTEGER NOT NULL DEFAULT 0, audio_key TEXT NOT NULL DEFAULT '',
  audio_bytes INTEGER NOT NULL DEFAULT 0, audio_expire_at INTEGER NOT NULL DEFAULT 0, audio_gone INTEGER NOT NULL DEFAULT 0,
  score_version INTEGER NOT NULL DEFAULT 0, low_conf INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, UNIQUE(session_id, sentence_id, attempt_no));
`;

function makeEnv(flags) {
  const db = new DatabaseSync(':memory:');
  db.exec(DDL);
  const now = Date.now();
  db.prepare('INSERT INTO practice_sessions (id, user_id, active_sentence_id, sentence_queue, stage, resume_stage, scores, context_stack, started_at, updated_at, ended_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(SESS, 'u1', SID, JSON.stringify([SID]), 'ready', 'await_speak', '{}', '[]', now, now, '');
  return {
    raw: db, flags: flags || { 'practice.enabled': '1' },
    DB: {
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            return {
              first: async () => { const r = st.get(...args); return r ? Object.assign({}, r) : null; },
              all: async () => ({ results: st.all(...args).map((r) => Object.assign({}, r)) }),
              run: async () => { const r = st.run(...args); return { success: true, meta: { changes: Number(r.changes || 0) } }; }
            };
          }
        };
      }
    }
  };
}

function makeDeps(env) {
  return {
    json: (b, st) => new Response(JSON.stringify(b), { status: st || 200, headers: { 'Content-Type': 'application/json' } }),
    withCors: async (r) => r,
    aiClientIp: () => '1.2.3.4',
    loadUser: async () => ({ id: 'u1', trial_ends_at: 0, access_until: 0, practice_until: 0 }),
    dayInShanghai: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10),
    loadFlags: async () => env.flags,
    flagOn: (v) => ['1', 'true', 'on', 'yes'].includes(String(v).trim().toLowerCase()),
    sha256Hex: async (t) => createHash('sha256').update(String(t)).digest('hex')
  };
}

function req(accept) {
  const headers = { 'CF-Connecting-IP': '1.2.3.4', 'User-Agent': 'node-test', 'Content-Type': 'application/json' };
  if (accept) headers.Accept = accept;
  return new Request('https://api.test/practice/attempt', { method: 'POST', headers });
}

async function call(env, deps, body, accept) {
  const r = await handlePracticeAttempt(env, body, {}, req(accept), 'u1', deps);
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch (e) { j = null; }
  return { status: r.status, j: j, text: text, ctype: r.headers.get('Content-Type') || '' };
}

function seedSpeak(env, score) {
  const now = Date.now();
  env.raw.prepare('INSERT INTO practice_attempts (attempt_id, user_id, session_id, sentence_id, sentence_json, attempt_no, source, text, reading, translation, speak_score, error_items, stage, duration_ms, transcript, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('pa_speak_row_0001', 'u1', SESS, SID, JSON.stringify(SENT), 50, 'speak', SENT.ja, SENT.kana, SENT.zh, score,
      JSON.stringify([{ type: 'particle', expected: 'は', actual: 'が', hint: '助词不对' }]), 'reported', 2400, '今日がいい天気ですね', now - 1000, now - 1000);
}

test('合并提交：听 attempt 自动合并 + 写批改 → report / combined_score / error_items 带 source:write', async () => {
  const env = makeEnv();
  const deps = makeDeps(env);
  seedSpeak(env, 80);
  const r = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 2, sentence: SENT,
    write: { input_text: SENT.ja, duration_ms: 1500, mode: 'text', strict_errors: 0 }
  });
  assert.equal(r.status, 200);
  assert.equal(r.j.ok, true);
  assert.equal(r.j.report.speak_score, 80);
  assert.equal(r.j.report.write_score, 100);
  assert.equal(r.j.report.combined_score, 90);
  assert.equal(r.j.report.speak.attempt_id, 'pa_speak_row_0001');
  assert.equal(r.j.attempt.write_score, 100);
  assert.equal(r.j.attempt.combined_score, 90);
  const row = env.raw.prepare('SELECT combined_score, write_score, input_text FROM practice_attempts WHERE attempt_id = ?').get(r.j.attempt.attempt_id);
  assert.equal(row.combined_score, 90);
  assert.equal(row.write_score, 100);

  // 写错：错误项带 source:write、定位可用；合并分 = (80 + write)/2
  const r2 = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 3, sentence: SENT,
    write: { input_text: SENT.ja.replace(/。$/, '') + 'か。', duration_ms: 1200, mode: 'text' }
  });
  assert.equal(r2.j.report.write_score < 100, true);
  assert.ok(r2.j.report.errors.length >= 1);
  assert.ok(r2.j.report.errors.every((e) => e.source === 'write'));
  assert.equal(r2.j.report.combined_score, Math.round((80 + r2.j.report.write_score) / 2));
});

test('合并提交：指定 speak_attempt_id；没有听 attempt 时 combined = write_score；重放返回同一行', async () => {
  const env = makeEnv();
  const deps = makeDeps(env);
  const noSpeak = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 1, sentence: SENT,
    write: { input_text: SENT.ja, duration_ms: 900 }
  });
  assert.equal(noSpeak.j.report.speak_score, null);
  assert.equal(noSpeak.j.report.combined_score, 100);
  assert.equal(noSpeak.j.attempt.combined_score, 100);

  seedSpeak(env, 70);
  const withSpeak = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 2, sentence: SENT,
    speak_attempt_id: 'pa_speak_row_0001', write: { input_text: SENT.ja, duration_ms: 900 }
  });
  assert.equal(withSpeak.j.report.combined_score, 85);

  const replay = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 2, sentence: SENT,
    write: { input_text: '改过' }
  });
  assert.equal(replay.j.replay, true);
  assert.equal(replay.j.attempt.input_text, SENT.ja);
  assert.equal(replay.j.report.combined_score, 85);
  assert.equal(env.raw.prepare('SELECT COUNT(*) AS n FROM practice_attempts').get().n, 3);
});

test('合并提交：Accept: text/event-stream → 先 event: score 再 event: report', async () => {
  const env = makeEnv();
  const deps = makeDeps(env);
  seedSpeak(env, 88);
  const r = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 2, sentence: SENT,
    write: { input_text: SENT.ja, duration_ms: 800 }
  }, 'text/event-stream');
  assert.equal(r.status, 200);
  assert.match(r.ctype, /text\/event-stream/);
  const iScore = r.text.indexOf('event: score');
  const iReport = r.text.indexOf('event: report');
  assert.ok(iScore >= 0 && iReport > iScore);
  const first = JSON.parse(r.text.slice(iScore + 'event: score\ndata: '.length, r.text.indexOf('\n\n', iScore)) + '');
  assert.equal(first.speak_score, 88);
  assert.equal(first.write_score, 100);
  assert.equal(first.combined_score, 94);
});

test('参考句以服务端为准：客户端自造原文不能刷 100 分', async () => {
  const env = makeEnv();
  const deps = makeDeps(env);
  const r = await call(env, deps, {
    session_id: SESS, sentence_id: SID, attempt_no: 1,
    sentence: { id: SID, ja: '我造的一句。', kana: '', zh: '' },
    write: { input_text: '我造的一句。' }
  });
  assert.equal(r.j.report.write_score < 100, true);
  assert.equal(r.j.attempt.text, SENT.ja);
});

test('flag.agent_off 含 write → 503 agent_off，不写行', async () => {
  const env = makeEnv({ 'practice.enabled': '1', 'flag.agent_off': 'write' });
  const deps = makeDeps(env);
  const r = await call(env, deps, { session_id: SESS, sentence_id: SID, attempt_no: 1, sentence: SENT, write: { input_text: SENT.ja } });
  assert.equal(r.status, 503);
  assert.equal(r.j.code, 'agent_off');
  assert.equal(env.raw.prepare('SELECT COUNT(*) AS n FROM practice_attempts').get().n, 0);
});
