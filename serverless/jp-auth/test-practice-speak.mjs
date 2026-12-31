'use strict';

/* P3 跟读打分纯函数自测：node --test test-practice-speak.mjs（不联网） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreSpeak, normalizeSpeak, alignChars, SCORE_VERSION, LOW_CONF_CAP } from './src/practice_speak.js';

test('归一化：NFKC、去标点空白、片假名折叠平假名、保留长音符', () => {
  assert.equal(normalizeSpeak(' 今日は、いい天気ですね！ '), '今日はいい天気ですね');
  assert.equal(normalizeSpeak('ビール'), 'びーる');
  assert.equal(normalizeSpeak('スーツ　を着る。'), 'すーつを着る');
  assert.equal(normalizeSpeak('ＡＢＣ、１２３'), 'abc#');
  assert.equal(normalizeSpeak('水を1杯ください。'), normalizeSpeak('水を一杯ください。'));
});

test('数字与汉字数词同义：1杯 vs 一杯不算替换（v2 归一化）', () => {
  const r = scoreSpeak({ ja: '水を一杯ください。', kana: 'みずをいっぱいください', transcript: '水を1杯ください。', durationMs: 2500 });
  assert.equal(r.basis, 'ja');
  assert.equal(r.score, 100);
  assert.equal(r.error_items.length, 0);
  assert.equal(r.score_version, 2);
});

test('对齐：等长、缺字、多字、替换都能回溯出操作', () => {
  const ops = alignChars('きって', 'きて');
  assert.equal(ops.filter(x => x.op !== 'eq').length, 1);
  assert.equal(ops.find(x => x.op !== 'eq').op, 'del');
  const ops2 = alignChars('きて', 'きって');
  assert.equal(ops2.filter(x => x.op !== 'eq').length, 1);
  assert.equal(ops2.find(x => x.op !== 'eq').op, 'ins');
  const ops3 = alignChars('はが', 'をが');
  assert.equal(ops3.filter(x => x.op === 'sub').length, 1);
});

test('完全读对：100 分、无错误项', () => {
  const r = scoreSpeak({ ja: '今日はいい天気ですね。', kana: 'きょうはいいてんきですね', transcript: '今日はいい天気ですね。', durationMs: 3500 });
  assert.equal(r.score, 100);
  assert.equal(r.low_conf, false);
  assert.equal(r.error_items.length, 0);
  assert.equal(r.score_version, SCORE_VERSION);
});

test('促音缺失 → geminate；长音缺失 → long_vowel；助词替换 → particle', () => {
  const g = scoreSpeak({ ja: '切手をください。', kana: 'きってをください', transcript: '切手をください', durationMs: 2500 });
  // 两边都是汉字「切手」→ 文本一致；改用假名转写验证促音
  assert.equal(g.error_items.length, 0);
  const g2 = scoreSpeak({ ja: 'きってをください', kana: 'きってをください', transcript: 'きてをください', durationMs: 2500 });
  assert.equal(g2.error_items[0].type, 'geminate');
  assert.ok(g2.error_items[0].hint.includes('促音'));
  assert.ok(g2.score < 100);
  const lv = scoreSpeak({ ja: 'おばあさん', kana: 'おばあさん', transcript: 'おばさん', durationMs: 1800 });
  assert.equal(lv.error_items[0].type, 'long_vowel');
  const lv2 = scoreSpeak({ ja: 'ビール', kana: 'びーる', transcript: 'ビル', durationMs: 1200 });
  assert.equal(lv2.error_items[0].type, 'long_vowel');
  const p = scoreSpeak({ ja: '私は学生です', kana: 'わたしはがくせいです', transcript: '私が学生です', durationMs: 3000 });
  assert.equal(p.error_items[0].type, 'particle');
  assert.ok(p.error_items[0].hint.includes('助词'));
});

test('漏读 / 多读 / 误读分类与中文提示', () => {
  const miss = scoreSpeak({ ja: 'さくら', kana: 'さくら', transcript: 'さく', durationMs: 1500 });
  assert.equal(miss.error_items[0].type, 'missing');
  assert.ok(miss.error_items[0].hint.includes('漏读'));
  const ext = scoreSpeak({ ja: 'さくら', kana: 'さくら', transcript: 'さくらだ', durationMs: 1600 });
  assert.equal(ext.error_items[0].type, 'extra');
  const sub = scoreSpeak({ ja: 'かさ', kana: 'かさ', transcript: 'かた', durationMs: 1200 });
  assert.equal(sub.error_items[0].type, 'substitution');
  assert.equal(sub.error_items[0].expected, 'さ');
  assert.equal(sub.error_items[0].actual, 'た');
  assert.ok(sub.error_items[0].hint.includes('读成了'));
});

test('纯假名转写对照参考假名；含汉字转写对照原句', () => {
  const k = scoreSpeak({ ja: '今日はいい天気ですね', kana: 'きょうはいいてんきですね', transcript: 'きょうはいい天気ですね' });
  // 含汉字 → 用 ja；汉字部分 vs ja 一致 → 没有成串替换
  assert.equal(k.basis, 'ja');
  const k2 = scoreSpeak({ ja: '今日はいい天気ですね', kana: 'きょうはいいてんきですね', transcript: 'きょうはいいてんきですね' });
  assert.equal(k2.basis, 'kana');
  assert.equal(k2.score, 100);
});

test('低置信度：空转写 / 太短 / 差异过大 / 时长不符 → 不超过上限并标 unknown', () => {
  const e = scoreSpeak({ ja: 'さくら', kana: 'さくら', transcript: '、、' });
  assert.equal(e.score, null);
  assert.equal(e.low_conf, true);
  assert.equal(e.low_conf_reason, 'empty_transcript');
  assert.equal(e.unknown, true);
  const s = scoreSpeak({ ja: 'きょうはいいてんきですね', kana: 'きょうはいいてんきですね', transcript: 'きょう', durationMs: 3000 });
  assert.equal(s.low_conf, true);
  assert.ok(s.score <= LOW_CONF_CAP);
  assert.equal(s.unknown, true);
  const big = scoreSpeak({ ja: 'さくら', kana: 'さくら', transcript: 'ほげほげほげほげ', durationMs: 1500 });
  assert.equal(big.low_conf, true);
  const dur = scoreSpeak({ ja: 'さくら', kana: 'さくら', transcript: 'さくら', durationMs: 20000 });
  assert.equal(dur.low_conf_reason, 'duration_mismatch');
  assert.ok(dur.score <= LOW_CONF_CAP);
});

test('没有假名时脚本不确定 → 低置信度不造高分', () => {
  const r = scoreSpeak({ ja: '今日はいい天気ですね', kana: '', transcript: 'きょうはいいてんきですね', durationMs: 3000 });
  assert.equal(r.low_conf, true);
  assert.equal(r.low_conf_reason, 'script_uncertain');
  assert.ok(r.score <= LOW_CONF_CAP);
});

test('分数随错误数单调下降，错误项带置信度', () => {
  const ok = scoreSpeak({ ja: 'あいうえおかきくけこ', kana: 'あいうえおかきくけこ', transcript: 'あいうえおかきくけこ', durationMs: 3000 });
  const one = scoreSpeak({ ja: 'あいうえおかきくけこ', kana: 'あいうえおかきくけこ', transcript: 'あいうえおかきくけお', durationMs: 3000 });
  const two = scoreSpeak({ ja: 'あいうえおかきくけこ', kana: 'あいうえおかきくけこ', transcript: 'あいうえおかきくけう', durationMs: 3000 });
  assert.equal(ok.score, 100);
  assert.ok(one.score < ok.score);
  assert.ok(two.score <= one.score);
  assert.equal(one.error_items[0].confidence, 0.7);
  const lc = scoreSpeak({ ja: 'きょうはいいてんきですね', kana: 'きょうはいいてんきですね', transcript: 'きょう', durationMs: 3000 });
  assert.equal(lc.error_items[0].confidence, 0.4);
});
