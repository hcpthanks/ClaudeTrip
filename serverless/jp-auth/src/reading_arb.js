'use strict';

import { READING_DICT_VERSION, READING_PROMPT_VERSION, READING_VALIDATOR_VERSION, MAX_OPTIONS, STATUS_RANK, normReading, isClassicalGenre, splitSentences, stripFences, dictCandidates } from './reading_core.js';

/* ---------- 仲裁（确定性，无模型合并） ---------- */
function clampMax(v) {
  const n = Math.floor(Number(v));
  if (!n || n < 1) return MAX_OPTIONS;
  return Math.min(MAX_OPTIONS, n);
}

function activeCandidates(list, classical) {
  const out = [];
  const seen = new Set();
  for (const c of (list || [])) {
    const reading = String(c.reading || '').trim();
    if (!reading) continue;
    const gated = String(c.gated || '');
    if (gated && !(gated === 'classical' && classical)) continue;
    const norm = normReading(c.lang || 'ja', reading);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push({ reading: reading, norm: norm, label: c.label || '', gated: gated, note: c.note || '', default: !!c.default });
  }
  if (classical) {
    out.sort((a, b) => (a.gated === 'classical' ? 0 : 1) - (b.gated === 'classical' ? 0 : 1));
  } else {
    out.sort((a, b) => (a.default ? 0 : 1) - (b.default ? 0 : 1));
  }
  if (out[0]) out[0].default = true;
  return out;
}

