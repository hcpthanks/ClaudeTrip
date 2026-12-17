// 语言判定回归：任务语言优先，前端文本不能覆盖服务端结果。
// 运行：node test-lang.mjs
import assert from 'node:assert/strict';
import { cueConflictsLang, fromOf, guessLangFromCues, guessLangFromText, langOfSource } from './src/lang.js';

assert.equal(guessLangFromText('爱你一万年'), 'zh');
assert.equal(guessLangFromText('今日はいい天気'), 'ja');
assert.equal(guessLangFromText('東京大学'), 'ja');

// 2026-12-17 回归：中文为主 + 一句 0.6 秒「うん。」不能被判成日语
assert.equal(guessLangFromText('跟小白玩捉迷藏，哈哈，去那边吧，好啊，好啊。うん。'), 'zh');
assert.equal(guessLangFromCues([
  { start_ms: 0, end_ms: 2500, text: '跟小白玩捉迷藏，哈哈，去那边吧。' },
  { start_ms: 35820, end_ms: 36420, text: 'うん。' },
  { start_ms: 65070, end_ms: 70430, text: '嗯嗯，臭死了，妈妈。' },
]), 'zh');
// 短句不参与：中文长句里混两句短中文（0.4 秒）不影响日语判断
assert.equal(guessLangFromCues([
  { start_ms: 0, end_ms: 2500, text: '今日はいい天気ですね、散歩しましょう。' },
  { start_ms: 2600, end_ms: 3000, text: '好的。' },
  { start_ms: 3100, end_ms: 3600, text: '谢谢。' },
]), 'ja');
// 单句纯日语仍是 ja；单句冲突提示只标异类
assert.equal(guessLangFromCues([{ start_ms: 0, end_ms: 2000, text: 'うん。' }]), 'ja');
assert.equal(cueConflictsLang('うん。', 'zh'), true);
assert.equal(cueConflictsLang('跟小白玩捉迷藏，', 'zh'), false);
assert.equal(cueConflictsLang('我明白了，谢谢你。', 'ja'), true);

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
