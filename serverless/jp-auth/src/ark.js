'use strict';

/* W98 火山方舟（豆包）OpenAI 兼容接口。
 * ARK_API_KEY 只从 env 读（wrangler secret put ARK_API_KEY），不进代码 / 仓库 / 前端；
 * 模型 ID 由调用方用 modelFor(env, 'ai.reading.doubao' | 'ai.chat.doubao', ...) 解析，
 * 或 env.ARK_READING_MODEL 兜底；客户端不能传模型名。
 * 不联网搜索、不开思考（显式传 thinking.type=disabled，Seed 2.x 默认开启思考）；
 * 失败不静默换模型，由调用方降级。 */

export const ARK_URL_DEFAULT = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';
export const ARK_PRICE_IN_DEFAULT = 0.8;    // ¥/百万 token，可用环境变量改
export const ARK_PRICE_OUT_DEFAULT = 2.0;

export function arkKey(env) {
  return String((env && env.ARK_API_KEY) || '').trim();
}

export function arkAvailable(env) {
  return !!arkKey(env);
}

function arkPrice(env, role, which, dflt) {
  const r = role ? String(role).toUpperCase() : '';
  const own = r ? parseFloat(env && env['ARK_' + r + '_PRICE_' + which]) : NaN;
  if (own > 0) return own;
  const all = parseFloat(env && env['ARK_PRICE_' + which]);
  return all > 0 ? all : dflt;
}

/* 单价单位：元 / 百万 token；可按角色配 ARK_READING_PRICE_IN/OUT、ARK_CHAT_PRICE_IN/OUT */
export function arkCostMicro(env, pt, ct, role) {
  const a = arkPrice(env, role, 'IN', ARK_PRICE_IN_DEFAULT);
  const b = arkPrice(env, role, 'OUT', ARK_PRICE_OUT_DEFAULT);
  return Math.round((Number(pt) || 0) * a + (Number(ct) || 0) * b);
}

function errOut(status, code, message) {
  return { ok: false, status: status, code: code, error: message };
}

function classifyStatus(status) {
  if (status === 429) return 'rate';
  if (status >= 500) return 'server';
  if (status === 400 || status === 401 || status === 403 || status === 404) return 'config';
  return 'error';
}

export async function arkChat(env, opts) {
  const o = opts || {};
  const key = arkKey(env);
  if (!key) return errOut(503, 'no_key', 'ARK 未配置');
  const model = String(o.model || '').trim();
  if (!model) return errOut(503, 'no_model', 'ARK 模型未配置');
  const url = String((env && env.ARK_URL) || ARK_URL_DEFAULT);
  const body = {
    model: model,
    messages: Array.isArray(o.messages) ? o.messages : [],
    temperature: typeof o.temperature === 'number' ? o.temperature : 0,
    max_tokens: Math.max(1, Math.min(4096, Number(o.maxTokens) || 600)),
    thinking: { type: 'disabled' },
    stream: false
  };
  if (Array.isArray(o.tools) && o.tools.length) body.tools = o.tools;
  if (o.toolChoice) body.tool_choice = o.toolChoice;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, Number(o.timeoutMs) || 12000) : null;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e && e.message)));
    return aborted ? errOut(504, 'timeout', 'ARK 超时') : errOut(502, 'network', 'ARK 不可用');
  }
  if (timer) clearTimeout(timer);
  if (!res.ok) {
    let text = '';
    try { text = await res.text(); } catch (e) { /* ignore */ }
    console.error('ark upstream', model, res.status, String(text).slice(0, 200));
    return errOut(res.status, classifyStatus(res.status), 'ARK 服务错误');
  }
  let data;
  try { data = await res.json(); } catch (e) { return errOut(502, 'bad_json', 'ARK 返回异常'); }
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  const reply = msg ? String(msg.content || '').trim() : '';
  const rawCalls = msg && Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const toolCalls = rawCalls.map(function (tc, i) {
    const fn = (tc && tc.function) || {};
    return {
      id: tc && tc.id ? String(tc.id) : ('call_' + i),
      name: String(fn.name || ''),
      args: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {})
    };
  }).filter(function (c) { return c.name; });
  if (!reply && !toolCalls.length) return errOut(502, 'empty', 'ARK 没有返回内容');
  const usage = (data && data.usage) || {};
  const choice = data && data.choices && data.choices[0];
  const finishReason = choice && choice.finish_reason != null ? String(choice.finish_reason) : '';
  return {
    ok: true,
    reply: reply,
    toolCalls: toolCalls,
    model: model,
    pt: Number(usage.prompt_tokens) || 0,
    ct: Number(usage.completion_tokens) || 0,
    finishReason: finishReason,
    truncated: finishReason === 'length'
  };
}

/* 解析 Ark 模型：D1 model_config 角色 → env 兜底；无 key 直接视为不可用。 */
export async function arkModelFor(env, deps, role, envModel) {
  if (!arkAvailable(env)) return '';
  try {
    const cfg = await deps.modelFor(env, role, envModel || '');
    return String((cfg && cfg.model) || envModel || '').trim();
  } catch (e) {
    return String(envModel || '').trim();
  }
}
