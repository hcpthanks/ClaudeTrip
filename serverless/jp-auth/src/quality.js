'use strict';

import { nfkcText, numbersIn } from './verify.js';

/* 质量门（Worker 侧）
 *
 * 门 1：normalizeCues —— 合并口语碎片、按词级时间戳拆长句、清理过紧间隔。
 * 门 3：validateTranslation / validateExplanation —— 确定性规则，不调模型。
 *
 * 和 build/quality_cues.py、build/quality_pipeline.py 保持同一套阈值与判定；
 * 改这里必须同步改 Python，并在 music bofang/tests/test_quality_*.py 与
 * test-quality.mjs 里补用例。
 */

export const CUE_MIN_MS = 800;
export const CUE_MAX_MS = 7000;
export const CUE_HARD_MAX_MS = 12000;
export const CUE_GAP_MS = 120;
export const CUE_KEEP_GAP_MS = 150;
export const CUE_MERGE_GAP_MS = 300;

/* W72：fun-asr 实测 words[].confidence（0..1）。按字数加权平均，低于阈值标 low_conf；
   太短的应答词不标（碎片另有 tiny_text）。阈值用 2026-12-17 两条真实转写分布校准。 */
export const LOW_CONF_THRESHOLD = 0.55;
const LOW_CONF_MIN_CHARS = 3;
/* W72：fun-asr 即时热词 parameters.vocabulary 的限额（阿里云文档：≤2000 词，权重 1~5，
   单条 ≤15 字符）；这里只从用户术语表取，数量封顶 200。 */
const HOTWORD_MAX = 200;
const HOTWORD_MAX_LEN = 15;
const HOTWORD_WEIGHT = 4;

/* W71：cue 风险标记（落 ingest_cues.flags）。新增标记必须同步改契约。 */
export const CUE_FLAG_LIST = [
  'long_unfixed', 'lang_conflict', 'tiny_text', 'dup_text',
  'term_fixed', 'low_conf', 'no_words'
];
/* 独立应答词，即使 ≤2 字符也不算漏识 */
const TINY_REPLIES = ['うん', 'ううん', 'はい', 'ええ', 'いいえ', 'でも', 'あの', 'えっ', 'あっ', 'ん',
  '嗯', '啊', '对', '是', '好', '那个'];

export function addCueFlag(cue, flag) {
  if (!cue || CUE_FLAG_LIST.indexOf(flag) < 0) return false;
  const cur = Array.isArray(cue.flags) ? cue.flags : [];
  if (cur.indexOf(flag) >= 0) return false;
  cue.flags = cur.concat(flag);
  return true;
}

