'use strict';

/* 回译核对确定性规则自测：node test-verify.mjs
 * 只测纯函数，不联网、不调模型。 */

import assert from 'node:assert/strict';
import {
  checkNumbers, checkEntities, checkPolarity, checkRegister, checkLength,
  checkRoundtrip, parseJudge, parseTwoJudge, combineVerdict, ruleChips, worstVerdict, numbersIn
} from './src/verify.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('ok ' + name);
}

test('H1 阿拉伯数字保留通过', () => {
  assert.equal(checkNumbers('3時に来てください。', '3時に来てください。').length, 0);
});

test('H1 数字被换掉判失败', () => {
  const hit = checkNumbers('3時に来てください。', '4時に来てください。');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, 'H1');
});

test('H1 全角数字与半角等价', () => {
  assert.equal(checkNumbers('３時に来る', '3時に来る').length, 0);
});

test('H1 汉数字与阿拉伯数字等价', () => {
  assert.equal(checkNumbers('三つ買った', '3つ買った').length, 0);
  assert.deepEqual(numbersIn('三百二十円'), ['320']);
});

test('H1 数量减少判失败', () => {
  const hit = checkNumbers('りんごを3つ買った', 'りんごを3つ買った');
  assert.equal(hit.length, 0);
  const miss = checkNumbers('3回言った、3回', '3回言った');
  assert.equal(miss.length, 1);
});

test('H2 术语表命中的词必须保留', () => {
  const issues = checkEntities('先生が来た', '先生が来た', { '先生': '老师' });
  assert.equal(issues.length, 0);
  const miss = checkEntities('先生が来た', 'あの人が来た', { '先生': '老师' });
  assert.equal(miss.length, 1);
  assert.equal(miss[0].code, 'H2');
});

test('H2 称谓 / 地名候选必须保留', () => {
  assert.equal(checkEntities('田中さんが来た', '田中さんが来た').length, 0);
  const miss = checkEntities('田中さんが来た', '佐藤さんが来た');
  assert.equal(miss.length, 1);
});

test('H3 日语否定翻转判失败', () => {
  assert.equal(checkPolarity('行かない。', '行かない。', 'ja').length, 0);
  const hit = checkPolarity('行かない。', '行く。', 'ja');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, 'H3');
});

test('H3 中文否定翻转判失败', () => {
  const hit = checkPolarity('我不去。', '我去。', 'zh');
  assert.equal(hit.length, 1);
});

test('H3 疑问句保留通过，丢了判失败', () => {
  assert.equal(checkPolarity('行きますか。', '行きますか。', 'ja').length, 0);
  const hit = checkPolarity('行きますか。', '行きます。', 'ja');
  assert.equal(hit.length, 1);
});

test('H4 敬语语体消失判失败', () => {
  const hit = checkRegister('ありがとうございます。', 'ありがとう。', 'ja');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, 'H4');
  assert.equal(checkRegister('ありがとうございます。', 'ありがとうございます。', 'ja').length, 0);
});

test('H4 中文礼貌语消失判失败', () => {
  const hit = checkRegister('请您稍等。', '等一下。', 'zh');
  assert.equal(hit.length, 1);
});

test('H5 长度比越界判存疑', () => {
  assert.equal(checkLength('短い文です。', '短い文です。', 'speech').length, 0);
  const hit = checkLength('はい', 'はい、そうですね、わかりました、ありがとうございます', 'speech');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, 'H5');
});

test('总入口：回译为空或照抄译文判 unknown', () => {
  assert.equal(checkRoundtrip({ src: '今日はいい天気ですね。', back: '', translation: '今天天气真好。', from: 'ja' }).verdict, 'unknown');
  assert.equal(checkRoundtrip({ src: '今日はいい天気ですね。', back: '今天天气真好。', translation: '今天天气真好。', from: 'ja' }).verdict, 'unknown');
});

test('总入口：原句过短判 unknown', () => {
  assert.equal(checkRoundtrip({ src: 'はい', back: '是的。', translation: '是的。', from: 'ja' }).verdict, 'unknown');
});

