'use strict';

/* W98 读音 / 拼音核对核心（纯函数，不调用模型、不碰 env）。
 * 判定只依赖：原文、模型读到的读数、词典候选；模型之间互不合并，
 * 授权矩阵（contracts/quality-route.md §23）在这里用确定性代码实现。
 * 词典数据 reading_map.json 由 build/reading_dict.py 生成；
 * reading_overrides.json / reading_gates.json 真源在生成器 build/data/quality/，
 * 拷贝到 Worker src 后由 test-reading-sync.mjs 校 sha256。 */

import { READING_PROMPT_VERSION, READING_VALIDATOR_VERSION } from './prompts.js';
export { READING_PROMPT_VERSION, READING_VALIDATOR_VERSION };
import READING_MAP from './reading_map.json' with { type: 'json' };
import READING_OVERRIDES from './reading_overrides.json' with { type: 'json' };
import READING_GATES from './reading_gates.json' with { type: 'json' };

export const READING_DICT_VERSION = String((READING_MAP && READING_MAP.dictVersion) || 'v1');
export const READING_VERSION = Object.freeze({
  prompt: READING_PROMPT_VERSION,
  validator: READING_VALIDATOR_VERSION,
  dict: READING_DICT_VERSION
});
export const READING_MODES = [
  'qwen_gen_doubao_verify', 'doubao_gen_qwen_verify', 'dual_cross_score',
  'dictionary_first', 'single_model', 'local_only', 'auto_escalate'
];
export const DEFAULT_MODE = String((READING_GATES && READING_GATES.default_mode) || 'qwen_gen_doubao_verify');
export const READING_ROUTING = (READING_GATES && READING_GATES.routing) || {};
export const READING_MAX_BLOCKS = 6;
export const READING_ADMIN_MAX_BLOCKS = 20;
export const READING_SOURCE_MAX = 2000;
export const MAX_OPTIONS = 3;

export const STATUS_RANK = Object.freeze({
  verified: 0, dict_checked: 1, likely: 2, ambiguous: 3, unverified: 4
});

const JA_MAP = (READING_MAP && READING_MAP.ja) || {};
const ZH_MAP = (READING_MAP && READING_MAP.zh) || {};
const JA_OVR = (READING_OVERRIDES && READING_OVERRIDES.ja) || {};
const ZH_OVR = (READING_OVERRIDES && READING_OVERRIDES.zh) || {};
const JA_PHRASES = JA_OVR.phrases || {};
const ZH_PHRASES = ZH_OVR.phrases || {};
const JA_WORDS = JA_OVR.words || {};
const ZH_WORDS = ZH_OVR.words || {};

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function maxKeyLen(...objs) {
  let m = 0;
  for (const obj of objs) {
    for (const k in obj) if (hasOwn(obj, k) && k.length > m) m = k.length;
  }
  return m;
}
const JA_PHRASE_MAX = maxKeyLen(JA_PHRASES);
const JA_WORD_MAX = Math.max(maxKeyLen(JA_MAP), maxKeyLen(JA_WORDS));
const ZH_PHRASE_MAX = maxKeyLen(ZH_PHRASES);
const ZH_WORD_MAX = Math.max(maxKeyLen(ZH_MAP), maxKeyLen(ZH_WORDS));
const COMBOS_MAX = 12;

/* ---------- 归一化 ---------- */
export function nfkc(s) {
  const v = String(s == null ? '' : s);
  return typeof v.normalize === 'function' ? v.normalize('NFKC') : v;
}

