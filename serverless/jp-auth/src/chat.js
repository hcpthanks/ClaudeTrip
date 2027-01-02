'use strict';

/* W83 / W96 / W107 / W118：双语助手的自由问答接口 POST /chat。
 * 额度 kind = 'chat'（免费 5 次/日、通票 100 次/日），和讲解共用 aiReserve 原子占位。
 * W118 升级：
 * - 历史不再因单条 >1500 字整对静默丢弃：改为单条首尾摘录并返回 history_dropped / history_clipped；
 * - 上下文增加整段 / 前后段节选 / 书名 slug / 语言；
 * - 有标准答案的问题先用小工具查准（动词活用、读音、书内检索、句型、收藏）；
 * - 支持 SSE 流式输出（stream:true）与请求级审计（chat_requests，经 ai.logChat 注入）；
 * - 输出上限 1800 → 3000；失败/回滚语义与以前一致（模型失败 aiRelease 退回次数）。 */

import { CHAT_SYS } from './prompts.js';
import { verifyTurnstile } from './turnstile.js';
import { CHAT_TOOLS, needsTools } from './chat_tools.js';

export const CHAT_DAILY_DEFAULT = 5;
export const CHAT_PASS_DAILY_DEFAULT = 100;
export const CHAT_MAX_TOKENS = 3000;
export const CHAT_HISTORY_MAX = 24;
export const CHAT_HISTORY_CHARS = 6000;
export const CHAT_MSG_CHARS = 1500;
export const CHAT_QUESTION_MAX = 1000;
export const CHAT_TOOL_MAX_ROUNDS = 3;

export function chatDailyBase(env) {
  return parseInt(env && env.CHAT_DAILY, 10) || CHAT_DAILY_DEFAULT;
}

export function chatPassDaily(env) {
  return parseInt(env && env.CHAT_PASS_DAILY, 10) || CHAT_PASS_DAILY_DEFAULT;
}

function clipLine(v, n) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
}

function clipBlock(v, n) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, n);
}

function cleanBlock(v) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim();
}

/* 单条过长时保留首尾，中间用省略标记（不再整对丢弃）。 */
export function clipHistoryContent(text, limit) {
  const s = String(text == null ? '' : text);
  const lim = Math.max(80, limit || CHAT_MSG_CHARS);
  if (s.length <= lim) return { text: s, clipped: false };
  const head = Math.floor(lim * 0.62);
  const tail = Math.max(0, lim - head - 18);
  const omitted = s.length - head - tail;
  return {
    text: s.slice(0, head) + '\n…（中间省略 ' + omitted + ' 字）…\n' + (tail ? s.slice(-tail) : ''),
    clipped: true
  };
}

/* 历史只留完整的 (user, assistant) 对，按时间顺序、永远以 user 开头。
   单条超长先做首尾摘录；再按最新优先保留，受条数（24）与总字数（6000）约束。
   返回 { list, dropped, clipped, chars, msgs }：dropped 为因预算/长度未带入的对数。 */
export function cleanChatHistory(list) {
  const msgs = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    msgs.push({ role: m.role, content: cleanBlock(m.content) });
  }
  const pairs = [];
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role !== 'user') continue;
    const next = msgs[i + 1];
    if (!next || next.role !== 'assistant') continue;
    if (!msgs[i].content || !next.content) { i++; continue; }
    const u = clipHistoryContent(msgs[i].content, CHAT_MSG_CHARS);
    const a = clipHistoryContent(next.content, CHAT_MSG_CHARS);
    pairs.push({ pair: [{ role: 'user', content: u.text }, { role: 'assistant', content: a.text }], clipped: (u.clipped ? 1 : 0) + (a.clipped ? 1 : 0), chars: u.text.length + a.text.length });
    i++;
  }
  const maxPairs = Math.floor(CHAT_HISTORY_MAX / 2);
  const kept = [];
  let total = 0;
  let clipped = 0;
  for (let i = pairs.length - 1; i >= 0 && kept.length < maxPairs; i--) {
    const item = pairs[i];
    if (total + item.chars > CHAT_HISTORY_CHARS && kept.length) break;
    total += item.chars;
    clipped += item.clipped;
    kept.unshift(item.pair);
  }
  const out = [];
  for (const pair of kept) out.push(pair[0], pair[1]);
  return {
    list: out,
    dropped: pairs.length - kept.length,
    clipped: clipped,
    chars: total,
    msgs: out.length
  };
}

