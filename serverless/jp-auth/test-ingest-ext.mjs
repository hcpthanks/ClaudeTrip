import test from 'node:test';
import assert from 'node:assert/strict';
import {
  signedMediaPath, verifyMediaQuery, mediaAccessOk, cleanSha, retryBlocked,
  concurrencyState, buildCostAlerts, INGEST_MAX_RETRY, isPrivateMediaKey
} from './src/ingest_ext.js';
import { r2Presign } from './src/r2_sign.js';

const SECRET = 'test-secret-123';

test('媒体签名：签发、校验、过期、换 key 都按预期', async () => {
  const now = 1700000000000;
  const p = await signedMediaPath(SECRET, 'ingest/free/u1/a.mp4', 3600, now);
  const url = new URL('https://api.example.com' + p);
  assert.equal(url.pathname, '/song-audio/ingest/free/u1/a.mp4');
  assert.equal(await verifyMediaQuery(SECRET, 'ingest/free/u1/a.mp4', url, now + 1000), true);
  assert.equal(await verifyMediaQuery(SECRET, 'ingest/free/u1/a.mp4', url, now + 3601 * 1000), false);
  assert.equal(await verifyMediaQuery(SECRET, 'ingest/free/u2/b.mp4', url, now + 1000), false);
  assert.equal(await verifyMediaQuery('other', 'ingest/free/u1/a.mp4', url, now + 1000), false);
  assert.equal(await verifyMediaQuery('', 'ingest/free/u1/a.mp4', url, now + 1000), false);
});

test('只有 ingest/ 前缀需要签名；管理员密钥可绕过', async () => {
  assert.equal(isPrivateMediaKey('ingest/free/u/a.mp4'), true);
  assert.equal(isPrivateMediaKey('demo/host-v2.mp4'), false);
  assert.equal(isPrivateMediaKey('topics/x/a.mp3'), false);
  const env = { AUTH_SECRET: SECRET, ADMIN_KEY: 'adm-xyz' };
  const url = new URL('https://api.example.com/song-audio/ingest/paid/u/a.mp4');
  const anon = new Headers();
  assert.equal(await mediaAccessOk(env, 'ingest/paid/u/a.mp4', url, { headers: anon }), false);
  assert.equal(await mediaAccessOk(env, 'demo/host-v2.mp4', url, { headers: anon }), true);
  const admin = new Headers({ 'X-Admin-Key': 'adm-xyz' });
  assert.equal(await mediaAccessOk(env, 'ingest/paid/u/a.mp4', url, { headers: admin }), true);
  const bad = new Headers({ 'X-Admin-Key': 'nope' });
  assert.equal(await mediaAccessOk(env, 'ingest/paid/u/a.mp4', url, { headers: bad }), false);
  const noAdmin = { AUTH_SECRET: SECRET };
  assert.equal(await mediaAccessOk(noAdmin, 'ingest/paid/u/a.mp4', url, { headers: admin }), false);
});

test('cleanSha 只收 64 位十六进制', () => {
  assert.equal(cleanSha('A'.repeat(64)), 'a'.repeat(64));
  assert.equal(cleanSha('a'.repeat(63)), '');
  assert.equal(cleanSha('g'.repeat(64)), '');
  assert.equal(cleanSha(''), '');
  assert.equal(cleanSha(null), '');
});

test('重试上限：failed 且 retry_count ≥ 3 拦截，ready 不受影响', () => {
  assert.equal(retryBlocked({ status: 'failed', retry_count: INGEST_MAX_RETRY }), true);
  assert.equal(retryBlocked({ status: 'failed', retry_count: 2 }), false);
  assert.equal(retryBlocked({ status: 'failed', retry_count: 0 }), false);
  assert.equal(retryBlocked({ status: 'ready', retry_count: 9 }), false);
  assert.equal(retryBlocked(null), false);
});

test('并发队列：全局或单用户到上限就排队', async () => {
  function envWith(active, mine) {
    let call = 0;
    return { INGEST_MAX_CONCURRENT: '20', INGEST_USER_CONCURRENT: '2',
      DB: { prepare() { return { bind() { return this; }, first: async () => (call++ === 0 ? { n: active } : { n: mine }) }; } } };
  }
  const ok = await concurrencyState(envWith(3, 1), 'u1', 'job-x');
  assert.equal(ok.full, false);
  const userFull = await concurrencyState(envWith(3, 2), 'u1', 'job-x');
  assert.equal(userFull.full, true);
  const globalFull = await concurrencyState(envWith(20, 0), 'u1', 'job-x');
  assert.equal(globalFull.full, true);
});

