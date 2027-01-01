'use strict';

/* 四智能体练习 P1（/practice/quota | /practice/plan | /practice/sentence | /practice/read）。
   额度：访客用 practice_anon 计 3 句；登录用户用 ai_usage 的 practice_sent / practice_sec
   （注册·试用 30 句 + 300 秒；通票或 practice_until 有效 300 句 + 18000 秒）。
   A4 缓存：句子（ai_cache pc:sent，命中仍扣 1 句、不扣秒不记调用）、假名 / 译文 / 生词按原文 hash
   （命中不调模型、不扣秒不记调用）。
   A5 预热：/practice/plan 带 prefetch=1..3 → 全局候选池 pc:pool + 现场生成候选（每条单次提示词调用）；
   生成时候选计秒计调用、不扣句数，真正取句时按 id 命中缓存扣 1 句。
   SSE 首帧立即发 skeleton；JSON 回退见各 handler。 */

import PRESET from './preset_60.json' with { type: 'json' };
import { PRACTICE_PROMPT_VERSION, PRACTICE_SENTENCE_SYS, PRACTICE_SENTENCE_READ_SYS } from './prompts.js';
import {
  LEVELS, TOPICS, SEC_PER_GEN, clip, gateFlags, ctxOf, reserveSent, releaseSent, reserveSec, releaseSec,
  quotaFail, quotaView, difficultyOf, speedOf, withTimeout, safeOverrides, bumpPracticeCall,
  reserveCall, releaseCall, settleCall, saveSession, sseResponse
} from './practice_util.js';
import {
  cacheJsonGet, cacheJsonPut, transCacheKey, readCacheKey, sentenceGet, sentencePut, poolGet, poolAdd,
  cacheReadingOf, cacheTextOf
} from './practice_cache.js';
import { readForSentence, handlePracticeRead } from './practice_read.js';
import { validateGeneratedSentence } from './practice_write.js';
import { acquireSlot, releaseSlot, SLOT_TTL_MS } from './practice_session.js';

export { handlePracticeRead };

const GEN_TIMEOUT_MS = 8000;
const TASK_PROMPT = '先听一遍，再朗读这句，然后默写。';
const PREFETCH_MAX = 3;
const ID_RE = /^(gen|input):[0-9a-f]{12}$/;

function presetItems() {
  return (PRESET && Array.isArray(PRESET.items)) ? PRESET.items : [];
}

function publicSentence(it) {
  return {
    id: it.id, level: it.level, topic: it.topic, ja: it.ja, kana: it.kana, zh: it.zh,
    terms: it.terms || {}, audio: it.audio || '', audio_key: it.audio_key || ''
  };
}

function findPreset(id) {
  if (!id) return null;
  return presetItems().find(function (x) { return x.id === id; }) || null;
}

function pickPreset(level, topic) {
  const items = presetItems();
  let pool = items.filter(function (x) { return (!level || x.level === level) && (!topic || x.topic === topic); });
  if (!pool.length) pool = items.filter(function (x) { return (!level || x.level === level); });
  if (!pool.length) pool = items;
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

/* P4 写 Agent 出句：解析后过合规校验（级别 / 题材 / 长度 / 脚本 / 读音 / 结尾 / 重复 / 版权）。 */
function parseGenJson(text, level, topic, recent) {
  const s = String(text || '');
  const m = /\{[\s\S]*\}/.exec(s);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    const ja = clip(o.ja, 120);
    const kana = clip(o.kana, 200);
    const zh = clip(o.zh, 200);
    if (!ja || !kana || !zh) return null;
    if (!/[\u3040-\u30ff\u4e00-\u9fff]/.test(ja)) return null;
    const v = validateGeneratedSentence({ ja: ja, kana: kana, zh: zh }, { level: level, topic: topic, recent: recent || [] });
    if (!v.ok) return null;
    return { ja: ja, kana: kana, zh: zh };
  } catch (e) {
    return null;
  }
}

