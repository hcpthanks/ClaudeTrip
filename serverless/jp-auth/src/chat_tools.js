'use strict';

/* W118 助手小工具：给 /chat 提供有标准答案的确定性查询（先查准，再讲解）。
 * 工具：conjugate_ja（动词活用）、lookup_reading（读音/拼音）、search_book（书内段落检索）、
 *      find_pattern（句型例子）、search_saved（用户收藏的句子）。
 * 不引入外部检索服务：书索引是构建期生成的静态 JSON（docs/assets/search/），按需拉取并内存缓存。
 */
import './ja_conjugate.js';
import READING_MAP from './reading_map.json' with { type: 'json' };
import READING_OVR from './reading_overrides.json' with { type: 'json' };
import PATTERNS from './chat_patterns.json' with { type: 'json' };

const J = (typeof globalThis !== 'undefined' && globalThis.JaConjugate) || null;

export const SEARCH_INDEX_VERSION = 1;
export const SEARCH_CACHE_MAX = 8;
const BOOK_CACHE = new Map();
const MANIFEST_CACHE = new Map();

export const CHAT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'conjugate_ja',
      description: '给出日语动词的类别（五段/一段/不规则）和现代标准语全部常用活用形。凡是用户问动词变形、活用、几类动词、某某形怎么变，必须先调用此工具，按工具结果回答，不要自己心算活用表。',
      parameters: {
        type: 'object',
        properties: {
          verb: { type: 'string', description: '动词的辞书形（原形），如 助かる / 食べる / する' },
          reading: { type: 'string', description: '可选：假名读音，如 みる；以「汉字+る」结尾的动词可能需要' }
        },
        required: ['verb']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'lookup_reading',
      description: '查单词或短语的读音（日语假名 / 中文拼音）。只返回词典里查到的读音；查不到会说明未收录，不要编造。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要查的单词或短语' },
          lang: { type: 'string', enum: ['ja', 'zh'], description: 'ja=日语假名，zh=中文拼音；不填按字符判断' }
        },
        required: ['text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_book',
      description: '在站内公开书（日文/中文）里按关键词查找相关段落，返回原文、书名、段落号与可回跳的链接。用户问某句话在书里哪里出现、前文/后文/原文内容时调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词或要查找的句子（日文或中文）' },
          book: { type: 'string', description: '可选：书名或书 slug；不填用当前阅读的书或按书名匹配' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_pattern',
      description: '查日语句型（N5–N1）及例句与出处。用户问某个语法/句型的用法或例句时调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '句型写法、中文含义或关键词' },
          level: { type: 'string', description: '可选：N5/N4/N3/N2/N1' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_saved',
      description: '在用户自己收过的句子里查找（我的句子）。用户问“我收过的那句/我收藏的句子”时调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词（原文、译文或出处）' }
        },
        required: ['query']
      }
    }
  }
];

const TOOL_TRIGGER_RE = /(活用|变形|变化|变位|怎么变|变成|几类动词|一类|二类|五段|一段|动词分类|ます形|た形|ない形|て形|命令形|可能形|被动|使役形|意志形|读音|发音|怎么读|读法|假名|平假名|片假名|声调|书里|原文|整本|整章|全文|前面|后面|上一章|下一章|上一段|下一段|之前|之后|哪里|哪儿|哪一|哪段|哪章|出现|提到|说过|例句|句型|语法点|章节|这一段|前后文|上下文|主人公|人物|情节|故事|这本书|讲了什么|写了什么|伏笔|结尾|开头|我收|收过|我的句子|收藏|句子本|查一下|找一下|搜一下)/;

export function needsTools(question) {
  return TOOL_TRIGGER_RE.test(String(question || ''));
}