test('成本告警：失败率 >5%、重试达上限、去重命中 <70%、排队 >300s、今日成本超线', () => {
  const quiet = buildCostAlerts({ jobs: 20, failed: 0, hits: 50, retryMax: 0, queued: 0, active: 0, avgWaitSec: 0, todayCny: 1, dailyWarnCny: 10 });
  assert.equal(quiet.alerts.length, 0);
  const bad = buildCostAlerts({ jobs: 20, failed: 2, hits: 0, retryMax: 1, queued: 3, active: 5, avgWaitSec: 400, todayCny: 12, dailyWarnCny: 10 });
  const codes = bad.alerts.map(a => a.code).sort();
  assert.deepEqual(codes, ['cache_hit', 'daily_cost', 'fail_rate', 'queue', 'queue_wait', 'retry_cap']);
  const small = buildCostAlerts({ jobs: 4, failed: 0, hits: 0, retryMax: 0 });
  assert.equal(small.alerts.length, 0);
});

test('r2Presign 能生成预签名地址（拆分到 r2_sign.js 后 sha256Hex 不能丢）', async () => {
  const env = { R2_ACCESS_KEY_ID: 'ak', R2_SECRET_ACCESS_KEY: 'sk', R2_ACCOUNT_ID: 'acc', R2_BUCKET: 'jp-songs' };
  const url = await r2Presign(env, 'PUT', 'ingest/free/u1/a.mp3', 900);
  assert.ok(url && url.startsWith('https://acc.r2.cloudflarestorage.com/jp-songs/ingest/free/u1/a.mp3?'));
  assert.ok(url.includes('X-Amz-Signature='));
  assert.equal(await r2Presign({}, 'PUT', 'k', 900), null);
});

import { parseAsrParts, partKeyOf, dispatchIngestAsr } from './src/ingest_ext.js';

function mockAsrEnv() {
  const calls = [];
  const env = {
    AUTH_SECRET: SECRET,
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            calls.push([sql, args]);
            return { run: async () => ({ meta: { changes: 1 } }), first: async () => null };
          }
        };
      }
    }
  };
  return { env, calls };
}

test('W109 parseAsrParts / partKeyOf', () => {
  assert.deepEqual(parseAsrParts('[{"key":"a.p0.m4a","start_ms":0},{"key":"a.p1.m4a","start_ms":225000}]'),
    [{ key: 'a.p0.m4a', start_ms: 0, bytes: 0 }, { key: 'a.p1.m4a', start_ms: 225000, bytes: 0 }]);
  assert.deepEqual(parseAsrParts('bad json'), []);
  assert.equal(partKeyOf('ingest/free/u1/job.mp4', 1), 'ingest/free/u1/job.p1.m4a');
});

test('W109 dispatch：450 秒带分段走同步；不带分段走 filetrans；>2GB 拦下', async () => {
  const req = new Request('https://api.example.com/ingest-asr');
  let submitted = null, failed = null;
  const deps = {
    qwenModel: 'qwen-audio-3.1-asr-flash', qwenMaxSec: 600, qwenPartMaxSec: 300,
    filetransMaxBytes: 2 * 1024 * 1024 * 1024,
    filetransModel: 'qwen-audio-3.1-asr-flash-filetrans', asrModel: 'fun-asr',
    submit: async (env, model) => { submitted = model; return { ok: true, taskId: 't1' }; },
    fun: async () => ({ ok: true, taskId: 'f1' }),
    markFailed: async (env, id, status, err) => { failed = { id, status, err }; }
  };
  const parts = JSON.stringify([{ key: 'ingest/free/u1/j.p0.m4a', start_ms: 0, bytes: 1 },
    { key: 'ingest/free/u1/j.p1.m4a', start_ms: 225000, bytes: 1 }]);

  let m = mockAsrEnv();
  let out = await dispatchIngestAsr(m.env, 'u1', { id: 'j1', object_key: 'ingest/free/u1/j1.mp4', bytes: 1000, reserved_seconds: 450, asr_parts: parts, asr_source: 'free' }, req, deps, null);
  assert.equal(out.status, 200);
  assert.equal(out.payload.model, undefined);
  assert.equal(submitted, null);
  assert.ok(m.calls.some(([sql]) => sql.includes("SET status = ?, asr_task_id = ?, model = ?")));

  submitted = null;
  m = mockAsrEnv();
  out = await dispatchIngestAsr(m.env, 'u1', { id: 'j2', object_key: 'ingest/free/u1/j2.mp4', bytes: 1000, reserved_seconds: 450, asr_parts: null, asr_source: 'free' }, req, deps, null);
  assert.equal(out.status, 200);
  assert.equal(submitted, 'qwen-audio-3.1-asr-flash-filetrans');

  submitted = null; failed = null;
  m = mockAsrEnv();
  out = await dispatchIngestAsr(m.env, 'u1', { id: 'j3', object_key: 'ingest/free/u1/j3.mp4', bytes: 3 * 1024 * 1024 * 1024, reserved_seconds: 450, asr_source: 'free' }, req, deps, null);
  assert.equal(out.status, 413);
  assert.equal(out.payload.code, 'need_compress');
  assert.equal(submitted, null);
  assert.equal(failed && failed.status, 'failed');
});
