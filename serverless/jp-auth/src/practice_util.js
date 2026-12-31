'use strict';

/* 四智能体练习：公共常量、身份与额度（practice_sent / practice_sec / practice_anon）、
   SSE 与调用计数。practice.js / practice_read.js 共用。 */

export const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'];
export const TOPICS = ['日常', '教材', '新闻'];
export const SEC_PER_GEN = 15;
/* 单轮练习时长：超时只提示并保存已提交结果，不丢；下一句开新会话。 */
export const SESSION_MS = 180000;
export const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function clip(v, n) {
  return String(v == null ? '' : v).trim().slice(0, n);
}

function memberOf(user, now) {
  if (!user) return false;
  return Number(user.access_until || 0) > now || Number(user.practice_until || 0) > now;
}

export function gateFlags(flags, agent, deps) {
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

/* 访客配额键按契约取服务端指纹：hash(ip + User-Agent + Accept-Language)，不含客户端可改的 fp；
   只有取不到 IP（本地 / 非常规请求）时才退回 fp，避免所有人共用一个桶。 */
export async function ctxOf(env, request, uid, fp, deps, now) {
  const day = deps.dayInShanghai(now);
  const user = uid ? await deps.loadUser(env, uid) : null;
  if (!user) {
    const ip = deps.aiClientIp ? deps.aiClientIp(request) : (request.headers.get('CF-Connecting-IP') || 'unknown');
    const ua = clip(request.headers.get('User-Agent') || '', 200);
    const lang = clip(request.headers.get('Accept-Language') || '', 120);
    const raw = ip ? (ip + '|' + ua + '|' + lang) : clip(fp || request.headers.get('X-Practice-Fp') || '', 128);
    const anonKey = await deps.sha256Hex('practice|' + raw);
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

export async function reserveSent(env, ctx, units, deps) {
  const n = Math.max(1, Math.round(Number(units) || 1));
  if (ctx.tier === 'anon') return reserveAnon(env, ctx.anonKey, ctx.day, ctx.anonLimit, n, Date.now());
  return deps.aiReserve(env, ctx.uid, ctx.day, 'practice_sent', limitOf(env, 'practice_sent', ctx, deps), ctx.member ? 'paid' : 'registered', n);
}

export async function releaseSent(env, ctx, units, deps) {
  const n = Math.max(1, Math.round(Number(units) || 1));
  if (ctx.tier === 'anon') return releaseAnon(env, ctx.anonKey, ctx.day, n);
  return deps.aiRelease(env, ctx.uid, ctx.day, 'practice_sent', n);
}

export async function reserveSec(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return { ok: true };
  const n = Math.max(1, Math.round(Number(units) || 1));
  const limit = limitOf(env, 'practice_sec', ctx, deps);
  if (n > limit) return { ok: false, reason: 'limit' };
  return deps.aiReserve(env, ctx.uid, ctx.day, 'practice_sec', limit, ctx.member ? 'paid' : 'registered', n);
}

export async function releaseSec(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return;
  await deps.aiRelease(env, ctx.uid, ctx.day, 'practice_sec', Math.max(1, Math.round(Number(units) || 1)));
}

export function quotaFail(ctx, rsv, deps, cors) {
  if (rsv && rsv.reason === 'db') {
    return { resp: deps.withCors(deps.json({ ok: false, error: '额度服务暂时不可用，请稍后再试', code: 'quota_db' }, 503), cors) };
  }
  const error = ctx.tier === 'anon' ? '登录后每天可以练 30 句' : '今天的练习额度用完了，明天再来';
  const reason = ctx.tier === 'anon' ? 'anon_limit' : 'quota';
  return { resp: deps.withCors(deps.rateLimited(error, 3600, { reason: reason }), cors) };
}

export async function quotaView(env, ctx, deps) {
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

export function difficultyOf(level) {
  const i = LEVELS.indexOf(level);
  return i >= 0 ? LEVELS.length - i : 3;
}

export function speedOf(level) {
  if (level === 'N5' || level === 'N4') return 'slow';
  if (level === 'N1') return 'fast';
  return 'normal';
}

export function withTimeout(p, ms) {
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

export async function safeOverrides(env, deps) {
  try {
    if (typeof deps.loadActiveOverrides === 'function') return await deps.loadActiveOverrides(env);
  } catch (e) { /* 回落快照 */ }
  return null;
}

export function sumCalls(calls) {
  let pt = 0, ct = 0;
  for (const c of (calls || [])) { pt += Number(c.pt) || 0; ct += Number(c.ct) || 0; }
  return { pt: pt, ct: ct, n: (calls || []).length };
}

export async function bumpPracticeCall(env, deps, ctx, calls) {
  const s = sumCalls(calls);
  if (!s.n && !s.pt && !s.ct) return;
  const cost = deps.aiCostMicro(env, s.pt, s.ct);
  const uid = ctx.uid || ('ip:practice:' + ctx.anonKey.slice(0, 24));
  await deps.aiBump(env, uid, ctx.day, 'practice_call', { n: s.n || 1, pt: s.pt, ct: s.ct, cost: cost, tier: ctx.tier });
  await deps.aiAfterSpend(env, ctx.day);
}

/* 预热并发：先把 practice_call 次数原子占位，生成完按实际调用结算（退回未用次数、补 token 与成本），
   避免并发 prefetch 各自按旧余量判断而越过调用上限。 */
export async function reserveCall(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return { ok: true };
  const n = Math.max(1, Math.round(Number(units) || 1));
  const limit = limitOf(env, 'practice_call', ctx, deps);
  if (n > limit) return { ok: false, reason: 'limit' };
  return deps.aiReserve(env, ctx.uid, ctx.day, 'practice_call', limit, ctx.member ? 'paid' : 'registered', n);
}

export async function releaseCall(env, ctx, units, deps) {
  if (ctx.tier === 'anon') return;
  const n = Math.max(1, Math.round(Number(units) || 1));
  await deps.aiRelease(env, ctx.uid, ctx.day, 'practice_call', n);
}

export async function settleCall(env, deps, ctx, calls) {
  const s = sumCalls(calls);
  if (!s.n && !s.pt && !s.ct) return;
  const cost = deps.aiCostMicro(env, s.pt, s.ct);
  if (typeof deps.aiSettle === 'function') {
    await deps.aiSettle(env, ctx.uid, ctx.day, 'practice_call', { pt: s.pt, ct: s.ct, cost: cost });
  }
  if (typeof deps.aiAfterSpend === 'function') await deps.aiAfterSpend(env, ctx.day);
}

const SESSION_UPSERT = 'INSERT INTO practice_sessions (id, user_id, active_sentence_id, stage, resume_stage, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) '
  + "ON CONFLICT(id) DO UPDATE SET active_sentence_id = excluded.active_sentence_id, stage = 'ready', resume_stage = 'await_speak', ended_reason = '', updated_at = excluded.updated_at "
  + 'WHERE practice_sessions.user_id = excluded.user_id';

/* 出句时登记会话：已有会话且未结束、未超 180 秒 → 沿用；已结束 / 超时 / id 属于别人 → 新开一轮。
   返回 {id, started_at}；访客不落库，只回空 id。 */
export async function saveSession(env, ctx, sessionId, sentenceId, deps) {
  const now = Date.now();
  if (!ctx.uid) return { id: sessionId || '', started_at: now };
  let sid = SESSION_ID_RE.test(sessionId || '') ? sessionId : '';
  let startAt = now;
  if (sid) {
    let row = null;
    try {
      row = await env.DB.prepare('SELECT started_at, ended_reason FROM practice_sessions WHERE id = ? AND user_id = ?')
        .bind(sid, ctx.uid).first();
    } catch (e) { row = null; }
    const ended = row && String(row.ended_reason || '') !== '';
    const over = row && now - Number(row.started_at || 0) > SESSION_MS;
    if (ended || over) sid = '';
    else if (row && Number(row.started_at || 0) > 0) startAt = Number(row.started_at);
  }
  if (!sid) {
    sid = 'ps_' + (await deps.sha256Hex(ctx.uid + '|' + now + '|' + Math.random())).slice(0, 24);
    startAt = now;
  }
  async function upsert(id, start) {
    return await env.DB.prepare(SESSION_UPSERT).bind(id, ctx.uid, sentenceId || '', 'ready', 'await_speak', start, now).run();
  }
  try {
    const r = await upsert(sid, startAt);
    if (r && r.meta && Number(r.meta.changes) === 0) {
      /* id 被别的用户占用：换新 id 重来，避免串会话 */
      sid = 'ps_' + (await deps.sha256Hex(ctx.uid + '|' + now + '|' + Math.random())).slice(0, 24);
      startAt = now;
      await upsert(sid, startAt);
    }
  } catch (e) { /* 会话表缺失不阻断出句 */ }
  return { id: sid, started_at: startAt };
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
