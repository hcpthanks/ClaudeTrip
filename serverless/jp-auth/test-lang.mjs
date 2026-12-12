// 语言判定回归：任务语言优先，前端文本不能覆盖服务端结果。
// 运行：node test-lang.mjs
import assert from 'node:assert/strict';
import { fromOf, guessLangFromText, langOfSource } from './src/lang.js';

assert.equal(guessLangFromText('爱你一万年'), 'zh');
assert.equal(guessLangFromText('今日はいい天気'), 'ja');
assert.equal(guessLangFromText('東京大学'), 'ja');

// 服务端 lang 是 ja 时，中文文本也不能把方向翻成 zh
assert.equal(fromOf('ja', { from: 'zh' }, '爱你一万年'), '');
// 服务端 lang 是 zh 时，前端 from=ja 也要按 zh 走
assert.equal(fromOf('zh', { from: 'ja' }, '今日は'), 'zh');
// 没有任务行才允许前端 / 文本兜底
assert.equal(fromOf('', { from: 'zh' }, '今日は'), 'zh');
assert.equal(fromOf('', { from: 'ja' }, '爱你一万年'), 'zh');

const env = {
  DB: {
    prepare() {
      return { bind: () => ({ first: async () => ({ lang: 'zh' }) }) };
    },
  },
};
assert.equal(await langOfSource(env, 'u1', 'job-1'), 'zh');
assert.equal(await langOfSource(env, 'u1', ''), '');

console.log('lang tests passed');
