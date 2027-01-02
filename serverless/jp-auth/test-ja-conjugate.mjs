// W118：日语动词活用引擎（src/ja_conjugate.js，与生成器 build/ja_conjugate.js 逐字一致）。
// 运行：node --test test-ja-conjugate.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './src/ja_conjugate.js';
import { runConjugate } from './src/chat_tools.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const J = globalThis.JaConjugate;

function formOf(res, key) {
  const f = res.forms.find((x) => x.key === key);
  return f ? f.form : '';
}

test('ja_conjugate 引擎副本与生成器 build/ja_conjugate.js 逐字一致', { skip: !fs.existsSync(path.resolve(HERE, '../../../..', '日语 JP', 'build', 'ja_conjugate.js')) }, () => {
  const gen = path.resolve(HERE, '../../../..', '日语 JP', 'build', 'ja_conjugate.js');
  const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  assert.equal(sha(path.join(HERE, 'src', 'ja_conjugate.js')), sha(gen));
});

test('助かる（五段）与 助ける（一段）：分类与全部活用正确', () => {
  const a = J.conjugate('助かる');
  assert.equal(a.ok, true);
  assert.equal(a.class, 'godan');
  assert.equal(formOf(a, 'masu'), '助かります');
  assert.equal(formOf(a, 'masen'), '助かりません');
  assert.equal(formOf(a, 'ta'), '助かった');
  assert.equal(formOf(a, 'nai'), '助からない');
  assert.equal(formOf(a, 'nakatta'), '助からなかった');
  assert.equal(formOf(a, 'mashita'), '助かりました');
  assert.equal(formOf(a, 'masen_deshita'), '助かりませんでした');
  assert.equal(formOf(a, 'te'), '助かって');
  assert.equal(formOf(a, 'command'), '助かれ');
  assert.equal(formOf(a, 'prohibition'), '助かるな');
  assert.equal(formOf(a, 'potential'), '助かれる');
  assert.equal(formOf(a, 'passive'), '助かられる');
  assert.equal(formOf(a, 'causative'), '助からせる');
  assert.equal(formOf(a, 'causative_passive'), '助からせられる');
  assert.match(a.forms.find((x) => x.key === 'causative_passive').note, /助からされる/);
  assert.equal(formOf(a, 'volitional'), '助かろう');
  assert.equal(formOf(a, 'ba'), '助かれば');
  assert.equal(formOf(a, 'tara'), '助かったら');
  assert.equal(formOf(a, 'nara'), '助かるなら');
  assert.equal(formOf(a, 'darou'), '助かるだろう');

  const b = J.conjugate('助ける');
  assert.equal(b.ok, true);
  assert.equal(b.class, 'ichidan');
  assert.equal(formOf(b, 'masu'), '助けます');
  assert.equal(formOf(b, 'ta'), '助けた');
  assert.equal(formOf(b, 'nai'), '助けない');
  assert.equal(formOf(b, 'te'), '助けて');
  assert.equal(formOf(b, 'command'), '助けろ');
  assert.equal(formOf(b, 'potential'), '助けられる');
  assert.equal(formOf(b, 'passive'), '助けられる');
  assert.equal(formOf(b, 'causative'), '助けさせる');
  assert.equal(formOf(b, 'causative_passive'), '助けさせられる');
  assert.equal(formOf(b, 'volitional'), '助けよう');
  assert.equal(formOf(b, 'ba'), '助ければ');

  // 给了读音也不能因为「ける / きる」等后缀误判为五段例外
  const b2 = J.conjugate('助ける', 'たすける');
  assert.equal(b2.class, 'ichidan');
  assert.equal(formOf(b2, 'masu'), '助けます');
  const b3 = J.conjugate('起きる', 'おきる');
  assert.equal(b3.class, 'ichidan');
  assert.equal(formOf(b3, 'masu'), '起きます');
  const b4 = J.conjugate('届ける', 'とどける');
  assert.equal(b4.class, 'ichidan');
  assert.equal(formOf(b4, 'masu'), '届けます');
  const b5 = J.conjugate('でかける');
  assert.equal(b5.class, 'ichidan');
  assert.equal(formOf(b5, 'masu'), 'でかけます');
  // 纯假名例外词仍按五段
  assert.equal(J.conjugate('ける').class, 'godan');
  assert.equal(J.conjugate('かえる').class, 'godan');
});

