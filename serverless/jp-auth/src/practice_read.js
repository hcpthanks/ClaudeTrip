'use strict';

/* 四智能体练习：读 Agent（读音核对 / 译文 / 生词）与出句读音。
   P1 补课（A4）：读音按原文 hash 缓存、块译文按原文 hash 缓存、生词按整批文本缓存；
   命中不调模型、不扣秒、不记调用次数；读音命中时仍按当前读音生效区重新仲裁。 */

import { buildBlindPayload, parseBlindReply, arbitrateBlock, dictCandidates } from './reading.js';
import { PRACTICE_BLIND_SYS, PRACTICE_VOCAB_SYS } from './prompts.js';
import {
  SEC_PER_GEN, clip, gateFlags, ctxOf, reserveSent, releaseSent, reserveSec, releaseSec,
  quotaFail, safeOverrides, withTimeout, sumCalls, bumpPracticeCall, sseResponse
} from './practice_util.js';
import {
  cacheJsonGet, cacheJsonPut, readCacheKey, transCacheKey, vocabCacheKey,
  cacheReadingOf, cacheTextOf, cacheVocabHit
} from './practice_cache.js';
import { acquireSlot, releaseSlot, SLOT_TTL_MS } from './practice_session.js';

const READ_TIMEOUT_MS = 8000;
const VOCAB_TIMEOUT_MS = 6000;

function arbitrateJa(ja, verifier, genre, ovrMap) {
  return arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: ja, reading: '',
    verifiers: verifier == null ? [] : [verifier], genre: genre || '', maxOptions: 3, sameModel: false, overrides: ovrMap
  });
}

/* 出句时的读音：词典唯一覆盖 → 直接给；否则假名缓存 → 模型。hit=true 表示没有调模型。 */
export async function readForSentence(env, deps, ja, genre, ovrMap) {
  const dict = dictCandidates('ja', ja, ovrMap);
  if (dict.covered && !dict.ambiguous && dict.candidates.length === 1) {
    return { kana: dict.defaultReading, status: 'dict_checked', calls: [], model: 'dict', hit: true };
  }
  const key = await readCacheKey(deps, 'ja', ja);
  const c = await cacheJsonGet(env, deps, key);
  const cached = cacheReadingOf(c);
  if (cached) {
    const block = arbitrateJa(ja, cached, genre, ovrMap);
    return { kana: block.reading || dict.defaultReading || '', status: block.status, calls: [], model: c.model || 'cache', hit: true };
  }
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const payload = buildBlindPayload('ja2zh', [{ id: '1', source: ja }], genre || '');
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_BLIND_SYS, payload, 300, [], {}), READ_TIMEOUT_MS);
  const map = r && r.ok ? parseBlindReply(r.reply) : {};
  const raw = String(map['1'] || '').trim();
  const block = arbitrateJa(ja, r && r.ok ? raw : null, genre, ovrMap);
  const calls = r && r.ok ? [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] : [];
  if (r && r.ok && raw) {
    await cacheJsonPut(env, deps, key, 'practice_read', r.model || '', { reading: raw, model: r.model || '', at: Date.now() }, 'practice_sentence');
  }
  return { kana: block.reading || dict.defaultReading || '', status: block.status, calls: calls, model: (r && r.model) || '', hit: false };
}

/* 块 id 只作句柄：非法字符（含原型键名）或重复 id 一律改写成本请求内唯一的 b<n>。 */
function blockId(raw, i, seen) {
  let id = String(raw == null ? '' : raw).trim().slice(0, 40);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) id = 'b' + (i + 1);
  while (seen.has(id)) id = id + '_' + (i + 1);
  seen.add(id);
  return id;
}

function readValidate(b) {
  const dir = b.dir === 'zh2ja' ? 'zh2ja' : (b.dir === 'ja2zh' ? 'ja2zh' : '');
  if (!dir) return { error: '缺少语言方向' };
  let raw = Array.isArray(b.blocks) ? b.blocks : [];
  if (!raw.length && typeof b.text === 'string' && b.text.trim()) raw = [{ id: '1', source: b.text }];
  const seen = new Set();
  const blocks = [];
  raw.forEach(function (x, i) {
    const source = clip(x && x.source, 1000);
    if (!source) return;
    blocks.push({ id: blockId(x && x.id, i, seen), source: source });
  });
  if (!blocks.length) return { error: '没有要读的句子' };
  if (blocks.length > 6) return { error: '一次最多读 6 句' };
  if (blocks.reduce(function (n, x) { return n + x.source.length; }, 0) > 6000) return { error: '一次原文太长了' };
  return { dir: dir, blocks: blocks, genre: clip(b.genre, 20) };
}