/* 白名单过滤 + 去重（接受数组或 JSON 字符串）。 */
export function sanitizeCueFlags(value) {
  let arr = value;
  if (typeof value === 'string') {
    try { arr = JSON.parse(value); } catch (e) { arr = []; }
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  arr.forEach(function (f) {
    const s = String(f || '');
    if (CUE_FLAG_LIST.indexOf(s) >= 0 && out.indexOf(s) < 0) out.push(s);
  });
  return out;
}

function flagBare(text) {
  return String(text == null ? '' : text)
    .replace(/[\s。、，,.!?！？「」『』]/g, '').toLowerCase();
}

/* 句级置信度：有 confidence 的词按字数加权平均；没有就是 null。 */
function cueConfidence(cue) {
  let sum = 0;
  let weight = 0;
  for (const w of (cue.words || [])) {
    const c = w && typeof w.confidence === 'number' ? w.confidence : NaN;
    /* W73：qwen-audio filetrans 的 confidence 固定返回 0.0 占位，按缺失处理，不能全标 low_conf */
    if (!isFinite(c) || c <= 0) continue;
    const n = String(w.text || '').replace(/\s/g, '').length || 1;
    sum += c * n;
    weight += n;
  }
  return weight ? sum / weight : null;
}

/* normalizeCues 之后的确定性风险标记：碎片、相邻重复、缺词级时间轴、低置信。 */
export function collectCueFlags(cues) {
  let prev = '';
  (cues || []).forEach(function (cue) {
    const bare = flagBare(cue.text);
    if (bare.length <= 2 && TINY_REPLIES.indexOf(bare) < 0) addCueFlag(cue, 'tiny_text');
    if (bare && bare === prev) addCueFlag(cue, 'dup_text');
    prev = bare;
    if ((!cue.words || !cue.words.length) && (cue.end_ms - cue.start_ms) > 3000) addCueFlag(cue, 'no_words');
    const conf = cueConfidence(cue);
    if (conf != null && conf < LOW_CONF_THRESHOLD && bare.length >= LOW_CONF_MIN_CHARS) {
      addCueFlag(cue, 'low_conf');
    }
  });
  return cues || [];
}

export function markAllCueFlags(cues, flag) {
  (cues || []).forEach(function (cue) { addCueFlag(cue, flag); });
  return cues || [];
}

/* ---------- W71：ASR 后处理确定性别名表 ---------- */

function parseAsrFix(fixText) {
  const pairs = [];
  String(fixText || '').replace(/\r/g, '').split('\n').forEach(function (line) {
    const s = line.trim();
    if (!s) return;
    const at = s.indexOf('=');
    if (at <= 0 || at === s.length - 1) return;
    const from = s.slice(0, at).trim();
    const to = s.slice(at + 1).trim();
    if (!from || !to || from === to || from.length > 80 || to.length > 80) return;
    pairs.push([from, to]);
  });
  return pairs;
}

/* 拉丁字母数字的误写要求两侧不是字母数字（避免把 warped 里的 warp 换掉）；
   假名 / 汉字串按用户写明的原样替换（日语没有空格，句子里的词总挨着助词）。 */
function asciiWordChar(ch) {
  return /[A-Za-z0-9]/.test(ch || '');
}

export function applyAsrFix(cues, fixText) {
  const pairs = parseAsrFix(fixText);
  if (!pairs.length) return cues || [];
  (cues || []).forEach(function (cue) {
    let text = String(cue.text || '');
    let changed = false;
    pairs.forEach(function (p) {
      const from = p[0], to = p[1];
      const needLeft = asciiWordChar(from[0]);
      const needRight = asciiWordChar(from[from.length - 1]);
      let out = '';
      let i = 0;
      while (i < text.length) {
        if (text.slice(i, i + from.length) === from
          && (!needLeft || i === 0 || !asciiWordChar(text[i - 1]))
          && (!needRight || i + from.length >= text.length || !asciiWordChar(text[i + from.length]))) {
          out += to;
          i += from.length;
          changed = true;
        } else {
          out += text[i];
          i += 1;
        }
      }
      text = out;
    });
    if (changed) {
      cue.text = text.slice(0, 800);
      addCueFlag(cue, 'term_fixed');
    }
  });
  return cues || [];
}

const GENRES = ['speech', 'song', 'news', 'book', 'unit'];

/* ---------- W72：术语表 → fun-asr 即时热词 ---------- */

/* 从 glossary（原文=译文 / 名字|译名|…）与 asr_fix（误写=正写）抽出应被正确识别的源语词。
   只做词表偏置，不改写结果；超过 15 字符或含分隔符的词条丢弃（阿里云热词规范）。 */
export function hotwordsFromTerms(glossary, fix) {
  const out = {};
  const add = (raw) => {
    const w = String(raw || '').trim();
    if (!w || w.length > HOTWORD_MAX_LEN || /[=|\n\r]/.test(w)) return;
    if (Object.prototype.hasOwnProperty.call(out, w)) return;
    if (Object.keys(out).length >= HOTWORD_MAX) return;
    out[w] = HOTWORD_WEIGHT;
  };
  String(glossary || '').replace(/\r/g, '').split('\n').forEach((line) => {
    const s = line.trim();
    if (!s || /[：:]$/.test(s)) return;  /* 段标题「术语（原文=译文）：」不是词 */
    const bar = s.indexOf('|');
    if (bar > 0) { add(s.slice(0, bar)); return; }
    const at = s.indexOf('=');
    if (at > 0) add(s.slice(0, at));
  });
  const fixedFrom = [];
  String(fix || '').replace(/\r/g, '').split('\n').forEach((line) => {
    const s = line.trim();
    const at = s.indexOf('=');
    if (at <= 0) return;
    const from = s.slice(0, at).trim();
    const to = s.slice(at + 1).trim();
    if (from && to && from !== to) fixedFrom.push(from);
    add(to);
  });
  /* 已被用户纠正的误写不再当热词，否则会把错字又推回去 */
  fixedFrom.forEach((w) => { delete out[w]; });
  return out;
}

/* ---------- W73：账号级术语 / 纠错跨任务继承 ---------- */

/* 同一键（术语看 '=' 或 '|' 左侧；纠错看 '=' 左侧）以 extra（当前任务已填）为准，
   其余按出现顺序保留；段标题行（以冒号结尾）去重保留一次。 */
function termLineKey(line) {
  const bar = line.indexOf('|');
  const at = line.indexOf('=');
  if (bar > 0 && (at < 0 || bar < at)) return line.slice(0, bar).trim();
  if (at > 0) return line.slice(0, at).trim();
  return line;
}

function mergeTermLines(baseText, extraText) {
  const out = [];
  const pos = new Map();
  const heads = new Set();
  const push = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return;
    if (/[：:]$/.test(s)) {
      if (!heads.has(s)) { heads.add(s); out.push(s); }
      return;
    }
    const key = termLineKey(s);
    if (!key) return;
    if (pos.has(key)) { out[pos.get(key)] = s; return; }
    pos.set(key, out.length);
    out.push(s);
  };
  String(baseText || '').replace(/\r/g, '').split('\n').forEach(push);
  String(extraText || '').replace(/\r/g, '').split('\n').forEach(push);
  return out.join('\n');
}

export function mergeGlossary(baseText, extraText) {
  return mergeTermLines(baseText, extraText);
}

export function mergeAsrFix(baseText, extraText) {
  return mergeTermLines(baseText, extraText);
}

/* ---------- W73：Qwen-Audio ASR 结果适配 ---------- */

/* qwen-audio-3.1-asr-flash（多模态生成接口）返回 {sentence:{text, begin_time, end_time, words:[...]}}，
   词自带 punctuation（。！？）。按句末标点把词拼回句子，转成 fun-asr 的
   {sentences, content_duration_in_milliseconds} 形状，后续仍走 cuesFromTranscript。
   英文词的空格已含在词文本里（如 ' maybe'），这里只做拼接不再补空格。 */