test('常见五段 / 一段 / 不规则动词的活用', () => {
  const cases = [
    ['行く', 'godan', { te: '行って', ta: '行った', masu: '行きます', nai: '行かない', command: '行け', potential: '行ける' }],
    ['帰る', 'godan', { masu: '帰ります', te: '帰って', nai: '帰らない', potential: '帰れる' }],
    ['入る', 'godan', { masu: '入ります', te: '入って', potential: '入れる' }],
    ['買う', 'godan', { masu: '買います', nai: '買わない', ta: '買った', te: '買って', volitional: '買おう' }],
    ['読む', 'godan', { masu: '読みます', ta: '読んだ', te: '読んで', nai: '読まない' }],
    ['話す', 'godan', { masu: '話します', ta: '話した', te: '話して', nai: '話さない' }],
    ['待つ', 'godan', { masu: '待ちます', ta: '待った', te: '待って', nai: '待たない' }],
    ['死ぬ', 'godan', { masu: '死にます', ta: '死んだ', te: '死んで', nai: '死なない' }],
    ['遊ぶ', 'godan', { masu: '遊びます', ta: '遊んだ', te: '遊んで', nai: '遊ばない' }],
    ['食べる', 'ichidan', { masu: '食べます', ta: '食べた', te: '食べて', nai: '食べない', potential: '食べられる' }],
    ['勉強する', 'suru', { masu: '勉強します', ta: '勉強した', nai: '勉強しない', potential: '勉強できる', passive: '勉強される', causative: '勉強させる', causative_passive: '勉強させられる' }],
    ['する', 'suru', { masu: 'します', nai: 'しない', ta: 'した', te: 'して', potential: 'できる', volitional: 'しよう', causative_passive: 'させられる' }],
    ['来る', 'kuru', { masu: '来ます', nai: '来ない', ta: '来た', te: '来て', potential: '来られる', volitional: '来よう', causative_passive: '来させられる' }],
    ['くる', 'kuru', { masu: 'きます', nai: 'こない', ta: 'きた', te: 'きて', volitional: 'こよう', causative_passive: 'こさせられる' }]
  ];
  for (const [v, cls, forms] of cases) {
    const r = J.conjugate(v);
    assert.equal(r.ok, true, v + ' 应能生成');
    assert.equal(r.class, cls, v + ' 类别');
    for (const k of Object.keys(forms)) {
      assert.equal(formOf(r, k), forms[k], v + ' ' + k);
    }
  }
});

test('汉字+る：未给读音时要求 reading；给了读音按五段/一段判类', () => {
  const need = J.conjugate('見る');
  assert.equal(need.ok, false);
  assert.equal(need.needReading, true);
  const a = J.conjugate('見る', 'みる');
  assert.equal(a.ok, true);
  assert.equal(a.class, 'ichidan');
  assert.equal(formOf(a, 'masu'), '見ます');
  assert.equal(formOf(a, 'potential'), '見られる');
  const b = J.conjugate('戻る', 'もどる');
  assert.equal(b.class, 'godan');
  assert.equal(formOf(b, 'masu'), '戻ります');
  assert.equal(formOf(b, 'te'), '戻って');
  const c = J.conjugate('切る', 'きる');
  assert.equal(c.class, 'godan');
  assert.equal(formOf(c, 'ta'), '切った');
  const d = J.conjugate('要る', 'いる');
  assert.equal(d.class, 'godan');
  assert.equal(formOf(d, 'nai'), '要らない');
});

test('runConjugate：自动查读音后生成 见る / 戻る；助かる无需读音', () => {
  const a = runConjugate({ verb: '見る' });
  assert.equal(a.ok, true);
  assert.equal(a.class, 'ichidan');
  assert.equal(formOf(a, 'masu'), '見ます');
  assert.ok(a.table.includes('一段动词'));
  const b = runConjugate({ verb: '戻る' });
  assert.equal(b.ok, true);
  assert.equal(b.class, 'godan');
  assert.equal(formOf(b, 'masu'), '戻ります');
  const c = runConjugate({ verb: '助かる' });
  assert.equal(c.ok, true);
  assert.equal(c.class, 'godan');
  assert.equal(formOf(c, 'masu'), '助かります');
  assert.equal(formOf(c, 'ta'), '助かった');
  const d = runConjugate({ verb: '助ける', reading: 'たすける' });
  assert.equal(d.ok, true);
  assert.equal(d.class, 'ichidan');
  assert.equal(formOf(d, 'masu'), '助けます');
  assert.equal(formOf(d, 'ta'), '助けた');
  assert.equal(formOf(d, 'causative_passive'), '助けさせられる');
  const bad = runConjugate({ verb: '' });
  assert.equal(bad.ok, false);
});