/* 三项（读音 / 译文 / 生词批次）是否全部命中缓存：全命中不预留秒数、不受预算熔断拦住。 */
async function readFullyCached(env, deps, dir, blocks, genre) {
  if (typeof deps.aiCacheGet !== 'function') return false;
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const to = dir === 'zh2ja' ? 'ja' : 'zh';
  const vrow = await cacheJsonGet(env, deps, await vocabCacheKey(deps, genre, blocks.map(function (b) { return b.source; })));
  if (!cacheVocabHit(vrow)) return false;
  const rk = await Promise.all(blocks.map(function (b) { return readCacheKey(deps, lang, b.source); }));
  const tk = await Promise.all(blocks.map(function (b) { return transCacheKey(deps, to, 'lines', b.source); }));
  const rows = await Promise.all(rk.concat(tk).map(function (k) { return cacheJsonGet(env, deps, k); }));
  for (let i = 0; i < blocks.length; i++) {
    if (!cacheReadingOf(rows[i]) || !cacheTextOf(rows[blocks.length + i])) return false;
  }
  return true;
}

async function prepareRead(env, body, request, uid, deps) {
  const v = readValidate(body || {});
  if (v.error) return { ok: false, status: 400, error: v.error };
  const flags = await deps.loadFlags(env);
  const g1 = gateFlags(flags, 'read', deps);
  if (g1) return Object.assign({ ok: false }, g1);
  const ctx = await ctxOf(env, request, uid, body.fp, deps, Date.now());
  const cached = await readFullyCached(env, deps, v.dir, v.blocks, v.genre);
  if (!cached && !(await deps.aiBudgetOpen(env, ctx.day))) {
    return { ok: false, status: 429, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' };
  }
  const units = v.blocks.length;
  const rs = await reserveSent(env, ctx, units, deps);
  if (!rs.ok) return { ok: false, status: 429, reason: 'quota', ctx: ctx, rsv: rs };
  const secUnits = cached ? 0 : units;
  if (secUnits > 0) {
    const rsec = await reserveSec(env, ctx, secUnits * SEC_PER_GEN, deps);
    if (!rsec.ok) {
      await releaseSent(env, ctx, units, deps);
      return { ok: false, status: 429, reason: 'quota', ctx: ctx, rsv: rsec };
    }
  }
  const ovr = await safeOverrides(env, deps);
  const ovrMap = ovr && ovr.overrides;
  return {
    ok: true, ctx: ctx, dir: v.dir, blocks: v.blocks, genre: v.genre, flags: flags, ovrMap: ovrMap,
    secUnits: secUnits, tasks: startReadTasks(env, deps, v.dir, v.blocks, v.genre, flags, ovrMap)
  };
}

function startReadTasks(env, deps, dir, blocks, genre, flags, ovrMap) {
  return {
    read: blindReadBlocks(env, deps, dir, blocks, genre, ovrMap),
    trans: translateBlocks(env, deps, dir, blocks, genre, flags),
    vocab: extractVocab(env, deps, blocks, genre)
  };
}

async function readLookups(env, deps, lang, blocks) {
  const keys = await Promise.all(blocks.map(function (b) { return readCacheKey(deps, lang, b.source); }));
  const rows = await Promise.all(keys.map(function (k) { return cacheJsonGet(env, deps, k); }));
  const hits = Object.create(null);
  const miss = [];
  blocks.forEach(function (b, i) {
    const reading = cacheReadingOf(rows[i]);
    if (reading) hits[b.id] = reading;
    else miss.push(i);
  });
  return { keys: keys, hits: hits, miss: miss };
}

async function callBlindModel(env, deps, dir, blocks, miss, genre) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const payload = buildBlindPayload(dir, miss.map(function (i) { return { id: blocks[i].id, source: blocks[i].source }; }), genre);
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_BLIND_SYS, payload, 700, [], {}), READ_TIMEOUT_MS);
  const map = r && r.ok ? parseBlindReply(r.reply) : {};
  return { r: r, map: map };
}