async function raceGenerate(env, deps, level, topic) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const user = '级别：' + level + '；题材：' + (topic || '日常') + '；只出一句。';
  const recent = presetItems().map(function (x) { return x.ja; }).slice(0, 60);
  const call = function (sys) {
    return withTimeout(deps.aiChat(env, 'ai.practice', cfg, sys, user, 300, [], { temperature: 0.7 }), GEN_TIMEOUT_MS);
  };
  return await new Promise(function (resolve) {
    let left = 2, settled = false;
    function done(o) {
      if (settled) return;
      settled = true;
      resolve(o);
    }
    function onOne(r) {
      if (settled) return;
      if (r && r.ok) {
        const s = parseGenJson(r.reply, level, topic, recent);
        if (s) {
          done({ ok: true, sentence: s, calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] });
          return;
        }
      }
      left -= 1;
      if (left <= 0) done({ ok: false, status: 502, error: (r && r.error) || 'AI 没有返回可用句子', calls: [] });
    }
    function onErr(e) {
      if (settled) return;
      left -= 1;
      if (left <= 0) done({ ok: false, status: 502, error: String((e && e.message) || e), calls: [] });
    }
    Promise.resolve(call(PRACTICE_SENTENCE_SYS)).then(onOne, onErr);
    Promise.resolve(call(PRACTICE_SENTENCE_READ_SYS)).then(onOne, onErr);
  });
}

async function translateSentence(env, deps, text, to, genre, flags) {
  const key = await transCacheKey(deps, to, 'single', text);
  const c = await cacheJsonGet(env, deps, key);
  if (c && typeof c.text === 'string' && c.text) return { ok: true, text: c.text, calls: [], hit: true };
  const cfg = await deps.modelFor(env, 'ai.translate', deps.defaultModel);
  const r = await deps.translateCore(env, cfg, {
    texts: [text], to: to, format: 'single', genre: genre || '', featureFlags: flags
  });
  if (!r || !r.ok) {
    return { ok: false, error: (r && r.error) || '翻译失败', calls: r ? [{ pt: r.pt || 0, ct: r.ct || 0 }] : [], hit: false };
  }
  const outText = String((r.out || [])[0] || '');
  if (outText) {
    await cacheJsonPut(env, deps, key, 'practice_trans', r.model || '', { text: outText, at: Date.now() }, 'practice_sentence');
  }
  return { ok: true, text: outText, calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }], hit: false };
}

/* 输入句的读音与译文是否都已缓存：是则本次不调模型，免预留秒数、也不受预算熔断拦住。 */
async function inputCachesHit(env, deps, text) {
  if (typeof deps.aiCacheGet !== 'function') return false;
  const rk = await readCacheKey(deps, 'ja', text);
  const tk = await transCacheKey(deps, 'zh', 'single', text);
  const rows = await Promise.all([cacheJsonGet(env, deps, rk), cacheJsonGet(env, deps, tk)]);
  return !!(cacheReadingOf(rows[0]) && cacheTextOf(rows[1]));
}

async function buildInputSentence(env, deps, o, ovrMap) {
  const [rd, tr] = await Promise.all([
    readForSentence(env, deps, o.input, '', ovrMap),
    translateSentence(env, deps, o.input, 'zh', '', o.flags)
  ]);
  const calls = [].concat(rd.calls || [], tr.calls || []);
  if (!rd.kana) return { ok: false, status: 502, error: '读音没有生成出来', calls: calls };
  const id = 'input:' + (await deps.sha256Hex(o.input)).slice(0, 12);
  const sentence = {
    id: id, level: o.level, topic: o.topic || '日常', ja: o.input, kana: rd.kana, zh: tr.ok ? tr.text : '',
    terms: {}, audio: '', audio_key: ''
  };
  const model = (calls[0] && calls[0].model) || '';
  if (tr.ok && tr.text) {
    await sentencePut(env, deps, Object.assign({}, sentence, { model: model || 'cache', at: Date.now() }));
  }
  if (!calls.length) {
    return { ok: true, source: 'cache', reason: 'input_cache_hit', sentence: sentence, calls: [] };
  }
  return { ok: true, source: 'input', reason: 'input_text', calls: calls, sentence: sentence };
}

