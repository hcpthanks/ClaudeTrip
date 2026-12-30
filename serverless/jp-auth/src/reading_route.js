'use strict';

/* W98 读音核对路由：POST /reading/verify（登录 + 额度）与 POST /admin/reading-batch（回测）。
 * 流程：鉴权 → 额度 / 缓存 → 词典直通或无模型模式 → aiReserve(kind='reading') → 独立盲读
 * （M3 仅对分歧句匿名互评；M4 只对非 dict_unique 块调模型）→ 仲裁 → 缓存 → 结算。
 * 任何模型失败：aiRelease、不扣额度、返回词典降级（degraded:true，不伪称已核）。 */

import {
  READING_BLIND_SYS_JA, READING_BLIND_SYS_ZH, READING_CROSS_SCORE_SYS, READING_ADJUDICATE_SYS
} from './prompts.js';
import {
  READING_VERSION, READING_MAX_BLOCKS, READING_ADMIN_MAX_BLOCKS, READING_SOURCE_MAX, MAX_OPTIONS, READING_MODES, DEFAULT_MODE,
  arbitrateBlock, buildBlindPayload, parseBlindReply, buildCrossScorePayload, buildAdjudicatePayload,
  parseJudgeReply, readingCacheSeed, classifyBlockDict, routeTarget, splitSentences, normReading, dictCandidates
} from './reading.js';
import { arkChat, arkCostMicro, arkModelFor, arkAvailable } from './ark.js';

export const MODEL_MODES = ['qwen_gen_doubao_verify', 'doubao_gen_qwen_verify', 'dual_cross_score', 'dictionary_first'];
const BLIND_MAX_TOKENS = 900;
const CROSS_MAX_TOKENS = 200;
const BLIND_TIMEOUT_MS = 12000;
const CROSS_TIMEOUT_MS = 8000;
const CROSS_MAX_CALLS = 6;

function clip(s, n) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim().slice(0, n);
}

export function buildVerifyRequest(body, maxBlocks, maxSource) {
  const b = body && typeof body === 'object' ? body : {};
  const dir = b.dir === 'zh2ja' ? 'zh2ja' : (b.dir === 'ja2zh' ? 'ja2zh' : '');
  if (!dir) return { error: '缺少语言方向' };
  const raw = Array.isArray(b.blocks) ? b.blocks : [];
  const limit = maxBlocks || READING_MAX_BLOCKS;
  if (!raw.length) return { error: '没有要核对的句子' };
  if (raw.length > limit) return { error: '一次最多核对 ' + limit + ' 组' };
  const srcMax = maxSource || READING_SOURCE_MAX;
  let total = 0;
  const seen = new Set();
  const blocks = [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i] || {};
    const id = clip(it.id, 40) || String(i + 1);
    if (seen.has(id)) return { error: '编号重复' };
    seen.add(id);
    const source = clip(it.source, 1000);
    if (!source) return { error: '有一组缺少原文' };
    total += source.length;
    if (total > srcMax) return { error: '原文太长了，一次最多 ' + srcMax + ' 字' };
    const generator = it.generator === 'doubao' ? 'doubao' : (it.generator === 'qwen' ? 'qwen' : '');
    blocks.push({ id: id, source: source, reading: clip(it.reading, 2000), generator: generator });
  }
  const c = b.context && typeof b.context === 'object' ? b.context : {};
  const mode = READING_MODES.includes(b.mode) ? b.mode : '';
  return {
    dir: dir,
    blocks: blocks,
    mode: mode,
    context: {
      book: clip(c.book, 80),
      author: clip(c.author, 60),
      genre: clip(c.genre, 20),
      stage: clip(c.stage, 20)
    }
  };
}

/* ---------- 模型调用 ---------- */
async function dashScopeCall(env, model, sys, user, maxTokens, timeoutMs, fallback, deps) {
  const key = env.DASHSCOPE_API_KEY;
  if (!key) return { ok: false, status: 503, code: 'no_key', error: 'Qwen 未配置' };
  const url = env.ASSIST_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
  const first = await dashScopeOnce(url, key, model, sys, user, maxTokens, timeoutMs);
  if (first.ok) return first;
  const hard = first.status === 400 || first.status === 403 || first.status === 404;
  if (hard && fallback && fallback !== model) {
    const second = await dashScopeOnce(url, key, fallback, sys, user, maxTokens, timeoutMs);
    if (second.ok) { second.fellBack = true; return second; }
  }
  return first;
}