export const CHAT_SCOPES = ['sent', 'sel', 'cue'];
export const CHAT_STAGES = ['reader', 'listen', 'typing', 'practice'];

function langOf(v) {
  return v === 'zh' || v === 'ja' ? v : '';
}

/* 练习（P5）上下文：在打字 / 精听字段之外再加 scores（本次分数摘要）与较长的 errors 摘要；
   所有字符串仍然截断，旧客户端字段全部保留（向后兼容）。
   W118：新增 paragraph（当前段整段）/ nearby（前后段节选）/ bookSlug / lang。 */
export function cleanChatContext(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const stage = CHAT_STAGES.includes(c.stage) ? c.stage : 'reader';
  let scope = CHAT_SCOPES.includes(c.scope) ? c.scope : '';
  if (!scope) scope = stage === 'listen' ? 'cue' : (stage === 'typing' || stage === 'practice' ? '' : 'sent');
  return {
    stage: stage,
    scope: scope,
    book: clipLine(c.book, 80),
    bookSlug: clipLine(c.bookSlug, 80),
    lang: langOf(c.lang),
    sentence: clipBlock(c.sentence, 1200),
    paragraph: clipBlock(c.paragraph, 1500),
    nearby: clipBlock(c.nearby, 2500),
    selection: clipBlock(c.selection, 600),
    translation: clipBlock(c.translation, 1200),
    reading: clipLine(c.reading, 300),
    before: clipBlock(c.before, 200),
    after: clipBlock(c.after, 200),
    explanation: clipBlock(c.explanation, 1400),
    progress: clipLine(c.progress, 60),
    typed: clipBlock(c.typed, 400),
    errors: clipLine(c.errors, stage === 'practice' ? 300 : 120),
    scores: clipLine(c.scores, 120)
  };
}

export function buildChatRequest(body) {
  const b = body && typeof body === 'object' ? body : {};
  const question = clipBlock(b.question, CHAT_QUESTION_MAX + 1);
  if (!question) return { error: '请先输入问题' };
  if (question.length > CHAT_QUESTION_MAX) return { error: '问题太长了，请分两次问' };
  const h = cleanChatHistory(b.history);
  return {
    question,
    history: h.list,
    context: cleanChatContext(b.context),
    historyStats: { msgs: h.msgs, dropped: h.dropped, clipped: h.clipped, chars: h.chars }
  };
}

/* 上下文块拼在系统提示词后面；没有上下文就只用基础提示词。
   阅读页按范围分「当前句 / 选区」（整段已撤，意外收到 para 按当前句处理），
   精听页是「当前字幕 + 译文 + 前后条」，打字页带练习进度与输入 / 结果。 */
export function buildChatSystem(ctx) {
  const c = ctx || {};
  const lines = [];
  const add = (label, v) => { if (v) lines.push(label + '：' + v); };
  const stage = c.stage || 'reader';
  const scope = c.scope || '';
  add('书名', c.book);
  add('材料语言', c.lang === 'zh' ? '中文' : (c.lang === 'ja' ? '日语' : ''));
  if (stage === 'listen') {
    add('当前字幕', c.sentence);
    add('字幕译文', c.translation);
    add('上一条字幕', c.before);
    add('下一条字幕', c.after);
  } else if (stage === 'practice') {
    add('练习进度', c.progress);
    add('当前句', c.sentence);
    add('读音', c.reading);
    add('译文', c.translation);
    add('前一句', c.before);
    add('后一句', c.after);
    add('本次分数', c.scores);
    add('我的默写', c.typed);
    add('错误项', c.errors);
  } else if (stage !== 'typing' && scope === 'sel') {
    add('所在句', c.sentence);
    add('选中文字', c.selection);
    add('译文', c.translation);
    add('前一句', c.before);
    add('后一句', c.after);
  } else {
    add('练习进度', c.progress);
    add('当前句', c.sentence);
    if (stage !== 'typing') add('译文', c.translation);
    add('读音', c.reading);
    add('前一句', c.before);
    add('后一句', c.after);
  }
  if (stage === 'reader' || stage === 'listen') {
    add(stage === 'reader' ? '当前段（整段）' : '当前字幕所在段', c.paragraph);
    add('上下文节选（前后段）', c.nearby);
  }
  if (c.explanation) lines.push('【已有讲解】\n' + c.explanation);
  add('用户打字输入', c.typed);
  add('打字结果', c.errors);
  if (!lines.length) return CHAT_SYS;
  return CHAT_SYS + '\n\n【当前内容】（用户正在看或正在练的材料，只用它理解问题，不要复述整段）\n' + lines.join('\n');
}

