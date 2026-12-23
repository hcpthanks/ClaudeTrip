'use strict';

/* W83 / W96：阅读页「理解」追问 / 打字页「问」入口的对话接口 POST /chat。
 * 额度 kind = 'chat'（免费 5 次/日、通票 100 次/日），和讲解共用 aiReserve 原子占位。
 * 不写回答缓存：对话带上下文，复读同一句也应当按新问题回答。 */

import { CHAT_SYS, CHAT_TEXT_ONLY_RULE } from './prompts.js';
import { verifyTurnstile } from './turnstile.js';
import { arkChat, arkCostMicro } from './ark.js';

export const CHAT_DAILY_DEFAULT = 5;
export const CHAT_PASS_DAILY_DEFAULT = 100;
export const CHAT_MAX_TOKENS = 700;
export const CHAT_BLOCKS_MAX_TOKENS = 1400;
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

/* 历史只留 user / assistant 两种角色，单条截断，最多 12 条，合计超 6000 字丢最旧的。 */
export function cleanChatHistory(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = clipBlock(m.content, CHAT_MSG_CHARS);
    if (content) out.push({ role: m.role, content });
  }
  const keep = out.slice(-CHAT_HISTORY_MAX);
  let total = keep.reduce((n, m) => n + m.content.length, 0);
  while (keep.length > 1 && total > CHAT_HISTORY_CHARS) {
    total -= keep[0].content.length;
    keep.shift();
  }
  return keep;
}

export const CHAT_SCOPES = ['sent', 'para', 'sel', 'cue'];

export function cleanChatContext(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const stage = c.stage === 'typing' ? 'typing' : (c.stage === 'listen' ? 'listen' : 'reader');
  let scope = CHAT_SCOPES.includes(c.scope) ? c.scope : '';
  if (!scope) scope = stage === 'listen' ? 'cue' : (stage === 'typing' ? '' : 'sent');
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
    errors: clipLine(c.errors, 120)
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
    context: cleanChatContext(b.context),
    format: b.format === 'blocks' ? 'blocks' : 'text',
    gen: b.gen === 'doubao' ? 'doubao' : (b.gen === 'qwen' ? 'qwen' : '')
  };
}

/* 上下文块拼在系统提示词后面；没有上下文就只用基础提示词。
   阅读页按范围分「当前句 / 整段 / 选区」，精听页是「当前字幕 + 译文 + 前后条」。
   format='blocks' 允许四栏双语块（W98）；其余入口追加只用短答的规则。 */
export function buildChatSystem(ctx, format) {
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
  } else if (stage !== 'typing' && scope === 'para') {
    add('当前段落', c.sentence);
    add('段落译文', c.translation);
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
  const base = format === 'blocks' ? CHAT_SYS : (CHAT_SYS + CHAT_TEXT_ONLY_RULE);
  if (!lines.length) return base;
  return base + '\n\n【当前内容】（用户正在看或正在练的材料，只用它理解问题，不要复述整段）\n' + lines.join('\n');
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
  const requestedGen = req.gen;
  req.auto = !requestedGen;
  req.requestedGen = requestedGen;
  if (req.format === 'blocks' && ai.loadFlags && ai.flagOn) {
    const flags = await ai.loadFlags(env);
    if (!ai.flagOn(flags['reading.block_format'])) req.format = 'text';
    if (req.auto) {
      const g = String(flags['reading.gen'] || '').trim();
      req.gen = (g === 'doubao') ? 'doubao' : 'qwen';
    }
  }
  if (!req.gen) req.gen = 'qwen';
  const ip = ai.aiClientIp(request);
  const ts = await verifyTurnstile(env, body && body.turnstileToken, ip);
  if (!ts.ok) return ai.json({ ok: false, error: ts.error }, ts.status || 403, cors);

  const user = await ai.loadUser(env, uid);
  const tier = ai.aiTierOf(user, Date.now());
  const day = ai.dayInShanghai(Date.now());
  const max = ai.aiLimit(env, 'chat', tier);
  const used = await ai.aiUsed(env, uid, day, 'chat');
  if (used >= max) return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600), cors);
  const ipKey = await ai.aiIpKey(ip);
  if (await ipOverLimit(env, day, ipKey, tier, ai)) {
    return ai.json({ ok: false, error: '这个网络今天的提问次数用完了，明天再来' }, 429, cors);
  }
  if (!(await ai.aiBudgetOpen(env, day))) {
    return ai.json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
  }
  const rsv = await ai.aiReserve(env, uid, day, 'chat', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') return ai.json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    return ai.withCors(ai.rateLimited('今天的提问次数用完了', 3600), cors);
  }
  return await callChat(env, uid, day, max, used, ipKey, req, cors, ai);
}