function qwenWordsOf(rawWords) {
  return (Array.isArray(rawWords) ? rawWords : []).filter((w) => {
    if (!w || !String(w.text || '').trim()) return false;
    const a = Number(w.begin_time), b = Number(w.end_time);
    return isFinite(a) && isFinite(b) && b > a;
  });
}

/* 按句末标点把词拼回句子（同步 3.1 与 filetrans 共用）。 */
function qwenSentenceChunks(words) {
  const sentences = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const text = run.map((w) => String(w.text || '') + String(w.punctuation || '')).join('').trim();
    if (text) {
      sentences.push({
        begin_time: run[0].begin_time, end_time: run[run.length - 1].end_time,
        text: text, words: run.slice()
      });
    }
    run = [];
  };
  for (const w of words) {
    run.push(w);
    if (/[。！？!?]/.test(String(w.punctuation || ''))) flush();
  }
  flush();
  return sentences;
}

export function qwenTranscript(payload) {
  const src = payload && (payload.sentence || (payload.output && payload.output.sentence));
  if (!src || !Array.isArray(src.words)) return null;
  const words = qwenWordsOf(src.words);
  if (!words.length) return null;
  const sentences = qwenSentenceChunks(words);
  if (!sentences.length) return null;
  const usage = (payload && payload.usage) || {};
  const dur = Number(usage.duration);
  const endMs = Number(src.end_time) || sentences[sentences.length - 1].end_time;
  return {
    sentences: sentences,
    content_duration_in_milliseconds: Math.round(isFinite(dur) && dur > 0 ? dur * 1000 : endMs)
  };
}

/* W73：qwen-audio-3.1-asr-flash-filetrans 的转写 JSON 把句子切成无标点的短语碎片
   （例如把「熱い涙や恋の叫びも」拆成 4 段），直接落库会得到几十条碎字幕。
   这里把相邻短语按时间贪心合并到 ≤ CUE_MAX_MS（7 秒），超过再开新句；
   保留原词的 confidence / punctuation，后续仍走 cuesFromTranscript。 */
export function qwenFiletransTranscript(t0) {
  const src = (t0 && typeof t0 === 'object') ? t0 : {};
  const parts = [];
  for (const s of (Array.isArray(src.sentences) ? src.sentences : [])) {
    const text = String((s && s.text) || '').trim();
    const a = Number(s && s.begin_time), b = Number(s && s.end_time);
    if (!text || !isFinite(a) || !isFinite(b) || b <= a) continue;
    parts.push({
      begin_time: a, end_time: b, text: text,
      words: (Array.isArray(s.words) ? s.words : []).filter(w => w && String(w.text || '').trim())
    });
  }
  if (!parts.length) return src;
  const merged = [];
  let cur = null;
  const start = (s) => ({ begin_time: s.begin_time, end_time: s.end_time, text: s.text, words: s.words.slice() });
  for (const s of parts) {
    if (!cur) { cur = start(s); continue; }
    if (s.end_time - cur.begin_time <= CUE_MAX_MS && !/[。！？!?]$/.test(cur.text)) {
      cur.end_time = Math.max(cur.end_time, s.end_time);
      cur.text = (cur.text + s.text).trim();
      cur.words = cur.words.concat(s.words);
    } else {
      merged.push(cur);
      cur = start(s);
    }
  }
  if (cur) merged.push(cur);
  const dur = Number(src.content_duration_in_milliseconds) ||
    Number(merged[merged.length - 1].end_time) || 0;
  return Object.assign({}, src, {
    sentences: merged,
    content_duration_in_milliseconds: dur
  });
}

/* 只收「中文简体专用、日语不用」的字；「了」「都」「也」「所」「以」这类
   日语里也出现的字不能放进来，否则京都、完了、以上都会误报。 */
const CN_ONLY = /[这们说时过还对这个么很没什怎为吧呢啊哦哎呀嘛啦呗咋啥咱甭个儿吗]/;
const KANA = /[぀-ヿ]/;