/* ---------- 工具与开关 ---------- */
async function readFlags(ai, env) {
  if (!ai || typeof ai.loadFlags !== 'function') return null;
  try { return await ai.loadFlags(env); } catch (e) { return null; }
}
function toolsEnabled(ai, flags) {
  if (!ai || typeof ai.aiChatMsgs !== 'function' || typeof ai.runTool !== 'function') return false;
  if (flags && typeof ai.flagOn === 'function') {
    const v = flags['chat.tools'] == null ? '1' : flags['chat.tools'];
    if (!ai.flagOn(v)) return false;
  }
  return true;
}

function genRequestId() {
  try {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') return 'cr_' + crypto.randomUUID();
  } catch (e) { /* ignore */ }
  return 'cr_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function clipAudit(v, n) {
  const s = String(v == null ? '' : v);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

async function logChatSafe(ai, rec) {
  if (!ai || typeof ai.logChat !== 'function') return;
  try { await ai.logChat(rec); } catch (e) { /* 审计失败不挡住用户 */ }
}

function auditRecord(meta, req, cfg, extra) {
  const rec = {
    request_id: meta.requestId,
    user_id: meta.uid,
    day: meta.day,
    created_at: meta.t0,
    latency_ms: Math.max(0, Date.now() - meta.t0),
    stage: req.context.stage,
    scope: req.context.scope,
    model: (cfg && cfg.model) || '',
    fallback_model: (cfg && cfg.fallback) || '',
    pt: 0, ct: 0, cost_micro: 0,
    truncated: 0, fell_back: 0,
    history_msgs: req.historyStats.msgs,
    history_chars: req.historyStats.chars,
    history_dropped: req.historyStats.dropped,
    history_clipped: req.historyStats.clipped,
    question_chars: req.question.length,
    reply_chars: 0,
    question: clipAudit(req.question, 1200),
    reply: '',
    error_code: '', error_message: '', client_aborted: 0,
    feedback: '', feedback_text: '',
    tools_used: ''
  };
  return Object.assign(rec, extra || {});
}

function sseResponse(cors, produce) {
  const enc = new TextEncoder();
  const ts = new TransformStream();
  const writer = ts.writable.getWriter();
  let closed = false;
  async function send(event, data) {
    if (closed) return false;
    try {
      await writer.write(enc.encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
      return true;
    } catch (e) {
      closed = true;
      return false;
    }
  }
  (async function () {
    try {
      await produce(send);
    } catch (e) {
      await send('error', { ok: false, error: String((e && e.message) || e) });
    } finally {
      try { await writer.close(); } catch (e3) { /* 已断开 */ }
    }
  })();
  const headers = Object.assign({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  }, cors || {});
  return new Response(ts.readable, { status: 200, headers: headers });
}

function payloadCommon(out, max, used, requestId, req, extra) {
  const truncated = !!out.truncated || out.finishReason === 'length';
  const vendor = (out && out.vendor === 'doubao') ? 'doubao' : 'qwen';
  return Object.assign({
    ok: true,
    reply: String(out.reply || ''),
    remaining: Math.max(0, max - used - 1),
    gen: vendor,
    mode: 'auto',
    fellBack: !!out.fellBack,
    fallback_vendor: (out && out.fellBack) ? vendor : '',
    truncated: truncated,
    request_id: requestId,
    history_dropped: req.historyStats.dropped,
    history_clipped: req.historyStats.clipped
  }, extra || {});
}

async function ipOverLimit(env, day, ipKey, tier, ai) {
  if (!ipKey || tier === 'paid') return false;
  const ipMax = parseInt(env.AI_IP_DAILY, 10) || ai.ipDaily || 100;
  const ipUsed = await ai.aiUsed(env, ipKey, day, 'chat_ip');
  return ai.aiIpOn(env) && ipUsed >= ipMax;
}

export async function handleChat(env, uid, body, cors, request, ai) {
  const t0 = Date.now();
  const requestId = genRequestId();
  const b = body && typeof body === 'object' ? body : {};
  const req = buildChatRequest(b);
  const day = ai.dayInShanghai(Date.now());
  const meta = { requestId: requestId, t0: t0, uid: uid, day: day, body: b };
  const stage = req.error ? 'reader' : req.context.stage;
  const scope = req.error ? '' : req.context.scope;
  const emptyReq = { question: String(b.question || '').slice(0, CHAT_QUESTION_MAX), context: { stage: stage, scope: scope }, historyStats: { msgs: 0, chars: 0, dropped: 0, clipped: 0 } };
  const fail = async (code, message, extra) => {
    await logChatSafe(ai, auditRecord(meta, emptyReq, null, Object.assign({
      error_code: code, error_message: String(message || '').slice(0, 300)
    }, extra || {})));
  };

  if (req.error) {
    await fail('bad_request', req.error);
    return ai.json({ ok: false, error: req.error, request_id: requestId }, 400, cors);
  }
  const ip = ai.aiClientIp(request);
  const ts = await verifyTurnstile(env, b.turnstileToken, ip);
  if (!ts.ok) {
    await fail('turnstile', ts.error);
    return ai.json({ ok: false, error: ts.error, request_id: requestId }, ts.status || 403, cors);
  }

  const user = await ai.loadUser(env, uid);
  const tier = ai.aiTierOf(user, Date.now());
  const max = ai.aiLimit(env, 'chat', tier);
  const used = await ai.aiUsed(env, uid, day, 'chat');
  if (used >= max) {
    await fail('quota', '今天的提问次数用完了', { tier: tier });
    return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600, { reason: 'quota', request_id: requestId }), cors);
  }
  const ipKey = await ai.aiIpKey(ip);
  if (await ipOverLimit(env, day, ipKey, tier, ai)) {
    await fail('ip', '这个网络今天的提问次数用完了，明天再来', { tier: tier });
    return ai.json({ ok: false, error: '这个网络今天的提问次数用完了，明天再来', reason: 'ip', request_id: requestId }, 429, cors);
  }
  if (!(await ai.aiBudgetOpen(env, day))) {
    await fail('budget', '今天的 AI 额度已满，请明天再来', { tier: tier });
    return ai.json({ ok: false, error: '今天的 AI 额度已满，请明天再来', reason: 'budget', request_id: requestId }, 429, cors);
  }
  const rsv = await ai.aiReserve(env, uid, day, 'chat', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') {
      await fail('reserve_db', '额度服务暂时不可用', { tier: tier });
      return ai.json({ ok: false, error: '额度服务暂时不可用，请稍后再试', request_id: requestId }, 503, cors);
    }
    await fail('quota', '今天的提问次数用完了', { tier: tier });
    return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600, { reason: 'quota', request_id: requestId }), cors);
  }
  return await callChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier);
}