async function buildPlanSentence(env, deps, o) {
  if (o.item) {
    return { ok: true, source: 'preset', reason: 'preset_hit', sentence: publicSentence(o.item), calls: [] };
  }
  if (o.cacheRow) {
    return { ok: true, source: 'cache', reason: 'sentence_cache_hit', sentence: publicSentence(o.cacheRow), calls: [] };
  }
  const ovr = await safeOverrides(env, deps);
  const ovrMap = ovr && ovr.overrides;
  if (o.input) return await buildInputSentence(env, deps, o, ovrMap);
  const gen = await raceGenerate(env, deps, o.level, o.topic);
  if (gen.ok) {
    const id = 'gen:' + (await deps.sha256Hex(gen.sentence.ja)).slice(0, 12);
    const sentence = {
      id: id, level: o.level, topic: o.topic || '日常', ja: gen.sentence.ja, kana: gen.sentence.kana,
      zh: gen.sentence.zh, terms: {}, audio: '', audio_key: ''
    };
    await sentencePut(env, deps, Object.assign({}, sentence, { model: (gen.calls[0] && gen.calls[0].model) || '', at: Date.now() }));
    return { ok: true, source: 'generated', reason: 'generated_race', calls: gen.calls, sentence: sentence };
  }
  const fallback = pickPreset(o.level, o.topic);
  if (fallback) {
    return { ok: true, source: 'preset', reason: 'gen_failed_fallback_preset', sentence: publicSentence(fallback), calls: gen.calls || [] };
  }
  return { ok: false, status: 502, error: gen.error || '出句失败', calls: gen.calls || [] };
}

