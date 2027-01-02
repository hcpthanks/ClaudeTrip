// W118：跨厂商故障切换（千问主 → 火山方舟豆包兜底 → 同厂备用）+ 超时重试 + Ark 工具调用。
// 运行：node --test test-chat-fallback.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { chatModelTargets, aiChatMsgs, aiChatStream, resetModelCache } from './src/index.js';

const DS = 'dashscope.aliyuncs.com';
const ARK = 'ark.cn-beijing.volces.com';
const ARK_MODEL = 'doubao-seed-2-2-turbo-261215';

function makeEnv(over) {
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (/FROM model_config/.test(sql) && args[0] === 'ai.chat.doubao') return { model: ARK_MODEL, fallback: '' };
              return null;
            },
            async run() { return { meta: { changes: 1 } }; },
            async all() { return { results: [] }; }
          };
        },
        async first() { return null; },
        async run() { return { meta: { changes: 1 } }; },
        async all() { return { results: [] }; }
      };
    }
  };
  return Object.assign({
    DASHSCOPE_API_KEY: 'test-ds',
    ARK_API_KEY: 'test-ark',
    ARK_CHAT_PRICE_IN: '3.0',
    ARK_CHAT_PRICE_OUT: '15.0',
    AI_PRICE_IN: '0.8',
    AI_PRICE_OUT: '2.7',
    OWNER_EMAIL: '',
    DB: db
  }, over || {});
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status: status, headers: { 'Content-Type': 'application/json' } });
}
function errResponse(status) {
  return new Response('upstream error', { status: status });
}
function dsOk(reply, extra) {
  return jsonResponse(Object.assign({
    choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5 }
  }, extra || {}));
}
function arkOk(reply, extra) {
  return jsonResponse(Object.assign({
    choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
    model: ARK_MODEL
  }, extra || {}));
}
function installFetch(handler) {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async function (url, init) {
    const u = String(url);
    calls.push({ url: u, body: init && init.body ? JSON.parse(init.body) : null, init: init });
    return await handler(u, init);
  };
  return { calls: calls, restore: function () { globalThis.fetch = orig; } };
}
function hangingFetch() {
  return new Promise(function (_resolve, reject) {
    const sig = arguments[2];
    // not used; replaced below
  });
}
function waitForAbort(init) {
  return new Promise(function (_resolve, reject) {
    const sig = init && init.signal;
    const onAbort = function () { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); };
    if (sig && sig.aborted) onAbort();
    else if (sig) sig.addEventListener('abort', onAbort, { once: true });
  });
}
const MSGS = [{ role: 'system', content: 'sys' }, { role: 'user', content: '问' }];

test('chatModelTargets：千问主 → 豆包（有 ARK Key 时）→ 同厂 qwen-flash 备用；无 ARK Key 时只用同厂备用', async () => {
  resetModelCache();
  const env = makeEnv();
  const t = await chatModelTargets(env, { model: 'qwen3.8-flash', fallback: '' });
  assert.equal(t.primary, 'qwen3.8-flash');
  assert.deepEqual(t.chain, [
    { vendor: 'doubao', model: ARK_MODEL },
    { vendor: 'qwen', model: 'qwen-flash' }
  ]);
  resetModelCache();
  const noArk = await chatModelTargets(makeEnv({ ARK_API_KEY: '' }), { model: 'qwen3.8-flash', fallback: '' });
  assert.deepEqual(noArk.chain, [{ vendor: 'qwen', model: 'qwen-flash' }]);
  resetModelCache();
  const custom = await chatModelTargets(env, { model: 'qwen-plus', fallback: 'qwen-turbo' });
  assert.deepEqual(custom.chain.map((x) => x.model), [ARK_MODEL, 'qwen-turbo']);
});