async function dashScopeOnce(url, key, model, sys, user, maxTokens, timeoutMs) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, timeoutMs || BLIND_TIMEOUT_MS) : null;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
        temperature: 0,
        max_tokens: maxTokens,
        enable_thinking: false
      }),
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e && e.message)));
    return aborted ? { ok: false, status: 504, code: 'timeout', error: 'Qwen 超时' } : { ok: false, status: 502, code: 'network', error: 'Qwen 不可用' };
  }
  if (timer) clearTimeout(timer);
  if (!res.ok) {
    let text = '';
    try { text = await res.text(); } catch (e) { /* ignore */ }
    console.error('reading qwen upstream', model, res.status, String(text).slice(0, 200));
    return { ok: false, status: res.status, code: res.status === 429 ? 'rate' : 'error', error: 'Qwen 服务错误' };
  }
  let data;
  try { data = await res.json(); } catch (e) { return { ok: false, status: 502, code: 'bad_json', error: 'Qwen 返回异常' }; }
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  const reply = msg ? String(msg.content || '').trim() : '';
  if (!reply) return { ok: false, status: 502, code: 'empty', error: 'Qwen 没有返回内容' };
  const usage = (data && data.usage) || {};
  return { ok: true, reply: reply, model: model, pt: Number(usage.prompt_tokens) || 0, ct: Number(usage.completion_tokens) || 0 };
}

async function providerList(env, deps) {
  const out = { ark: null, qwen: null };
  const arkModel = await arkModelFor(env, deps, 'ai.reading.doubao', env.ARK_READING_MODEL || '');
  if (arkModel) out.ark = { kind: 'ark', model: arkModel };
  const cfg = await deps.modelFor(env, 'ai.chat', env.CHAT_MODEL || env.EXPLAIN_MODEL || deps.defaultModel);
  const qmodel = String((cfg && cfg.model) || deps.defaultModel || '').trim();
  if (env.DASHSCOPE_API_KEY && qmodel) {
    out.qwen = { kind: 'qwen', model: qmodel, fallback: String((cfg && cfg.fallback) || '').trim() };
  }
  return out;
}

async function callProvider(env, deps, prov, sys, user, maxTokens, timeoutMs) {
  if (prov.kind === 'ark') {
    const r = await arkChat(env, {
      model: prov.model, timeoutMs: timeoutMs,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
      maxTokens: maxTokens, temperature: 0
    });
    return { ok: !!r.ok, reply: r.reply || '', pt: r.pt || 0, ct: r.ct || 0, status: r.status || 0, code: r.code || '', error: r.error || '' };
  }
  const r = await dashScopeCall(env, prov.model, sys, user, maxTokens, timeoutMs, prov.fallback, deps);
  return { ok: !!r.ok, reply: r.reply || '', pt: r.pt || 0, ct: r.ct || 0, status: r.status || 0, code: r.code || '', error: r.error || '' };
}

function addUsage(usage, env, deps, prov, r) {
  usage.pt += r.pt || 0;
  usage.ct += r.ct || 0;
  usage.cost += prov.kind === 'ark' ? arkCostMicro(env, r.pt, r.ct, 'reading') : deps.aiCostMicro(env, r.pt, r.ct);
}

function blindSystem(dir) {
  return dir === 'zh2ja' ? READING_BLIND_SYS_ZH : READING_BLIND_SYS_JA;
}