async function loadCfg(env, ai) {
  return await ai.modelFor(env, 'ai.chat', env.CHAT_MODEL || env.EXPLAIN_MODEL || ai.defaultModel);
}

/* 模型失败/流中断：退回占位并记录。 */
async function failAndRelease(env, uid, day, ai, meta, req, cfg, extra) {
  try { await ai.aiRelease(env, uid, day, 'chat'); } catch (e) { /* ignore */ }
  const rec = auditRecord(meta, req, cfg, Object.assign({ pt: 0, ct: 0, cost_micro: 0 }, extra && extra.audit || {}, {
    error_code: extra.code || 'gen_failed', error_message: String(extra.message || '').slice(0, 300),
    client_aborted: extra.aborted ? 1 : 0
  }));
  await logChatSafe(ai, rec);
}

async function settleAndLog(env, uid, day, ipKey, ai, meta, req, cfg, out, totals, extra) {
  const pt = totals.pt;
  const ct = totals.ct;
  const cost = (out && typeof out.costMicro === 'number')
    ? out.costMicro
    : ((totals && typeof totals.costMicro === 'number') ? totals.costMicro : ai.aiCostMicro(env, pt, ct));
  await ai.aiSettle(env, uid, day, 'chat', { pt: pt, ct: ct, cost: cost });
  if (ipKey) await ai.aiBump(env, ipKey, day, 'chat_ip', {});
  await ai.aiAfterSpend(env, day);
  const rec = auditRecord(meta, req, cfg, Object.assign({
    pt: pt, ct: ct, cost_micro: cost,
    truncated: (!!out.truncated || out.finishReason === 'length') ? 1 : 0,
    fell_back: out.fellBack ? 1 : 0,
    reply_chars: String(out.reply || '').length,
    reply: clipAudit(out.reply || '', 4000),
    model: out.primaryModel || (cfg && cfg.model) || out.model || '',
    fallback_model: out.fellBack ? (out.model || '') : ((cfg && cfg.fallback) || ''),
    tools_used: JSON.stringify(totals.toolsUsed || [])
  }, extra || {}));
  await logChatSafe(ai, rec);
  return cost;
}