async function putReadCache(env, deps, keys, blocks, idxs, verifiers, model) {
  const at = Date.now();
  await Promise.all(idxs.map(function (i) {
    const reading = String(verifiers[blocks[i].id] || '').trim();
    if (!reading) return Promise.resolve();
    return cacheJsonPut(env, deps, keys[i], 'practice_read', model, { reading: reading, model: model, at: at }, 'practice_read');
  }));
}

async function blindReadBlocks(env, deps, dir, blocks, genre, ovrMap) {
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const lk = await readLookups(env, deps, lang, blocks);
  const verifiers = Object.assign(Object.create(null), lk.hits);
  let r = null;
  let calls = [];
  let model = '';
  let parsedAny = false;
  if (lk.miss.length) {
    const res = await callBlindModel(env, deps, dir, blocks, lk.miss, genre);
    r = res.r;
    if (r && r.ok) {
      model = r.model || '';
      calls = [{ pt: r.pt || 0, ct: r.ct || 0, model: model }];
      lk.miss.forEach(function (i) {
        const v = String(res.map[blocks[i].id] || '').trim();
        if (v) { verifiers[blocks[i].id] = v; parsedAny = true; }
      });
      await putReadCache(env, deps, lk.keys, blocks, lk.miss, verifiers, model);
    }
  }
  const modelFailed = lk.miss.length > 0 && !(r && r.ok);
  const modelOk = !lk.miss.length || (!!(r && r.ok) && parsedAny);
  const out = blocks.map(function (b) {
    const dict = dictCandidates(lang, b.source, ovrMap);
    const block = arbitrateBlock({
      id: b.id, dir: dir, lang: lang, source: b.source, reading: '',
      verifiers: modelOk ? [verifiers[b.id] || ''] : [], genre: genre || '',
      maxOptions: 3, sameModel: false, overrides: ovrMap
    });
    return {
      id: b.id, source: b.source, status: block.status, reading: block.reading,
      options: block.options || [], issues: block.issues || [], dict: { covered: dict.covered, ambiguous: dict.ambiguous }
    };
  });
  const hitIds = Object.keys(lk.hits);
  return {
    ok: true, degraded: !modelOk, modelFailed: modelFailed, blocks: out,
    model: model || (hitIds.length ? 'cache' : ''), calls: calls, hitIds: hitIds,
    error: r && !r.ok ? (r.error || '读音核对失败') : ''
  };
}

async function putTransCache(env, deps, keys, miss, trans, model) {
  const at = Date.now();
  await Promise.all(miss.map(function (bi) {
    const t = trans[bi];
    if (!t) return Promise.resolve();
    return cacheJsonPut(env, deps, keys[bi], 'practice_trans', model, { text: t, at: at }, 'practice_read');
  }));
}

async function translateBlocks(env, deps, dir, blocks, genre, flags) {
  const to = dir === 'zh2ja' ? 'ja' : 'zh';
  const keys = await Promise.all(blocks.map(function (b) { return transCacheKey(deps, to, 'lines', b.source); }));
  const rows = await Promise.all(keys.map(function (k) { return cacheJsonGet(env, deps, k); }));
  const trans = blocks.map(function (b, i) { return cacheTextOf(rows[i]); });
  const miss = trans.map(function (t, i) { return t ? -1 : i; }).filter(function (i) { return i >= 0; });
  const hitIds = blocks.filter(function (b, i) { return !!trans[i]; }).map(function (b) { return b.id; });
  if (!miss.length) return { ok: true, translations: trans, calls: [], hitIds: hitIds, error: '' };
  const cfg = await deps.modelFor(env, 'ai.translate', deps.defaultModel);
  const res = await deps.translateCore(env, cfg, {
    texts: miss.map(function (i) { return blocks[i].source; }),
    to: to, format: 'lines', genre: genre || '', featureFlags: flags
  });
  if (!res || !res.ok) {
    const fc = res && ((Number(res.pt) || 0) + (Number(res.ct) || 0) > 0) ? [{ pt: res.pt || 0, ct: res.ct || 0 }] : [];
    return { ok: false, translations: trans, calls: fc, hitIds: hitIds, error: (res && res.error) || '翻译失败' };
  }
  const outs = res.out || [];
  miss.forEach(function (bi, j) { trans[bi] = String(outs[j] || ''); });
  await putTransCache(env, deps, keys, miss, trans, res.model || '');
  return { ok: true, translations: trans, calls: [{ pt: res.pt || 0, ct: res.ct || 0, model: res.model || '' }], hitIds: hitIds, error: '' };
}

