'use strict';

/* W98 读音核对核心测试：node --test test-reading.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as R from './src/reading.js';
import { READING_BLIND_SYS_JA, READING_BLIND_SYS_ZH } from './src/prompts.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('parseFourFieldBlocks：日→中四栏、前提、補足、--- 与 # 编号', () => {
  const text = [
    '先说前提：「江户风」是现代仿写，不是可考原句。',
    '',
    '#1',
    '日文原文：君を想うと、夜も眠れぬ。',
    '日文假名：きみをおもうと、よるもねむれぬ。',
    '日语解说：文語的「眠れぬ」是「眠れない」的古典说法。',
    '中文意思：一想到你，夜里就睡不着。',
    '',
    '---',
    '',
    '#2 昭和風',
    '日文原文：今夜は月がきれいだね。',
    '日文假名：こんやはつきがきれいだね。',
    '日语解说：昭和の恋愛表現。',
    '中文意思：今晚月色真美。',
    '補足：现代口语里也常见。'
  ].join('\n');
  const p = R.parseFourFieldBlocks(text, { dir: 'ja2zh' });
  assert.equal(p.ok, true);
  assert.equal(p.complete, true);
  assert.equal(p.blocks.length, 2);
  assert.equal(p.blocks[0].id, '1');
  assert.equal(p.blocks[0].source, '君を想うと、夜も眠れぬ。');
  assert.equal(p.blocks[0].reading, 'きみをおもうと、よるもねむれぬ。');
  assert.equal(p.blocks[0].translation, '一想到你，夜里就睡不着。');
  assert.equal(p.blocks[1].n, 2);
  assert.equal(p.blocks[1].title, '昭和風');
  assert.equal(p.blocks[1].note, '现代口语里也常见。');
  assert.ok(p.preamble.includes('江户风'));
});

test('parseFourFieldBlocks：中→日四栏，字段别名与半角冒号，代码围栏', () => {
  const text = '```\n#1\n中文原文: 他长大了。银行在那边。\n拼音：tā zhǎng dà le. yín háng zài nà biān.\n中文解说：zhang 读第三声。\n日本語訳：彼は大きくなった。銀行はあちらです。\n```';
  const p = R.parseFourFieldBlocks(text, { dir: 'zh2ja' });
  assert.equal(p.complete, true);
  assert.equal(p.blocks.length, 1);
  assert.equal(p.blocks[0].source, '他长大了。银行在那边。');
  assert.equal(p.blocks[0].reading, 'tā zhǎng dà le. yín háng zài nà biān.');
  assert.equal(p.blocks[0].explain, 'zhang 读第三声。');
  assert.equal(p.blocks[0].translation, '彼は大きくなった。銀行はあちらです。');
});

test('parseFourFieldBlocks：缺栏 / 截断不完整', () => {
  const p = R.parseFourFieldBlocks('#1\n日文原文：付き合ってください。\n日文假名：つきあってください。\n中文意思：请和我交往。\n#2\n日文原文：夜も眠れぬ', { dir: 'ja2zh' });
  assert.equal(p.blocks.length, 2);
  assert.equal(p.blocks[1].reading, '');
  assert.equal(p.complete, true);
  const none = R.parseFourFieldBlocks('只是普通的一句话，没有四栏。', { dir: 'ja2zh' });
  assert.equal(none.complete, false);
});

test('dictCandidates：用户遇到的错读被词典纠正（夜も眠れぬ / 付き合って / オンナ）', () => {
  const a = R.dictCandidates('ja', '君を想うと、夜も眠れぬ。');
  assert.equal(a.covered, true);
  assert.equal(R.normJaReading(a.defaultReading), R.normJaReading('きみをおもうと、よるもねむれぬ。'));
  assert.ok(a.candidates.some((c) => c.gated === 'classical' && R.normJaReading(c.reading) === R.normJaReading('きみをおもうと、よもねむれぬ。')));
  const b = R.dictCandidates('ja', '付き合ってください。');
  assert.equal(b.covered, true);
  assert.equal(R.normJaReading(b.defaultReading), R.normJaReading('つきあってください。'));
  const c = R.dictCandidates('ja', '俺の女になれ。');
  assert.equal(R.normJaReading(c.defaultReading), R.normJaReading('おれのおんなになれ。'));
});

test('dictCandidates：同形多读给候选集与常见度，古典读法只在古典语境默认', () => {
  const d = R.dictCandidates('ja', '一人で行く。');
  assert.equal(d.covered, true);
  assert.ok(d.candidates.length >= 2);
  assert.equal(d.candidates[0].default, true);
  assert.equal(R.normJaReading(d.candidates[0].reading), R.normJaReading('ひとりでいく。'));
  assert.ok(d.candidates.some((c) => R.normJaReading(c.reading) === R.normJaReading('いちにんでいく。')));
  const modern = R.arbitrateBlock({ id: '1', dir: 'ja2zh', lang: 'ja', source: '夜も眠れぬ。', reading: 'よもねむれぬ。', verifiers: [], genre: '例句' });
  assert.equal(R.normJaReading(modern.reading), R.normJaReading('よるもねむれぬ。'));
  const cls = R.arbitrateBlock({ id: '1', dir: 'ja2zh', lang: 'ja', source: '夜も眠れぬ。', reading: 'よもねむれぬ。', verifiers: [], genre: '古典・和歌' });
  assert.equal(R.normJaReading(cls.reading), R.normJaReading('よもねむれぬ。'));
  assert.ok(cls.options.some((o) => R.normJaReading(o.reading) === R.normJaReading('よるもねむれぬ。')));
});

test('dictCandidates：未收录弃权（不硬判）', () => {
  const d = R.dictCandidates('ja', '龘。');
  assert.equal(d.covered, false);
  const r = R.arbitrateBlock({ id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。', reading: 'たつ。', verifiers: [], genre: '' });
  assert.equal(r.status, 'unverified');
  assert.equal(r.options.length, 0);
});

test('arbitrateBlock：词典 + 独立模型一致 → verified，原错读进 rejected', () => {
  const b = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '君を想うと、夜も眠れぬ。',
    reading: 'きみをおもうと、よもねもねぬ。', verifiers: ['きみをおもうと、よるもねむれぬ。'], genre: '例句'
  });
  assert.equal(b.status, 'verified');
  assert.equal(R.normJaReading(b.reading), R.normJaReading('きみをおもうと、よるもねむれぬ。'));
  assert.deepEqual(b.rejected, ['きみをおもうと、よもねもねぬ。']);
  assert.match(b.issues.join(''), /与词典不符/);
  assert.equal(b.options[0].default, true);
});

test('arbitrateBlock：假名写法变体不误报（オンナ = おんな）', () => {
  const b = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '俺の女になれ。',
    reading: 'おれのオンナになれ。', verifiers: ['おれのおんなになれ。'], genre: ''
  });
  assert.equal(b.status, 'verified');
  assert.equal(b.rejected.length, 0);
});

test('arbitrateBlock：无独立模型时最多 dict_checked；模型读数不一致时 ambiguous', () => {
  const dictOnly = R.arbitrateBlock({ id: '1', dir: 'ja2zh', lang: 'ja', source: '付き合ってください。', reading: 'つきあってください。', verifiers: [], genre: '' });
  assert.equal(dictOnly.status, 'dict_checked');
  const amb = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。', reading: 'たつ。', verifiers: ['だつ。'], genre: ''
  });
  assert.equal(amb.status, 'ambiguous');
  assert.equal(amb.options.length, 2);
});

test('arbitrateBlock：双模型一致但词典未收录 → likely；only model source 标注', () => {
  const b = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。', reading: 'たつ。', verifiers: ['たつ。'], genre: ''
  });
  assert.equal(b.status, 'likely');
  assert.equal(b.options.length, 1);
  assert.ok(b.options[0].sources.includes('双模型一致'));
  const same = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。', reading: 'たつ。', verifiers: ['たつ。'], genre: '', sameModel: true
  });
  assert.ok(same.options[0].sources.includes('仅模型'));
});

test('arbitrateBlock：句数不一致标 parse_align_failed，不猜对齐', () => {
  const b = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '君を想うと、夜も眠れぬ。付き合ってください。',
    reading: 'きみをおもうと、よるもねむれぬつきあってください。', verifiers: [], genre: ''
  });
  assert.ok(b.issues.includes('parse_align_failed'));
  assert.equal(b.sentences.length, 1);
  assert.ok(b.status === 'verified' || b.status === 'dict_checked');
});

test('arbitrateBlock：claimed reading 为空时按原文逐句对齐，不标 parse_align_failed，仍给选项', () => {
  const source = '君を想うと、夜も眠れぬ。付き合ってください。';
  const verified = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: source,
    reading: '', verifiers: ['きみをおもうと、よるもねむれぬ。つきあってください。'], genre: '例句'
  });
  assert.equal(verified.issues.includes('parse_align_failed'), false);
  assert.equal(verified.issues.some((x) => String(x).includes('句数不一致')), false);
  assert.equal(verified.sentences.length, 2);
  assert.equal(verified.status, 'verified');
  assert.ok(verified.options.length >= 1);
  assert.equal(verified.options[0].default, true);
  assert.ok(verified.reading.length > 0);

  const dictOnly = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: source, reading: '', verifiers: [], genre: ''
  });
  assert.equal(dictOnly.issues.includes('parse_align_failed'), false);
  assert.equal(dictOnly.sentences.length, 2);
  assert.equal(dictOnly.status, 'dict_checked');
  assert.ok(dictOnly.options.length >= 1);

  const badVer = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: source, reading: '',
    verifiers: ['きみをおもうと、よるもねむれぬ。'], genre: '例句'
  });
  assert.equal(badVer.issues.includes('parse_align_failed'), false);
  assert.ok(badVer.issues.includes('核对模型句数不一致，已忽略该读数'));
  assert.equal(badVer.status, 'dict_checked');
  assert.ok(badVer.options.length >= 1);
});

test('arbitrateBlockFallback：句数不一致时保留模型选项，词典未收录也不清空', () => {
  const likely = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。龘龘。', reading: 'たつ。', verifiers: ['たつ。'], genre: ''
  });
  assert.ok(likely.issues.includes('parse_align_failed'));
  assert.equal(likely.sentences.length, 1);
  assert.equal(likely.status, 'likely');
  assert.equal(likely.options.length, 1);
  assert.equal(likely.options[0].reading, 'たつ。');
  const amb = R.arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: '龘。龘龘。', reading: 'たつ。', verifiers: ['だつ。'], genre: ''
  });
  assert.ok(amb.issues.includes('parse_align_failed'));
  assert.equal(amb.status, 'ambiguous');
  assert.equal(amb.options.length, 2);
});

test('中文拼音：多音字长大 / 银行按词典纠正', () => {
  const b = R.arbitrateBlock({
    id: '1', dir: 'zh2ja', lang: 'zh', source: '他长大了。银行在那边。',
    reading: 'tā zhǎng de le. yín xíng zài nà biān.', verifiers: ['tā zhǎng dà le. yín háng zài nà biān.'], genre: '例句'
  });
  assert.equal(b.status, 'verified');
  assert.equal(R.normPinyin(b.reading), R.normPinyin('tā zhǎng dà le. yín háng zài nà biān.'));
  assert.ok(b.rejected.includes('tā zhǎng de le.'));
  assert.ok(b.rejected.includes('yín xíng zài nà biān.'));
});

test('盲读 payload 只含原文与体裁，不含生成读数 / 解说 / 译文', () => {
  const payload = R.buildBlindPayload('ja2zh', [{ id: '1', source: '君を想うと、夜も眠れぬ。' }], '例句');
  assert.ok(payload.includes('君を想うと、夜も眠れぬ。'));
  assert.ok(payload.includes('例句'));
  assert.ok(!payload.includes('きみをおもうと'));
  assert.ok(READING_BLIND_SYS_JA.includes('读音标注员'));
  assert.ok(READING_BLIND_SYS_ZH.includes('拼音标注员'));
  assert.equal(R.buildBlindPayload('zh2ja', [{ id: '1', source: '你好。' }], '').includes('拼音'), true);
});

test('parseBlindReply / parseJudgeReply 容错', () => {
  assert.deepEqual(R.parseBlindReply('```json\n{"items":[{"id":"1","reading":"きみ"}]}\n```'), { '1': 'きみ' });
  assert.deepEqual(R.parseBlindReply('1. きみ\n2. きみ', { 1: 'きみ', 2: 'きみ' }), { '1': 'きみ', '2': 'きみ' });
  assert.equal(R.parseJudgeReply('{"pick":"B","reason":"x"}').pick, 'B');
  assert.equal(R.parseJudgeReply('no json'), null);
});

test('classifyBlockDict 与路由：常见词直通，古典 / 多读 / 冲突升级', () => {
  assert.equal(R.classifyBlockDict('ja', '付き合ってください。', 'つきあってください。', ''), 'dict_unique');
  assert.equal(R.classifyBlockDict('ja', '一人で行く。', 'ひとりでいく。', ''), 'dict_multi');
  assert.equal(R.classifyBlockDict('ja', '夜も眠れぬ。', 'よるもねむれぬ。', '例句'), 'classical');
  assert.equal(R.routeTarget('dict_unique'), 'local_only');
  assert.equal(R.routeTarget('classical'), 'dual_cross_score');
});

test('readingCacheSeed 稳定且区分方向与读数', () => {
  const a = R.readingCacheSeed('m', 'ja2zh', [{ source: 'あ。', reading: 'あ。' }], 'ark');
  const b = R.readingCacheSeed('m', 'ja2zh', [{ source: 'あ。', reading: 'あ。' }], 'ark');
  const c = R.readingCacheSeed('m', 'ja2zh', [{ source: 'あ。', reading: 'い。' }], 'ark');
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('Worker 数据副本与生成器真源 sha256 一致', { skip: !fs.existsSync('E:/日语 JP/build/data/quality') }, () => {
  const pairs = [
    ['reading_map.json'], ['reading_overrides.json'], ['reading_gates.json']
  ];
  for (const [name] of pairs) {
    const w = path.join(HERE, 'src', name);
    const g = path.join('E:/日语 JP/build/data/quality', name);
    if (!fs.existsSync(g)) continue;
    const h = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    assert.equal(h(w), h(g), name + ' 与 build/data/quality 不一致，请跑 python build/reading_dict.py');
  }
});