test('aiChatMsgs：主模型成功时只调千问，不走豆包（不做双主）', async () => {
  resetModelCache();
  const env = makeEnv();
  const f = installFetch(async (u) => {
    assert.ok(u.includes(DS));
    return dsOk('千问回答');
  });
  try {
    const out = await aiChatMsgs(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, MSGS, 300, { temperature: 0.15 });
    assert.equal(out.ok, true);
    assert.equal(out.reply, '千问回答');
    assert.equal(out.vendor, 'qwen');
    assert.equal(out.fellBack, undefined);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].body.model, 'qwen3.8-flash');
    assert.equal(out.costMicro, Math.round(10 * 0.8 + 5 * 2.7));
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatMsgs：千问失败 → 豆包兜底，带工具调用解析与豆包价格计费', async () => {
  resetModelCache();
  const env = makeEnv();
  const tools = [{ type: 'function', function: { name: 'conjugate_ja', description: 'x', parameters: { type: 'object', properties: {} } } }];
  const f = installFetch(async (u, init) => {
    if (u.includes(DS)) return errResponse(503);
    assert.ok(u.includes(ARK));
    const body = JSON.parse(init.body);
    assert.equal(body.model, ARK_MODEL);
    assert.equal(body.thinking.type, 'disabled');
    assert.equal(body.tools.length, 1);
    assert.equal(body.tool_choice, 'auto');
    return jsonResponse({
      choices: [{ message: { role: 'assistant', content: '我先查一下', tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'conjugate_ja', arguments: '{"verb":"助かる"}' } }] }, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      model: ARK_MODEL
    });
  });
  try {
    const out = await aiChatMsgs(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, MSGS, 300, { temperature: 0.15, tools: tools, toolChoice: 'auto' });
    assert.equal(out.ok, true);
    assert.equal(out.fellBack, true);
    assert.equal(out.vendor, 'doubao');
    assert.equal(out.model, ARK_MODEL);
    assert.equal(out.primaryModel, 'qwen3.8-flash');
    assert.equal(out.toolCalls.length, 1);
    assert.equal(out.toolCalls[0].name, 'conjugate_ja');
    assert.deepEqual(JSON.parse(out.toolCalls[0].args), { verb: '助かる' });
    assert.equal(out.finishReason, 'tool_calls');
    assert.equal(out.costMicro, 10 * 3 + 5 * 15);
    assert.equal(f.calls.length, 2);
    assert.ok(f.calls[0].url.includes(DS));
    assert.ok(f.calls[1].url.includes(ARK));
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatMsgs：千问超时 → 豆包重试兜底（不等 20 秒默认值）', async () => {
  resetModelCache();
  const env = makeEnv();
  const f = installFetch(async (u, init) => {
    if (u.includes(DS)) return waitForAbort(init);
    return arkOk('豆包超时兜底');
  });
  try {
    const t0 = Date.now();
    const out = await aiChatMsgs(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, MSGS, 300, { temperature: 0.15, timeoutMs: 40 });
    assert.equal(out.ok, true);
    assert.equal(out.fellBack, true);
    assert.equal(out.vendor, 'doubao');
    assert.equal(out.reply, '豆包超时兜底');
    assert.equal(out.primaryError, '504');
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(f.calls.length, 2);
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatMsgs：豆包也失败 → 同厂 qwen-flash 最后兜底', async () => {
  resetModelCache();
  const env = makeEnv();
  const models = [];
  const f = installFetch(async (u, init) => {
    const body = JSON.parse(init.body);
    models.push((u.includes(DS) ? 'ds:' : 'ark:') + body.model);
    if (body.model === 'qwen-flash') return dsOk('同厂备用回答');
    return errResponse(503);
  });
  try {
    const out = await aiChatMsgs(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, MSGS, 300, { temperature: 0.15 });
    assert.equal(out.ok, true);
    assert.equal(out.fellBack, true);
    assert.equal(out.vendor, 'qwen');
    assert.equal(out.model, 'qwen-flash');
    assert.equal(out.reply, '同厂备用回答');
    assert.deepEqual(models, ['ds:qwen3.8-flash', 'ark:' + ARK_MODEL, 'ds:qwen-flash']);
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatStream：千问流失败 → 豆包非流式兜底并一次 onDelta；不带同厂备用调用', async () => {
  resetModelCache();
  const env = makeEnv();
  const deltas = [];
  const f = installFetch(async (u) => {
    if (u.includes(DS)) return errResponse(503);
    return arkOk('豆包流兜底');
  });
  try {
    const out = await aiChatStream(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, 'sys', '问', 300, [], { temperature: 0.15 }, (d) => deltas.push(d));
    assert.equal(out.ok, true);
    assert.equal(out.fellBack, true);
    assert.equal(out.vendor, 'doubao');
    assert.equal(out.reply, '豆包流兜底');
    assert.deepEqual(deltas, ['豆包流兜底']);
    assert.equal(out.costMicro, 10 * 3 + 5 * 15);
    assert.equal(f.calls.length, 2);
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatStream：千问首字节超时 → 豆包兜底', async () => {
  resetModelCache();
  const env = makeEnv();
  const deltas = [];
  const f = installFetch(async (u, init) => {
    if (u.includes(DS)) return waitForAbort(init);
    return arkOk('超时后豆包回答');
  });
  try {
    const t0 = Date.now();
    const out = await aiChatStream(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, 'sys', '问', 300, [], { temperature: 0.15, firstByteTimeoutMs: 40 }, (d) => deltas.push(d));
    assert.equal(out.ok, true);
    assert.equal(out.fellBack, true);
    assert.equal(out.vendor, 'doubao');
    assert.equal(out.reply, '超时后豆包回答');
    assert.deepEqual(deltas, ['超时后豆包回答']);
    assert.ok(Date.now() - t0 < 2000);
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatStream：千问流式成功时逐片 onDelta，不走豆包', async () => {
  resetModelCache();
  const env = makeEnv();
  const deltas = [];
  const sse = 'data: {"choices":[{"delta":{"content":"你"}}]}\n\n'
    + 'data: {"choices":[{"delta":{"content":"好"}}]}\n\n'
    + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":4}}\n\n'
    + 'data: [DONE]\n\n';
  const f = installFetch(async (u) => {
    assert.ok(u.includes(DS));
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  });
  try {
    const out = await aiChatStream(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, 'sys', '问', 300, [], { temperature: 0.15 }, (d) => deltas.push(d));
    assert.equal(out.ok, true);
    assert.equal(out.reply, '你好');
    assert.equal(out.vendor, 'qwen');
    assert.equal(out.fellBack, undefined);
    assert.deepEqual(deltas, ['你', '好']);
    assert.equal(out.pt, 20);
    assert.equal(out.ct, 4);
    assert.equal(f.calls.length, 1);
  } finally { f.restore(); resetModelCache(); }
});

test('aiChatMsgs：客户端已中止时直接返回 aborted，不触发豆包兜底', async () => {
  resetModelCache();
  const env = makeEnv();
  const ctrl = new AbortController();
  ctrl.abort();
  const f = installFetch(async (u, init) => {
    const sig = init && init.signal;
    if (sig && sig.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    return arkOk('不应调用');
  });
  try {
    const out = await aiChatMsgs(env, 'ai.chat', { model: 'qwen3.8-flash', fallback: '' }, MSGS, 300, { temperature: 0.15, signal: ctrl.signal });
    assert.equal(out.ok, false);
    assert.equal(out.aborted, true);
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0].url.includes(DS));
  } finally { f.restore(); resetModelCache(); }
});