async function extractVocab(env, deps, blocks, genre) {
  const key = await vocabCacheKey(deps, genre, blocks.map(function (b) { return b.source; }));
  const c = await cacheJsonGet(env, deps, key);
  if (cacheVocabHit(c)) return { ok: true, items: c.items, calls: [], hit: true, error: '' };
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const user = '题材：' + (genre || '日常') + '\n句子：\n' + blocks.map(function (b, i) { return (i + 1) + '. ' + b.source; }).join('\n');
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_VOCAB_SYS, user, 400, [], {}), VOCAB_TIMEOUT_MS);
  if (!r || !r.ok) return { ok: false, items: [], calls: [], hit: false, error: (r && r.error) || '生词提取失败' };
  let items = [];
  let parsed = false;
  try {
    const m = /\{[\s\S]*\}/.exec(String(r.reply || ''));
    if (m) {
      const o = JSON.parse(m[0]);
      items = (Array.isArray(o.items) ? o.items : []).slice(0, 8).map(function (x) {
        return { surface: clip(x && x.surface, 40), reading: clip(x && x.reading, 80), meaning: clip(x && x.meaning, 80) };
      }).filter(function (x) { return !!x.surface; });
      parsed = true;
    }
  } catch (e) { items = []; parsed = false; }
  if (parsed) await cacheJsonPut(env, deps, key, 'practice_vocab', r.model || '', { items: items, at: Date.now() }, 'practice_read');
  return { ok: true, items: items, calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }], hit: false, error: '' };
}

async function recordReadSuggestions(env, deps, dir, read) {
  if (!read || !read.ok || typeof deps.addSuggestion !== 'function') return;
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const blocks = (read.blocks || []).filter(function (b) {
    return b && b.reading && b.status !== 'dict_checked';
  }).slice(0, 6);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    try {
      await deps.addSuggestion(env, {
        lang: lang, kind: 'phrase', surface: String(b.source || '').slice(0, 80),
        reading: b.reading, options: b.options || [], source: 'practice', model: read.model || '',
        confidence: b.status === 'verified' ? 0.8 : 0.5, payload: { status: b.status, dir: dir }
      });
    } catch (e) { /* 建议写入失败不影响读结果 */ }
  }
}

/* 三项（读音 / 译文 / 生词批次）全部由缓存给出的块不计 15 秒；其余按块计。 */
function readFreeUnits(prep, read, trans, vocab) {
  const rh = new Set((read && read.hitIds) || []);
  const th = new Set((trans && trans.hitIds) || []);
  const vh = !!(vocab && vocab.hit);
  return (prep.blocks || []).filter(function (b) { return rh.has(b.id) && th.has(b.id) && vh; }).length;
}

async function finishRead(env, deps, prep, read, trans, vocab) {
  const rd = read || { ok: false, degraded: true, blocks: [], calls: [], hitIds: [], error: '' };
  const tr = trans || { ok: false, translations: [], calls: [], hitIds: [], error: '' };
  const vc = vocab || { ok: false, items: [], calls: [], hit: false, error: '' };
  const calls = [].concat(rd.calls || [], tr.calls || [], vc.calls || []);
  const secUnits = Math.max(0, Number(prep.secUnits) || 0);
  const hasReading = !!rd.ok && !rd.degraded && (rd.blocks || []).some(function (b) { return !!(b && b.reading); });
  const hasTrans = !!tr.ok && (tr.translations || []).some(function (t) { return !!String(t || '').trim(); });
  if (!(hasReading || hasTrans)) {
    await releaseSent(env, prep.ctx, prep.blocks.length, deps);
    if (secUnits > 0) await releaseSec(env, prep.ctx, secUnits * SEC_PER_GEN, deps);
  } else {
    const free = Math.min(readFreeUnits(prep, rd, tr, vc), secUnits);
    if (free > 0) await releaseSec(env, prep.ctx, free * SEC_PER_GEN, deps);
  }
  if (calls.length) await bumpPracticeCall(env, deps, prep.ctx, calls);
  await recordReadSuggestions(env, deps, prep.dir, rd);
  const s = sumCalls(calls);
  return {
    ok: true, dir: prep.dir, degraded: !!rd.degraded || !!(trans && !trans.ok),
    reading: { ok: !!rd.ok, degraded: !!rd.degraded, blocks: rd.blocks || [], error: rd.error || '' },
    translation: { ok: !!tr.ok, translations: tr.translations || [], error: tr.error || '' },
    vocab: { ok: !!vc.ok, items: vc.items || [] },
    usage: { pt: s.pt, ct: s.ct, calls: s.n }
  };
}