/* 引用比对前去掉空白和标点；中文逗号 / 日文逗号的差异不该判失败。 */
function quoteNorm(value) {
  return String(value == null ? '' : value)
    .replace(/[\s。、，,.!?！？「」『』“”"'：:；;（）()—-]/g, '');
}

export function normalizeGenre(value) {
  const g = String(value || '').trim().toLowerCase();
  return GENRES.indexOf(g) >= 0 ? g : 'speech';
}

/* 讲解方向以素材语言为唯一可信来源：中文素材→日文讲解，日文素材→中文讲解。
   客户端传的 explainLang（旧页面、其他入口、未刷新客户端）只记录不采信；
   与素材方向冲突时直接忽略，不报错、不阻断请求。 */
export function resolveExplainLang(from) {
  return from === 'zh' ? 'ja' : 'zh';
}

/* 讲解语言：读者 / UI 语言，和素材语言无关。 */
export function normalizeExplainLang(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v.indexOf('ja') === 0) return 'ja';
  if (v.indexOf('zh') === 0 || v.indexOf('cn') === 0) return 'zh';
  return '';
}

/* 体裁规则追加在通用系统提示词后面；方向不同，措辞不同。 */
export function genreRule(genre, toJa) {
  const g = normalizeGenre(genre);
  if (g === 'book') {
    return toJa
      ? '这是中文文学原文。叙述用书面语（だ・である体），保留叙述节奏、时态和引号；对话按人物身份和现场语气译；不要改成网络口语，不要补写背景。'
      : '这是文学书籍原文。叙述用书面语，保留原文的叙述节奏、时态和引号；对话按人物身份和现场语气译；不要改成网络口语，不要补写背景。';
  }
  if (g === 'news') {
    return toJa
      ? '这是新闻/解说。术语、数字和事实顺序必须准确，不加评论，不替说话人下结论。'
      : '这是新闻/解说。术语、数字和事实顺序必须准确，不加评论，不替说话人下结论。';
  }
  if (g === 'unit') {
    return toJa
      ? '这是日语学习单元的例句。直译优先，保留原句语法结构；不要合并句子，不要为了通顺改掉正在教学的句型。'
      : '这是日语学习单元的例句。直译优先，保留原句语法结构；不要合并句子，不要为了通顺改掉正在教学的句型。';
  }
  if (g === 'song') {
    return toJa
      ? '这是歌词。保留意象和可唱的短句，允许省略主语；不要扩写，不要解释歌词。'
      : '这是歌词。保留意象和可唱的短句，允许省略主语；不要扩写，不要解释歌词。';
  }
  return toJa
    ? '这是口语字幕。保留停顿、犹豫和语气词（あの、ええと、うん）；不要改成书面语，不要补全没说出口的话；中文语气词必须译成日语语气词，不能保留任何中文字符。'
    : '这是口语字幕。保留停顿、犹豫和语气词（嗯、那个、就是）；不要改成书面语，不要补全没说出口的话。';
}

/* 体裁提示：内容看素材语言，措辞看讲解语言（读者 / UI 语言）。 */
const EXPLAIN_GENRE_RULES = {
  'book|ja|zh': '本句来自文学书籍：优先讲影响理解的助词、助动词和文语残留（如「である」「ぬ」「けり」）。',
  'book|ja|ja': '本句は文学作品の原文：理解に効く助詞・助動詞・文語の名残（「である」「ぬ」「けり」など）を優先して扱う。',
  'book|zh|zh': '本句来自中文文学作品：优先讲「的、了、在、把、被、过、吧」这类影响理解的虚词和句式。',
  'book|zh|ja': '本句は中国語の文学作品：理解に効く「的・了・在・把・被・過・吧」などの虚詞と構文を優先して扱う。',
  'news|ja|zh': '本句来自新闻：先讲清专有名词、数字和事实关系。',
  'news|ja|ja': '本句はニュース：固有名詞・数字・事実関係を正確に。',
  'news|zh|zh': '本句来自中文新闻：先讲清专有名词、数字和事实关系。',
  'news|zh|ja': '本句は中国語のニュース：固有名詞・数字・事実関係を正確に。',
  'unit|ja|zh': '本句是学习单元例句：围绕本单元的目标句型讲解。',
  'unit|ja|ja': '本句は学習ユニットの例文：このユニットの目標文法を中心に説明する。',
  'unit|zh|zh': '本句是学习单元例句：围绕本单元的目标句型讲解。',
  'unit|zh|ja': '本句は学習ユニットの例文：このユニットの目標文法を中心に説明する。',
  'song|ja|zh': '本句来自歌词：讲清省略、倒装和歌词特有的说法。',
  'song|ja|ja': '本句は歌詞：省略や倒置、歌詞特有の言い回しを説明する。',
  'song|zh|zh': '本句来自歌词：讲清省略、倒装和歌词特有的说法。',
  'song|zh|ja': '本句は歌詞：省略や倒置、歌詞特有の言い回しを説明する。'
};

export function explainGenreRule(genre, fromZh, explainZh) {
  const key = normalizeGenre(genre) + '|' + (fromZh ? 'zh' : 'ja') + '|' + (explainZh ? 'zh' : 'ja');
  return EXPLAIN_GENRE_RULES[key] || '';
}

/* ---------- 门 1：cues 规范化 ---------- */

function toWord(raw) {
  const text = String((raw && raw.text) || '');
  const start = Number(raw && raw.begin_time);
  const end = Number(raw && raw.end_time);
  if (!text.trim() || !isFinite(start) || !isFinite(end) || end <= start) return null;
  const conf = Number(raw && raw.confidence);
  return {
    start_ms: Math.round(start),
    end_ms: Math.round(end),
    text,
    punctuation: String((raw && raw.punctuation) || ''),
    confidence: isFinite(conf) && conf > 0 ? conf : null
  };
}

export function cueFromSentence(sentence) {
  const text = String((sentence && sentence.text) || '').trim();
  const start = Number(sentence && sentence.begin_time);
  const end = Number(sentence && sentence.end_time);
  if (!text || !isFinite(start) || !isFinite(end) || end <= start) return null;
  const words = [];
  for (const raw of (Array.isArray(sentence.words) ? sentence.words : [])) {
    const w = toWord(raw);
    if (w) words.push(w);
  }
  return {
    start_ms: Math.round(start),
    end_ms: Math.round(end),
    text: text.slice(0, 800),
    words,
    flags: []
  };
}

/* 日文直接拼；英文词之间补空格。 */
function joinWords(words) {
  let out = '';
  for (const word of words) {
    const piece = String(word.text || '') + String(word.punctuation || '');
    if (out && /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(piece)) out += ' ';
    out += piece;
  }
  return out.trim();
}

function joinText(a, b) {
  if (!a) return b;
  if (!b) return a;
  return /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? a + ' ' + b : a + b;
}

function duration(cue) {
  return cue.end_ms - cue.start_ms;
}

function mergeShort(cues, minMs, mergeGapMs) {
  const merged = [];
  for (const cue of cues) {
    const prev = merged[merged.length - 1];
    if (duration(cue) < minMs && prev && cue.start_ms - prev.end_ms <= mergeGapMs) {
      prev.end_ms = cue.end_ms;
      prev.text = joinText(prev.text, cue.text);
      prev.words = prev.words.concat(cue.words || []);
      continue;
    }
    merged.push(cue);
  }
  const out = [];
  let i = 0;
  while (i < merged.length) {
    const cue = merged[i];
    const next = merged[i + 1];
    if (duration(cue) < minMs && next && next.start_ms - cue.end_ms <= mergeGapMs) {
      next.start_ms = cue.start_ms;
      next.text = joinText(cue.text, next.text);
      next.words = (cue.words || []).concat(next.words || []);
      i += 1;
      continue;
    }
    out.push(cue);
    i += 1;
  }
  return out;
}

function wordCut(cue, minMs) {
  if (!cue.words || cue.words.length < 2) return null;
  const mid = cue.start_ms + Math.floor(duration(cue) / 2);
  const candidates = [];
  for (let i = 0; i < cue.words.length - 1; i++) {
    const end = cue.words[i].end_ms;
    if (end - cue.start_ms >= minMs && cue.end_ms - end >= minMs) candidates.push(end);
  }
  if (!candidates.length) return null;
  let best = candidates[0];
  for (const ms of candidates) if (Math.abs(ms - mid) < Math.abs(best - mid)) best = ms;
  return best;
}

function splitWords(cue, cut) {
  const leftWords = cue.words.filter(w => w.end_ms <= cut);
  const rightWords = cue.words.filter(w => w.end_ms > cut);
  const left = joinWords(leftWords);
  const right = joinWords(rightWords);
  if (!left || !right) return null;
  /* 合并过的 cue 可能带着上一句的文字却没有它的词；词切后文字对不上就退回按标点切，
     否则会丢字（例如把「うん。」吞掉）。 */
  const joined = joinText(left, right).replace(/\s/g, '');
  if (joined !== String(cue.text || '').replace(/\s/g, '')) return null;
  return [
    Object.assign({}, cue, { end_ms: cut, text: left, words: leftWords }),
    Object.assign({}, cue, { start_ms: cut, text: right, words: rightWords })
  ];
}

function charCut(cue, minMs) {
  const text = cue.text;
  const points = [];
  for (let i = 0; i < text.length; i++) {
    if ('。！？、，,.!? '.indexOf(text[i]) >= 0 && i > 0 && i < text.length - 1) points.push(i);
  }
  points.sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2));
  for (const point of points) {
    const leftText = text.slice(0, point + 1).trim();
    const rightText = text.slice(point + 1).trim();
    if (!leftText || !rightText) continue;
    const cut = cue.start_ms + Math.round(duration(cue) * leftText.length / text.length);
    if (cut - cue.start_ms < minMs || cue.end_ms - cut < minMs) continue;
    return [
      Object.assign({}, cue, { end_ms: cut, text: leftText, words: [] }),
      Object.assign({}, cue, { start_ms: cut, text: rightText, words: [] })
    ];
  }
  return null;
}