function nfkc(s) {
  const v = String(s == null ? '' : s);
  return typeof v.normalize === 'function' ? v.normalize('NFKC') : v;
}
function clip(s, n) {
  const v = String(s == null ? '' : s);
  return v.length > n ? v.slice(0, n) + '…' : v;
}
function cleanWord(s) {
  return nfkc(String(s == null ? '' : s)).trim().replace(/^[「『"'“”‘’（(]+|[」』"'“”‘’）)。、，,！？!?]+$/g, '').trim();
}
function isKanaOnly(s) {
  return /^[\u3040-\u30ffー]+$/.test(String(s || ''));
}
function guessLang(text) {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\u3400-\u9fff]/.test(text)) return 'zh';
  return 'ja';
}

/* ---------- 读音 ---------- */
export function lookupReadingRaw(text, lang) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { found: false, error: '请提供要查读音的词' };
  const lg = lang === 'zh' ? 'zh' : (lang === 'ja' ? 'ja' : guessLang(raw));
  const word = cleanWord(raw);
  if (!word) return { found: false, lang: lg, error: '请提供要查读音的词' };
  const ovr = (READING_OVR && READING_OVR[lg]) || {};
  const phrases = ovr.phrases || {};
  const words = ovr.words || {};
  const map = (READING_MAP && READING_MAP[lg]) || {};
  let readings = [];
  let source = '';
  const ph = phrases[word];
  if (ph) {
    if (ph.default) readings = [ph.default];
    else if (Array.isArray(ph.options)) readings = ph.options.map(function (o) { return o && o.kana; }).filter(Boolean);
    source = '人工补充表';
  }
  if (!readings.length && words[word]) {
    const w = words[word];
    readings = Array.isArray(w.readings) ? w.readings.slice() : [];
    source = '人工补充表';
  }
  if (!readings.length && map[word]) {
    readings = Array.isArray(map[word]) ? map[word].slice() : [];
    source = '词典';
  }
  if (!readings.length && lg === 'ja' && isKanaOnly(word)) {
    readings = [word];
    source = '假名本身';
  }
  if (!readings.length) {
    return { found: false, lang: lg, word: word, message: '词典没有收录「' + word + '」的读音，不能确定；请用页面上的「核对读音」或结合句子判断。' };
  }
  return { found: true, lang: lg, word: word, readings: readings, source: source };
}

export function lookupReading(args) {
  const a = args && typeof args === 'object' ? args : {};
  const raw = String(a.text == null ? '' : a.text).trim();
  const lgArg = a.lang === 'zh' ? 'zh' : (a.lang === 'ja' ? 'ja' : '');
  const parts = raw.split(/[\s\u3000、。，,;；/|]+/).filter(Boolean);
  if (parts.length > 1) {
    const items = parts.slice(0, 12).map(function (p) { return lookupReadingRaw(p, lgArg || undefined); });
    return { ok: true, items: items };
  }
  const one = lookupReadingRaw(raw, lgArg || undefined);
  return Object.assign({ ok: true }, one);
}

/* ---------- 动词活用 ---------- */
export function runConjugate(args) {
  const a = args && typeof args === 'object' ? args : {};
  const verb = String(a.verb == null ? '' : a.verb).trim();
  if (!verb) return { ok: false, error: '请给出动词的辞书形（原形）' };
  if (!J || typeof J.conjugate !== 'function') return { ok: false, error: '活用引擎未加载' };
  let reading = String(a.reading == null ? '' : a.reading).trim();
  let looked = null;
  if (!reading && verb.endsWith('る') && !/[ぁ-んァ-ヶー]$/.test(verb.charAt(verb.length - 2))) {
    looked = lookupReadingRaw(verb, 'ja');
    if (looked && looked.found && looked.readings && looked.readings.length) reading = looked.readings[0];
  }
  const out = J.conjugate(verb, reading || undefined);
  if (out && out.ok && looked) out.readingSource = looked.source;
  if (out && out.ok && typeof J.toTable === 'function') out.table = J.toTable(out);
  return out;
}

