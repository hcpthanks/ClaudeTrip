'use strict';

/* 四智能体练习 P1（/practice/quota | /practice/plan | /practice/sentence | /practice/read）。
   额度：访客用 practice_anon 计 3 句；登录用户用 ai_usage 的 practice_sent / practice_sec
   （注册·试用 30 句 + 300 秒；通票或 practice_until 有效 300 句 + 18000 秒）。
   模型调用失败退回额度；SSE 首帧立即发 skeleton；JSON 回退见各 handler。 */

import { buildBlindPayload, parseBlindReply, arbitrateBlock, dictCandidates } from './reading.js';
import PRESET from './preset_60.json' with { type: 'json' };
import {
  PRACTICE_PROMPT_VERSION, PRACTICE_SENTENCE_SYS, PRACTICE_SENTENCE_READ_SYS,
  PRACTICE_BLIND_SYS, PRACTICE_VOCAB_SYS
} from './prompts.js';

const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'];
const TOPICS = ['日常', '教材', '新闻'];
const GEN_TIMEOUT_MS = 8000;
const READ_TIMEOUT_MS = 8000;
const VOCAB_TIMEOUT_MS = 6000;
const SEC_PER_GEN = 15;
const TASK_PROMPT = '先听一遍，再朗读这句，然后默写。';

function clip(v, n) {
  return String(v == null ? '' : v).trim().slice(0, n);
}

function memberOf(user, now) {
  if (!user) return false;
  return Number(user.access_until || 0) > now || Number(user.practice_until || 0) > now;
}

function gateFlags(flags, agent, deps) {
  if (!deps.flagOn(flags['practice.enabled'])) return { status: 503, code: 'practice_off', error: '练习正在准备中，稍后再来' };
  if (deps.flagOn(flags['flag.readonly'])) return { status: 503, code: 'readonly', error: '练习正在维护，稍后再试' };
  const off = String(flags['flag.agent_off'] || '').trim().toLowerCase();
  if (!off) return null;
  const parts = off.split(',').map(function (s) { return s.trim(); });
  if (parts.indexOf('all') >= 0 || parts.indexOf('practice') >= 0 || parts.indexOf(agent) >= 0) {
    return { status: 503, code: 'agent_off', error: '这个智能体暂时关闭，先复习一会儿' };
  }
  return null;
}

function anonLimitEnv(env) {
  const n = parseInt(env.PRACTICE_ANON_DAILY, 10);
  return n > 0 ? n : 3;
}

function limitOf(env, kind, ctx, deps) {
  return deps.aiLimit(env, kind, ctx.member ? 'paid' : 'registered');
}

async function ctxOf(env, request, uid, fp, deps, now) {
  const day = deps.dayInShanghai(now);
  const user = uid ? await deps.loadUser(env, uid) : null;
  if (!user) {
    const ip = deps.aiClientIp ? deps.aiClientIp(request) : (request.headers.get('CF-Connecting-IP') || 'unknown');
    const raw = fp || request.headers.get('X-Practice-Fp') || '';
    const anonKey = await deps.sha256Hex('practice|' + clip(raw, 128) + '|' + ip);
    return { uid: '', user: null, tier: 'anon', member: false, day: day, anonKey: anonKey, anonLimit: anonLimitEnv(env) };
  }
  const member = memberOf(user, now);
  return { uid: uid, user: user, tier: member ? 'paid' : 'registered', member: member, day: day, anonKey: '', anonLimit: 0 };
}

async function anonUsed(env, key, day) {
  const row = await env.DB.prepare('SELECT used FROM practice_anon WHERE fp_key = ? AND day = ?').bind(key, day).first();
  return Number(row && row.used) || 0;
}