/* 一段原文里，两个读数按句比较；只对分歧句让评审匿名选（只选不写）。 */
async function crossWinnersFor(env, deps, prov, dir, blocks, mapA, mapB, usage) {
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const out = {};
  let calls = 0;
  for (const b of blocks) {
    const aS = splitSentences(mapA[b.id] || '');
    const bS = splitSentences(mapB[b.id] || '');
    const sents = splitSentences(b.source);
    for (let i = 0; i < sents.length; i++) {
      if (calls >= CROSS_MAX_CALLS) return out;
      const a = aS[i] || '';
      const bv = bS[i] || '';
      if (!a || !bv) continue;
      if (normReading(lang, a) === normReading(lang, bv)) continue;
      calls++;
      const payload = buildCrossScorePayload(sents[i], a, bv);
      const r = await callProvider(env, deps, prov, READING_CROSS_SCORE_SYS, payload, CROSS_MAX_TOKENS, CROSS_TIMEOUT_MS);
      if (!r.ok) continue;
      addUsage(usage, env, deps, prov, r);
      const verdict = parseJudgeReply(r.reply);
      const win = verdict && String(verdict.winner || '').toUpperCase();
      if (win !== 'A' && win !== 'B') continue;
      if (!out[b.id]) out[b.id] = {};
      out[b.id][String(i + 1)] = win === 'A' ? a : bv;
    }
  }
  return out;
}

/* M4：多读 / 冲突块的词典候选以 enum 限定评审只选不写；结果作为一条模型读数参与仲裁。 */
async function adjudicateBlocks(env, deps, prov, dir, blocks, categories, usage, allowedIds) {
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const out = {};
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (allowedIds && !allowedIds.has(b.id)) continue;
    if (categories[i] !== 'dict_multi' && categories[i] !== 'conflict') continue;
    const cands = [];
    const dict = blockDictCandidates(lang, b.source);
    for (const c of dict.candidates) if (!cands.includes(c.reading)) cands.push(c.reading);
    if (b.reading && !cands.includes(b.reading)) cands.push(b.reading);
    if (cands.length < 2) continue;
    const payload = buildAdjudicatePayload(b.source, cands.slice(0, 5));
    const r = await callProvider(env, deps, prov, READING_ADJUDICATE_SYS, payload, CROSS_MAX_TOKENS, CROSS_TIMEOUT_MS);
    if (!r.ok) continue;
    addUsage(usage, env, deps, prov, r);
    const verdict = parseJudgeReply(r.reply);
    const pick = String((verdict && verdict.pick) || '').toUpperCase();
    const idx = pick.charCodeAt(0) - 65;
    if (idx >= 0 && idx < Math.min(cands.length, 5)) out[b.id] = cands[idx];
  }
  return out;
}

function blockDictCandidates(lang, source) {
  /* 整块的粗候选：先按句取词典默认读法，供 M4 的 enum 列表用。 */
  const sents = splitSentences(source);
  const parts = sents.map((s) => ({ sents: s, dict: dictCandidates(lang, s) }));
  const first = parts.map((p) => p.dict.defaultReading || '').join('');
  const keys = new Set();
  parts.forEach((p) => p.dict.candidates.forEach((c) => keys.add(c.reading)));
  const candidates = [];
  if (first) candidates.push({ reading: first });
  for (const c of keys) if (c && c !== first) candidates.push({ reading: c });
  return { candidates: candidates };
}

/* ---------- 仲裁 ---------- */
function arbitrateAll(req, lang, readingMaps, extras, crossWinners, maxOptions, genre, sameModel, overrides) {
  return req.blocks.map((b) => {
    const verifiers = readingMaps.map((m) => (m && m[b.id]) || '');
    if (extras && extras[b.id]) verifiers.push(extras[b.id]);
    return arbitrateBlock({
      id: b.id, dir: req.dir, lang: lang, source: b.source, reading: b.reading,
      verifiers: verifiers, genre: genre, maxOptions: maxOptions, sameModel: sameModel,
      overrides: overrides,
      crossWinners: (crossWinners && crossWinners[b.id]) || {}
    });
  });
}

function resolveMode(requested, flagMode, verifyOn) {
  let m = flagMode || DEFAULT_MODE;
  if (requested && READING_MODES.includes(requested)) {
    if (!MODEL_MODES.includes(requested) || verifyOn) m = requested;
  }
  if (!READING_MODES.includes(m)) m = DEFAULT_MODE;
  if (m === 'auto_escalate') return 'auto_escalate';
  if (MODEL_MODES.includes(m) && !verifyOn) return 'local_only';
  return m;
}