test('总入口：硬规则通过、软规则无 → ok', () => {
  const r = checkRoundtrip({
    src: '田中さんは3時に来ます。', back: '田中さんは3時に来ます。',
    translation: '田中先生三点来。', from: 'ja', genre: 'speech'
  });
  assert.equal(r.verdict, 'ok');
});

test('总入口：硬规则失败 → bad', () => {
  const r = checkRoundtrip({
    src: '田中さんは3時に来ます。', back: '佐藤さんは4時に来ます。',
    translation: '田中先生三点来。', from: 'ja', genre: 'speech'
  });
  assert.equal(r.verdict, 'bad');
  assert.ok(r.hard.some(x => x.code === 'H1'));
  assert.ok(r.hard.some(x => x.code === 'H2'));
});

test('judge 解析：合法 JSON 通过', () => {
  const p = parseJudge('{"missing":["雨"],"added":[],"changed":[],"teaching":[]}');
  assert.equal(p.ok, true);
  assert.deepEqual(p.data.missing, ['雨']);
});

test('judge 解析：带 Markdown 围栏也能取到 JSON', () => {
  const p = parseJudge('```json\n{"missing":[],"added":[],"changed":[],"teaching":["省略主语"]}\n```');
  assert.equal(p.ok, true);
  assert.deepEqual(p.data.teaching, ['省略主语']);
});

test('judge 解析：对象条目转成可读文字并保留原始 JSON', () => {
  const raw = '{"missing":[],"added":[],"changed":[{"type":"changed","detail":"程度副词变化：原句「ちっとも」在回译中变为「少しも」"}],"teaching":[]}';
  const p = parseJudge(raw);
  assert.equal(p.ok, true);
  assert.equal(p.data.changed[0], '程度副词变化：原句「ちっとも」在回译中变为「少しも」');
  assert.equal(p.data.changed[0].indexOf('{'), -1);
  assert.equal(p.raw.changed[0].type, 'changed');
  const v = combineVerdict({ verdict: 'ok', issues: [], hard: [], soft: [] }, p);
  assert.equal(v.verdict, 'bad');
  assert.equal(v.issues[0].detail, '语义改变：程度副词变化：原句「ちっとも」在回译中变为「少しも」');
  assert.equal(v.issues[0].detail.indexOf('{"type"'), -1);
  assert.equal(v.judgeRaw.changed[0].detail.indexOf('程度副词变化') >= 0, true);
});

test('judge 解析：非 JSON / 缺字段 / 非数组判失败', () => {
  assert.equal(parseJudge('这句一致。').ok, false);
  assert.equal(parseJudge('{"note":"x"}').ok, false);
  assert.equal(parseJudge('{"missing":"雨","added":[],"changed":[]}').ok, false);
});

test('合成：硬规则 bad 保持 bad，不依赖 judge', () => {
  const hard = checkRoundtrip({
    src: '田中さんは3時に来ます。', back: '佐藤さんは4時に来ます。',
    translation: '田中先生三点来。', from: 'ja', genre: 'speech'
  });
  const v = combineVerdict(hard, null);
  assert.equal(v.verdict, 'bad');
  assert.ok(v.issues.some(x => x.code === 'H1'));
});

test('合成：judge 不可解析 → unknown', () => {
  const hard = checkRoundtrip({
    src: '今日はいい天気ですね。', back: '今日はいい天気ですね。',
    translation: '今天天气真好。', from: 'ja', genre: 'speech'
  });
  assert.equal(combineVerdict(hard, parseJudge('不是 JSON')).verdict, 'unknown');
  assert.equal(combineVerdict(hard, parseJudge('{"note":"x"}')).verdict, 'unknown');
});

test('合成：judge 有 missing / added / changed → bad', () => {
  const hard = checkRoundtrip({
    src: '今日はいい天気ですね。', back: '今日はいい天気ですね。',
    translation: '今天天气真好。', from: 'ja', genre: 'speech'
  });
  const v = combineVerdict(hard, parseJudge('{"missing":["天気"],"added":[],"changed":[],"teaching":[]}'));
  assert.equal(v.verdict, 'bad');
  assert.ok(v.issues.some(x => x.code === 'J1'));
});