function splitLong(cue, minMs, maxMs) {
  if (duration(cue) <= maxMs) return [cue];
  const cut = wordCut(cue, minMs);
  let pair = cut == null ? null : splitWords(cue, cut);
  if (!pair) pair = charCut(cue, minMs);
  if (!pair) {
    cue.flags = (cue.flags || []).concat('long_unfixed');
    return [cue];
  }
  return splitLong(pair[0], minMs, maxMs).concat(splitLong(pair[1], minMs, maxMs));
}

function fixGaps(cues, minMs, gapMs, keepGapMs) {
  for (let i = 1; i < cues.length; i++) {
    const prev = cues[i - 1];
    const cur = cues[i];
    if (cur.start_ms - prev.end_ms >= gapMs) continue;
    const newEnd = cur.start_ms - keepGapMs;
    if (newEnd - prev.start_ms >= minMs) prev.end_ms = newEnd;
    else cur.start_ms = prev.end_ms + keepGapMs;
  }
  return cues;
}

/* options.genre = 'song' 时上限放宽到 12 秒；其余默认 7 秒。 */
export function normalizeCues(cues, options) {
  const opts = options || {};
  const minMs = opts.minMs || CUE_MIN_MS;
  const mergeGapMs = opts.mergeGapMs || CUE_MERGE_GAP_MS;
  const gapMs = opts.gapMs || CUE_GAP_MS;
  const keepGapMs = opts.keepGapMs || CUE_KEEP_GAP_MS;
  const maxMs = opts.maxMs || (opts.genre === 'song' ? CUE_HARD_MAX_MS : CUE_MAX_MS);
  const ordered = (cues || [])
    .filter(c => c && c.text && duration(c) > 0)
    .map(c => Object.assign({}, c, { words: (c.words || []).slice(), flags: (c.flags || []).slice() }))
    .sort((a, b) => a.start_ms - b.start_ms);
  const merged = mergeShort(ordered, minMs, mergeGapMs);
  let out = [];
  for (const cue of merged) out = out.concat(splitLong(cue, minMs, maxMs));
  out = fixGaps(out, minMs, gapMs, keepGapMs);
  out.forEach((cue, i) => { cue.idx = i; });
  return out;
}