async function reserveAnon(env, key, day, limit, add, now) {
  try {
    const r = await env.DB.prepare(
      'INSERT INTO practice_anon (fp_key, day, used, updated_at) SELECT ?, ?, ?, ? WHERE ? <= ? '
      + 'ON CONFLICT(fp_key, day) DO UPDATE SET used = used + excluded.used, updated_at = excluded.updated_at '
      + 'WHERE used + excluded.used <= ?'
    ).bind(key, day, add, now, add, limit, limit).run();
    return r && r.meta && Number(r.meta.changes) > 0 ? { ok: true } : { ok: false, reason: 'limit' };
  } catch (e) {
    console.error('practice anon reserve failed', e && (e.message || e));
    return { ok: false, reason: 'db' };
  }
}

async function releaseAnon(env, key, day, add) {
  try {
    await env.DB.prepare('UPDATE practice_anon SET used = CASE WHEN used - ? < 0 THEN 0 ELSE used - ? END WHERE fp_key = ? AND day = ?')
      .bind(add, add, key, day).run();
  } catch (e) { /* 回退失败不阻断 */ }
}

async function reserveSent(env, ctx, units, deps) {
  const n = Math.max(1, Math.round(Number(units) || 1));
  if (ctx.tier === 'anon') return reserveAnon(env, ctx.anonKey, ctx.day, ctx.anonLimit, n, Date.now());
  return deps.aiReserve(env, ctx.uid, ctx.day, 'practice_sent', limitOf(env, 'practice_sent', ctx, deps), ctx.member ? 'paid' : 'registered', n);
}

async function releaseSent(env, ctx, units, deps) {
  const n = Math.max(1, Math.round(Number(units) || 1));
  if (ctx.tier === 'anon') return releaseAnon(env, ctx.anonKey, ctx.day, n);
  return deps.aiRelease(env, ctx.uid, ctx.day, 'practice_sent', n);
}

async function reserveSec(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return { ok: true };
  const n = Math.max(1, Math.round(Number(units) || 1));
  const limit = limitOf(env, 'practice_sec', ctx, deps);
  if (n > limit) return { ok: false, reason: 'limit' };
  return deps.aiReserve(env, ctx.uid, ctx.day, 'practice_sec', limit, ctx.member ? 'paid' : 'registered', n);
}

async function releaseSec(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return;
  await deps.aiRelease(env, ctx.uid, ctx.day, 'practice_sec', Math.max(1, Math.round(Number(units) || 1)));
}

function quotaFail(ctx, rsv, deps, cors) {
  if (rsv && rsv.reason === 'db') {
    return { resp: deps.withCors(deps.json({ ok: false, error: '额度服务暂时不可用，请稍后再试', code: 'quota_db' }, 503), cors) };
  }
  const error = ctx.tier === 'anon' ? '登录后每天可以练 30 句' : '今天的练习额度用完了，明天再来';
  const reason = ctx.tier === 'anon' ? 'anon_limit' : 'quota';
  return { resp: deps.withCors(deps.rateLimited(error, 3600, { reason: reason }), cors) };
}

async function quotaView(env, ctx, deps) {
  if (ctx.tier === 'anon') {
    let used = 0;
    try { used = await anonUsed(env, ctx.anonKey, ctx.day); } catch (e) { used = 0; }
    return {
      tier: 'anon', member: false, anon: true,
      sentences: { used: used, limit: ctx.anonLimit, left: Math.max(0, ctx.anonLimit - used) },
      seconds: { used: 0, limit: 0, left: 0 },
      llm: { used: 0, limit: 0 }
    };
  }
  const [us, usec, ucall] = await Promise.all([
    deps.aiUsed(env, ctx.uid, ctx.day, 'practice_sent'),
    deps.aiUsed(env, ctx.uid, ctx.day, 'practice_sec'),
    deps.aiUsed(env, ctx.uid, ctx.day, 'practice_call')
  ]);
  const limS = limitOf(env, 'practice_sent', ctx, deps);
  const limSec = limitOf(env, 'practice_sec', ctx, deps);
  const limC = limitOf(env, 'practice_call', ctx, deps);
  return {
    tier: ctx.tier, member: ctx.member, anon: false,
    sentences: { used: us, limit: limS, left: Math.max(0, limS - us) },
    seconds: { used: usec, limit: limSec, left: Math.max(0, limSec - usec) },
    llm: { used: ucall, limit: limC }
  };
}