function autoPick(categories) {
  let best = 'local_only';
  for (const c of categories) {
    const t = routeTarget(c);
    if (t === 'dual_cross_score') return 'dual_cross_score';
    if (t && t !== 'local_only') best = 'qwen_gen_doubao_verify';
  }
  return best;
}

export function planMode(mode, categories, providers) {
  if (mode === 'auto_escalate') return { mode: autoPick(categories), plan: null };
  if (!MODEL_MODES.includes(mode)) return { mode: mode, plan: [] };
  if (mode === 'qwen_gen_doubao_verify') return { mode: mode, plan: providers.ark ? ['ark'] : null };
  if (mode === 'doubao_gen_qwen_verify') return { mode: mode, plan: providers.qwen ? ['qwen'] : null };
  if (mode === 'dual_cross_score') return { mode: mode, plan: (providers.ark && providers.qwen) ? ['ark', 'qwen'] : null };
  if (mode === 'dictionary_first') {
    if (!categories.some((c) => c !== 'dict_unique')) return { mode: mode, plan: [] };
    if (providers.ark) return { mode: mode, plan: ['ark'] };
    if (providers.qwen) return { mode: mode, plan: ['qwen'] };
    return { mode: mode, plan: null };
  }
  return { mode: mode, plan: [] };
}