/* 转写结果整理成逐句字幕。
   fun-asr 的词级时间戳在 sentences[].words，顶层 words 常为空；
   sentences 偶尔漏掉纯英文短句，这里把没被任何句子覆盖的拉丁词补成一句。 */
export function cuesFromTranscript(t0, maxCues) {
  const cap = maxCues || 20000;
  const norm = s => String(s == null ? '' : s).replace(/[\s。、，,.!?！？「」『』]/g, '').toLowerCase();
  const sentences = [];
  const nestedWords = [];
  for (const s of (Array.isArray(t0.sentences) ? t0.sentences : [])) {
    const cue = cueFromSentence(s);
    if (!cue) continue;
    sentences.push({ start_ms: cue.start_ms, end_ms: cue.end_ms, text: cue.text,
      norm: norm(cue.text), words: cue.words });
    for (const w of cue.words) nestedWords.push(w);
  }
  sentences.sort((a, b) => a.start_ms - b.start_ms);

  const topWords = Array.isArray(t0.words) ? t0.words : [];
  const words = (topWords.length ? topWords : nestedWords)
    .map(w => ({
      text: String(w.text || ''),
      punct: String(w.punctuation || ''),
      start: Number(w.begin_time != null ? w.begin_time : w.start_ms),
      end: Number(w.end_time != null ? w.end_time : w.end_ms),
      confidence: isFinite(Number(w.confidence)) && Number(w.confidence) > 0 ? Number(w.confidence) : null
    }))
    .filter(w => w.text.trim() && isFinite(w.start) && isFinite(w.end) && w.end > w.start)
    .sort((a, b) => a.start - b.start);

  /* 单词和句子都按时间排序，用一个推进的指针判断覆盖，长片也不会退化成 O(句×词) */
  let si = 0;
  const covered = w => {
    while (si < sentences.length && sentences[si].end_ms < w.start - 120) si++;
    const want = norm(w.text);
    for (let j = si; j < sentences.length && sentences[j].start_ms <= w.end + 120; j++) {
      const s = sentences[j];
      if (s.start_ms - 120 <= w.start && w.end <= s.end_ms + 120) {
        if (!want || s.norm.indexOf(want) >= 0) return true;
      }
    }
    return false;
  };

  const extra = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    let text = '';
    for (const w of run) {
      const piece = w.text + w.punct;
      /* 英文词之间补空格；日语汉字 / 假名之间不补 */
      if (text && /[A-Za-z0-9]$/.test(text) && /^[A-Za-z0-9]/.test(piece)) text += ' ';
      text += piece;
    }
    text = text.replace(/\s+/g, ' ').trim();
    /* 只补英文 / 拉丁字母：日语句子之间的分词差异不该再生成一条重复字幕 */
    if (text.length >= 2 && /[A-Za-z]/.test(text)) {
      extra.push({ start_ms: run[0].start, end_ms: run[run.length - 1].end,
        text: text.slice(0, 800),
        words: run.map(w => ({ start_ms: w.start, end_ms: w.end, text: w.text, punctuation: w.punct,
          confidence: w.confidence })) });
    }
    run = [];
  };
  for (const w of words) {
    if (covered(w)) { flush(); continue; }
    if (run.length && w.start - run[run.length - 1].end > 500) flush();
    run.push(w);
    if (w.end - run[0].start > 9000) flush();
    if (/[。！？.!?]$/.test(String(w.punct || '').trim())) flush();
  }
  flush();

  const all = sentences.concat(extra).sort((a, b) => a.start_ms - b.start_ms);
  /* 个别结果只有整段 transcript，没有 sentences；至少留一句 */
  if (!all.length && String(t0.transcript || '').trim()) {
    const end = Number(t0.content_duration) || Number(t0.original_duration_in_milliseconds) || 0;
    all.push({ start_ms: 0, end_ms: Math.max(1000, end), text: String(t0.transcript).trim().slice(0, 800),
      words: [] });
  }
  const out = [];
  for (const c of all) {
    if (!c.text) continue;
    const prev = out[out.length - 1];
    /* 时间重叠且文字互相包含时并成一句，避免补出来的英文和原句重复。 */
    if (prev && c.start_ms < prev.end_ms - 150) {
      const a = norm(prev.text), b = norm(c.text);
      if (a && b && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0)) {
        if (c.text.length > prev.text.length) prev.text = c.text;
        prev.end_ms = Math.max(prev.end_ms, c.end_ms);
        prev.words = (prev.words || []).concat(c.words || []);
        continue;
      }
    }
    if (prev && c.start_ms < prev.end_ms) c.start_ms = prev.end_ms;
    if (c.end_ms <= c.start_ms) continue;
    out.push({ start_ms: Math.round(c.start_ms), end_ms: Math.round(c.end_ms),
      text: c.text, words: c.words || [] });
    if (out.length >= cap) break;
  }
  /* 门 1：合并口语碎片、按词级时间戳拆 >7 秒的长句、清理过紧间隔；
     W71：再补确定性风险标记（tiny_text / dup_text / no_words），随 cues 落库。 */
  return collectCueFlags(normalizeCues(out)).slice(0, cap);
}