/* ---------- 关键词与匹配 ---------- */
const STOP_TERMS = new Set([
  'ない', 'いる', 'ある', 'こと', 'する', 'です', 'ます', 'した', 'して', 'から', 'まで', 'より',
  'ので', 'のに', 'ため', 'もの', 'これ', 'それ', 'あれ', 'この', 'その', 'どの', 'どこ', 'あり',
  'なる', 'よう', 'そう', 'どう', 'ここ', 'そこ', 'また', 'まだ', 'ほど', 'など', 'でし', 'まし',
  'なん', 'って', 'けど', 'けれ', 'れば', 'たら', 'なら', 'だろ', 'うか', 'のか', 'には', 'では',
  'とも', 'しか', 'だけ', 'ほど', 'ごろ', 'くらい', 'ぐらい', 'という', 'について', '書里', '书里'
]);

export function keywordsOf(query) {
  const q = nfkc(String(query || '')).toLowerCase();
  const out = [];
  const seen = new Set();
  function add(t) {
    t = String(t || '').trim();
    if (!t || seen.has(t)) return;
    if (STOP_TERMS.has(t)) return;
    if (out.length >= 80) return;
    seen.add(t);
    out.push(t);
  }
  const quoted = q.match(/[「『"“]([^」』"”]{2,40})[」』"”]/g) || [];
  quoted.forEach(function (x) { add(x.replace(/^[「『"“]|[」』"”]$/g, '')); });
  const runs = q.match(/[\p{L}\p{N}]+/gu) || [];
  runs.forEach(function (r) {
    if (r.length <= 30) add(r);
    if (/[\u3040-\u30ff\u3400-\u9fff]/.test(r)) {
      for (let i = 0; i + 1 < r.length; i++) add(r.slice(i, i + 2));
    }
  });
  return out;
}

function scoreText(text, tr, terms, runs) {
  let score = 0;
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i];
    if (!t) continue;
    const w = Math.min(8, Math.max(1, t.length));
    if (text.indexOf(t) >= 0) score += w;
    else if (tr && tr.indexOf(t) >= 0) score += w * 0.4;
  }
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.length >= 4 && text.indexOf(r) >= 0) score += 12;
  }
  return score;
}

/* ---------- 书内检索 ---------- */
function searchBase(env) {
  return String((env && (env.SEARCH_BASE || env.SITE_URL)) || 'https://www.hcpthanks.com').replace(/\/+$/, '');
}

function cacheGet(map, key) {
  if (!map.has(key)) return null;
  const v = map.get(key);
  map.delete(key);
  map.set(key, v);
  return v;
}
function cacheSet(map, key, value, max) {
  map.set(key, value);
  while (map.size > (max || SEARCH_CACHE_MAX)) {
    const first = map.keys().next().value;
    map.delete(first);
  }
}

async function fetchJsonSafe(url, timeoutMs) {
  let timer = null;
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, timeoutMs || 8000);
    const res = await fetch(url, { headers: { 'User-Agent': 'jp-auth-chat/1.0' }, signal: ctrl ? ctrl.signal : undefined });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function loadManifest(env, lang) {
  const base = searchBase(env);
  const key = base + '|' + lang;
  const hit = cacheGet(MANIFEST_CACHE, key);
  if (hit) return hit;
  const data = await fetchJsonSafe(base + '/assets/search/manifest-' + lang + '.json', 8000);
  if (data && Array.isArray(data.books)) {
    cacheSet(MANIFEST_CACHE, key, data, 4);
    return data;
  }
  return null;
}

async function loadBook(env, lang, slug) {
  const base = searchBase(env);
  const key = base + '|' + lang + '|' + slug;
  const hit = cacheGet(BOOK_CACHE, key);
  if (hit) return hit;
  const data = await fetchJsonSafe(base + '/assets/search/books/' + lang + '/' + encodeURIComponent(slug) + '.json', 12000);
  if (data && Array.isArray(data.paragraphs)) {
    cacheSet(BOOK_CACHE, key, data, SEARCH_CACHE_MAX);
    return data;
  }
  return null;
}

function matchBooks(manifests, want) {
  const w = cleanWord(want).toLowerCase();
  if (!w) return [];
  const out = [];
  manifests.forEach(function (m) {
    if (!m || !Array.isArray(m.books)) return;
    m.books.forEach(function (b) {
      const slug = String(b.slug || '').toLowerCase();
      const title = String(b.title || '').toLowerCase();
      if (slug === w || title === w || title.indexOf(w) >= 0 || w.indexOf(title) >= 0) {
        out.push({ lang: m.lang, book: b });
      }
    });
  });
  return out;
}