function presetItems() {
  return (PRESET && Array.isArray(PRESET.items)) ? PRESET.items : [];
}

function publicSentence(it) {
  return {
    id: it.id, level: it.level, topic: it.topic, ja: it.ja, kana: it.kana, zh: it.zh,
    terms: it.terms || {}, audio: it.audio || '', audio_key: it.audio_key || ''
  };
}

function pickPreset(level, topic, id) {
  const items = presetItems();
  if (id) {
    const hit = items.find(function (x) { return x.id === id; });
    if (hit) return hit;
  }
  let pool = items.filter(function (x) { return (!level || x.level === level) && (!topic || x.topic === topic); });
  if (!pool.length) pool = items.filter(function (x) { return !level || x.level === level; });
  if (!pool.length) pool = items;
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

function difficultyOf(level) {
  const i = LEVELS.indexOf(level);
  return i >= 0 ? LEVELS.length - i : 3;
}

function speedOf(level) {
  if (level === 'N5' || level === 'N4') return 'slow';
  if (level === 'N1') return 'fast';
  return 'normal';
}

function withTimeout(p, ms) {
  return new Promise(function (resolve) {
    let done = false;
    const t = setTimeout(function () {
      if (!done) { done = true; resolve({ ok: false, status: 504, code: 'timeout', error: 'AI 超时' }); }
    }, ms);
    Promise.resolve(p).then(function (r) {
      if (!done) { done = true; clearTimeout(t); resolve(r); }
    }, function (e) {
      if (!done) { done = true; clearTimeout(t); resolve({ ok: false, status: 502, code: 'error', error: String((e && e.message) || e) }); }
    });
  });
}

async function safeOverrides(env, deps) {
  try {
    if (typeof deps.loadActiveOverrides === 'function') return await deps.loadActiveOverrides(env);
  } catch (e) { /* 回落快照 */ }
  return null;
}

async function readForSentence(env, deps, ja, genre, ovrMap) {
  const dict = dictCandidates('ja', ja, ovrMap);
  if (dict.covered && !dict.ambiguous && dict.candidates.length === 1) {
    return { kana: dict.defaultReading, status: 'dict_checked', calls: [], model: 'dict' };
  }
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const payload = buildBlindPayload('ja2zh', [{ id: '1', source: ja }], genre || '');
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_BLIND_SYS, payload, 300, [], {}), READ_TIMEOUT_MS);
  const map = r && r.ok ? parseBlindReply(r.reply) : {};
  const block = arbitrateBlock({
    id: '1', dir: 'ja2zh', lang: 'ja', source: ja, reading: '',
    verifiers: r && r.ok ? [map['1'] || ''] : [], genre: genre || '', maxOptions: 3, sameModel: false, overrides: ovrMap
  });
  const calls = r && r.ok ? [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] : [];
  return { kana: block.reading || dict.defaultReading || '', status: block.status, calls: calls, model: (r && r.model) || '' };
}

function parseGenJson(text) {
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
    return { ja: ja, kana: kana, zh: zh };
  } catch (e) {
    return null;
  }
}

async function raceGenerate(env, deps, level, topic) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const user = '级别：' + level + '；题材：' + (topic || '日常') + '；只出一句。';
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
        const s = parseGenJson(r.reply);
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
  const cfg = await deps.modelFor(env, 'ai.translate', deps.defaultModel);
  const r = await deps.translateCore(env, cfg, {
    texts: [text], to: to, format: 'single', genre: genre || '', featureFlags: flags
  });
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || '翻译失败', calls: r ? [{ pt: r.pt || 0, ct: r.ct || 0 }] : [] };
  return { ok: true, text: String((r.out || [])[0] || ''), calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] };
}

function sumCalls(calls) {
  let pt = 0, ct = 0;
  for (const c of (calls || [])) { pt += Number(c.pt) || 0; ct += Number(c.ct) || 0; }
  return { pt: pt, ct: ct, n: (calls || []).length };
}