function readFailText(prep) {
  const ctx = prep.ctx || { tier: 'registered' };
  if (prep.rsv) return ctx.tier === 'anon' ? '登录后每天可以练 30 句' : '今天的练习额度用完了，明天再来';
  return prep.error || '读 Agent 失败';
}

export async function handlePracticeRead(env, body, cors, request, uid, deps) {
  /* 读 Agent 也占并发槽（同用户最多 2 个），满则 429 concurrency + 位次 */
  let slot = null;
  if (uid) {
    const sl = await acquireSlot(env, uid, deps, Date.now(), SLOT_TTL_MS);
    if (!sl.ok) {
      return deps.withCors(deps.rateLimited(sl.error, sl.retry_after || 2, { reason: 'concurrency', position: sl.position || 1 }), cors);
    }
    if (sl.slot) slot = sl;
  }
  try {
    return await serveRead(env, body, cors, request, uid, deps);
  } finally {
    if (slot) await releaseSlot(env, uid, slot.slot, slot.token);
  }
}

async function serveRead(env, body, cors, request, uid, deps) {
  const b = body || {};
  const accept = request.headers.get('Accept') || '';
  const wantJson = b.stream === false || b.stream === '0' || accept.indexOf('application/json') >= 0;
  if (wantJson) {
    const prep = await prepareRead(env, b, request, uid, deps);
    if (!prep.ok) {
      if (prep.rsv) return quotaFail(prep.ctx || { tier: 'registered' }, prep.rsv, deps, cors).resp;
      if (prep.status === 429) return deps.withCors(deps.rateLimited(prep.error, 3600, { reason: prep.reason || 'budget' }), cors);
      return deps.json({ ok: false, error: prep.error || '读 Agent 失败', code: prep.code || '' }, prep.status || 500, cors);
    }
    const all = await Promise.all([prep.tasks.read, prep.tasks.trans, prep.tasks.vocab].map(function (p) {
      return Promise.resolve(p).catch(function () { return null; });
    }));
    const out = await finishRead(env, deps, prep, all[0], all[1], all[2]);
    return deps.json(out, 200, cors);
  }
  return sseResponse(cors, async function (send) {
    await send('skeleton', { ok: true, stage: 'reading' });
    const prep = await prepareRead(env, b, request, uid, deps);
    if (!prep.ok) {
      await send('error', { ok: false, error: readFailText(prep), status: prep.status || 500, reason: prep.rsv ? 'quota' : (prep.reason || prep.code || '') });
      return;
    }
    const tasks = [prep.tasks.read, prep.tasks.trans, prep.tasks.vocab];
    let closed = false;
    try {
      const read = await tasks[0];
      await send('reading', { ok: read.ok, degraded: read.degraded, blocks: read.blocks, error: read.error });
      const trans = await tasks[1];
      await send('translation', { ok: trans.ok, translations: trans.translations, error: trans.error });
      const vocab = await tasks[2];
      await send('vocab', { ok: vocab.ok, items: vocab.items });
    } catch (e) { closed = true; }
    const all = await Promise.all(tasks.map(function (p) { return Promise.resolve(p).catch(function () { return null; }); }));
    const out = await finishRead(env, deps, prep, all[0], all[1], all[2]);
    if (!closed) {
      try { await send('done', { ok: true, dir: out.dir, degraded: out.degraded, usage: out.usage }); } catch (e2) { /* 客户端已断开 */ }
    }
  });
}