export async function searchBook(env, args, info) {
  const a = args && typeof args === 'object' ? args : {};
  const query = String(a.query == null ? '' : a.query).trim();
  if (!query) return { ok: false, error: '请提供要查找的关键词或句子' };
  const ctx = (info && info.context) || {};
  let manifests = [];
  const ja = await loadManifest(env, 'ja');
  const zh = await loadManifest(env, 'zh');
  if (ja) manifests.push(ja);
  if (zh) manifests.push(zh);
  if (!manifests.length) return { ok: false, error: '书内索引暂时取不到，无法检索' };

  let chosen = [];
  if (a.book) chosen = matchBooks(manifests, a.book);
  if (!chosen.length && ctx.bookSlug) {
    chosen = matchBooks(manifests, ctx.bookSlug);
    /* 上传书（cnp:xxx / 本地 id）不在公开索引里：不再搜全书，避免答错书 */
    if (!chosen.length && !a.book) {
      const byTitle = matchBooks(manifests, query);
      chosen = byTitle.length ? byTitle : [];
      if (!chosen.length) {
        return {
          ok: true, results: [],
          note: '当前这本是上传的书，站内公开索引里没有；只能用你眼前提供的段落内容回答。'
        };
      }
    }
  }
  if (!chosen.length) {
    const byTitle = matchBooks(manifests, a.book || '') || [];
    const fromQuery = matchBooks(manifests, query);
    chosen = (byTitle.length ? byTitle : fromQuery);
  }
  if (!chosen.length) {
    manifests.forEach(function (m) {
      (m.books || []).forEach(function (b) { chosen.push({ lang: m.lang, book: b }); });
    });
  }
  const terms = keywordsOf(query);
  const runs = (nfkc(query).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []).slice(0, 8);
  const hits = [];
  for (let i = 0; i < chosen.length; i++) {
    const item = chosen[i];
    const book = await loadBook(env, item.lang, item.book.slug);
    if (!book) continue;
    (book.paragraphs || []).forEach(function (p) {
      const text = String(p.text || '').toLowerCase();
      const tr = String(p.tr || '').toLowerCase();
      const sc = scoreText(text, tr, terms, runs);
      if (sc > 0) {
        const page = String(book.page || '');
        const url = page + '?ab=' + encodeURIComponent(p.id) + '&asent=0#' + encodeURIComponent(p.id);
        hits.push({
          score: sc,
          lang: item.lang,
          slug: book.slug,
          book: book.title || item.book.title,
          para: p.id,
          chap: p.chap || 0,
          text: clip(p.text || '', 600),
          tr: p.tr ? clip(p.tr, 300) : '',
          url: url
        });
      }
    });
  }
  hits.sort(function (x, y) { return y.score - x.score || x.slug.localeCompare(y.slug) || String(x.para).localeCompare(String(y.para)); });
  const limit = Math.min(8, Math.max(1, parseInt(a.limit, 10) || 5));
  const picked = hits.slice(0, limit).map(function (h) {
    return { book: h.book, para: h.para, chap: h.chap, text: h.text, tr: h.tr, url: h.url, score: h.score };
  });
  return {
    ok: true,
    query: query,
    results: picked,
    note: picked.length ? '引用检索到的原文时，请同时标出书名、段落号，并附上给定链接（Markdown 链接）。' : '没有找到相关段落；请如实说明书中没有找到。'
  };
}

