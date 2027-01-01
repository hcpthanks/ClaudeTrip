'use strict';

/* P4 写 Agent：出句合规校验 / 默写批改 / 分数合并自测：node --test test-practice-write.mjs */

import assert from 'node:assert/strict';
import test from 'node:test';
import { validateGeneratedSentence, scoreWrite, combineScores, LEVEL_MAX_CHARS } from './src/practice_write.js';

const GOOD = { ja: '今日はいい天気ですね。', kana: 'きょうはいいてんきですね。', zh: '今天天气真好。' };

test('出句合规：合格句通过；缺字段 / 拉丁字母 / 超长 / 无句末标点 / 读音非法 / 重复 / 版权都拒绝', () => {
  assert.equal(validateGeneratedSentence(GOOD, { level: 'N5', topic: '日常', recent: [] }).ok, true);
  assert.equal(validateGeneratedSentence({ ja: '', kana: 'a', zh: 'x' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence({ ...GOOD, ja: '今日は good 天気。' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence({ ...GOOD, ja: 'あ'.repeat(LEVEL_MAX_CHARS.N5 + 1) + '。' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence({ ...GOOD, ja: '今日はいい天気ですね' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence({ ...GOOD, kana: 'きょうは いい abc ですね。' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence(GOOD, { level: 'N5', topic: '日常', recent: ['今日はいい天気ですね。'] }).ok, false);
  assert.equal(validateGeneratedSentence({ ...GOOD, zh: '青空文庫から。' }, { level: 'N5', topic: '日常' }).ok, false);
  assert.equal(validateGeneratedSentence(GOOD, { level: 'X9', topic: '日常' }).ok, false);
  // 长句在高级别允许、低级拒绝
  const long = { ja: '今日は朝から雨が降っていたので、傘を持って出かけた。', kana: 'きょうはあさからあめがふっていたので、かさをもってでかけた。', zh: '今天从早上就下雨，所以带伞出门了。' };
  assert.equal(validateGeneratedSentence(long, { level: 'N3', topic: '日常' }).ok, true);
  assert.equal(validateGeneratedSentence(long, { level: 'N5', topic: '日常' }).ok, false);
});

test('默写批改：缺字 / 多字 / 错字按参考句字素下标定位', () => {
  const ref = '結局、何も買わずに帰った。';
  const miss = scoreWrite({ reference: ref, kana: '', input: '結局、何も買ずに帰った。' });
  assert.equal(miss.errors.length, 1);
  assert.deepEqual({ type: miss.errors[0].type, expected: miss.errors[0].expected, position: miss.errors[0].position }, { type: 'missing', expected: 'わ', position: 6 });
  assert.ok(miss.score < 100 && miss.score >= 80);

  const extra = scoreWrite({ reference: ref, kana: '', input: '結局、何も買わわずに帰った。' });
  assert.equal(extra.errors.length, 1);
  assert.deepEqual({ type: extra.errors[0].type, actual: extra.errors[0].actual, position: extra.errors[0].position }, { type: 'extra', actual: 'わ', position: 6 });

  const sub = scoreWrite({ reference: ref, kana: '', input: '結局、何も買わせに帰った。' });
  assert.ok(sub.errors.some((e) => e.type === 'substitution' && e.expected === 'ず' && e.actual === 'せ'));
  assert.equal(sub.errors[0].source, 'write');

  const same = scoreWrite({ reference: ref, kana: '', input: ref });
  assert.equal(same.score, 100);
  assert.equal(same.errors.length, 0);

  const empty = scoreWrite({ reference: ref, kana: '', input: '' });
  assert.equal(empty.score, 0);
  assert.equal(scoreWrite({ reference: '', kana: '', input: 'x' }).score, null);
});

test('默写批改：写假名也接受（与读音对齐取高分）', () => {
  const ref = '今日はいい天気ですね。';
  const kana = 'きょうはいいてんきですね。';
  const k = scoreWrite({ reference: ref, kana: kana, input: 'きょうはいい天気ですね。' });
  assert.ok(k.score >= 60 && k.errors.length >= 1);
  const k2 = scoreWrite({ reference: ref, kana: kana, input: 'きょうはいいてんきですね。' });
  assert.equal(k2.against, 'kana');
  assert.equal(k2.score, 100);
});

test('合并分数：两项取平均四舍五入；只有一项取该项；都没有 null', () => {
  assert.equal(combineScores(80, 100), 90);
  assert.equal(combineScores(81, 100), 91);
  assert.equal(combineScores(null, 66), 66);
  assert.equal(combineScores(77, null), 77);
  assert.equal(combineScores(null, null), null);
});
