'use strict';

/* 回译核对（双向回归验证）的确定性规则。
 *
 * 流程：把已有译文回译成原文语言 → 这里的硬规则先比对原句与回译句 →
 * 再交给 LLM judge 做语义解释。硬规则负责「拦截」，judge 只负责「解释」。
 * 纯函数，不联网、不读环境；node test-verify.mjs 覆盖每个 H 项的正负样本。
 */

export const VERIFY_VALIDATOR_VERSION = 3;
export const VERIFY_PROMPT_VERSION = 4;

/* 两份回译对比（W86）：每份回译头部四枚规则芯片（数字 / 专名 / 否定 / 语体）。 */
const CHIP_DEFS = [['H1', '数字'], ['H2', '专名'], ['H3', '否定'], ['H4', '语体']];
export function ruleChips(hardResult) {
  const issues = (hardResult && (hardResult.issues || hardResult.hard || hardResult)) || [];
  const codes = {};
  (Array.isArray(issues) ? issues : []).forEach(x => { if (x && x.code) codes[x.code] = true; });
  return CHIP_DEFS.map(d => ({ code: d[0], label: d[1], ok: !codes[d[0]] }));
}

/* 两份回译的合成判定：任何一份 bad 就是 bad；两份都 ok 才 ok；其余按 partial / unknown 处理。 */
export function worstVerdict(list) {
  const vs = (list || []).map(v => (v === 'bad' || v === 'partial' || v === 'ok') ? v : 'unknown');
  if (!vs.length) return 'unknown';
  if (vs.indexOf('bad') >= 0) return 'bad';
  if (vs.every(v => v === 'ok')) return 'ok';
  if (vs.every(v => v === 'unknown')) return 'unknown';
  if (vs.indexOf('partial') >= 0) return 'partial';
  return 'unknown';
}

const KANA = /[぀-ヿ]/;
const LEN_BOUNDS = {
  speech: [0.5, 2.2], book: [0.4, 2.0], song: [0.4, 2.2],
  news: [0.5, 2.0], unit: [0.4, 2.2]
};

/* 全角数字、全角标点统一成半角，避免「３」和「3」被判成不同。 */
export function nfkcText(value) {
  const s = String(value == null ? '' : value);
  return s.replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ');
}

const KANJI_DIGITS = { '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
const KANJI_UNITS = { '十': 10, '百': 100, '千': 1000, '万': 10000, '億': 100000000, '亿': 100000000 };

/* 简单汉数字 → 阿拉伯数字（支持到万位，如 三百二十、十二、一万二千）。 */
export function kanjiToNumber(str) {
  let total = 0, section = 0, digit = 0, seen = false;
  for (const ch of String(str || '')) {
    if (ch in KANJI_DIGITS) {
      digit = KANJI_DIGITS[ch];
      seen = true;
    } else if (ch in KANJI_UNITS) {
      const unit = KANJI_UNITS[ch];
      if (unit >= 10000) {
        section += digit;
        total += (section || 1) * unit;
        section = 0;
      } else {
        section += (digit || 1) * unit;
      }
      digit = 0;
      seen = true;
    } else {
      return null;
    }
  }
  if (!seen) return null;
  return total + section + digit;
}

export function numbersIn(text) {
  const s = nfkcText(text);
  const nums = [];
  const re = /\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(s))) nums.push(m[0].replace(/^0+(?=\d)/, ''));
  /* 汉数字：只收含单位字（十百千万亿）或紧挨量词的单字，避免把「一」当数字误判。 */
  const kRe = /[〇零一二两三四五六七八九十百千万亿]{1,6}/g;
  while ((m = kRe.exec(s))) {
    const raw = m[0];
    const hasUnit = /[十百千万亿]/.test(raw);
    const nextCh = s.charAt(kRe.lastIndex);
    const beforeCounter = /[个个人只枚本回次歳岁日月天年分秒円元件台杯冊冊]/.test(nextCh);
    if (raw.length === 1 && !hasUnit && !beforeCounter) continue;
    if (raw.length === 1 && raw === '一' && !beforeCounter) continue;
    const n = kanjiToNumber(raw);
    if (n != null) nums.push(String(n));
  }
  return nums;
}