async function planCore(env, body, cors, request, uid, deps) {
  const b = body || {};
  const now = Date.now();
  const flags = await deps.loadFlags(env);
  const g1 = gateFlags(flags, 'read', deps) || gateFlags(flags, 'write', deps);
  if (g1) return { ok: false, status: g1.status, code: g1.code, error: g1.error };
  const ctx = await ctxOf(env, request, uid, b.fp, deps, now);
  const level = LEVELS.indexOf(b.level) >= 0 ? b.level : 'N3';
  const topic = TOPICS.indexOf(b.topic) >= 0 ? b.topic : '';
  const input = clip(b.input, 200);
  const forceGen = b.generate === true || b.generate === '1' || b.generate === 1;
  const reqId = clip(b.id, 40);
  let item = null;
  let cacheRow = null;
  if (!forceGen && !input) {
    item = findPreset(reqId);
    if (!item && ID_RE.test(reqId)) cacheRow = await sentenceGet(env, deps, reqId);
    if (!item && !cacheRow && !ID_RE.test(reqId) && presetItems().length) item = pickPreset(level, topic);
  }
  const needAI = !item && !cacheRow;
  let secUse = needAI ? SEC_PER_GEN : 0;
  if (needAI && input && (await inputCachesHit(env, deps, input))) secUse = 0;
  if (needAI && secUse > 0) {
    const open = await deps.aiBudgetOpen(env, ctx.day);
    if (!open) return { ok: false, status: 429, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' };
  }
  /* P2：真正要调模型时占一个并发槽（同用户最多 2 个）；满则排队位次 1，稍后重试。 */
  let slot = null;
  if (needAI && ctx.uid) {
    const sl = await acquireSlot(env, ctx.uid, deps, now, SLOT_TTL_MS);
    if (!sl.ok) return sl;
    if (sl.slot) slot = sl;
  }
  try {
    return await planReserved(env, ctx, deps, cors, {
      input: input, level: level, topic: topic, item: item, cacheRow: cacheRow, forceGen: forceGen, flags: flags,
      secUse: secUse, sessionIdIn: clip(b.session_id, 64)
    });
  } finally {
    if (slot) await releaseSlot(env, ctx.uid, slot.slot, slot.token);
  }
}

async function planReserved(env, ctx, deps, cors, o) {
  const rs = await reserveSent(env, ctx, 1, deps);
  if (!rs.ok) {
    if (rs.reason === 'db') return { ok: false, status: 503, error: '额度服务暂时不可用，请稍后再试', code: 'quota_db' };
    return { ok: false, status: 429, reason: ctx.tier === 'anon' ? 'anon_limit' : 'quota', failResp: quotaFail(ctx, rs, deps, cors).resp };
  }
  if (o.secUse > 0) {
    const rsec = await reserveSec(env, ctx, o.secUse, deps);
    if (!rsec.ok) {
      await releaseSent(env, ctx, 1, deps);
      return { ok: false, status: 429, reason: 'quota', failResp: quotaFail(ctx, rsec, deps, cors).resp };
    }
  }
  const built = await buildPlanSentence(env, deps, {
    item: o.item, cacheRow: o.cacheRow, input: o.input, level: o.level, topic: o.topic, forceGen: o.forceGen, flags: o.flags
  });
  if (!built.ok) {
    await releaseSent(env, ctx, 1, deps);
    if (o.secUse > 0) await releaseSec(env, ctx, o.secUse, deps);
    return { ok: false, status: built.status || 502, error: built.error || '出句失败', reason: 'gen_failed' };
  }
  const madeCalls = !!(built.calls && built.calls.length);
  if (o.secUse > 0 && !madeCalls) await releaseSec(env, ctx, o.secUse, deps);
  if (madeCalls) await bumpPracticeCall(env, deps, ctx, built.calls);
  const sentence = built.sentence;
  const sess = await saveSession(env, ctx, o.sessionIdIn, sentence.id, deps);
  const q = await quotaView(env, ctx, deps);
  const hit = built.source === 'preset' || built.source === 'cache';
  return {
    ok: true, source: built.source, agents: ['read', 'listen', 'write', 'ask'],
    sentence: sentence, sentence_id: sentence.id, session_id: sess.id || '',
    session_started_at: sess.started_at || 0,
    task_prompt: TASK_PROMPT, resume_stage: ctx.uid ? 'await_speak' : '', difficulty: difficultyOf(sentence.level),
    expect_speed: speedOf(sentence.level), reason: built.reason,
    cache_hit: hit, promptVersion: PRACTICE_PROMPT_VERSION, quota: q
  };
}

async function pickCandidates(env, deps, level, topic, want, exclude) {
  const ids = await poolGet(env, deps, level, topic);
  const out = [];
  for (let i = 0; i < ids.length && out.length < want; i++) {
    if (exclude.indexOf(ids[i]) >= 0) continue;
    const row = await sentenceGet(env, deps, ids[i]);
    if (row) out.push(row);
  }
  return out;
}

/* 预热候选用单条提示词生成（失败再换另一条），减少并发与成本；主出句仍走 raceGenerate。 */
async function genOne(env, deps, level, topic) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const user = '级别：' + level + '；题材：' + (topic || '日常') + '；只出一句。';
  const sysList = [PRACTICE_SENTENCE_SYS, PRACTICE_SENTENCE_READ_SYS];
  const recent = presetItems().map(function (x) { return x.ja; }).slice(0, 60);
  let lastErr = '';
  for (let i = 0; i < sysList.length; i++) {
    const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, sysList[i], user, 300, [], { temperature: 0.7 }), GEN_TIMEOUT_MS);
    if (r && r.ok) {
      const s = parseGenJson(r.reply, level, topic, recent);
      if (s) return { ok: true, sentence: s, calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] };
    }
    lastErr = (r && r.error) || lastErr;
  }
  return { ok: false, status: 502, error: lastErr || 'AI 没有返回可用句子', calls: [] };
}