/* ---------- 门 3：译文校验 ---------- */

/* 千分位逗号不参与比较：「1,000」与「1000」是同一个数。 */
function stripThousands(s) {
  let out = String(s == null ? '' : s);
  for (let i = 0; i < 3; i++) out = out.replace(/(\d)[,，](?=\d{3}(?:\D|$))/g, '$1');
  return out;
}

/* 门 3 数字保留：只在原句明确带阿拉伯数字时比较（含全角），避免把「十分」「一昨日」
   这类词误判成数字；译文改写成汉数字也按等价数值通过。 */
function hasNumberLoss(src, out) {
  const s = stripThousands(nfkcText(src));
  if (!/\d/.test(s)) return false;
  const pool = {};
  numbersIn(stripThousands(nfkcText(out))).forEach(n => { pool[n] = (pool[n] || 0) + 1; });
  const a = numbersIn(s);
  for (const n of a) {
    if (pool[n] > 0) pool[n] -= 1;
    else return true;
  }
  return false;
}

/* 译名后面的括号注释（如「新垣结衣（昵称）」）只是给模型看的说明：译文写完整串或只写名字
   本身都算命中。否则带注释的译名永远过不了术语检查，同一句每次都被重翻、措辞不稳定。 */
export function termVariants(value) {
  const full = String(value == null ? '' : value).trim();
  if (!full) return [];
  const out = [full];
  const core = full.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim();
  if (core && core !== full) out.push(core);
  return out;
}

export function lineIssues(src, out, direction, terms) {
  const issues = [];
  const text = String(out == null ? '' : out).trim();
  if (!text) return ['empty'];
  const left = String(src || '').replace(/\s/g, '');
  if (left && left === text.replace(/\s/g, '')) issues.push('copy');
  if (direction === 'zh2ja' && CN_ONLY.test(text)) issues.push('chinese');
  if (direction !== 'zh2ja' && KANA.test(text)) issues.push('kana');
  if (hasNumberLoss(src, text)) issues.push('number');
  if (terms) {
    for (const key of Object.keys(terms)) {
      if (!key || String(src || '').indexOf(key) < 0) continue;
      const variants = termVariants(terms[key]);
      if (variants.length && !variants.some(v => text.indexOf(v) >= 0)) {
        issues.push('term:' + key);
      }
    }
  }
  return issues;
}

export function validateTranslations(texts, outs, direction, terms) {
  const bad = [];
  const details = [];
  (texts || []).forEach((src, i) => {
    const issues = lineIssues(src, (outs || [])[i], direction, terms);
    if (issues.length) {
      bad.push(i);
      details.push({ idx: i, issues });
    }
  });
  return { bad, details };
}

/* 门 3 失败分类与预算（Track Q，2026-12-18）：
   - retryable：格式 / 残留 / 术语 / 数字，句级重试 1 次；
   - cue_error：源 cue 自身的切句 / 词轴问题，重试不收敛，转人工或重切；
   - human：低置信 / 语言冲突，不能靠重试解决，直接进 needs_review。 */
export const TRANSLATION_RETRY_BUDGET = 1;
export const TRANSLATION_FAILURE_CLASSES = ['retryable', 'cue_error', 'human'];

export function classifyTranslationIssues(issues, flags) {
  const list = Array.isArray(issues) ? issues : [];
  const fs = Array.isArray(flags) ? flags : [];
  if (fs.indexOf('lang_conflict') >= 0 || fs.indexOf('low_conf') >= 0) return 'human';
  if (fs.indexOf('long_unfixed') >= 0 || fs.indexOf('no_words') >= 0) return 'cue_error';
  if (!list.length) return '';
  return 'retryable';
}

/* 引用核不上时降级：删掉引用不到原文的语法行；全删则给一句提示。
   宁可少讲一条，也不把编造的引用原样给用户看。 */
export function sanitizeExplanation(reply, src, explainZh) {
  const heads = explainSections(explainZh);
  const pos = heads.map(head => reply.indexOf(head));
  if (pos[1] < 0 || pos[2] <= pos[1]) return { reply, dropped: 0, degraded: false };
  const source = quoteNorm(src);
  const body = reply.slice(pos[1] + heads[1].length, pos[2]);
  let dropped = 0;
  const kept = body.split('\n').filter(line => {
    const hit = line.match(/[「『](.*?)[」』]/);
    if (!hit) return true;
    if (source.indexOf(quoteNorm(hit[1])) >= 0) return true;
    dropped += 1;
    return false;
  });
  if (!dropped) return { reply, dropped: 0, degraded: false };
  let replacement = kept.join('\n').trim();
  if (!replacement) {
    replacement = explainZh
      ? '（原文引用未能核对，暂不展示语法说明。）'
      : '（原文の引用を確認できなかったため、文法説明は表示しません。）';
  }
  return {
    reply: reply.slice(0, pos[1] + heads[1].length) + '\n' + replacement + '\n' + reply.slice(pos[2]),
    dropped,
    degraded: true
  };
}

