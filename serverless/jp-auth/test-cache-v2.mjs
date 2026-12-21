'use strict';

/* 缓存键 v2 自测：node test-cache-v2.mjs（不联网、不调模型） */

import assert from 'node:assert/strict';
import { cacheCuesHash, termsTagOf, translateCacheKey } from './src/cache_keys.js';
import { sha256Hex } from './src/stable_hash.js';

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed += 1;
    console.log('ok ' + name);
  });
}

const base = {
  to: 'zh', model: 'qwen-test', promptVersion: '1', genre: 'speech',
  text: '雨が止まりました。', termsTag: '', cuesHash: '', srcTag: ''
};

await test('旧键保留 srcTag，v2 键不因 src 变化而变', async () => {
  const legacyA = await translateCacheKey({ ...base, srcTag: 'book:a' });
  const legacyB = await translateCacheKey({ ...base, srcTag: 'book:b' });
  assert.notEqual(legacyA, legacyB);
  const v2A = await translateCacheKey({ ...base, v2: true, srcTag: 'book:a', cuesHash: 'h1' });
  const v2B = await translateCacheKey({ ...base, v2: true, srcTag: 'book:b', cuesHash: 'h1' });
  assert.equal(v2A, v2B);
});

await test('v2 键随 cues_hash 变化，且 cues_hash 与来源无关', async () => {
  const cuesA = await cacheCuesHash([{ i: 0, text: '一つ目。' }, { i: 1, text: '二つ目。' }]);
  const cuesB = await cacheCuesHash([{ i: 0, text: '一つ目。' }, { i: 1, text: '二つ目。' }]);
  const cuesC = await cacheCuesHash([{ i: 0, text: '一つ目。' }, { i: 1, text: '二つ目！' }]);
  assert.equal(cuesA, cuesB);
  assert.notEqual(cuesA, cuesC);
  const keyA = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: cuesA });
  const keyC = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: cuesC });
  assert.notEqual(keyA, keyC);
});

await test('v2 键对所有体裁都带 genre（包括 speech），不依赖调用顺序', async () => {
  const cuesA = await cacheCuesHash([{ i: 1, text: '二つ目。' }, { i: 0, text: '一つ目。' }]);
  const cuesB = await cacheCuesHash([{ i: 0, text: ' 一つ目。 ' }, { i: 1, text: '二つ目。' }]);
  assert.equal(cuesA, cuesB);
  const speech = await translateCacheKey({ ...base, v2: true, genre: 'speech', cuesHash: cuesA });
  const unit = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: cuesA });
  assert.notEqual(speech, unit);
});

await test('命中术语变化会换键；未命中术语不影响键', async () => {
  const tag1 = await termsTagOf('雨=雨');
  const tag2 = await termsTagOf('雨=雨水');
  assert.equal(tag1, (await sha256Hex('terms|雨=雨')).slice(0, 16));
  const k1 = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: 'h', termsTag: tag1 });
  const k2 = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: 'h', termsTag: tag2 });
  const k3 = await translateCacheKey({ ...base, v2: true, genre: 'unit', cuesHash: 'h', termsTag: '' });
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
});

await test('v2 使用独立命名空间，旧键不会撞键', async () => {
  const legacy = await translateCacheKey({ ...base, genre: 'speech', cuesHash: 'h' });
  const v2 = await translateCacheKey({ ...base, v2: true, genre: 'speech', cuesHash: 'h' });
  assert.notEqual(legacy, v2);
});

await test('cues_hash 忽略 flags 与空白差异', async () => {
  const a = await cacheCuesHash([{ i: 0, text: ' 雨が　止まりました。 ', flags: ['low_conf'] }]);
  const b = await cacheCuesHash([{ i: 0, text: '雨が 止まりました。' }]);
  assert.equal(a, b);
});

await test('整片译 cues_hash 按句算：换分块不换键，与单句译同口径', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('await cacheCuesHash(items)'), '整片译不应再按整块 cues 算哈希');
  assert.ok(src.includes('cacheCuesHash([{ i: 0, text: it.text }])'));
  assert.ok(src.includes('cacheCuesHash([{ i: 0, text: text }])'));
  /* 同一句按单句算，无论放进哪一块，结果的哈希一致 */
  const one = await cacheCuesHash([{ i: 0, text: '雨が止まりました。' }]);
  const same = await cacheCuesHash([{ i: 0, text: ' 雨が止まりました。 ' }]);
  const other = await cacheCuesHash([{ i: 0, text: '虹が出ました。' }]);
  assert.equal(one, same);
  assert.notEqual(one, other);
});

console.log('\n' + passed + ' passed');