async function genCandidates(env, deps, o) {
  const gens = await Promise.all(Array.from({ length: o.need }, function () {
    return genOne(env, deps, o.level, o.topic);
  }));
  const cands = [];
  const ids = [];
  const calls = [];
  for (let i = 0; i < gens.length; i++) {
    const g = gens[i];
    calls.push.apply(calls, g.calls || []);
    if (!g.ok) continue;
    const id = 'gen:' + (await deps.sha256Hex(g.sentence.ja)).slice(0, 12);
    if (o.exclude.indexOf(id) >= 0 || o.have.indexOf(id) >= 0 || ids.indexOf(id) >= 0) continue;
    const row = {
      id: id, level: o.level, topic: o.topic || '日常', ja: g.sentence.ja, kana: g.sentence.kana, zh: g.sentence.zh,
      terms: {}, audio: '', audio_key: '', model: (g.calls[0] && g.calls[0].model) || '', at: Date.now()
    };
    await sentencePut(env, deps, row);
    cands.push(row);
    ids.push(id);
  }
  return { cands: cands, ids: ids, calls: calls };
}

/* A5：下一句候选。访客不预热；登录用户先取全局候选池（跳过 not），不足时在有额度余量内现场生成。
   候选生成计秒、计调用、不扣句数；客户端用 id 取句时走句子缓存（扣 1 句、0 秒、0 调用）。 */
export async function prefetchCore(env, body, cors, request, uid, deps) {
  const b = body || {};
  const flags = await deps.loadFlags(env);
  const g1 = gateFlags(flags, 'read', deps) || gateFlags(flags, 'write', deps);
  if (g1) return { ok: false, status: g1.status, code: g1.code, error: g1.error };
  const ctx = await ctxOf(env, request, uid, b.fp, deps, Date.now());
  const level = LEVELS.indexOf(b.level) >= 0 ? b.level : 'N3';
  const topic = TOPICS.indexOf(b.topic) >= 0 ? b.topic : '';
  const want = Math.min(PREFETCH_MAX, Math.max(1, Math.round(Number(b.prefetch) || 1)));
  const exclude = Array.isArray(b.not) ? b.not.map(function (x) { return clip(x, 40); }).filter(Boolean) : [];
  const q0 = await quotaView(env, ctx, deps);
  if (ctx.tier === 'anon') {
    return { ok: true, prefetch: true, level: level, topic: topic, candidates: [], generated: 0, reason: 'anon_skip', quota: q0 };
  }
  const have = await pickCandidates(env, deps, level, topic, want, exclude);
  const haveIds = have.map(function (r) { return r.id; });
  const callLeft = Math.max(0, q0.llm.limit - q0.llm.used);
  const room = Math.min(q0.sentences.left, Math.floor(q0.seconds.left / SEC_PER_GEN), callLeft);
  let made = { cands: [], ids: [], calls: [] };
  let need = Math.min(want - have.length, room);
  if (need > 0 && !(await deps.aiBudgetOpen(env, ctx.day))) need = 0;
  let slot = null;
  if (need > 0 && ctx.uid) {
    const sl = await acquireSlot(env, ctx.uid, deps, Date.now(), SLOT_TTL_MS);
    if (!sl.ok) need = 0; // 并发已满：预热让路，不排队
    else if (sl.slot) slot = sl;
  }
  try {
    let callRsv = 0;
    if (need > 0) {
      const cr = await reserveCall(env, ctx, need, deps);
      if (cr && cr.ok) callRsv = need; else need = 0;
    }
    let secRsv = 0;
    if (need > 0) {
      const sr = await reserveSec(env, ctx, need * SEC_PER_GEN, deps);
      if (sr && sr.ok) secRsv = need;
      else { need = 0; await releaseCall(env, ctx, callRsv, deps); callRsv = 0; }
    }
    if (need > 0) {
      try {
        made = await genCandidates(env, deps, { level: level, topic: topic, need: need, exclude: exclude, have: haveIds });
      } catch (e) {
        made = { cands: [], ids: [], calls: [] };
      }
      const spareCall = callRsv - Math.min(callRsv, made.calls.length);
      if (spareCall > 0) await releaseCall(env, ctx, spareCall, deps);
      const spareSec = secRsv - Math.min(secRsv, made.cands.length);
      if (spareSec > 0) await releaseSec(env, ctx, spareSec * SEC_PER_GEN, deps);
      if (made.calls.length) await settleCall(env, deps, ctx, made.calls);
      if (made.ids.length) await poolAdd(env, deps, level, topic, made.ids);
    }
  } finally {
    if (slot) await releaseSlot(env, ctx.uid, slot.slot, slot.token);
  }
  const all = have.concat(made.cands).slice(0, want);
  const q = made.cands.length ? await quotaView(env, ctx, deps) : q0;
  return {
    ok: true, prefetch: true, level: level, topic: topic,
    candidates: all.map(publicSentence), generated: made.cands.length, quota: q
  };
}