export function toHiragana(s) {
  return String(s || '').replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function lettersOnly(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function normJaReading(s) {
  return lettersOnly(toHiragana(nfkc(s)));
}
export function normPinyin(s) {
  const v = nfkc(s).toLowerCase().replace(/u:/g, 'ü').replace(/\b([a-z]+)v/g, '$1ü');
  return lettersOnly(v);
}
export function normReading(lang, s) {
  return lang === 'zh' ? normPinyin(s) : normJaReading(s);
}

export function isClassicalGenre(genre) {
  const g = String(genre || '');
  return /classical|poetic|waka|和歌|古典|江戸|江户|文语|文語|古文|古語|古语/i.test(g);
}

const END_RE = /[。！？!?]/;
const CLOSE_RE = /[」』）)】》"”’]/;

export function splitSentences(text) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const out = [];
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\n') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
    if (END_RE.test(ch) || (ch === '.' && (i + 1 >= s.length || /\s/.test(s[i + 1])))) {
      while (i + 1 < s.length && CLOSE_RE.test(s[i + 1])) buf += s[++i];
      if (buf.trim()) out.push(buf.trim());
      buf = '';
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/* ---------- 四栏双语块解析（门 0） ---------- */
const FIELD_ALIASES = {
  ja2zh: {
    source: ['日文原文', '原文', '日语原文', '日文'],
    reading: ['日文假名', '假名', '读音', '日语假名', '假名读音'],
    explain: ['日语解说', '解説', '解说', '日语解説', '日本語解説'],
    translation: ['中文意思', '中文译文', '中文释义', '中文']
  },
  zh2ja: {
    source: ['中文原文', '原文', '中文'],
    reading: ['中文拼音', '拼音', '汉语拼音'],
    explain: ['中文解说', '解说', '解説'],
    translation: ['日语意思', '日语译文', '日本語訳', '日语', '日文译文']
  },
  note: ['補足', '补足', '补充', '备注', '小提示', '提示'],
  readingExtra: ['読み', '读音补充']
};

function fieldAliasMap(dir) {
  const table = FIELD_ALIASES[dir] || FIELD_ALIASES.ja2zh;
  const out = Object.create(null);
  for (const key of ['source', 'reading', 'explain', 'translation']) {
    for (const a of (table[key] || [])) out[a] = key;
  }
  for (const a of FIELD_ALIASES.note) out[a] = 'note';
  for (const a of FIELD_ALIASES.readingExtra) out[a] = 'readingExtra';
  return out;
}

export function stripFences(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((ln) => !/^\s*```/.test(ln))
    .join('\n');
}

function cleanLabel(raw) {
  return String(raw || '')
    .replace(/^[\s【\[*`]+|[\s】\]*`:：]+$/g, '')
    .replace(/^\d+\s*[.、．]\s*/, '')
    .trim();
}

function parseFieldLine(line, aliases) {
  const m = /^\s*(?:[-*·]\s*)?([^\s:：]{1,16})\s*[:：]\s*(.*)$/.exec(line);
  if (!m) return null;
  const label = cleanLabel(m[1]);
  const key = aliases[label];
  if (!key) return null;
  return { key, value: m[2].trim() };
}

function blockStart(line) {
  const t = line.trim();
  if (!t) return null;
  let m = /^#{1,4}\s*(\d{1,2})\b\s*(.*)$/.exec(t);
  if (m) return { n: parseInt(m[1], 10), title: (m[2] || '').trim() };
  m = /^(\d{1,2})\s*[、．.)）]\s*(.*)$/.exec(t);
  if (m && m[2] && /[：:]/.test(m[2]) === false && /^[\u3040-\u30ff\u4e00-\u9fff]/.test(m[2])) {
    return { n: parseInt(m[1], 10), title: m[2].trim() };
  }
  return null;
}

function isSeparator(line) {
  return /^\s*(?:-{3,}|—{3,}|_{3,}|={3,})\s*$/.test(line);
}

/* 解析助手回复里的四栏块；容错缺栏、截断、块外散文、代码围栏。
   返回 { dir, blocks:[{id,n,title,source,reading,explain,translation,note}], preamble, tail, ok, complete } */
export function parseFourFieldBlocks(text, opts) {
  const dir = opts && opts.dir === 'zh2ja' ? 'zh2ja' : 'ja2zh';
  const aliases = fieldAliasMap(dir);
  const lines = stripFences(text).split('\n');
  const blocks = [];
  const pre = [];
  let cur = null;
  let lastKey = '';
  let tail = [];
  let numbered = lines.some((ln) => /^\s*#{1,4}\s*\d/.test(ln) || /^\s*\d{1,2}\s*[、．.)）]\s*\S/.test(ln));

  const push = () => {
    if (!cur) return;
    cur.source = cur.source.trim();
    cur.reading = cur.reading.trim();
    cur.explain = cur.explain.trim();
    cur.translation = cur.translation.trim();
    cur.note = cur.note.trim();
    cur.readingExtra = cur.readingExtra.trim();
    if (cur.source || cur.reading || cur.translation || cur.explain) blocks.push(cur);
    cur = null;
    lastKey = '';
  };
  const startBlock = (n, title) => {
    push();
    cur = {
      id: String(n), n: n, title: title || '', source: '', reading: '',
      explain: '', translation: '', note: '', readingExtra: ''
    };
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const start = blockStart(line);
    if (start) { startBlock(start.n, start.title); continue; }
    if (isSeparator(line)) { push(); continue; }
    if (!numbered && /^\s*[#＃]+\s*$/.test(trimmed)) { push(); continue; }
    const field = parseFieldLine(line, aliases);
    if (field) {
      if (!cur) {
        if (field.key === 'source' && blocks.length === 0) {
          startBlock(1, '');
        } else if (blocks.length === 0) {
          pre.push(line);
          continue;
        } else {
          // 块外散文字段：作为最后一个块的补充
          cur = blocks.pop();
          cur[field.key] = (cur[field.key] ? cur[field.key] + '\n' : '') + field.value;
          blocks.push(cur);
          cur = null;
          continue;
        }
      }
      if (cur[field.key]) cur[field.key] += '\n' + field.value;
      else cur[field.key] = field.value;
      lastKey = field.key;
      continue;
    }
    if (cur) {
      if (!trimmed) continue;
      if (lastKey) cur[lastKey] += '\n' + trimmed;
      else cur.title = cur.title ? cur.title + ' ' + trimmed : trimmed;
    } else if (blocks.length === 0) {
      pre.push(line);
    } else {
      tail.push(line);
    }
  }
  push();
  const complete = blocks.some((b) => b.source && b.reading);
  return {
    dir: dir,
    blocks: blocks,
    preamble: pre.join('\n').trim(),
    tail: tail.join('\n').trim(),
    ok: blocks.length > 0,
    complete: complete
  };
}

/* ---------- 词典候选 ---------- */
function normalizeChoice(o) {
  const reading = String((o && (o.kana || o.reading || o.pinyin)) || '').trim();
  return {
    reading: reading,
    label: String((o && o.label) || '').trim(),
    gated: String((o && o.gated) || '').trim(),
    note: String((o && o.note) || '').trim(),
    default: !!(o && o.default)
  };
}

function normalizeChoices(list) {
  return (Array.isArray(list) ? list : []).map(normalizeChoice).filter((c) => c.reading);
}

function wordInfo(surface, map, ovr) {
  if (hasOwn(ovr, surface)) {
    const w = ovr[surface];
    if (Array.isArray(w.options)) {
      const opts = normalizeChoices(w.options);
      if (opts.length) { opts[0].default = true; return opts; }
    }
    if (Array.isArray(w.readings) && w.readings.length) {
      return w.readings.map((r, i) => ({ reading: r, label: i ? '多读常见' : '', gated: '', note: '', default: i === 0 }));
    }
  }
  if (hasOwn(map, surface)) {
    const list = map[surface];
    if (Array.isArray(list) && list.length) {
      return list.map((r, i) => ({ reading: r, label: i ? '多读常见' : '', gated: '', note: '', default: i === 0 }));
    }
  }
  return null;
}

function phraseInfo(surface, phrases) {
  if (!hasOwn(phrases, surface)) return null;
  const p = phrases[surface];
  const opts = normalizeChoices(p.options || p.readings || []);
  if (!opts.length) return null;
  let defIdx = opts.findIndex((o) => o.default);
  if (defIdx < 0 && p.default) {
    const n = normReading(p.lang === 'zh' ? 'zh' : 'ja', p.default);
    defIdx = opts.findIndex((o) => normReading(p.lang === 'zh' ? 'zh' : 'ja', o.reading) === n);
  }
  if (defIdx < 0) defIdx = 0;
  opts.forEach((o, i) => { o.default = i === defIdx; });
  return opts;
}

const PUNCT_RE = /[\s\u3000、。，．.,!！?？;；:："“”'‘’「」『』（）()\[\]【】<>《》〈〉…‥・·〜～—–\-_/\\|@#%&*+=~]/;
const KANA_RE = /[\u3041-\u3096\u30a1-\u30fa\u30fc]/;

function ovrTables(lang, ovrDoc) {
  const isZh = lang === 'zh';
  const base = isZh ? { words: ZH_WORDS, phrases: ZH_PHRASES } : { words: JA_WORDS, phrases: JA_PHRASES };
  if (!ovrDoc || typeof ovrDoc !== 'object') return { words: base.words, phrases: base.phrases, extraWords: 0, extraPhrases: 0 };
  const o = ovrDoc[isZh ? 'zh' : 'ja'] || {};
  const ow = (o.words && typeof o.words === 'object') ? o.words : {};
  const op = (o.phrases && typeof o.phrases === 'object') ? o.phrases : {};
  return {
    words: Object.keys(ow).length ? Object.assign({}, base.words, ow) : base.words,
    phrases: Object.keys(op).length ? Object.assign({}, base.phrases, op) : base.phrases,
    extraWords: maxKeyLen(ow), extraPhrases: maxKeyLen(op)
  };
}

function tokenize(source, lang, ovrDoc) {
  const isZh = lang === 'zh';
  const map = isZh ? ZH_MAP : JA_MAP;
  const t = ovrTables(lang, ovrDoc);
  const ovr = t.words;
  const phrases = t.phrases;
  const phraseMax = Math.max(isZh ? ZH_PHRASE_MAX : JA_PHRASE_MAX, t.extraPhrases);
  const wordMax = Math.max(isZh ? ZH_WORD_MAX : JA_WORD_MAX, t.extraWords);
  const units = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    let hit = null;
    for (let len = Math.min(phraseMax, n - i); len >= 1; len--) {
      const sub = source.slice(i, i + len);
      const opts = phraseInfo(sub, phrases);
      if (opts) { hit = { type: 'phrase', surface: sub, options: opts }; break; }
    }
    if (!hit) {
      for (let len = Math.min(wordMax, n - i); len >= 1; len--) {
        const sub = source.slice(i, i + len);
        const opts = wordInfo(sub, map, ovr);
        if (opts) { hit = { type: 'word', surface: sub, options: opts }; break; }
      }
    }
    if (hit) { units.push(hit); i += hit.surface.length; continue; }
    const ch = source[i];
    if (PUNCT_RE.test(ch)) { units.push({ type: 'punct', surface: ch }); i++; continue; }
    if (!isZh && KANA_RE.test(ch)) {
      const code = ch.charCodeAt(0);
      const isKatakana = code >= 0x30a1 && code <= 0x30fa;
      units.push({ type: 'kana', surface: ch, reading: isKatakana ? toHiragana(ch) : ch });
      i++;
      continue;
    }
    units.push({ type: 'unknown', surface: ch });
    i++;
  }
  return units;
}

function firstChoice(unit) {
  if (unit.type === 'punct') return { reading: unit.surface, label: '', gated: '', default: true };
  if (unit.type === 'kana') return { reading: unit.reading, label: '', gated: '', default: true };
  if (unit.type === 'unknown') return { reading: '', label: '', gated: '', default: true };
  const opts = unit.options || [];
  return opts.find((o) => o.default) || opts[0] || { reading: '', label: '', gated: '', default: true };
}

function buildFromUnits(units, lang) {
  const unknown = units.filter((u) => u.type === 'unknown');
  const covered = unknown.length === 0 && units.length > 0;
  const defaultReading = units.map((u) => firstChoice(u).reading).join('');
  let combos = [{ reading: '', label: '', gated: '', note: '' }];
  let overflow = false;
  for (const u of units) {
    const choices = u.type === 'punct' ? [{ reading: u.surface, label: '', gated: '', default: true }]
      : u.type === 'kana' ? [{ reading: unitKana(u), label: '', gated: '', default: true }]
      : u.type === 'unknown' ? [{ reading: '', label: '', gated: '', default: true }]
      : (u.options || []).map((o) => ({ reading: o.reading, label: o.label || '', gated: o.gated || '', note: o.note || '', default: !!o.default }));
    if (combos.length * choices.length > COMBOS_MAX) { overflow = true; break; }
    const next = [];
    for (const c of combos) {
      for (const ch of choices) {
        const label = ch.label || (c.label && ch.default ? c.label : '') || '';
        const sep = (lang === 'zh' && c.reading && ch.reading && !PUNCT_RE.test(c.reading.slice(-1)) && !PUNCT_RE.test(ch.reading[0])) ? ' ' : '';
        next.push({
          reading: c.reading + sep + ch.reading,
          label: c.label && ch.label ? (c.label === ch.label ? c.label : '多读常见') : (c.label || ch.label || ''),
          gated: c.gated || ch.gated || '',
          note: c.note || ch.note || ''
        });
      }
    }
    combos = next;
  }
  let candidates;
  if (overflow || !covered) {
    candidates = covered ? [{ reading: defaultReading, label: '', gated: '', note: '', default: true }] : [];
  } else {
    const seen = new Set();
    candidates = [];
    for (const c of combos) {
      const key = normReading(lang, c.reading);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ reading: c.reading, label: c.label, gated: c.gated, note: c.note, default: false });
    }
    const dNorm = normReading(lang, defaultReading);
    let hit = false;
    for (const c of candidates) {
      if (normReading(lang, c.reading) === dNorm) { c.default = true; hit = true; break; }
    }
    if (!hit && candidates[0]) candidates[0].default = true;
  }
  return {
    lang: lang,
    covered: covered,
    ambiguous: overflow || candidates.length > 1,
    overflow: overflow,
    defaultReading: covered ? defaultReading : '',
    candidates: candidates,
    unknown: unknown.map((u) => u.surface).join('')
  };
}

function unitKana(u) { return u.reading; }

export function dictCandidates(lang, source, ovrDoc) {
  const lg = lang === 'zh' ? 'zh' : 'ja';
  const units = tokenize(String(source || ''), lg, ovrDoc);
  const out = buildFromUnits(units, lg);
  out.source = String(source || '');
  return out;
}

/* 粗分类：给 auto_escalate 路由用。 */
export function classifyBlockDict(lang, source, claimed, genre, ovrDoc) {
  const sents = splitSentences(source);
  const claims = splitSentences(claimed || '');
  const classicalGenre = isClassicalGenre(genre);
  let multi = false;
  let oov = false;
  let cls = false;
  let conflict = false;
  if (claims.length !== sents.length) return 'conflict';
  sents.forEach((s, i) => {
    const d = dictCandidates(lang, s, ovrDoc);
    if (!d.covered) { oov = true; return; }
    if (d.ambiguous || d.candidates.length > 1) multi = true;
    if (d.candidates.some((c) => c.gated === 'classical')) cls = true;
    const claimedNorm = normReading(lang, claims[i] || '');
    const hit = d.candidates.some((c) => normReading(lang, c.reading) === claimedNorm);
    if (!hit) conflict = true;
  });
  if (oov) return 'oov';
  if (cls && !classicalGenre) return 'classical';
  if (multi) return 'dict_multi';
  if (conflict) return 'conflict';
  return 'dict_unique';
}

export function routeTarget(category) {
  return READING_ROUTING[category] || DEFAULT_MODE;
}

