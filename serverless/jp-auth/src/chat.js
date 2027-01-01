'use strict';

/* W83 / W96 / W107：双语助手的自由问答接口 POST /chat。
 * 额度 kind = 'chat'（免费 5 次/日、通票 100 次/日），和讲解共用 aiReserve 原子占位。
 * 回答由模型自由组织，不再要求四栏块，也不自动触发 /reading/verify；
 * 读音核对走独立接口与独立的 reading 额度。不写回答缓存，不跨会话记忆。 */

import { CHAT_SYS } from './prompts.js';
import { verifyTurnstile } from './turnstile.js';

export const CHAT_DAILY_DEFAULT = 5;
export const CHAT_PASS_DAILY_DEFAULT = 100;
export const CHAT_MAX_TOKENS = 1800;
export const CHAT_HISTORY_MAX = 12;
export const CHAT_HISTORY_CHARS = 6000;
export const CHAT_MSG_CHARS = 1500;
export const CHAT_QUESTION_MAX = 1000;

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

/* 历史只留完整的 (user, assistant) 对，按时间顺序、永远以 user 开头。
   丢掉坏角色与孤立消息（包括开头的 assistant）；单条不截断——
   任一条超过 CHAT_MSG_CHARS 就整对丢弃，避免回答被截尾后前后矛盾；
   再按最新优先保留，受 CHAT_HISTORY_MAX（条数）与 CHAT_HISTORY_CHARS（总字数）约束。 */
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
    if (msgs[i].content.length > CHAT_MSG_CHARS || next.content.length > CHAT_MSG_CHARS) { i++; continue; }
    pairs.push([msgs[i], next]);
    i++;
  }
  const maxPairs = Math.floor(CHAT_HISTORY_MAX / 2);
  const kept = [];
  let total = 0;
  for (let i = pairs.length - 1; i >= 0 && kept.length < maxPairs; i--) {
    const pair = pairs[i];
    const chars = pair[0].content.length + pair[1].content.length;
    if (total + chars > CHAT_HISTORY_CHARS) break;
    total += chars;
    kept.unshift(pair);
  }
  const out = [];
  for (const pair of kept) { out.push(pair[0], pair[1]); }
  return out;
}

export const CHAT_SCOPES = ['sent', 'sel', 'cue'];

export const CHAT_STAGES = ['reader', 'listen', 'typing', 'practice'];

/* 练习（P5）上下文：在打字 / 精听字段之外再加 scores（本次分数摘要）与较长的 errors 摘要；
   所有字符串仍然截断，旧客户端字段全部保留（向后兼容）。 */
export function cleanChatContext(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const stage = CHAT_STAGES.includes(c.stage) ? c.stage : 'reader';
  let scope = CHAT_SCOPES.includes(c.scope) ? c.scope : '';
  if (!scope) scope = stage === 'listen' ? 'cue' : (stage === 'typing' || stage === 'practice' ? '' : 'sent');
  return {
    stage: stage,
    scope: scope,
    book: clipLine(c.book, 80),
    sentence: clipBlock(c.sentence, 1200),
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
  return {
    question,
    history: cleanChatHistory(b.history),
    context: cleanChatContext(b.context)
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
  if (c.explanation) lines.push('【已有讲解】\n' + c.explanation);
  add('用户打字输入', c.typed);
  add('打字结果', c.errors);
  if (!lines.length) return CHAT_SYS;
  return CHAT_SYS + '\n\n【当前内容】（用户正在看或正在练的材料，只用它理解问题，不要复述整段）\n' + lines.join('\n');
}

async function ipOverLimit(env, day, ipKey, tier, ai) {
  if (!ipKey || tier === 'paid') return false;
  const ipMax = parseInt(env.AI_IP_DAILY, 10) || ai.ipDaily || 100;
  const ipUsed = await ai.aiUsed(env, ipKey, day, 'chat_ip');
  return ai.aiIpOn(env) && ipUsed >= ipMax;
}

export async function handleChat(env, uid, body, cors, request, ai) {
  const req = buildChatRequest(body);
  if (req.error) return ai.json({ ok: false, error: req.error }, 400, cors);
  const ip = ai.aiClientIp(request);
  const ts = await verifyTurnstile(env, body && body.turnstileToken, ip);
  if (!ts.ok) return ai.json({ ok: false, error: ts.error }, ts.status || 403, cors);

  const user = await ai.loadUser(env, uid);
  const tier = ai.aiTierOf(user, Date.now());
  const day = ai.dayInShanghai(Date.now());
  const max = ai.aiLimit(env, 'chat', tier);
  const used = await ai.aiUsed(env, uid, day, 'chat');
  if (used >= max) return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600, { reason: 'quota' }), cors);
  const ipKey = await ai.aiIpKey(ip);
  if (await ipOverLimit(env, day, ipKey, tier, ai)) {
    return ai.json({ ok: false, error: '这个网络今天的提问次数用完了，明天再来', reason: 'ip' }, 429, cors);
  }
  if (!(await ai.aiBudgetOpen(env, day))) {
    return ai.json({ ok: false, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' }, 429, cors);
  }
  const rsv = await ai.aiReserve(env, uid, day, 'chat', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') return ai.json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600, { reason: 'quota' }), cors);
  }
  return await callChat(env, uid, day, max, used, ipKey, req, cors, ai);
}

async function callChat(env, uid, day, max, used, ipKey, req, cors, ai) {
  const sys = buildChatSystem(req.context);
  const cfg = await ai.modelFor(env, 'ai.chat', env.CHAT_MODEL || env.EXPLAIN_MODEL || ai.defaultModel);
  const out = await ai.aiChat(env, 'ai.chat', cfg, sys, req.question, CHAT_MAX_TOKENS, req.history, { temperature: 0.15 });
  if (!out.ok) {
    await ai.aiRelease(env, uid, day, 'chat');
    return ai.json({ ok: false, error: out.error, code: 'gen_failed', mode: 'auto' }, out.status, cors);
  }
  const pt = out.pt || ai.estIn;
  const ct = out.ct || ai.estOut;
  const cost = ai.aiCostMicro(env, pt, ct);
  await ai.aiSettle(env, uid, day, 'chat', { pt: pt, ct: ct, cost: cost });
  if (ipKey) await ai.aiBump(env, ipKey, day, 'chat_ip', {});
  await ai.aiAfterSpend(env, day);
  const truncated = !!out.truncated || out.finishReason === 'length';
  return ai.json({
    ok: true, reply: out.reply, remaining: Math.max(0, max - used - 1),
    gen: 'qwen', mode: 'auto', fellBack: !!out.fellBack, truncated: truncated
  }, 200, cors);
}