function dedupeStrings(list) {
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const v = String(s || '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function sentenceOptions(active, chosenIdx, hitSet, maxOptions, claimMatch, verMatch, sameModel) {
  const order = [chosenIdx];
  for (const i of hitSet) if (!order.includes(i)) order.push(i);
  if (!order.includes(0)) order.push(0);
  for (let i = 0; i < active.length; i++) if (!order.includes(i)) order.push(i);
  return order.slice(0, maxOptions).map((i, k) => {
    const c = active[i];
    let sources = ['词典'];
    if (i === chosenIdx) {
      if (claimMatch && verMatch) sources = ['词典', sameModel ? '模型一致' : '双模型一致'];
      else if (verMatch) sources = ['词典', '模型一致'];
      else if (claimMatch) sources = ['词典', '模型一致'];
    } else if (hitSet.has(i)) {
      sources = ['词典', '模型一致'];
    }
    return {
      reading: c.reading,
      label: c.label || (c.gated === 'classical' ? '古典·和歌' : (k === 0 ? '现代标准' : '多读常见')),
      sources: sources,
      default: k === 0,
      gated: c.gated || '',
      note: c.note || ''
    };
  });
}

function resultOf(fields) {
  return Object.assign({
    source: '', claimed: '', reading: '', status: 'unverified', covered: false,
    expected: '', options: [], rejected: [], issues: []
  }, fields);
}

function arbitrateCovered(input, active) {
  const lang = input.lang;
  const maxOptions = input.maxOptions;
  const claimedRaw = input.claimedRaw;
  const claimedNorm = input.claimedNorm;
  const verPairs = input.verPairs;
  const matchOf = (norm) => (norm ? active.findIndex((c) => c.norm === norm) : -1);
  const claimIdx = matchOf(claimedNorm);
  const verIdx = [];
  for (const v of verPairs) { const i = matchOf(v.norm); if (i >= 0) verIdx.push(i); }
  const crossIdx = matchOf(input.crossNorm);
  if (crossIdx >= 0 && !verIdx.includes(crossIdx)) verIdx.push(crossIdx);
  const hitSet = new Set();
  if (claimIdx >= 0) hitSet.add(claimIdx);
  for (const i of verIdx) hitSet.add(i);
  const hasVer = verPairs.length > 0;
  const chosenIdx = pickCoveredChosen({ active, hitSet, claimIdx, verIdx, hasVer });
  const status = pickCoveredStatus({ active, hitSet, claimIdx, verIdx, hasVer, chosenIdx });
  const chosen = active[chosenIdx];
  const claimMatch = claimIdx === chosenIdx;
  const verMatch = verIdx.includes(chosenIdx);
  const blocked = [claimedRaw, ...verPairs.map((v) => v.raw)].filter((r) => r && normReading(lang, r) !== chosen.norm);
  const issues = [];
  if (claimedRaw && claimedNorm !== chosen.norm && claimedNorm) issues.push('原读法「' + claimedRaw + '」与词典不符');
  if (hasVer && !verMatch) issues.push('核对模型读数与词典不一致');
  return resultOf({
    source: input.source,
    claimed: claimedRaw,
    reading: chosen.reading,
    status: status,
    covered: true,
    expected: input.dict.defaultReading || active[0].reading,
    options: sentenceOptions(active, chosenIdx, hitSet, maxOptions, claimMatch, verMatch, !!input.sameModel),
    rejected: dedupeStrings(blocked),
    issues: issues
  });
}

function pickCoveredChosen(ctx) {
  const { active, hitSet, claimIdx, verIdx, hasVer } = ctx;
  if (active.length === 1) return 0;
  if (verIdx.length) {
    const first = verIdx[0];
    // 两个核对模型命中同一候选且生成读数未命中其它候选 → 该候选
    const verSet = new Set(verIdx);
    if (verSet.size === 1) return first;
    // 命中多个候选：优先默认；否则第一个命中
    return hitSet.has(0) ? 0 : first;
  }
  if (claimIdx >= 0) return claimIdx === 0 ? 0 : claimIdx;
  return 0;
}

function pickCoveredStatus(ctx) {
  const { active, hitSet, claimIdx, verIdx, hasVer, chosenIdx } = ctx;
  const single = active.length === 1;
  if (single) {
    if (hitSet.has(0)) return hasVer ? 'verified' : 'dict_checked';
    return 'dict_checked';
  }
  // 多候选
  if (verIdx.length) {
    const verSet = new Set(verIdx);
    if (verSet.size === 1 && hitSet.size === 1) return 'verified';
    return 'ambiguous';
  }
  if (claimIdx >= 0) {
    if (claimIdx === 0 && !hasVer) return 'dict_checked';
    return 'ambiguous';
  }
  return 'dict_checked';
}

function arbitrateFree(input) {
  const lang = input.lang;
  const maxOptions = input.maxOptions;
  const claimedRaw = input.claimedRaw;
  const claimedNorm = input.claimedNorm;
  const verPairs = input.verPairs;
  const dict = input.dict;
  const readings = [];
  if (claimedRaw && claimedNorm) readings.push({ raw: claimedRaw, norm: claimedNorm, from: 'claim' });
  for (const v of verPairs) {
    if (v.norm && !readings.some((r) => r.norm === v.norm)) readings.push({ raw: v.raw, norm: v.norm, from: 'verifier' });
  }
  const verNorms = new Set(verPairs.map((v) => v.norm).filter(Boolean));
  const hasVer = verPairs.length > 0;
  const issues = [];
  if (!dict.covered) issues.push('词典未收录');
  if (readings.length === 0) {
    return resultOf({ source: input.source, claimed: claimedRaw, issues: issues.concat(['没有可核对的读音']) });
  }
  const hintNorm = dict.defaultReading ? normReading(lang, dict.defaultReading) : '';
  const crossNorm = input.crossNorm || '';
  const agreeClaim = hasVer && claimedNorm && verNorms.has(claimedNorm) && readings.length === 1;
  if (agreeClaim) {
    return resultOf({
      source: input.source, claimed: claimedRaw, reading: readings[0].raw,
      status: 'likely', covered: false, expected: '', rejected: [], issues: issues,
      options: [{
        reading: readings[0].raw, label: '待确认', gated: '',
        sources: [input.sameModel ? '仅模型' : '双模型一致'], default: true, note: '词典未收录，双模型独立读数一致'
      }]
    });
  }
  if (!hasVer) {
    return resultOf({
      source: input.source, claimed: claimedRaw, issues: issues.concat(['缺少独立核对，未核'])
    });
  }
  /* 读数分歧：默认项按 互评胜出 > 词典提示 > 首个核对读数 */
  let defIdx = -1;
  if (crossNorm) defIdx = readings.findIndex((r) => r.norm === crossNorm);
  if (defIdx < 0 && hintNorm) defIdx = readings.findIndex((r) => r.norm === hintNorm);
  if (defIdx < 0) {
    const vi = readings.findIndex((r) => r.from === 'verifier');
    defIdx = vi >= 0 ? vi : 0;
  }
  const order = [defIdx];
  readings.forEach((_, i) => { if (i !== defIdx) order.push(i); });
  const options = order.slice(0, maxOptions).map((i, k) => {
    const r = readings[i];
    return {
      reading: r.raw, label: hintNorm && r.norm === hintNorm ? '多读常见' : '待确认',
      sources: [r.from === 'claim' ? (input.sameModel ? '仅模型' : '双模型一致') : '仅模型'],
      default: k === 0, gated: '', note: '词典未收录，仅模型读数'
    };
  });
  const chosen = readings[defIdx];
  const blocked = readings.filter((r) => r.norm !== chosen.norm).map((r) => r.raw);
  return resultOf({
    source: input.source, claimed: claimedRaw, reading: chosen.raw, status: 'ambiguous',
    covered: false, expected: '', options: options, rejected: dedupeStrings(blocked),
    issues: issues.concat(['模型读数不一致，待确认'])
  });
}

export function arbitrateSentence(input) {
  const lang = input.lang === 'zh' ? 'zh' : 'ja';
  const classical = !!input.genreClassical;
  const claimedRaw = String(input.claimed || '').trim();
  const claimedNorm = normReading(lang, claimedRaw);
  const verPairs = (input.verifiers || [])
    .map((v) => String(v == null ? '' : v).trim())
    .filter(Boolean)
    .map((raw) => ({ raw: raw, norm: normReading(lang, raw) }));
  const dict = input.dict || {};
  const cands = (dict.candidates || []).map((c) => Object.assign({ lang: lang }, c));
  const active = activeCandidates(cands, classical);
  const base = {
    lang: lang, source: input.source || '', claimedRaw: claimedRaw, claimedNorm: claimedNorm,
    verPairs: verPairs, dict: dict, maxOptions: clampMax(input.maxOptions),
    crossNorm: input.crossWinner ? normReading(lang, input.crossWinner) : '',
    sameModel: !!input.sameModel
  };
  if (dict.covered && active.length) return arbitrateCovered(base, active);
  return arbitrateFree(base);
}

/* 整块（2–3 句）：逐句仲裁，block.status = worst(span)，备选最多 3 条。
   claimed 为空（客户端只发原文）时按原文逐句对齐，claimed 每句记空串，不算 parse_align_failed；
   只有非空 claimed 的句数与原文不一致才走 fallback 并标 parse_align_failed。
   核对模型的读数仍按句数对齐，句数不一致的整条忽略。 */
export function arbitrateBlock(input) {
  const lang = input.lang === 'zh' ? 'zh' : 'ja';
  const dir = input.dir || (lang === 'zh' ? 'zh2ja' : 'ja2zh');
  const source = String(input.source || '');
  const claimed = String(input.reading || '');
  const maxOptions = clampMax(input.maxOptions);
  const genreClassical = isClassicalGenre(input.genre);
  const srcSents = splitSentences(source);
  const claimedEmpty = !claimed.trim();
  const claimSents = claimedEmpty ? srcSents.map(() => '') : splitSentences(claimed);
  const rawVerifiers = (input.verifiers || []).map((v) => String(v == null ? '' : v));
  const ver = rawVerifiers.map((v) => splitSentences(v));
  const issues = [];
  if (!srcSents.length) {
    return { id: input.id || '', source: source, claimed: claimed, reading: '', status: 'unverified', options: [], sentences: [], rejected: [], issues: ['空原文'] };
  }
  if (!claimedEmpty && claimSents.length !== srcSents.length) {
    const res = arbitrateBlockFallback(lang, source, claimed, rawVerifiers, input, genreClassical, maxOptions);
    res.issues = ['parse_align_failed'].concat(res.issues || []);
    return res;
  }
  const crossByIndex = input.crossWinners || {};
  const verAligned = [];
  ver.forEach((list, k) => {
    if (list.length === srcSents.length) verAligned.push({ list: list, k: k });
    else if (rawVerifiers[k]) issues.push('核对模型句数不一致，已忽略该读数');
  });
  const sentences = srcSents.map((sent, i) => {
    const dict = dictCandidates(lang, sent, input.overrides);
    const verifiers = verAligned.map((v) => v.list[i] || '');
    const claimedSent = claimSents[i] || '';
    const cross = crossByIndex[String(i + 1)] || crossByIndex[i] || '';
    const s = arbitrateSentence({
      lang: lang, source: sent, claimed: claimedSent, verifiers: verifiers,
      dict: dict, genreClassical: genreClassical, maxOptions: maxOptions,
      crossWinner: cross, sameModel: !!input.sameModel
    });
    s.index = i + 1;
    s.dict = { covered: dict.covered, ambiguous: dict.ambiguous, defaultReading: dict.defaultReading, unknown: dict.unknown };
    return s;
  });
  let worst = 'verified';
  for (const s of sentences) {
    if (STATUS_RANK[s.status] > STATUS_RANK[worst]) worst = s.status;
  }
  const blockOptions = combineBlockOptions(sentences, maxOptions);
  const chosenReading = sentences.map((s) => s.reading || '').join('');
  const rejected = dedupeStrings(sentences.reduce((acc, s) => acc.concat(s.rejected || []), []));
  sentences.forEach((s) => { (s.issues || []).forEach((it) => { if (!issues.includes(it)) issues.push(it); }); });
  return {
    id: input.id || '',
    source: source,
    claimed: claimed,
    reading: worst === 'unverified' ? '' : chosenReading,
    status: worst,
    options: worst === 'unverified' ? [] : blockOptions,
    sentences: sentences,
    rejected: rejected,
    issues: issues
  };
}

function arbitrateBlockFallback(lang, source, claimed, rawVerifiers, input, genreClassical, maxOptions) {
  const dict = dictCandidates(lang, source, input.overrides);
  const s = arbitrateSentence({
    lang: lang, source: source, claimed: claimed, verifiers: rawVerifiers, dict: dict,
    genreClassical: genreClassical, maxOptions: maxOptions, sameModel: !!input.sameModel
  });
  /* 词典未收录时也保留模型给出的选项，不再清空（清空会让面板只剩「没查到」）。 */
  return {
    id: input.id || '', source: source, claimed: claimed, reading: s.reading, status: s.status,
    options: s.options || [], sentences: [s], rejected: s.rejected || [], issues: s.issues || []
  };
}

/* 备选组合：默认组合 + 逐句换一个选项的组合（不穷举笛卡尔积），最多 maxOptions 条。 */
function combineBlockOptions(sentences, maxOptions) {
  const base = sentences.map((s) => {
    const opts = s.options || [];
    const def = opts.find((o) => o.default) || opts[0];
    return def ? def.reading : '';
  });
  const out = [{
    reading: base.join(''), label: '组合 (1)',
    sources: mergeSources(sentences.map((s) => (s.options && (s.options.find((o) => o.default) || s.options[0]) || {}).sources || [])),
    default: true, gated: ''
  }];
  const seen = new Set([base.join('')]);
  for (let i = 0; i < sentences.length && out.length < maxOptions; i++) {
    const opts = sentences[i].options || [];
    for (let k = 1; k < opts.length && out.length < maxOptions; k++) {
      const combo = base.slice();
      combo[i] = opts[k].reading;
      const key = combo.join('');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ reading: key, label: '组合 (' + (out.length + 1) + ')', sources: opts[k].sources || ['词典'], default: false, gated: opts[k].gated || '' });
    }
  }
  return out;
}