async function bumpPracticeCall(env, deps, ctx, calls) {
  const s = sumCalls(calls);
  if (!s.n && !s.pt && !s.ct) return;
  const cost = deps.aiCostMicro(env, s.pt, s.ct);
  const uid = ctx.uid || ('ip:practice:' + ctx.anonKey.slice(0, 24));
  await deps.aiBump(env, uid, ctx.day, 'practice_call', { n: s.n || 1, pt: s.pt, ct: s.ct, cost: cost, tier: ctx.tier });
  await deps.aiAfterSpend(env, ctx.day);
}

async function saveSession(env, ctx, sessionId, sentenceId, deps) {
  if (!ctx.uid) return sessionId || '';
  let sid = /^[A-Za-z0-9_-]{8,64}$/.test(sessionId || '') ? sessionId : '';
  if (!sid) sid = 'ps_' + (await deps.sha256Hex(ctx.uid + '|' + Date.now() + '|' + Math.random())).slice(0, 24);
  const now = Date.now();
  try {
    await env.DB.prepare(
      'INSERT INTO practice_sessions (id, user_id, active_sentence_id, stage, resume_stage, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) '
      + "ON CONFLICT(id) DO UPDATE SET active_sentence_id = excluded.active_sentence_id, stage = 'ready', updated_at = excluded.updated_at "
      + 'WHERE practice_sessions.user_id = excluded.user_id'
    ).bind(sid, ctx.uid, sentenceId || '', 'ready', '', now, now).run();
  } catch (e) { /* 会话表缺失不阻断出句 */ }
  return sid;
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
  let source = 'preset';
  let item = null;
  if (!forceGen && !input) item = pickPreset(level, topic, clip(b.id, 40));
  if (!item && !input && !forceGen && presetItems().length) { source = 'preset'; item = pickPreset(level, topic, ''); }
  const needAI = !item;
  if (needAI && ctx.tier !== 'anon') {
    const open = await deps.aiBudgetOpen(env, ctx.day);
    if (!open) return { ok: false, status: 429, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' };
  }
  const rs = await reserveSent(env, ctx, 1, deps);
  if (!rs.ok) {
    if (rs.reason === 'db') return { ok: false, status: 503, error: '额度服务暂时不可用，请稍后再试', code: 'quota_db' };
    return { ok: false, status: 429, reason: ctx.tier === 'anon' ? 'anon_limit' : 'quota', failResp: quotaFail(ctx, rs, deps, cors).resp };
  }
  const secUse = needAI ? SEC_PER_GEN : 0;
  if (needAI) {
    const rsec = await reserveSec(env, ctx, secUse, deps);
    if (!rsec.ok) {
      await releaseSent(env, ctx, 1, deps);
      const qf = quotaFail(ctx, rsec, deps, cors);
      return { ok: false, status: 429, reason: 'quota', failResp: qf.resp };
    }
  }
  const built = await buildPlanSentence(env, deps, { item: item, input: input, level: level, topic: topic, forceGen: forceGen, flags: flags });
  if (!built.ok) {
    await releaseSent(env, ctx, 1, deps);
    if (needAI) await releaseSec(env, ctx, secUse, deps);
    return { ok: false, status: built.status || 502, error: built.error || '出句失败', reason: 'gen_failed' };
  }
  if (built.calls && built.calls.length) await bumpPracticeCall(env, deps, ctx, built.calls);
  const sentence = built.sentence;
  const sessionId = await saveSession(env, ctx, clip(b.session_id, 64), sentence.id, deps);
  const q = await quotaView(env, ctx, deps);
  return {
    ok: true, source: built.source, agents: ['read', 'listen', 'write', 'ask'],
    sentence: sentence, sentence_id: sentence.id, session_id: sessionId,
    task_prompt: TASK_PROMPT, resume_stage: '', difficulty: difficultyOf(sentence.level),
    expect_speed: speedOf(sentence.level), reason: built.reason,
    cache_hit: built.source === 'preset', promptVersion: PRACTICE_PROMPT_VERSION, quota: q
  };
}

async function buildPlanSentence(env, deps, o) {
  const ovr = await safeOverrides(env, deps);
  const ovrMap = ovr && ovr.overrides;
  if (o.item) {
    return { ok: true, source: 'preset', reason: 'preset_hit', sentence: publicSentence(o.item), calls: [] };
  }
  if (o.input) {
    const calls = [];
    const [rd, tr] = await Promise.all([
      readForSentence(env, deps, o.input, '', ovrMap),
      translateSentence(env, deps, o.input, 'zh', '', o.flags)
    ]);
    calls.push.apply(calls, rd.calls || []);
    calls.push.apply(calls, tr.calls || []);
    if (!rd.kana) {
      return { ok: false, status: 502, error: '读音没有生成出来', calls: calls };
    }
    return {
      ok: true, source: 'input', reason: 'input_text', calls: calls,
      sentence: {
        id: 'input:' + (await deps.sha256Hex(o.input)).slice(0, 12), level: o.level, topic: o.topic || '日常',
        ja: o.input, kana: rd.kana, zh: tr.ok ? tr.text : '', terms: {}, audio: '', audio_key: ''
      }
    };
  }
  const gen = await raceGenerate(env, deps, o.level, o.topic);
  if (gen.ok) {
    return {
      ok: true, source: 'generated', reason: 'generated_race', calls: gen.calls,
      sentence: {
        id: 'gen:' + (await deps.sha256Hex(gen.sentence.ja)).slice(0, 12), level: o.level, topic: o.topic || '日常',
        ja: gen.sentence.ja, kana: gen.sentence.kana, zh: gen.sentence.zh, terms: {}, audio: '', audio_key: ''
      }
    };
  }
  const fallback = pickPreset(o.level, o.topic, '');
  if (fallback) {
    return { ok: true, source: 'preset', reason: 'gen_failed_fallback_preset', sentence: publicSentence(fallback), calls: gen.calls || [] };
  }
  return { ok: false, status: 502, error: gen.error || '出句失败', calls: gen.calls || [] };
}

function failResponse(o, deps, cors) {
  if (o.failResp) return o.failResp;
  if (o.status === 429) return deps.withCors(deps.rateLimited(o.error, 3600, { reason: o.reason || 'quota' }), cors);
  return deps.json({ ok: false, error: o.error || '请求失败', code: o.code || o.reason || '' }, o.status || 500, cors);
}

export async function handlePracticePlan(env, body, cors, request, uid, deps) {
  const out = await planCore(env, body, cors, request, uid, deps);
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

export function sseResponse(cors, produce) {
  const enc = new TextEncoder();
  const ts = new TransformStream();
  const writer = ts.writable.getWriter();
  function send(event, data) {
    return writer.write(enc.encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
  }
  (async function () {
    try {
      await produce(send);
    } catch (e) {
      try { await send('error', { ok: false, error: String((e && e.message) || e) }); } catch (e2) { /* 已断开 */ }
    } finally {
      try { await writer.close(); } catch (e3) { /* 已关闭 */ }
    }
  })();
  const headers = Object.assign({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  }, cors || {});
  return new Response(ts.readable, { status: 200, headers: headers });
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
      await send('error', { ok: false, error: out.error || '请求失败', status: out.status || 500, reason: out.reason || '' });
      return;
    }
    await send('sentence', Object.assign({ ok: true }, out));
    await send('done', { ok: true, sentence_id: out.sentence_id });
  });
}