/* ---------- 核心 ---------- */
async function verifyCore(ctx, req, opts) {
  const env = ctx.env, deps = ctx.deps, cors = ctx.cors;
  const o = opts || {};
  const admin = !!o.admin;
  const lang = req.dir === 'zh2ja' ? 'zh' : 'ja';
  const genre = req.context.genre || '';
  const maxOptions = MAX_OPTIONS;
  let ovr = null;
  try { ovr = deps.loadActiveOverrides ? await deps.loadActiveOverrides(env) : null; } catch (e) { ovr = null; }
  const overrideMap = ovr && ovr.overrides ? ovr.overrides : null;
  const ovrVer = (ovr && ovr.version) || 'snap';
  const categories = req.blocks.map((b) => classifyBlockDict(lang, b.source, b.reading, genre, overrideMap));
  const providers = await providerList(env, deps);
  const flags = await deps.loadFlags(env);
  const flagMode = String((flags && flags['reading.mode']) || '').trim() || DEFAULT_MODE;
  const verifyOn = admin ? true : !!ctx.verifyOn;
  const generator = req.blocks.some((b) => b.generator === 'doubao') ? 'doubao'
    : (req.blocks.some((b) => b.generator === 'qwen') ? 'qwen' : '');
  let requestedMode = (o.mode && READING_MODES.includes(o.mode)) ? o.mode : (req.mode || flagMode);
  /* 手选生成方时，核对固定交给另一个模型（禁止同模型自核）；只有显式传 mode 的批测 / 管理请求才保留原 mode。 */
  if (!o.mode && !req.mode && generator && ['qwen_gen_doubao_verify', 'doubao_gen_qwen_verify', 'dictionary_first', 'auto_escalate'].includes(flagMode)) {
    requestedMode = generator === 'doubao' ? 'doubao_gen_qwen_verify' : 'qwen_gen_doubao_verify';
  }
  let resolved = resolveMode(requestedMode, flagMode, verifyOn);
  const planned = planMode(resolved, categories, providers);
  resolved = planned.mode;
  let plan = planned.plan;
  let degraded = false;
  let degradedReason = '';
  if (plan === null) {
    plan = [];
    degraded = true;
    degradedReason = 'no_key';
  }
  const sameModel = plan.length === 1 && (
    (plan[0] === 'qwen' && generator === 'qwen') ||
    (plan[0] === 'ark' && generator === 'doubao')
  );
  const verifierTag = plan.length ? plan.join('+') : 'none';
  const modelTag = plan.map((p) => {
    const prov = p === 'ark' ? providers.ark : (p === 'qwen' ? providers.qwen : null);
    return p + ':' + String((prov && prov.model) || '');
  }).join('+');
  const max = ctx.max || 0;
  const used = ctx.used || 0;

  /* 词典直通 / 本地模式：不扣额度、不缓存 */
  if (!plan.length) {
    const blocks = arbitrateAll(req, lang, [], null, null, maxOptions, genre, false, overrideMap);
    return deps.json({
      ok: true, mode: resolved, requestedMode: requestedMode,
      degraded: degraded, degradedReason: degradedReason, cacheHit: false,
      remaining: admin ? undefined : Math.max(0, max - used),
      verifier: null, version: READING_VERSION, blocks: blocks
    }, 200, cors);
  }

  /* 缓存（仅模型模式；失败 / 未核不缓存） */
  let hash = '';
  if (!admin && !o.noCache) {
    hash = await deps.sha256Hex(readingCacheSeed(resolved, req.dir, req.blocks, verifierTag + '|m:' + modelTag + '|g:' + genre + '|ov:' + ovrVer));
    const cached = await deps.aiCacheGet(env, hash);
    if (cached) {
      try {
        const obj = JSON.parse(cached);
        if (obj && Array.isArray(obj.blocks)) {
          await deps.aiBump(env, ctx.uid, ctx.day, 'reading', { hit: true, tier: ctx.tier });
          return deps.json({
            ok: true, mode: resolved, requestedMode: requestedMode, degraded: false, cacheHit: true,
            remaining: Math.max(0, max - used), verifier: obj.verifier || verifierTag,
            version: READING_VERSION, blocks: obj.blocks
          }, 200, cors);
        }
      } catch (e) { /* 坏缓存当作未命中 */ }
    }
  }

  /* 额度 / IP / 预算 */
  let ipKey = '';
  if (!admin) {
    if (used >= max) return deps.withCors(deps.rateLimited('今天的读音核对次数用完了', 3600), cors);
    ipKey = await deps.aiIpKey(env, deps.aiClientIp(ctx.request));
    if (ipKey && ctx.tier !== 'paid') {
      const ipMax = parseInt(env.AI_IP_DAILY, 10) || deps.ipDaily || 100;
      const ipUsed = await deps.aiUsed(env, ipKey, ctx.day, 'reading_ip');
      if (deps.aiIpOn(env) && ipUsed >= ipMax) {
        return deps.json({ ok: false, error: '这个网络今天的核对次数用完了，明天再来' }, 429, cors);
      }
    }
    if (!(await deps.aiBudgetOpen(env, ctx.day))) {
      return deps.json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
    }
    const rsv = await deps.aiReserve(env, ctx.uid, ctx.day, 'reading', max, ctx.tier);
    if (!rsv.ok) {
      if (rsv.reason === 'db') return deps.json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
      return deps.withCors(deps.rateLimited('今天的读音核对次数用完了', 3600), cors);
    }
  }

  const usage = { pt: 0, ct: 0, cost: 0 };
  const chosenBlocks = resolved === 'dictionary_first'
    ? req.blocks.filter((b, i) => categories[i] !== 'dict_unique')
    : req.blocks;
  const sys = blindSystem(req.dir);
  const payload = buildBlindPayload(req.dir, chosenBlocks.map((b) => ({ id: b.id, source: b.source })), genre);
  const results = await Promise.all(plan.map((tag) => callProvider(env, deps, providers[tag], sys, payload, BLIND_MAX_TOKENS, BLIND_TIMEOUT_MS)
    .then((r) => ({ tag: tag, r: r }))));
  const maps = [];
  let failed = false;
  let failCode = '';
  results.forEach((it) => {
    if (!it.r.ok) { failed = true; failCode = it.r.code || 'error'; return; }
    const map = parseBlindReply(it.r.reply);
    if (!Object.keys(map).length) { failed = true; failCode = 'bad_json'; return; }
    maps.push(map);
    addUsage(usage, env, deps, providers[it.tag], it.r);
  });
  if (failed) {
    if (!admin) await deps.aiRelease(env, ctx.uid, ctx.day, 'reading');
    /* 降级也保留能推出的选项：已成功的模型读数继续参与仲裁（只剩一个模型时标为单模型），
       全失败时仍按词典给候选；空 claimed 的块按原文逐句对齐。 */
    const partialSame = sameModel || maps.length < plan.length;
    const fallbackBlocks = arbitrateAll(req, lang, maps, null, null, maxOptions, genre, partialSame, overrideMap);
    return deps.json({
      ok: true, mode: resolved, requestedMode: requestedMode, degraded: true, degradedReason: failCode,
      cacheHit: false, remaining: admin ? undefined : Math.max(0, max - used),
      verifier: null, version: READING_VERSION, blocks: fallbackBlocks
    }, 200, cors);
  }

  let crossWinners = null;
  let extras = null;
  if (resolved === 'dual_cross_score' && maps.length === 2) {
    const crossProv = providers.ark || providers.qwen;
    crossWinners = await crossWinnersFor(env, deps, crossProv, req.dir, req.blocks, maps[0], maps[1], usage);
  } else if (resolved === 'dictionary_first') {
    const judgeProv = providers.ark || providers.qwen;
    const allowed = new Set(chosenBlocks.map((b) => b.id));
    extras = await adjudicateBlocks(env, deps, judgeProv, req.dir, req.blocks, categories, usage, allowed);
  }

  const blocks = arbitrateAll(req, lang, maps, extras, crossWinners, maxOptions, genre, sameModel, overrideMap);
  if (!admin) {
    await deps.aiSettle(env, ctx.uid, ctx.day, 'reading', { pt: usage.pt, ct: usage.ct, cost: usage.cost });
    if (ipKey) await deps.aiBump(env, ipKey, ctx.day, 'reading_ip', {});
    await deps.aiAfterSpend(env, ctx.day);
  }
  const allVerifiedEnough = blocks.every((b) => b.status !== 'unverified');
  if (!admin && hash && allVerifiedEnough) {
    const body = JSON.stringify({ mode: resolved, verifier: verifierTag, version: READING_VERSION, blocks: blocks });
    await deps.aiCachePut(env, hash, 'reading', verifierTag, body, 'reading');
  }
  return deps.json({
    ok: true, mode: resolved, requestedMode: requestedMode, degraded: false, degradedReason: '',
    cacheHit: false, remaining: admin ? undefined : Math.max(0, max - used - 1),
    verifier: verifierTag, version: READING_VERSION, blocks: blocks,
    usage: admin ? usage : undefined
  }, 200, cors);
}

