/* W118 日语动词活用规则引擎（现代标准语）：五段 / 一段 / 不规则（する・来る）。
 * 纯函数、无依赖；生成器 build/ 为真源，Worker 侧 src/ja_conjugate.js 逐字拷贝（sha256 同步测试）。
 * 用法：JaConjugate.conjugate(verb, reading?) → { ok, verb, reading, class, classZh, forms:[{key,label,form}] }
 * 说明：
 * - 按词典形末尾假名判类；以「る」结尾且前接假名为い/え段 → 一段，例外动词表按词典形后缀判断。
 * - 词表未含汉字动词且以「汉字+る」结尾时，需要传入 reading（假名）才能判类；否则报 need_reading。
 * - 只覆盖现代标准语常用形态；古语、敬语特殊活用、复合动词特殊音便请人工复核。
 */
(function (root) {
  'use strict';

  var GODAN_EXCEPTIONS = [
    '帰る', '入る', '走る', '切る', '知る', '要る', '減る', '焦る', '限る', '蹴る',
    '滑る', '握る', '練る', '参る', '混じる', '交じる', '喋る', '照る', '湿る', '遮る',
    '蘇る', '罵る', '煎る', '陥る', '返る', '覆る', '漲る', '契る', '嘲る', '抓る',
    'かのぼる', 'よみがえる'
  ];
  /* 纯假名输入时可安全判为五段的例外（避免「いる」这类歧义） */
  var KANA_GODAN_EXCEPTIONS = [
    'かえる', 'はいる', 'はしる', 'きる', 'しる', 'へる', 'あせる', 'かぎる', 'ける',
    'すべる', 'にぎる', 'ねる', 'まいる', 'まじる', 'しゃべる', 'てる', 'しめる',
    'さえぎる', 'よみがえる', 'ののしる', 'かえす', 'かぎる'
  ];

  var ROW = {
    'う': { a: 'わ', i: 'い', u: 'う', e: 'え', o: 'お' },
    'く': { a: 'か', i: 'き', u: 'く', e: 'け', o: 'こ' },
    'ぐ': { a: 'が', i: 'ぎ', u: 'ぐ', e: 'げ', o: 'ご' },
    'す': { a: 'さ', i: 'し', u: 'す', e: 'せ', o: 'そ' },
    'つ': { a: 'た', i: 'ち', u: 'つ', e: 'て', o: 'と' },
    'ぬ': { a: 'な', i: 'に', u: 'ぬ', e: 'ね', o: 'の' },
    'ぶ': { a: 'ば', i: 'び', u: 'ぶ', e: 'べ', o: 'ぼ' },
    'む': { a: 'ま', i: 'み', u: 'む', e: 'め', o: 'も' },
    'る': { a: 'ら', i: 'り', u: 'る', e: 'れ', o: 'ろ' }
  };
  var I_E = 'いきしちにひみりぎじぢびぴぇけせてねへめれげぜでべぺ';
  var KANA_RE = /^[\u3040-\u309f\u30a0-\u30ffー]+$/;
  var HIRA_RE = /^[\u3040-\u309fー]+$/;

  function kataToHira(s) {
    return String(s || '').replace(/[\u30a1-\u30f6]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0x60);
    });
  }
  function isKana(s) {
    return KANA_RE.test(String(s || ''));
  }
  function isKanaChar(ch) {
    return !!ch && /[\u3040-\u309f\u30a0-\u30ff]/.test(ch);
  }
  function last(s) { return s.charAt(s.length - 1); }
  function stripLast(s) { return s.slice(0, -1); }

  function inExceptions(verb, kana) {
    var v = String(verb || '');
    for (var i = 0; i < GODAN_EXCEPTIONS.length; i++) {
      var e = GODAN_EXCEPTIONS[i];
      if (v === e || (v.length > e.length && v.slice(-e.length) === e)) return true;
    }
    if (kana) {
      var k = kataToHira(String(kana));
      for (var j = 0; j < KANA_GODAN_EXCEPTIONS.length; j++) {
        var ke = KANA_GODAN_EXCEPTIONS[j];
        if (k === ke || k.slice(-ke.length) === ke) return true;
      }
    }
    return false;
  }

  /* 判类。reading 可省略；返回 { class, needReading } */
  function classify(verb, reading) {
    var v = String(verb || '').trim();
    if (!v) return { error: '参数为空' };
    if (!v.endsWith('る')) {
      if (v.endsWith('する')) return { cls: 'suru' };
      return { cls: 'godan' };
    }
    if (v === 'する' || v.endsWith('する')) return { cls: 'suru' };
    if (v === '来る' || v === 'くる' || v.endsWith('来る')) return { cls: 'kuru' };
    if (inExceptions(v, reading || (isKana(v) ? v : ''))) return { cls: 'godan' };
    var prev = v.charAt(v.length - 2);
    if (isKanaChar(prev)) {
      if (prev === 'い' || prev === 'え' || prev === 'き' || prev === 'ぎ' || prev === 'し' ||
          prev === 'じ' || prev === 'ち' || prev === 'ぢ' || prev === 'に' || prev === 'ひ' ||
          prev === 'び' || prev === 'ぴ' || prev === 'み' || prev === 'り' ||
          prev === 'け' || prev === 'げ' || prev === 'せ' || prev === 'ぜ' || prev === 'て' ||
          prev === 'で' || prev === 'ね' || prev === 'へ' || prev === 'べ' || prev === 'ぺ' ||
          prev === 'め' || prev === 'れ') {
        /* 平假名/片假名：片假名的い/え段也要认 */
        return { cls: 'ichidan' };
      }
      return { cls: 'godan' };
    }
    /* 汉字 + る：需要 reading 才能判类 */
    if (reading && isKana(reading)) {
      var r = kataToHira(String(reading));
      if (r.endsWith('る')) {
        var rp = r.charAt(r.length - 2);
        return { cls: (I_E.indexOf(rp) >= 0) ? 'ichidan' : 'godan' };
      }
      return { cls: r.endsWith('する') ? 'suru' : (r.endsWith('くる') ? 'kuru' : 'godan') };
    }
    return { error: 'need_reading' };
  }

  function rowOf(kana) {
    var k = kataToHira(kana);
    if (k === 'う' || k === 'く' || k === 'ぐ' || k === 'す' || k === 'つ' || k === 'ぬ' ||
        k === 'ぶ' || k === 'む' || k === 'る') return ROW[k];
    if (k === 'い' || k === 'き' || k === 'ぎ' || k === 'し' || k === 'ち' || k === 'に' ||
        k === 'ひ' || k === 'び' || k === 'み' || k === 'り') {
      /* 前接元音已由上一字决定，不用于五段词尾 */
      return null;
    }
    /* 片假名结尾转平假名查表 */
    var map = { 'ウ': 'う', 'ク': 'く', 'グ': 'ぐ', 'ス': 'す', 'ツ': 'つ', 'ヌ': 'ぬ', 'ブ': 'ぶ', 'ム': 'む', 'ル': 'る' };
    return map[k] ? ROW[map[k]] : null;
  }

  function godanForms(v) {
    var end = v.charAt(v.length - 1);
    var row = rowOf(end);
    if (!row) return null;
    var stem = v.slice(0, -1);
    var a = stem + row.a, i = stem + row.i, e = stem + row.e, o = stem + row.o;
    var te, ta;
    if (end === 'う' || end === 'つ' || end === 'る') { te = stem + 'って'; ta = stem + 'った'; }
    else if (end === 'む' || end === 'ぶ' || end === 'ぬ') { te = stem + 'んで'; ta = stem + 'んだ'; }
    else if (end === 'く') {
      if (v === '行く' || v === 'いく' || v === 'ゆく') { te = stem + 'って'; ta = stem + 'った'; }
      else { te = stem + 'いて'; ta = stem + 'いた'; }
    } else if (end === 'ぐ') { te = stem + 'いで'; ta = stem + 'いだ'; }
    else if (end === 'す') { te = stem + 'して'; ta = stem + 'した'; }
    else return null;
    var nai = stem + row.a + 'ない';
    if (v === 'ある') nai = 'ない';
    else if (v === '有る') nai = '無い';
    var nakatta = nai === 'ない' ? 'なかった' : (nai === '無い' ? '無かった' : nai.slice(0, -2) + 'なかった');
    return [
      { key: 'dictionary', label: '辞书形', form: v },
      { key: 'nai', label: 'ない形（否定）', form: nai },
      { key: 'masu', label: 'ます形（礼貌）', form: i + 'ます' },
      { key: 'masen', label: 'ません形（礼貌否定）', form: i + 'ません' },
      { key: 'ta', label: 'た形（过去）', form: ta },
      { key: 'nakatta', label: 'なかった形（过去否定）', form: nakatta },
      { key: 'mashita', label: 'ました形（礼貌过去）', form: i + 'ました' },
      { key: 'masen_deshita', label: 'ませんでした形（礼貌过去否定）', form: i + 'ませんでした' },
      { key: 'te', label: 'て形', form: te },
      { key: 'command', label: '命令形', form: e },
      { key: 'prohibition', label: '禁止形', form: v + 'な' },
      { key: 'potential', label: '可能形', form: e + 'る' },
      { key: 'passive', label: '被动形', form: a + 'れる' },
      { key: 'causative', label: '使役形', form: a + 'せる' },
      { key: 'causative_passive', label: '使役被动形', form: a + 'せられる', note: '口语约音：' + a + 'される' },
      { key: 'volitional', label: '意志形', form: o + 'う' },
      { key: 'ba', label: 'ば形（假定）', form: e + 'ば' },
      { key: 'tara', label: 'たら形（条件）', form: ta + 'ら' },
      { key: 'nara', label: 'なら形', form: v + 'なら' },
      { key: 'darou', label: '推量形（だろう）', form: v + 'だろう' }
    ];
  }

  function ichidanForms(v) {
    var stem = v.slice(0, -1);
    return [
      { key: 'dictionary', label: '辞书形', form: v },
      { key: 'nai', label: 'ない形（否定）', form: stem + 'ない' },
      { key: 'masu', label: 'ます形（礼貌）', form: stem + 'ます' },
      { key: 'masen', label: 'ません形（礼貌否定）', form: stem + 'ません' },
      { key: 'ta', label: 'た形（过去）', form: stem + 'た' },
      { key: 'nakatta', label: 'なかった形（过去否定）', form: stem + 'なかった' },
      { key: 'mashita', label: 'ました形（礼貌过去）', form: stem + 'ました' },
      { key: 'masen_deshita', label: 'ませんでした形（礼貌过去否定）', form: stem + 'ませんでした' },
      { key: 'te', label: 'て形', form: stem + 'て' },
      { key: 'command', label: '命令形', form: stem + 'ろ', note: '更书面：' + stem + 'よ' },
      { key: 'prohibition', label: '禁止形', form: v + 'な' },
      { key: 'potential', label: '可能形', form: stem + 'られる' },
      { key: 'passive', label: '被动形', form: stem + 'られる' },
      { key: 'causative', label: '使役形', form: stem + 'させる' },
      { key: 'causative_passive', label: '使役被动形', form: stem + 'させられる' },
      { key: 'volitional', label: '意志形', form: stem + 'よう' },
      { key: 'ba', label: 'ば形（假定）', form: stem + 'れば' },
      { key: 'tara', label: 'たら形（条件）', form: stem + 'たら' },
      { key: 'nara', label: 'なら形', form: v + 'なら' },
      { key: 'darou', label: '推量形（だろう）', form: v + 'だろう' }
    ];
  }

  function suruForms(v) {
    var stem = v.slice(0, -2); /* 勉強する → 勉強 */
    var base = stem || '';
    return [
      { key: 'dictionary', label: '辞书形', form: v },
      { key: 'nai', label: 'ない形（否定）', form: base + 'しない' },
      { key: 'masu', label: 'ます形（礼貌）', form: base + 'します' },
      { key: 'masen', label: 'ません形（礼貌否定）', form: base + 'しません' },
      { key: 'ta', label: 'た形（过去）', form: base + 'した' },
      { key: 'nakatta', label: 'なかった形（过去否定）', form: base + 'しなかった' },
      { key: 'mashita', label: 'ました形（礼貌过去）', form: base + 'しました' },
      { key: 'masen_deshita', label: 'ませんでした形（礼貌过去否定）', form: base + 'しませんでした' },
      { key: 'te', label: 'て形', form: base + 'して' },
      { key: 'command', label: '命令形', form: base + 'しろ', note: '更书面：' + base + 'せよ' },
      { key: 'prohibition', label: '禁止形', form: v + 'な' },
      { key: 'potential', label: '可能形', form: base + 'できる' },
      { key: 'passive', label: '被动形', form: base + 'される' },
      { key: 'causative', label: '使役形', form: base + 'させる' },
      { key: 'causative_passive', label: '使役被动形', form: base + 'させられる' },
      { key: 'volitional', label: '意志形', form: base + 'しよう' },
      { key: 'ba', label: 'ば形（假定）', form: base + 'すれば' },
      { key: 'tara', label: 'たら形（条件）', form: base + 'したら' },
      { key: 'nara', label: 'なら形', form: v + 'なら' },
      { key: 'darou', label: '推量形（だろう）', form: v + 'だろう' }
    ];
  }

  function kuruForms(v) {
    /* 来る / 持って来る 等：保留「来」字写法；纯假名「くる」按假名写 */
    if (v.endsWith('くる') && !v.endsWith('来る')) {
      var kp = v.slice(0, -2);
      return [
        { key: 'dictionary', label: '辞书形', form: v },
        { key: 'nai', label: 'ない形（否定）', form: kp + 'こない' },
        { key: 'masu', label: 'ます形（礼貌）', form: kp + 'きます' },
        { key: 'masen', label: 'ません形（礼貌否定）', form: kp + 'きません' },
        { key: 'ta', label: 'た形（过去）', form: kp + 'きた' },
        { key: 'nakatta', label: 'なかった形（过去否定）', form: kp + 'こなかった' },
        { key: 'mashita', label: 'ました形（礼貌过去）', form: kp + 'きました' },
        { key: 'masen_deshita', label: 'ませんでした形（礼貌过去否定）', form: kp + 'きませんでした' },
        { key: 'te', label: 'て形', form: kp + 'きて' },
        { key: 'command', label: '命令形', form: kp + 'こい' },
        { key: 'prohibition', label: '禁止形', form: v + 'な' },
        { key: 'potential', label: '可能形', form: kp + 'こられる' },
        { key: 'passive', label: '被动形', form: kp + 'こられる' },
        { key: 'causative', label: '使役形', form: kp + 'こさせる' },
        { key: 'causative_passive', label: '使役被动形', form: kp + 'こさせられる' },
        { key: 'volitional', label: '意志形', form: kp + 'こよう' },
        { key: 'ba', label: 'ば形（假定）', form: kp + 'くれば' },
        { key: 'tara', label: 'たら形（条件）', form: kp + 'きたら' },
        { key: 'nara', label: 'なら形', form: v + 'なら' },
        { key: 'darou', label: '推量形（だろう）', form: v + 'だろう' }
      ];
    }
    var prefix = v.slice(0, -2); /* '来' 或 '持って来' */
    var k = prefix.slice(-1) === '来' ? prefix.slice(0, -1) : prefix;
    return [
      { key: 'dictionary', label: '辞书形', form: v },
      { key: 'nai', label: 'ない形（否定）', form: k + '来ない' },
      { key: 'masu', label: 'ます形（礼貌）', form: k + '来ます' },
      { key: 'masen', label: 'ません形（礼貌否定）', form: k + '来ません' },
      { key: 'ta', label: 'た形（过去）', form: k + '来た' },
      { key: 'nakatta', label: 'なかった形（过去否定）', form: k + '来なかった' },
      { key: 'mashita', label: 'ました形（礼貌过去）', form: k + '来ました' },
      { key: 'masen_deshita', label: 'ませんでした形（礼貌过去否定）', form: k + '来ませんでした' },
      { key: 'te', label: 'て形', form: k + '来て' },
      { key: 'command', label: '命令形', form: k + '来い' },
      { key: 'prohibition', label: '禁止形', form: v + 'な' },
      { key: 'potential', label: '可能形', form: k + '来られる' },
      { key: 'passive', label: '被动形', form: k + '来られる' },
      { key: 'causative', label: '使役形', form: k + '来させる' },
      { key: 'causative_passive', label: '使役被动形', form: k + '来させられる' },
      { key: 'volitional', label: '意志形', form: k + '来よう' },
      { key: 'ba', label: 'ば形（假定）', form: k + '来れば' },
      { key: 'tara', label: 'たら形（条件）', form: k + '来たら' },
      { key: 'nara', label: 'なら形', form: v + 'なら' },
      { key: 'darou', label: '推量形（だろう）', form: v + 'だろう' }
    ];
  }

  var CLASS_ZH = {
    godan: '五段动词（一类动词）',
    ichidan: '一段动词（二类动词）',
    suru: 'サ变动词（不规则：する）',
    kuru: 'カ变动词（不规则：来る）'
  };

  function conjugate(verb, reading) {
    var v = String(verb == null ? '' : verb).trim();
    if (!v) return { ok: false, error: '请给出动词的辞书形（原形）' };
    var c = classify(v, reading);
    if (c.error === 'need_reading') {
      return { ok: false, error: '这个动词以「汉字+る」结尾，需要假名读音才能判断是五段还是一段。', needReading: true };
    }
    if (c.error) return { ok: false, error: c.error };
    var forms = c.cls === 'godan' ? godanForms(v)
      : c.cls === 'ichidan' ? ichidanForms(v)
        : c.cls === 'suru' ? suruForms(v)
          : kuruForms(v);
    if (!forms) return { ok: false, error: '无法生成活用形：不支持的动词结尾「' + v.slice(-1) + '」' };
    var rd = String(reading || '').trim();
    if (!rd && isKana(v)) rd = v;
    if (!rd && /^[\u30a0-\u30ff]/.test(v)) rd = kataToHira(v);
    return {
      ok: true,
      verb: v,
      reading: rd,
      class: c.cls,
      classZh: CLASS_ZH[c.cls] || c.cls,
      forms: forms
    };
  }

  function toTable(result) {
    if (!result || !result.ok) return '';
    var lines = ['动词：' + result.verb + (result.reading ? '（' + result.reading + '）' : '') + '，' + result.classZh];
    result.forms.forEach(function (f) {
      lines.push('- ' + f.label + '：' + f.form + (f.note ? '（' + f.note + '）' : ''));
    });
    return lines.join('\n');
  }

  var api = { conjugate: conjugate, classify: classify, toTable: toTable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JaConjugate = api;
})(typeof window !== 'undefined' ? window : globalThis);
