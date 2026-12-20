// W83：Cloudflare Turnstile 服务端校验本地测试。
// 运行：node --test test-turnstile.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTurnstile, TURNSTILE_VERIFY_URL } from './src/turnstile.js';

const ENV = { TURNSTILE_SECRET: 'test-secret-value' };

test('TURNSTILE_SECRET 为空时跳过', async () => {
  const r = await verifyTurnstile({}, '', '1.1.1.1');
  assert.equal(r.ok, true);
  assert.equal(r.skipped, true);
});

test('缺少 token 不通过', async () => {
  const r = await verifyTurnstile(ENV, '', '1.1.1.1');
  assert.equal(r.ok, false);
});

test('siteverify 成功通过并带上 secret / response / remoteip', async () => {
  let seen = null;
  const fetchFn = async (url, init) => {
    seen = { url: url, init: init };
    return { ok: true, json: async () => ({ success: true }) };
  };
  const r = await verifyTurnstile(ENV, 'tok-123', '2.2.2.2', fetchFn);
  assert.equal(r.ok, true);
  assert.equal(seen.url, TURNSTILE_VERIFY_URL);
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.body.get('secret'), 'test-secret-value');
  assert.equal(seen.init.body.get('response'), 'tok-123');
  assert.equal(seen.init.body.get('remoteip'), '2.2.2.2');
});

test('siteverify 返回失败时带回错误码', async () => {
  const fetchFn = async () => ({
    ok: true,
    json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] })
  });
  const r = await verifyTurnstile(ENV, 'tok-123', '', fetchFn);
  assert.equal(r.ok, false);
  assert.deepEqual(r.codes, ['invalid-input-response']);
});

test('siteverify 异常时失败关闭并给 503', async () => {
  const fetchFn = async () => { throw new Error('offline'); };
  const r = await verifyTurnstile(ENV, 'tok-123', '', fetchFn);
  assert.equal(r.ok, false);
  assert.equal(r.status, 503);
});