async function callChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier) {
  const sys = buildChatSystem(req.context);
  const cfg = await loadCfg(env, ai);
  const flags = await readFlags(ai, env);
  const streamFlag = !(flags && typeof ai.flagOn === 'function') || ai.flagOn(flags['chat.stream'] == null ? '1' : flags['chat.stream']);
  const wantStream = streamFlag && !!(meta.body && (meta.body.stream === true || meta.body.stream === 1 || meta.body.stream === '1'));
  const useTools = toolsEnabled(ai, flags) && needsTools(req.question);
  if (useTools) return await toolChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg, wantStream);
  if (wantStream) return await streamChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg);
  return await plainChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg);
}

async function plainChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg) {
  const out = await ai.aiChat(env, 'ai.chat', cfg, sys, req.question, CHAT_MAX_TOKENS, req.history, { temperature: 0.15 });
  if (!out || !out.ok) {
    const o = out || { status: 502, error: 'AI 服务暂时不可用' };
    await failAndRelease(env, uid, day, ai, meta, req, cfg, { code: 'gen_failed', message: o.error });
    return ai.json({ ok: false, error: o.error, code: 'gen_failed', mode: 'auto', request_id: meta.requestId }, o.status || 502, cors);
  }
  const totals = { pt: out.pt || ai.estIn, ct: out.ct || ai.estOut, toolsUsed: [] };
  await settleAndLog(env, uid, day, ipKey, ai, meta, req, cfg, out, totals);
  return ai.json(payloadCommon(out, max, used, meta.requestId, req), 200, cors);
}