function readValidate(b) {
  const dir = b.dir === 'zh2ja' ? 'zh2ja' : (b.dir === 'ja2zh' ? 'ja2zh' : '');
  if (!dir) return { error: '缺少语言方向' };
  let raw = Array.isArray(b.blocks) ? b.blocks : [];
  if (!raw.length && typeof b.text === 'string' && b.text.trim()) raw = [{ id: '1', source: b.text }];
  const blocks = raw.map(function (x, i) {
    return { id: clip(x && x.id, 40) || String(i + 1), source: clip(x && x.source, 1000) };
  }).filter(function (x) { return !!x.source; });
  if (!blocks.length) return { error: '没有要读的句子' };
  if (blocks.length > 6) return { error: '一次最多读 6 句' };
  if (blocks.reduce(function (n, x) { return n + x.source.length; }, 0) > 6000) return { error: '一次原文太长了' };
  return { dir: dir, blocks: blocks, genre: clip(b.genre, 20) };
}

async function prepareRead(env, body, request, uid, deps) {
  const v = readValidate(body || {});
  if (v.error) return { ok: false, status: 400, error: v.error };
  const flags = await deps.loadFlags(env);
  const g1 = gateFlags(flags, 'read', deps);
  if (g1) return Object.assign({ ok: false }, g1);
  const ctx = await ctxOf(env, request, uid, body.fp, deps, Date.now());
  if (ctx.tier !== 'anon' && !(await deps.aiBudgetOpen(env, ctx.day))) {
    return { ok: false, status: 429, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' };
  }
  const units = v.blocks.length;
  const rs = await reserveSent(env, ctx, units, deps);
  if (!rs.ok) return { ok: false, status: 429, reason: 'quota', ctx: ctx, rsv: rs };
  const rsec = await reserveSec(env, ctx, units * SEC_PER_GEN, deps);
  if (!rsec.ok) {
    await releaseSent(env, ctx, units, deps);
    return { ok: false, status: 429, reason: 'quota', ctx: ctx, rsv: rsec };
  }
  const ovr = await safeOverrides(env, deps);
  const ovrMap = ovr && ovr.overrides;
  return {
    ok: true, ctx: ctx, dir: v.dir, blocks: v.blocks, genre: v.genre, flags: flags, ovrMap: ovrMap,
    tasks: startReadTasks(env, deps, v.dir, v.blocks, v.genre, flags, ovrMap)
  };
}

function startReadTasks(env, deps, dir, blocks, genre, flags, ovrMap) {
  return {
    read: blindReadBlocks(env, deps, dir, blocks, genre, ovrMap),
    trans: translateBlocks(env, deps, dir, blocks, genre, flags),
    vocab: extractVocab(env, deps, blocks, genre)
  };
}

async function blindReadBlocks(env, deps, dir, blocks, genre, ovrMap) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const payload = buildBlindPayload(dir, blocks.map(function (b) { return { id: b.id, source: b.source }; }), genre);
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_BLIND_SYS, payload, 700, [], {}), READ_TIMEOUT_MS);
  const map = r && r.ok ? parseBlindReply(r.reply) : {};
  const lang = dir === 'zh2ja' ? 'zh' : 'ja';
  const out = blocks.map(function (b) {
    const dict = dictCandidates(lang, b.source, ovrMap);
    const block = arbitrateBlock({
      id: b.id, dir: dir, lang: lang, source: b.source, reading: '',
      verifiers: r && r.ok ? [map[b.id] || ''] : [], genre: genre || '',
      maxOptions: 3, sameModel: false, overrides: ovrMap
    });
    return {
      id: b.id, source: b.source, status: block.status, reading: block.reading,
      options: block.options || [], issues: block.issues || [], dict: { covered: dict.covered, ambiguous: dict.ambiguous }
    };
  });
  return {
    ok: true, degraded: !(r && r.ok), blocks: out,
    model: (r && r.model) || '',
    calls: r && r.ok ? [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }] : [],
    error: r && !r.ok ? (r.error || '读音核对失败') : ''
  };
}