async function callChat(env, uid, day, max, used, ipKey, req, cors, ai) {
  const sys = buildChatSystem(req.context, req.format);
  const maxTokens = req.format === 'blocks' ? CHAT_BLOCKS_MAX_TOKENS : CHAT_MAX_TOKENS;
  let out = null;
  let gen = req.gen === 'doubao' ? 'doubao' : 'qwen';
  let fellBack = false;
  if (req.gen === 'doubao') {
    const ark = await tryDoubao(env, req, sys, maxTokens, ai);
    if (ark.ok) { out = ark; }
    else if (req.auto) {
      fellBack = true;
      gen = 'qwen';
    } else {
      await ai.aiRelease(env, uid, day, 'chat');
      return ai.json({
        ok: false, error: '豆包暂时不可用，请改用自动或稍后再试', code: 'gen_unavailable',
        gen: 'doubao', requestedGen: 'doubao', mode: 'manual', fellBack: false
      }, 502, cors);
    }
  }
  if (!out) {
    const cfg = await ai.modelFor(env, 'ai.chat', env.CHAT_MODEL || env.EXPLAIN_MODEL || ai.defaultModel);
    out = await ai.aiChat(env, 'ai.chat', cfg, sys, req.question, maxTokens, req.history);
  }
  if (!out.ok) {
    await ai.aiRelease(env, uid, day, 'chat');
    return ai.json({ ok: false, error: out.error, code: 'gen_failed', gen: gen, mode: req.auto ? 'auto' : 'manual' }, out.status, cors);
  }
  const pt = out.pt || ai.estIn;
  const ct = out.ct || ai.estOut;
  const cost = gen === 'doubao' ? arkCostMicro(env, pt, ct, 'chat') : ai.aiCostMicro(env, pt, ct);
  await ai.aiSettle(env, uid, day, 'chat', { pt: pt, ct: ct, cost: cost });
  if (ipKey) await ai.aiBump(env, ipKey, day, 'chat_ip', {});
  await ai.aiAfterSpend(env, day);
  return ai.json({
    ok: true, reply: out.reply, remaining: Math.max(0, max - used - 1),
    gen: gen, requestedGen: req.auto ? '' : (req.requestedGen || gen),
    mode: req.auto ? 'auto' : 'manual', fellBack: fellBack, format: req.format
  }, 200, cors);
}

/* 生成侧切豆包（M2 / gen='doubao'）：模型来自 D1 角色 ai.chat.doubao 或 env；
   失败不报错，由调用方回退 Qwen 并标 fellBack。 */
async function tryDoubao(env, req, sys, maxTokens, ai) {
  if (!env.ARK_API_KEY) return { ok: false, code: 'no_key' };
  let model = '';
  try {
    const cfg = await ai.modelFor(env, 'ai.chat.doubao', env.ARK_CHAT_MODEL || env.ARK_READING_MODEL || '');
    model = String((cfg && cfg.model) || '').trim();
  } catch (e) {
    model = String(env.ARK_CHAT_MODEL || '').trim();
  }
  if (!model) return { ok: false, code: 'no_model' };
  const msgs = [{ role: 'system', content: sys }]
    .concat(Array.isArray(req.history) ? req.history : [])
    .concat([{ role: 'user', content: req.question }]);
  const r = await arkChat(env, { model: model, messages: msgs, maxTokens: maxTokens, temperature: 0.3, timeoutMs: 20000 });
  return r.ok ? r : { ok: false, code: r.code || 'error' };
}