/* 小工具有界循环（非流式；3 轮内完成）。 */
async function runToolRounds(env, uid, ai, req, sys, cfg, meta) {
  const toolCtx = { context: req.context, question: req.question };
  const msgs = [{ role: 'system', content: sys }]
    .concat(req.history)
    .concat([{ role: 'user', content: req.question }]);
  let pt = 0, ct = 0, fellBack = false, model = (cfg && cfg.model) || '';
  let costMicro = 0, costKnown = true, vendor = 'qwen', primaryModel = (cfg && cfg.model) || '';
  let reply = '', finishReason = 'stop';
  const toolsUsed = [];
  let lastErr = null;
  for (let round = 0; round < CHAT_TOOL_MAX_ROUNDS; round++) {
    const out = await ai.aiChatMsgs(env, 'ai.chat', cfg, msgs, CHAT_MAX_TOKENS, { temperature: 0.15, tools: CHAT_TOOLS, toolChoice: 'auto' });
    if (!out || !out.ok) {
      lastErr = out || { status: 502, error: 'AI 服务暂时不可用' };
      break;
    }
    pt += out.pt || 0;
    ct += out.ct || 0;
    if (typeof out.costMicro === 'number') costMicro += out.costMicro; else costKnown = false;
    if (out.fellBack) fellBack = true;
    if (out.vendor) vendor = out.vendor;
    if (out.primaryModel) primaryModel = out.primaryModel;
    if (out.model) model = out.model;
    const calls = Array.isArray(out.toolCalls) ? out.toolCalls : [];
    if (!calls.length) {
      reply = String(out.reply || '');
      finishReason = out.finishReason || 'stop';
      lastErr = null;
      break;
    }
    if (out.reply) {
      /* 工具调用前的开场白：保留但不作为最终答案（最终答案以工具后回复为准） */
    }
    const assistantMsg = {
      role: 'assistant',
      content: out.reply || null,
      tool_calls: calls.map(function (c) {
        return { id: c.id || ('call_' + round + '_' + toolsUsed.length), type: 'function', function: { name: c.name || '', arguments: String(c.args == null ? '{}' : c.args) } };
      })
    };
    msgs.push(assistantMsg);
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      let args = {};
      try { args = JSON.parse(String(c.args == null ? '{}' : c.args)); } catch (e) { args = {}; }
      let res;
      try {
        res = await ai.runTool(c.name, args, toolCtx);
      } catch (e) {
        res = { ok: false, error: String((e && e.message) || e) };
      }
      toolsUsed.push(String(c.name || ''));
      msgs.push({ role: 'tool', tool_call_id: assistantMsg.tool_calls[i].id, name: String(c.name || ''), content: JSON.stringify(res) });
    }
    if (round === CHAT_TOOL_MAX_ROUNDS - 1) {
      lastErr = { status: 502, error: '工具调用轮数过多' };
    }
  }
  const base = { pt: pt, ct: ct, fellBack: fellBack, vendor: vendor, primaryModel: primaryModel, model: model, toolsUsed: toolsUsed, costMicro: costKnown ? costMicro : null };
  if (lastErr || !reply) {
    return Object.assign({ ok: false, status: (lastErr && lastErr.status) || 502, error: (lastErr && lastErr.error) || 'AI 没有返回内容' }, base);
  }
  return Object.assign({ ok: true, reply: reply, finishReason: finishReason }, base);
}

async function toolChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg, wantStream) {
  const out = await runToolRounds(env, uid, ai, req, sys, cfg, meta);
  if (!out.ok) {
    await failAndRelease(env, uid, day, ai, meta, req, cfg, { code: 'gen_failed', message: out.error, audit: { pt: out.pt || 0, ct: out.ct || 0, tools_used: JSON.stringify(out.toolsUsed || []) } });
    return ai.json({ ok: false, error: out.error, code: 'gen_failed', mode: 'auto', request_id: meta.requestId }, out.status || 502, cors);
  }
  const totals = { pt: out.pt, ct: out.ct, toolsUsed: out.toolsUsed, costMicro: out.costMicro };
  const extra = { tools: out.toolsUsed };
  if (!wantStream) {
    await settleAndLog(env, uid, day, ipKey, ai, meta, req, cfg, out, totals);
    return ai.json(payloadCommon(out, max, used, meta.requestId, req, extra), 200, cors);
  }
  await settleAndLog(env, uid, day, ipKey, ai, meta, req, cfg, out, totals);
  const finalPayload = payloadCommon(out, max, used, meta.requestId, req, extra);
  return sseResponse(cors, async function (send) {
    await send('meta', { ok: true, request_id: meta.requestId, tools: out.toolsUsed });
    if (out.reply) await send('delta', { text: out.reply });
    await send('done', finalPayload);
  });
}