/* H1：原句里的数字必须在回译里出现（多重集比较：原句有几个 3，回译也要有）。 */
export function checkNumbers(src, back) {
  const a = numbersIn(src);
  if (!a.length) return [];
  const b = numbersIn(back);
  const pool = {};
  b.forEach(n => { pool[n] = (pool[n] || 0) + 1; });
  const miss = [];
  a.forEach(n => {
    if (pool[n] > 0) pool[n] -= 1; else miss.push(n);
  });
  return miss.length ? [{ code: 'H1', detail: '数字未保留：' + miss.join('、') }] : [];
}

const NAME_RES = [
  /[一-龥]{2,8}(?=さん|君|ちゃん|氏|先生|様|殿)/g,
  /[一-龥]{2,8}(?=市|町|村|県|駅|山|川|寺|神社|公園|海岸)/g,
  /[ァ-ヶー]{2,10}/g
];

function candidates(src) {
  const out = [];
  for (const re of NAME_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) {
      const w = m[0];
      if (w && out.indexOf(w) < 0) out.push(w);
    }
  }
  return out;
}

function hasWord(hay, word) {
  if (hay.indexOf(word) >= 0) return true;
  /* 片假名允许长音写法差异（コーヒー / コーヒ） */
  const strip = w => w.replace(/[ー・\s]/g, '');
  return strip(hay).indexOf(strip(word)) >= 0;
}

/* H2：术语表命中的词、以及原句里的称谓/地名/片假名专名，回译里必须还在。 */
export function checkEntities(src, back, terms) {
  const issues = [];
  const list = [];
  const map = terms || {};
  Object.keys(map).forEach(k => { if (k && String(src).indexOf(k) >= 0) list.push(k); });
  candidates(String(src)).forEach(w => { if (list.indexOf(w) < 0) list.push(w); });
  const miss = list.filter(w => !hasWord(String(back), w));
  if (miss.length) issues.push({ code: 'H2', detail: '专名 / 术语未保留：' + miss.join('、') });
  return issues;
}

const JA_NEG = /(ない|ません|なかった|ませんでした|じゃない|ではない|じゃなく|なく|ぬ|ず)(?=[。、，,]|$|[ぁ-んァ-ヶ一-龥])/;
const ZH_NEG = /(不|没|别|未|无|非|勿|休)/;

/* H3：否定极性不得翻转；疑问句必须仍是疑问句。 */
export function checkPolarity(src, back, from) {
  const issues = [];
  const s = String(src || ''), b = String(back || '');
  if (from === 'zh') {
    if (ZH_NEG.test(s) && !ZH_NEG.test(b)) issues.push({ code: 'H3', detail: '否定没有保留' });
    if (!ZH_NEG.test(s) && ZH_NEG.test(b)) issues.push({ code: 'H3', detail: '回译多出了否定' });
  } else {
    if (JA_NEG.test(s) && !JA_NEG.test(b)) issues.push({ code: 'H3', detail: '否定没有保留' });
    if (!JA_NEG.test(s) && JA_NEG.test(b)) issues.push({ code: 'H3', detail: '回译多出了否定' });
  }
  const q = /[?？]/.test(s) || (from !== 'zh' && /[かね]?(?:[？?]|か[。]?$|\?)/.test(s.trim()));
  const qBack = /[?？]/.test(b) || (from !== 'zh' && /か[。]?$/.test(b.trim()));
  if (q && !qBack) issues.push({ code: 'H3', detail: '疑问句没有保留' });
  if (!q && /[?？]/.test(b) && !/[?？]/.test(s)) issues.push({ code: 'H3', detail: '回译多出了问号' });
  return issues;
}

const JA_POLITE = /(です|ます|ました|ません|ください|ございます|でしょう|でしょうか)/;
const ZH_POLITE = /(您|请|贵|敬礼|劳驾|麻烦您)/;

/* H4：语体 / 敬语层级不得漂移（原句礼貌，回译也要礼貌）。 */
export function checkRegister(src, back, from) {
  const s = String(src || ''), b = String(back || '');
  const srcP = from === 'zh' ? ZH_POLITE.test(s) : JA_POLITE.test(s);
  const backP = from === 'zh' ? ZH_POLITE.test(b) : JA_POLITE.test(b);
  if (srcP && !backP) return [{ code: 'H4', detail: '原句的敬语 / 礼貌语体在回译中消失' }];
  return [];
}