test('合成：只有 teaching → partial', () => {
  const hard = checkRoundtrip({
    src: '今日はいい天気ですね。', back: '今日はいい天気ですね。',
    translation: '今天天气真好。', from: 'ja', genre: 'speech'
  });
  const v = combineVerdict(hard, parseJudge('{"missing":[],"added":[],"changed":[],"teaching":["省略主语"]}'));
  assert.equal(v.verdict, 'partial');
  assert.ok(v.issues.some(x => x.code === 'J4'));
});

test('合成：全空 → ok', () => {
  const hard = checkRoundtrip({
    src: '今日はいい天気ですね。', back: '今日はいい天気ですね。',
    translation: '今天天气真好。', from: 'ja', genre: 'speech'
  });
  const v = combineVerdict(hard, parseJudge('{"missing":[],"added":[],"changed":[],"teaching":[]}'));
  assert.equal(v.verdict, 'ok');
});

/* W86：两份回译对比 */
test('规则芯片：H1/H3 失败时只有对应芯片为 warn', () => {
  const hard = checkRoundtrip({
    src: '3時に来ないでください。', back: '4時に来てください。',
    translation: '请三点来。', from: 'ja', genre: 'speech'
  });
  const chips = ruleChips(hard);
  assert.deepEqual(chips.map(c => c.ok), [false, true, false, true]);
  assert.deepEqual(chips.map(c => c.code), ['H1', 'H2', 'H3', 'H4']);
  assert.deepEqual(ruleChips({ issues: [] }).map(c => c.ok), [true, true, true, true]);
});

test('合成判定：取两份里最差的一份', () => {
  assert.equal(worstVerdict(['ok', 'ok']), 'ok');
  assert.equal(worstVerdict(['ok', 'partial']), 'partial');
  assert.equal(worstVerdict(['ok', 'bad']), 'bad');
  assert.equal(worstVerdict(['unknown', 'unknown']), 'unknown');
  assert.equal(worstVerdict(['ok', 'unknown']), 'unknown');
  assert.equal(worstVerdict([]), 'unknown');
});

test('parseTwoJudge：解析 A / B 与 both / single', () => {
  const raw = JSON.stringify({
    a: { missing: ['野を越え'], added: ['x'], changed: [], teaching: [] },
    b: { missing: [], added: [], changed: [], teaching: ['省略主语'] },
    both: [{ type: '教学提示', text: '「翻山越岭」合并了动作，两份回译都还原出来了。' }],
    single: [{ type: '漏译', text: '「此の」在 B 里没有出现。', which: 'B' }, { type: '漏译', text: '没说哪份', which: 'C' }]
  });
  const p = parseTwoJudge('```json\n' + raw + '\n```');
  assert.equal(p.ok, true);
  assert.deepEqual(p.data.a.missing, ['野を越え']);
  assert.deepEqual(p.data.b.teaching, ['省略主语']);
  assert.equal(p.data.both.length, 1);
  assert.equal(p.data.both[0].which, 'both');
  assert.equal(p.data.single.length, 1);
  assert.equal(p.data.single[0].which, 'B');
  assert.equal(p.data.single[0].type, '漏译');
  assert.ok(p.raw && p.raw.a);
});

test('parseTwoJudge：坏输出一律 ok=false', () => {
  assert.equal(parseTwoJudge('不是 JSON').ok, false);
  assert.equal(parseTwoJudge('{"a":{"missing":[],"added":[],"changed":[]}}').ok, false);
  assert.equal(parseTwoJudge('{"a":{"missing":"x"},"b":{"missing":[]}}').ok, false);
  assert.equal(parseTwoJudge('{"a":{"missing":[],"added":[],"changed":[]},"b":{"missing":[],"added":[],"changed":[]},"both":"x"}').ok, false);
  const empty = parseTwoJudge('{"a":{"missing":[],"added":[],"changed":[],"teaching":[]},"b":{"missing":[],"added":[],"changed":[],"teaching":[]}}');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.data.both, []);
  assert.deepEqual(empty.data.single, []);
});

console.log('passed ' + passed);