async function translateBlocks(env, deps, dir, blocks, genre, flags) {
  const cfg = await deps.modelFor(env, 'ai.translate', deps.defaultModel);
  const res = await deps.translateCore(env, cfg, {
    texts: blocks.map(function (b) { return b.source; }),
    to: dir === 'zh2ja' ? 'ja' : 'zh', format: 'lines', genre: genre || '', featureFlags: flags
  });
  if (!res || !res.ok) return { ok: false, translations: [], calls: res ? [{ pt: res.pt || 0, ct: res.ct || 0 }] : [], error: (res && res.error) || '翻译失败' };
  return {
    ok: true, translations: res.out || [], calls: [{ pt: res.pt || 0, ct: res.ct || 0, model: res.model || '' }], error: ''
  };
}

async function extractVocab(env, deps, blocks, genre) {
  const cfg = await deps.modelFor(env, 'ai.practice', deps.defaultModel);
  const user = '题材：' + (genre || '日常') + '\n句子：\n' + blocks.map(function (b, i) { return (i + 1) + '. ' + b.source; }).join('\n');
  const r = await withTimeout(deps.aiChat(env, 'ai.practice', cfg, PRACTICE_VOCAB_SYS, user, 400, [], {}), VOCAB_TIMEOUT_MS);
  if (!r || !r.ok) return { ok: false, items: [], calls: [], error: (r && r.error) || '生词提取失败' };
  let items = [];
  try {
    const m = /\{[\s\S]*\}/.exec(String(r.reply || ''));
    const o = m ? JSON.parse(m[0]) : {};
    items = (Array.isArray(o.items) ? o.items : []).slice(0, 8).map(function (x) {
      return { surface: clip(x && x.surface, 40), reading: clip(x && x.reading, 80), meaning: clip(x && x.meaning, 80) };
    }).filter(function (x) { return !!x.surface; });
  } catch (e) { items = []; }
  return { ok: true, items: items, calls: [{ pt: r.pt || 0, ct: r.ct || 0, model: r.model || '' }], error: '' };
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

async function finishRead(env, deps, prep, read, trans, vocab) {
  const calls = [].concat(read.calls || [], trans.calls || [], vocab.calls || []);
  const usable = (read && read.ok) || (trans && trans.ok);
  if (!usable) {
    await releaseSent(env, prep.ctx, prep.blocks.length, deps);
    await releaseSec(env, prep.ctx, prep.blocks.length * SEC_PER_GEN, deps);
  } else if (calls.length) {
    await bumpPracticeCall(env, deps, prep.ctx, calls);
  }
  await recordReadSuggestions(env, deps, prep.dir, read);
  const s = sumCalls(calls);
  return {
    ok: true, dir: prep.dir, degraded: !!(read && read.degraded) || !!(trans && !trans.ok),
    reading: { ok: !!(read && read.ok), degraded: !!(read && read.degraded), blocks: (read && read.blocks) || [], error: (read && read.error) || '' },
    translation: { ok: !!(trans && trans.ok), translations: (trans && trans.translations) || [], error: (trans && trans.error) || '' },
    vocab: { ok: !!(vocab && vocab.ok), items: (vocab && vocab.items) || [] },
    usage: { pt: s.pt, ct: s.ct, calls: s.n }
  };
}

export async function handlePracticeRead(env, body, cors, request, uid, deps) {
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
    const all = await Promise.all([prep.tasks.read, prep.tasks.trans, prep.tasks.vocab]);
    const out = await finishRead(env, deps, prep, all[0], all[1], all[2]);
    return deps.json(out, 200, cors);
  }
  return sseResponse(cors, async function (send) {
    await send('skeleton', { ok: true, stage: 'reading' });
    const prep = await prepareRead(env, b, request, uid, deps);
    if (!prep.ok) {
      const ctx = prep.ctx || { tier: 'registered' };
      const error = prep.rsv
        ? (ctx.tier === 'anon' ? '登录后每天可以练 30 句' : '今天的练习额度用完了，明天再来')
        : (prep.error || '读 Agent 失败');
      await send('error', { ok: false, error: error, status: prep.status || 500, reason: prep.rsv ? 'quota' : (prep.reason || prep.code || '') });
      return;
    }
    const read = await prep.tasks.read;
    await send('reading', { ok: read.ok, degraded: read.degraded, blocks: read.blocks, error: read.error });
    const trans = await prep.tasks.trans;
    await send('translation', { ok: trans.ok, translations: trans.translations, error: trans.error });
    const vocab = await prep.tasks.vocab;
    await send('vocab', { ok: vocab.ok, items: vocab.items });
    const out = await finishRead(env, deps, prep, read, trans, vocab);
    await send('done', { ok: true, dir: out.dir, degraded: out.degraded, usage: out.usage });
  });
}