function mergeSources(list) {
  const all = new Set();
  list.forEach((arr) => (arr || []).forEach((x) => all.add(x)));
  const out = [];
  if (all.has('词典')) out.push('词典');
  if (all.has('双模型一致')) out.push('双模型一致');
  else if (all.has('模型一致')) out.push('模型一致');
  if (!out.length && all.has('仅模型')) out.push('仅模型');
  return out.length ? out : ['词典'];
}

/* ---------- 盲读 / 互评的输入与解析 ---------- */
export function buildBlindPayload(dir, items, genre) {
  const lines = [];
  for (const it of items) {
    lines.push(String(it.id) + '. ' + String(it.source || '').replace(/\s+/g, ' ').trim());
  }
  const g = String(genre || '').trim();
  const head = (dir === 'zh2ja' ? '给下面每句中文写整句拼音' : '给下面每句日语写整句假名读音') +
    (g ? '；体裁：' + g : '') + '。只输出 JSON：';
  return head + '\n' + lines.join('\n');
}

export function parseBlindReply(text) {
  const map = {};
  const s = stripFences(text);
  for (const m of s.matchAll(/\{[^{}]*"items"\s*:\s*\[[\s\S]*?\]\s*\}/g)) {
    try {
      const obj = JSON.parse(m[0]);
      for (const it of (obj.items || [])) {
        const id = String((it && it.id) || '').trim();
        const reading = String((it && it.reading) || '').trim();
        if (id && reading) map[id] = reading;
      }
    } catch (e) { /* 下一个候选 */ }
  }
  if (Object.keys(map).length) return map;
  for (const line of s.split('\n')) {
    const m = /^\s*["']?([A-Za-z0-9_-]+)["']?\s*[.．、:：)]\s*(.+)$/.exec(line);
    if (m) map[m[1]] = m[2].trim();
  }
  return map;
}

export function parseJudgeReply(text) {
  const s = stripFences(text);
  for (const m of s.matchAll(/\{[\s\S]*?\}/g)) {
    try {
      const obj = JSON.parse(m[0]);
      if (obj && (obj.pick || obj.winner || obj.a != null)) return obj;
    } catch (e) { /* 继续 */ }
  }
  return null;
}

export function buildCrossScorePayload(source, a, b) {
  return '原文：' + String(source || '').trim() + '\nA：' + String(a || '').trim() + '\nB：' + String(b || '').trim() +
    '\n请按 JSON 输出 {"a":0,"b":0,"winner":"A|B|tie","reason":"…"}';
}

export function buildAdjudicatePayload(source, candidates) {
  const lines = candidates.map((c, i) => String.fromCharCode(65 + i) + '. ' + c).join('\n');
  return '原文：' + String(source || '').trim() + '\n候选：\n' + lines + '\n只输出 JSON：{"pick":"A","reason":"…"}';
}

/* ---------- 缓存键（稳定、不含用户信息） ---------- */
export function readingCacheSeed(mode, dir, blocks, verifierTag) {
  const parts = [
    'reading-v1', mode, verifierTag || 'none',
    'p' + READING_PROMPT_VERSION, 'v' + READING_VALIDATOR_VERSION, 'd' + READING_DICT_VERSION,
    dir
  ];
  const body = (blocks || []).map((b) => normReading(dir === 'zh2ja' ? 'zh' : 'ja', b.source) + '\n' + normReading(dir === 'zh2ja' ? 'zh' : 'ja', b.reading)).join('\n');
  return parts.join('|') + '|' + body;
}