function failResponse(o, deps, cors) {
  if (o.failResp) return o.failResp;
  if (o.status === 429 && o.reason === 'concurrency') {
    return deps.withCors(deps.rateLimited(o.error, o.retry_after || 2, { reason: 'concurrency', position: o.position || 1 }), cors);
  }
  if (o.status === 429) return deps.withCors(deps.rateLimited(o.error, 3600, { reason: o.reason || 'quota' }), cors);
  return deps.json({ ok: false, error: o.error || '请求失败', code: o.code || o.reason || '' }, o.status || 500, cors);
}

export async function handlePracticePlan(env, body, cors, request, uid, deps) {
  const pf = Number((body && body.prefetch) || 0);
  const out = (isFinite(pf) && pf > 0)
    ? await prefetchCore(env, body, cors, request, uid, deps)
    : await planCore(env, body, cors, request, uid, deps);
  if (!out.ok) return failResponse(out, deps, cors);
  return deps.json(out, 200, cors);
}

export async function handlePracticeQuota(env, request, url, cors, uid, deps) {
  const fp = url.searchParams.get('fp') || '';
  const ctx = await ctxOf(env, request, uid, fp, deps, Date.now());
  let view;
  try {
    view = await quotaView(env, ctx, deps);
  } catch (e) {
    return deps.json({ ok: false, error: '额度表还没有建（先跑 migrate-w110-practice.sql）' }, 503, cors);
  }
  return deps.json(Object.assign({ ok: true }, view), 200, cors);
}

export async function handlePracticeSentence(env, request, url, cors, uid, deps) {
  const p = url.searchParams;
  const body = {
    id: p.get('id') || '', level: p.get('level') || '', topic: p.get('topic') || '',
    input: p.get('input') || '', fp: p.get('fp') || '', session_id: p.get('session_id') || '',
    generate: p.get('generate') || ''
  };
  const accept = request.headers.get('Accept') || '';
  if (p.get('stream') === '0' || accept.indexOf('application/json') >= 0) {
    return handlePracticePlan(env, body, cors, request, uid, deps);
  }
  return sseResponse(cors, async function (send) {
    await send('skeleton', { ok: true, stage: 'planning' });
    const out = await planCore(env, body, cors, request, uid, deps);
    if (!out.ok) {
      await send('error', {
        ok: false, error: out.error || '请求失败', status: out.status || 500, reason: out.reason || '',
        position: out.position || 0, retry_after: out.retry_after || 0
      });
      return;
    }
    await send('sentence', Object.assign({ ok: true }, out));
    await send('done', { ok: true, sentence_id: out.sentence_id });
  });
}
