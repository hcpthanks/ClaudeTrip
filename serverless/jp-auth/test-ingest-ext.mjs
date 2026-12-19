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