/* ---------- 句型 ---------- */
function patternList() {
  const raw = PATTERNS && Array.isArray(PATTERNS.patterns) ? PATTERNS.patterns : [];
  return raw;
}
export function findPattern(args) {
  const a = args && typeof args === 'object' ? args : {};
  const query = String(a.query == null ? '' : a.query).trim();
  const level = String(a.level || '').trim().toUpperCase();
  const terms = keywordsOf(query);
  const list = patternList();
  const hits = [];
  list.forEach(function (p) {
    if (level && String(p.level || '').toUpperCase() !== level) return;
    const hay = [p.ja, p.zh, p.form, p.literal, p.level].join(' ').toLowerCase();
    let sc = 0;
    for (let i = 0; i < terms.length; i++) {
      if (hay.indexOf(terms[i]) >= 0) sc += Math.min(6, terms[i].length);
    }
    if (query && hay.indexOf(query.toLowerCase()) >= 0) sc += 10;
    if (sc > 0) hits.push({ p: p, score: sc });
  });
  hits.sort(function (x, y) { return y.score - x.score; });
  const picked = hits.slice(0, 4).map(function (h) {
    const p = h.p;
    const ex = [];
    (p.modern || []).slice(0, 3).forEach(function (e) {
      ex.push({ text: e.text || '', source: e.source || '', href: e.href || '', level: e.source_level || '' });
    });
    (p.classic || []).slice(0, 2).forEach(function (e) {
      ex.push({ text: e.text || '', source: e.source || '', href: e.href || '', level: e.source_level || '', classic: true });
    });
    return { id: p.id, level: p.level, pattern: p.ja, meaning: p.zh, form: p.form, examples: ex };
  });
  return {
    ok: true,
    results: picked,
    note: picked.length ? '例句出处与链接来自站内索引；引用例句时请标出来源。' : '句型表里没有找到匹配项。'
  };
}

/* ---------- 收藏的句子 ---------- */
export async function searchSaved(env, uid, args) {
  const a = args && typeof args === 'object' ? args : {};
  const query = String(a.query == null ? '' : a.query).trim();
  if (!query) return { ok: false, error: '请提供关键词' };
  if (!env || !env.DB || !uid) return { ok: true, items: [], note: '无法读取收藏' };
  const terms = keywordsOf(query).filter(function (t) { return t.length >= 2; }).slice(0, 8);
  const probe = terms.length ? terms : [query.slice(0, 30)];
  const likes = probe.slice(0, 4).map(function (t) { return '%' + t.replace(/[%_\\]/g, '') + '%'; });
  const clauses = [];
  const params = [uid];
  likes.forEach(function (lk) {
    clauses.push('(text LIKE ? OR zh LIKE ? OR orig LIKE ? OR src_name LIKE ?)');
    params.push(lk, lk, lk, lk);
  });
  const sql = 'SELECT text, orig, zh, ruby, src_kind, src_name, author, genre, added, tags FROM user_cards '
    + 'WHERE user_id = ? AND deleted = 0 AND (' + clauses.join(' OR ') + ') ORDER BY updated_at DESC, added DESC LIMIT 5';
  try {
    const r = await env.DB.prepare(sql).bind(...params).all();
    const items = ((r && r.results) || []).map(function (x) {
      return {
        text: clip(x.orig || x.text || '', 400),
        zh: clip(x.zh || '', 200),
        reading: clip(x.ruby || '', 200),
        source: x.src_name || x.author || '',
        kind: x.src_kind || '',
        added: x.added || 0
      };
    });
    return { ok: true, items: items, note: items.length ? '来自用户收过的句子（我的句子）。' : '没有找到用户收过的相关句子。' };
  } catch (e) {
    return { ok: true, items: [], note: '读取收藏失败' };
  }
}

/* ---------- 统一入口 ---------- */
export async function runChatTool(env, uid, name, args, info) {
  const a = args && typeof args === 'object' ? args : {};
  try {
    if (name === 'conjugate_ja') return runConjugate(a);
    if (name === 'lookup_reading') return lookupReading(a);
    if (name === 'search_book') return await searchBook(env, a, info || {});
    if (name === 'find_pattern') return findPattern(a);
    if (name === 'search_saved') return await searchSaved(env, uid, a);
    return { ok: false, error: '未知工具：' + name };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export function resetToolCaches() {
  BOOK_CACHE.clear();
  MANIFEST_CACHE.clear();
}

export const _internal = { keywordsOf, scoreText, cleanWord, guessLang };
