'use strict';

/* 门 3 失败句重试闭环的自测：node test-gate3-retry.mjs
 * 不联网、不调模型；通过 translateCore 的可选 chatFn 测试缝注入假响应。 */

import assert from 'node:assert/strict';
import { translateCore } from './src/index.js';

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed += 1;
    console.log('ok ' + name);
  });
}

function mockChat(replies) {
  const calls = [];
  const fn = async (task, cfg, sys, user, max) => {
    const reply = replies[calls.length];
    calls.push({ task, sys, user, max });
    if (reply == null) throw new Error('mock chat 没准备第 ' + (calls.length) + ' 次响应');
    return { ok: true, reply, pt: 10, ct: 5, model: 'mock' };
  };
  fn.calls = calls;
  return fn;
}

const cfg = { model: 'mock' };

await test('漏行只重发缺句，不整批重试', async () => {
  const chatFn = mockChat(['1. 第一个。\n3. 第三个。', '1. 第二个。']);
  const res = await translateCore({}, cfg, {
    texts: ['一つ目。', '二つ目。', '三つ目。'], to: 'zh', genre: 'speech', format: 'lines', chatFn
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.out, ['第一个。', '第二个。', '第三个。']);
  assert.equal(res.review.remaining.length, 0);
  assert.equal(chatFn.calls.length, 2);
  assert.ok(chatFn.calls[0].user.includes('一つ目。') && chatFn.calls[0].user.includes('三つ目。'));
  assert.ok(!chatFn.calls[1].user.includes('一つ目。'));
  assert.ok(!chatFn.calls[1].user.includes('三つ目。'));
  assert.ok(chatFn.calls[1].user.includes('二つ目。'));
});

await test('校验失败只重试失败句，成功后不留在 remaining', async () => {
  const chatFn = mockChat(['1. 第一个。\n2. 二つ目。', '1. 第二个。']);
  const res = await translateCore({}, cfg, {
    texts: ['一つ目。', '二つ目。'], to: 'zh', genre: 'speech', format: 'lines', chatFn
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.out, ['第一个。', '第二个。']);
  assert.equal(res.review.retried, 1);
  assert.equal(res.review.remaining.length, 0);
  assert.equal(chatFn.calls.length, 2);
  assert.ok(chatFn.calls[1].user.includes('二つ目。'));
  assert.ok(!chatFn.calls[1].user.includes('一つ目。'));
});

await test('human 分类不浪费重试，直接进 remaining', async () => {
  const chatFn = mockChat(['1. 一つ目。\n2. 第二个。']);
  const res = await translateCore({}, cfg, {
    texts: ['一つ目。', '二つ目。'], to: 'zh', genre: 'speech', format: 'lines',
    flags: [['low_conf'], []], chatFn
  });
  assert.equal(res.ok, true);
  assert.equal(chatFn.calls.length, 1);
  assert.equal(res.review.retried, 0);
  assert.equal(res.review.remaining.length, 1);
  assert.equal(res.review.remaining[0].failureClass, 'human');
});

await test('TRACK_Q_GATE3_RETRY=0 关闭重试但保留校验与 remaining', async () => {
  const chatFn = mockChat(['1. 一つ目。']);
  const res = await translateCore({ TRACK_Q_GATE3_RETRY: '0' }, cfg, {
    texts: ['一つ目。'], to: 'zh', genre: 'speech', format: 'lines', chatFn
  });
  assert.equal(res.ok, true);
  assert.equal(chatFn.calls.length, 1);
  assert.equal(res.review.retried, 0);
  assert.equal(res.review.remaining.length, 1);
  assert.equal(res.review.remaining[0].failureClass, 'retryable');
});

await test('数字丢失触发句级重试，修正后通过', async () => {
  const chatFn = mockChat(['1. 人が来た。', '1. 3人が来た。']);
  const res = await translateCore({}, cfg, {
    texts: ['3人来了。'], to: 'ja', genre: 'speech', format: 'lines', chatFn
  });
  assert.equal(res.ok, true);
  assert.equal(res.out[0], '3人が来た。');
  assert.equal(res.review.retried, 1);
  assert.ok(chatFn.calls[1].user.includes('数字'));
});

await test('D1 gate3.retry=0 关闭重试（featureFlags 注入）', async () => {
  const chatFn = mockChat(['1. 一つ目。']);
  const res = await translateCore({}, cfg, {
    texts: ['一つ目。'], to: 'zh', genre: 'speech', format: 'lines',
    featureFlags: { 'gate3.retry': '0' }, chatFn
  });
  assert.equal(res.ok, true);
  assert.equal(chatFn.calls.length, 1);
  assert.equal(res.review.retried, 0);
  assert.equal(res.review.remaining.length, 1);
});

console.log('\n' + passed + ' passed');