/* H5：长度比超出体裁区间 → 存疑（软项，不直接判不一致）。 */
export function checkLength(src, back, genre) {
  const bounds = LEN_BOUNDS[genre] || [0.4, 2.2];
  const a = String(src || '').replace(/\s/g, '').length;
  const b = String(back || '').replace(/\s/g, '').length;
  if (!a) return [];
  const ratio = b / a;
  if (ratio < bounds[0] || ratio > bounds[1]) {
    return [{ code: 'H5', detail: '长度比异常（' + ratio.toFixed(2) + '，区间 ' + bounds[0] + '–' + bounds[1] + '）' }];
  }
  return [];
}

function contentLen(s) {
  return String(s || '').replace(/[\s。、，,.!?！？「」『』“”"'：:；;（）()—-]/g, '').length;
}

/* 确定性比对总入口。
   opts = { src, back, translation, from, to, genre, terms }
   返回 { verdict: 'ok'|'partial'|'bad'|'unknown', issues:[{code, detail, soft?}], hard, soft } */
export function checkRoundtrip(opts) {
  const o = opts || {};
  const src = String(o.src || '');
  const back = String(o.back || '');
  const translation = String(o.translation || '');
  const from = o.from === 'zh' ? 'zh' : 'ja';
  if (!back.trim() || back.replace(/\s/g, '') === translation.replace(/\s/g, '')) {
    return { verdict: 'unknown', issues: [{ code: 'H6', detail: '回译为空或照抄译文' }], hard: [], soft: [] };
  }
  if (contentLen(src) < 4) {
    return { verdict: 'unknown', issues: [{ code: 'H6', detail: '原句过短，无法判定' }], hard: [], soft: [] };
  }
  const hard = [].concat(
    checkNumbers(src, back),
    checkEntities(src, back, o.terms || {}),
    checkPolarity(src, back, from),
    checkRegister(src, back, from)
  );
  const soft = checkLength(src, back, o.genre);
  const issues = hard.concat(soft.map(x => Object.assign({ soft: true }, x)));
  const verdict = hard.length ? 'bad' : (soft.length ? 'partial' : 'ok');
  return { verdict: verdict, issues: issues, hard: hard, soft: soft };
}

/* judge 输出必须是 JSON 对象：{missing, added, changed, teaching}，每项是短语数组。
   解析失败返回 { ok:false }，调用方判 unknown，绝不猜。 */
/* 单条差异可能是字符串，也可能是模型偶尔返回的对象 {type, detail, ...}。
   展示层只读可读文本；原始对象留在 raw 里供后台/审计，不丢掉证据。 */
export function judgeItemText(x) {
  if (typeof x === 'string') return x.trim();
  if (x == null) return '';
  if (typeof x !== 'object') return String(x).trim();
  if (Array.isArray(x)) return x.map(judgeItemText).filter(Boolean).join('；');
  const direct = x.detail || x.message || x.text || x.reason || x.note || x.description;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const labels = {
    type: '类型', kind: '类型', before: '原句', after: '回译', from: '原句', to: '回译',
    source: '原句', target: '回译', original: '原句', back: '回译', term: '词语', severity: '程度'
  };
  return Object.keys(x).map(k => {
    const v = x[k];
    if (v == null || v === '') return '';
    return (labels[k] || k) + '：' + judgeItemText(v);
  }).filter(Boolean).join('；').trim();
}

export function parseJudge(reply) {
  const text = String(reply || '').trim();
  if (!text) return { ok: false };
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return { ok: false };
  let data;
  try { data = JSON.parse(text.slice(a, b + 1)); } catch (e) { return { ok: false }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false };
  const keys = ['missing', 'added', 'changed', 'teaching'];
  const out = {};
  for (const k of keys) {
    const v = data[k];
    if (v == null) { out[k] = []; continue; }
    if (!Array.isArray(v)) return { ok: false };
    out[k] = v.map(judgeItemText).filter(Boolean).slice(0, 12);
  }
  if (!('missing' in data) && !('added' in data) && !('changed' in data)) return { ok: false };
  return { ok: true, data: out, raw: data };
}

/* 两份回译对比（W86）的 judge 输出：
   { a:{missing,added,changed,teaching}, b:{...}, both:[{type,text}], single:[{type,text,which}] }
   解析失败返回 { ok:false }，调用方按「无可解释」处理，绝不猜。 */
function normJudgeGroup(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (!('missing' in v) && !('added' in v) && !('changed' in v)) return null;
  const out = {};
  for (const k of ['missing', 'added', 'changed', 'teaching']) {
    const arr = v[k];
    if (arr == null) { out[k] = []; continue; }
    if (!Array.isArray(arr)) return null;
    out[k] = arr.map(judgeItemText).filter(Boolean).slice(0, 12);
  }
  return out;
}

function normCompareList(v, single) {
  if (v == null) return [];
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const it of v) {
    let type = '', text = '', which = single ? '' : 'both';
    if (typeof it === 'string') {
      text = it.trim();
      type = single ? '' : '差异';
    } else if (it && typeof it === 'object') {
      type = judgeItemText(it.type || it.kind || '') || '差异';
      text = judgeItemText(it.text || it.detail || it.note || it.description || '');
      if (single) {
        const w = String(it.which || it.side || it.source || '').trim().toUpperCase();
        which = w.charAt(0) === 'A' ? 'A' : (w.charAt(0) === 'B' ? 'B' : '');
        if (!which) continue;
      }
    }
    if (!text) continue;
    out.push({ type: type || '差异', text: text, which: which });
    if (out.length >= 12) break;
  }
  return out;
}

export function parseTwoJudge(reply) {
  const text = String(reply || '').trim();
  if (!text) return { ok: false };
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return { ok: false };
  let data;
  try { data = JSON.parse(text.slice(a, b + 1)); } catch (e) { return { ok: false }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false };
  const ga = normJudgeGroup(data.a), gb = normJudgeGroup(data.b);
  if (!ga || !gb) return { ok: false };
  const both = normCompareList(data.both, false);
  const single = normCompareList(data.single, true);
  if (both === null || single === null) return { ok: false };
  return { ok: true, data: { a: ga, b: gb, both: both, single: single }, raw: data };
}

/* 硬规则 + judge 合成最终判定。
   - 硬规则失败 → bad
   - judge 输出不可解析 → unknown（硬规则失败时仍保持 bad）
   - judge 有 missing / added / changed → bad
   - 只有 teaching 或 H5 软项 → partial
   - 全空 → ok */
export function combineVerdict(hardResult, judge) {
  const base = hardResult || { verdict: 'unknown', issues: [], hard: [], soft: [] };
  const issues = (base.issues || []).slice();
  const judgeData = judge && judge.ok ? judge.data : null;
  const judgeRaw = judge && judge.ok && judge.raw ? judge.raw : null;
  if (base.verdict === 'bad') {
    return { verdict: 'bad', issues: issues, judge: judgeData, judgeRaw: judgeRaw };
  }
  if (base.verdict === 'unknown') return { verdict: 'unknown', issues: issues, judge: null, judgeRaw: null };
  if (!judge || !judge.ok) return { verdict: 'unknown', issues: issues, judge: null, judgeRaw: null };
  const d = judge.data;
  const serious = [].concat(
    d.missing.map(x => ({ code: 'J1', detail: '漏译：' + x })),
    d.added.map(x => ({ code: 'J2', detail: '多出原文没有的内容：' + x })),
    d.changed.map(x => ({ code: 'J3', detail: '语义改变：' + x }))
  );
  const teaching = d.teaching.map(x => ({ code: 'J4', detail: '教学相关差异：' + x, soft: true }));
  issues.push.apply(issues, serious.concat(teaching));
  if (serious.length) return { verdict: 'bad', issues: issues, judge: d, judgeRaw: judgeRaw };
  if (teaching.length || base.soft.length) return { verdict: 'partial', issues: issues, judge: d, judgeRaw: judgeRaw };
  return { verdict: 'ok', issues: issues, judge: d, judgeRaw: judgeRaw };
}