/* ---------- 门 3：讲解校验 ---------- */

export function explainSections(explainZh) {
  return explainZh
    ? ['【句意】', '【语法】', '【语气与语境】', '【生词】']
    : ['【意味】', '【文法】', '【語気と文脈】', '【新出単語】'];
}

export function validateExplanation(reply, src, explainZh, opts) {
  const translation = quoteNorm(opts && opts.translation);
  const others = ((opts && opts.others) || []).map(quoteNorm);
  const text = String(reply || '');
  const heads = explainSections(explainZh);
  const pos = heads.map(head => text.indexOf(head));
  const ordered = pos.every(p => p >= 0) &&
    pos.every((p, i) => i === 0 || pos[i - 1] < p);
  const grammar = pos[1] >= 0 && pos[2] > pos[1] ? text.slice(pos[1], pos[2]) : '';
  const quotes = [];
  const re = /[「『](.*?)[」』]/g;
  let m;
  while ((m = re.exec(grammar))) quotes.push(m[1]);
  const source = quoteNorm(src);
  const inSource = quotes.filter(q => source.indexOf(quoteNorm(q)) >= 0).length;
  /* 每条语法行只校验第一个「」：它是这条说明的锚点。后面的引用可能是词源、
     活用说明或对比形式，允许出现，但仍建议改写形式放〈〉。 */
  const anchors = grammar.split('\n')
    .filter(line => /[「『]/.test(line))
    .map(line => {
      const hit = line.match(/[「『](.*?)[」』]/);
      return hit ? hit[1] : '';
    })
    .filter(Boolean);
  const anchorKinds = anchors.map(q => {
    const norm = quoteNorm(q);
    if (source.indexOf(norm) >= 0) return 'ok';
    if (translation && translation.indexOf(norm) >= 0) return 'object_mismatch';
    if (others.some(text => text.indexOf(norm) >= 0)) return 'cue_boundary';
    return 'fabricated';
  });
  const anchorOk = anchorKinds.filter(kind => kind === 'ok').length;
  const quoteKinds = {
    objectMismatch: anchorKinds.filter(kind => kind === 'object_mismatch').length,
    cueBoundary: anchorKinds.filter(kind => kind === 'cue_boundary').length,
    fabricated: anchorKinds.filter(kind => kind === 'fabricated').length
  };
  /* 【生词】/【新出単語】里的读音是合法的；【语法】本来就在讨论原文，两者都不计入
     残留；只查【句意】【语气与语境】里有没有夹带整段原文。 */
  let body;
  if (pos[1] >= 0 && pos[2] >= 0) {
    const stop = pos[3] >= 0 ? pos[3] : text.length;
    body = text.slice(0, pos[1]) + text.slice(pos[2], stop);
  } else {
    body = pos[3] >= 0 ? text.slice(0, pos[3]) : text;
  }
  const outside = body.replace(/[「『].*?[」』]/g, '').replace(/〈.*?〉/g, '');
  const kanaCount = (outside.match(KANA) || []).length;
  let residue;
  let langState = 'ok';
  let residueSamples = [];
  if (explainZh) {
    residue = kanaCount;
  } else {
    const cnRe = new RegExp(CN_ONLY.source, 'g');
    const cnHits = [];
    let hit;
    while ((hit = cnRe.exec(outside)) && cnHits.length < 5) {
      cnHits.push(outside.slice(Math.max(0, hit.index - 3), hit.index + hit[0].length + 3));
    }
    const cnPunct = /[，；]/.test(outside);
    residue = cnHits.length;
    residueSamples = cnHits;
    const ratio = kanaCount / Math.max(1, outside.length);
    if (outside.length < 20) langState = 'short';
    else if (ratio >= 0.05) langState = 'ok';
    else if (cnHits.length || cnPunct) langState = 'fail';
    else langState = 'uncertain';
  }
  const notJapanese = langState === 'fail';
  const issues = [];
  if (!ordered) issues.push('sections');
  if (!quotes.length) issues.push('no_quotes');
  if (anchors.length && anchorOk < anchors.length) issues.push('quote_not_found');
  if (explainZh && residue) issues.push('residue');
  if (notJapanese) issues.push('not_japanese');
  return {
    fourSections: ordered,
    grammarQuotes: quotes.length,
    quotesInSource: inSource,
    anchorQuotes: anchors.length,
    anchorOk,
    quoteKinds,
    residue,
    residueSamples,
    langState,
    notJapanese,
    issues
  };
}

/* 术语段「原文=译文」解析；人数行（名字|译名|…）不参与译文校验。 */
export function parseTerms(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const text = line.trim();
    if (!text || text.indexOf('|') >= 0) continue;
    const at = text.indexOf('=');
    if (at <= 0) continue;
    const key = text.slice(0, at).trim();
    const value = text.slice(at + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}