/* ---------- 对外入口 ---------- */
export async function handleReadingVerify(env, uid, body, cors, request, deps) {
  const flags = await deps.loadFlags(env);
  if (!deps.flagOn(flags['reading.enabled'])) {
    return deps.json({ ok: false, error: '读音核对暂未开放', code: 'reading_disabled' }, 403, cors);
  }
  const req = buildVerifyRequest(body, READING_MAX_BLOCKS, READING_SOURCE_MAX);
  if (req.error) return deps.json({ ok: false, error: req.error }, 400, cors);
  const user = await deps.loadUser(env, uid);
  const tier = deps.aiTierOf(user, Date.now());
  const day = deps.dayInShanghai(Date.now());
  const max = deps.aiLimit(env, 'reading', tier);
  const used = await deps.aiUsed(env, uid, day, 'reading');
  const ctx = {
    env: env, deps: deps, cors: cors, request: request, uid: uid, tier: tier, day: day,
    max: max, used: used, verifyOn: deps.flagOn(flags['reading.verify']), admin: false
  };
  return await verifyCore(ctx, req, {});
}

export async function handleAdminReadingBatch(env, body, cors, deps) {
  const req = buildVerifyRequest(body, READING_ADMIN_MAX_BLOCKS, 6000);
  if (req.error) return deps.json({ ok: false, error: req.error }, 400, cors);
  const ctx = {
    env: env, deps: deps, cors: cors, request: null, uid: '', tier: '', day: deps.dayInShanghai(Date.now()),
    max: 0, used: 0, verifyOn: true, admin: true
  };
  return await verifyCore(ctx, req, { admin: true, mode: req.mode || '' });
}