async function streamChat(env, uid, day, max, used, ipKey, req, cors, ai, meta, tier, sys, cfg) {
  return sseResponse(cors, async function (send) {
    let closed = false;
    let acc = '';
    let chain = Promise.resolve();
    let ac = null;
    try { if (typeof AbortController !== 'undefined') ac = new AbortController(); } catch (e) { ac = null; }
    async function sendSafe(ev, data) {
      if (closed) return false;
      const ok = await send(ev, data);
      if (ok === false) {
        closed = true;
        if (ac) { try { ac.abort(); } catch (e) { } }
      }
      return ok;
    }
    await sendSafe('meta', { ok: true, request_id: meta.requestId });
    let out = null;
    try {
      if (typeof ai.aiChatStream === 'function') {
        const opts = { temperature: 0.15 };
        if (ac) opts.signal = ac.signal;
        out = await ai.aiChatStream(env, 'ai.chat', cfg, sys, req.question, CHAT_MAX_TOKENS, req.history, opts, function (delta) {
          const d = String(delta == null ? '' : delta);
          if (!d) return;
          acc += d;
          chain = chain.then(function () { return sendSafe('delta', { text: d }); });
        });
      } else {
        out = await ai.aiChat(env, 'ai.chat', cfg, sys, req.question, CHAT_MAX_TOKENS, req.history, { temperature: 0.15 });
        if (out && out.ok) {
          acc = String(out.reply || '');
          await sendSafe('delta', { text: acc });
        }
      }
    } catch (e) {
      out = { ok: false, status: 502, error: 'AI 服务暂时不可用' };
    }
    try { await chain; } catch (e) { /* ignore */ }
    if (!out || !out.ok) {
      const err = {
        ok: false,
        error: (out && out.error) || 'AI 服务暂时不可用',
        code: (out && out.code) || 'gen_failed',
        reason: (out && out.reason) || '',
        request_id: meta.requestId,
        client_aborted: closed ? 1 : 0
      };
      await failAndRelease(env, uid, day, ai, meta, req, cfg, { code: closed ? 'client_aborted' : 'gen_failed', message: err.error, aborted: closed });
      await sendSafe('error', err);
      return;
    }
    out.reply = acc || out.reply || '';
    const totals = { pt: out.pt || ai.estIn, ct: out.ct || ai.estOut, toolsUsed: [] };
    await settleAndLog(env, uid, day, ipKey, ai, meta, req, cfg, out, totals);
    await sendSafe('done', payloadCommon(out, max, used, meta.requestId, req, { client_aborted: closed ? 1 : 0 }));
  });
}

/* W118：管理员评测入口用（/admin/chat-eval）——与线上同一套系统提示 / 工具 / 模型，但不占用户额度、不写审计。 */
export async function evalChat(env, req, ai) {
  const sys = buildChatSystem(req.context || {});
  const cfg = await ai.modelFor(env, 'ai.chat', env.CHAT_MODEL || env.EXPLAIN_MODEL || ai.defaultModel);
  const flags = await readFlags(ai, env);
  const useTools = toolsEnabled(ai, flags) && needsTools(req.question);
  if (useTools) {
    const out = await runToolRounds(env, 'eval', ai, req, sys, cfg, {});
    if (!out.ok) return { ok: false, error: out.error || 'AI 服务暂时不可用', status: out.status || 502 };
    return {
      ok: true, reply: out.reply, tools: out.toolsUsed || [], pt: out.pt || 0, ct: out.ct || 0,
      finishReason: out.finishReason || '', truncated: out.finishReason === 'length',
      fellBack: !!out.fellBack, model: out.model || ''
    };
  }
  const out = await ai.aiChat(env, 'ai.chat', cfg, sys, req.question, CHAT_MAX_TOKENS, req.history || [], { temperature: 0.15 });
  if (!out || !out.ok) return { ok: false, error: (out && out.error) || 'AI 服务暂时不可用', status: (out && out.status) || 502 };
  return {
    ok: true, reply: out.reply, tools: [], pt: out.pt || 0, ct: out.ct || 0,
    finishReason: out.finishReason || '', truncated: !!out.truncated || out.finishReason === 'length',
    fellBack: !!out.fellBack, model: out.model || ''
  };
}
