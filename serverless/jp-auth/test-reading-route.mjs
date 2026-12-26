'use strict';

/* W98 /reading/verify 与 /admin/reading-batch 路由测试（fetch 用本地假响应替换）。
 * 运行：node --test test-reading-route.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleReadingVerify, handleAdminReadingBatch, buildVerifyRequest, planMode } from './src/reading_route.js';
import { arkChat, arkCostMicro } from './src/ark.js';

function makeFetch(handlers) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse((opts && opts.body) || '{}');
    calls.push({ url: String(url), body: body, auth: (opts && opts.headers && opts.headers.Authorization) || '' });
    let h = handlers;
    for (const [needle, fn] of Object.entries(handlers || {})) {
      if (String(url).includes(needle)) { h = fn; break; }
    }
    const fn = typeof h === 'function' ? h : (handlers && handlers.default);
    const out = await fn(body, calls);
    if (out && out.__status) {
      return { ok: false, status: out.__status, text: async () => out.text || 'err' };
    }
    return {
      ok: true, status: 200,
      json: async () => ({
        choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }],
        usage: { prompt_tokens: 12, completion_tokens: 6 }
      }),
      text: async () => ''
    };
  };
  return { calls: calls, restore: () => { globalThis.fetch = orig; } };
}

function blindOk(map) {
  return (body) => ({ items: Object.entries(map).map(([id, reading]) => ({ id: id, reading: reading })) });
}
function sysOf(body) {
  return body && body.messages && body.messages[0] ? String(body.messages[0].content) : '';
}
function userOf(body) {
  return body && body.messages && body.messages[1] ? String(body.messages[1].content) : '';
}

function makeDeps(over) {
  const calls = { reserve: 0, release: 0, settle: [], bump: [], cachePut: [], afterSpend: 0 };
  let cacheBody = '';
  const deps = {
    json: (obj, status) => ({ obj: obj, status: status }),
    withCors: (res) => res,
    rateLimited: (msg) => ({ obj: { ok: false, error: msg }, status: 429 }),
    aiClientIp: () => '1.2.3.4',
    loadUser: async () => ({ id: 'u1' }),
    aiTierOf: () => 'registered',
    dayInShanghai: () => '2026-12-22',
    aiLimit: (env, kind) => (kind === 'reading' ? 20 : 5),
    aiUsed: async () => 0,
    aiReserve: async () => { calls.reserve++; return { ok: true }; },
    aiRelease: async () => { calls.release++; },
    aiSettle: async (env, uid, day, kind, opt) => { calls.settle.push({ kind: kind, opt: opt }); },
    aiBump: async (...a) => { calls.bump.push(a); },
    aiAfterSpend: async () => { calls.afterSpend++; },
    aiCostMicro: (env, pt, ct) => (Number(pt) || 0) * 2 + (Number(ct) || 0) * 4,
    modelFor: async (env, key) => (key === 'ai.chat' ? { model: 'qwen-test' } : (key === 'ai.reading.doubao' ? { model: 'doubao-test' } : { model: '' })),
    aiBudgetOpen: async () => true,
    aiIpKey: async () => '',
    aiIpOn: () => false,
    ipDaily: 100,
    loadFlags: async () => (over && over.flags) || { 'reading.enabled': '1', 'reading.mode': 'qwen_gen_doubao_verify', 'reading.verify': '1', 'reading.block_format': '1' },
    flagOn: (v) => v === '1' || v === 'true',
    sha256Hex: async (s) => 'h:' + String(s).length,
    aiCacheGet: async () => (over && over.cacheBody) || '',
    aiCachePut: async (...a) => { calls.cachePut.push(a); },
    defaultModel: 'qwen-test', estIn: 1, estOut: 1
  };
  Object.assign(deps, over && over.deps ? over.deps : {});
  return { deps: deps, calls: calls };
}

const ENV = { ARK_API_KEY: 'ark-key-for-test', DASHSCOPE_API_KEY: 'qwen-key-for-test', ARK_READING_MODEL: '', ASSIST_URL: '', CHAT_MODEL: '' };
const BAD_BLOCK = { id: '1', source: '君を想うと、夜も眠れぬ。', reading: 'きみをおもうと、よもねもねぬ。' };
const GOOD_READING = 'きみをおもうと、よるもねむれぬ。';

test('buildVerifyRequest：校验方向 / 块数 / 字数 / 重复编号', () => {
  assert.equal(buildVerifyRequest({ blocks: [BAD_BLOCK] }, 6, 2000).error, '缺少语言方向');
  assert.equal(buildVerifyRequest({ dir: 'ja2zh', blocks: [] }, 6, 2000).error, '没有要核对的句子');
  assert.equal(buildVerifyRequest({ dir: 'ja2zh', blocks: Array.from({ length: 7 }, (_, i) => ({ id: String(i), source: 'あ。', reading: 'あ。' })) }, 6, 2000).error, '一次最多核对 6 组');
  assert.equal(buildVerifyRequest({ dir: 'ja2zh', blocks: [{ id: 'a', source: 'あ。' }, { id: 'a', source: 'い。' }] }, 6, 2000).error, '编号重复');
  const ok = buildVerifyRequest({ dir: 'ja2zh', blocks: [BAD_BLOCK], mode: 'dual_cross_score', context: { genre: '例句', evil: 1 } }, 6, 2000);
  assert.equal(ok.dir, 'ja2zh');
  assert.equal(ok.mode, 'dual_cross_score');
  assert.equal(ok.context.genre, '例句');
  assert.equal('evil' in ok.context, false);
});

test('reading.enabled=0 时 403 reading_disabled', async () => {
  const { deps } = makeDeps({ flags: { 'reading.enabled': '0' } });
  const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK] }, '*', {}, deps);
  assert.equal(res.status, 403);
  assert.equal(res.obj.code, 'reading_disabled');
});

test('local_only：纯词典不扣额度、不调模型', async () => {
  const f = makeFetch({});
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK], mode: 'local_only' }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.ok, true);
    assert.equal(res.obj.blocks[0].status, 'dict_checked');
    assert.equal(res.obj.blocks[0].reading, GOOD_READING.replace('ねむれぬ', 'ねむれぬ'));
    assert.equal(res.obj.remaining, 20);
    assert.equal(calls.reserve, 0);
    assert.equal(f.calls.length, 0);
  } finally { f.restore(); }
});

test('M1 正常：豆包盲读只拿原文与体裁，词典 + 模型一致 → verified，结算并缓存', async () => {
  const f = makeFetch({ 'ark.cn': blindOk({ '1': GOOD_READING }) });
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK], context: { genre: '例句' } }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.mode, 'qwen_gen_doubao_verify');
    assert.equal(res.obj.verifier, 'ark');
    assert.equal(res.obj.blocks[0].status, 'verified');
    assert.equal(res.obj.blocks[0].reading, GOOD_READING);
    assert.deepEqual(res.obj.blocks[0].rejected, ['きみをおもうと、よもねもねぬ。']);
    assert.equal(res.obj.remaining, 19);
    assert.equal(calls.reserve, 1);
    assert.equal(calls.release, 0);
    assert.equal(calls.settle.length, 1);
    assert.equal(calls.settle[0].kind, 'reading');
    assert.ok(calls.settle[0].opt.cost > 0);
    assert.equal(calls.cachePut.length, 1);
    assert.equal(f.calls.length, 1);
    const body = f.calls[0].body;
    assert.ok(sysOf(body).includes('读音标注员'));
    assert.ok(!userOf(body).includes('よもねもねぬ'));
    assert.ok(!userOf(body).includes('きみをおもうと'));
    assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user']);
    assert.equal(body.temperature, 0);
    assert.equal(body.stream, false);
  } finally { f.restore(); }
});

test('手选豆包生成时核对交给 Qwen（禁止同模型自核）', async () => {
  const f = makeFetch({ 'compatible-mode': blindOk({ '1': GOOD_READING }) });
  try {
    const { deps } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', {
      dir: 'ja2zh', blocks: [{ ...BAD_BLOCK, generator: 'doubao' }], context: { genre: '例句' }
    }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.mode, 'doubao_gen_qwen_verify');
    assert.equal(res.obj.verifier, 'qwen');
    assert.equal(res.obj.blocks[0].status, 'verified');
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0].url.includes('dashscope'));
    assert.equal(f.calls[0].body.model, 'qwen-test');
  } finally { f.restore(); }
});

test('M1 模型故障：aiRelease、不扣额度、返回词典降级 degraded', async () => {
  const f = makeFetch({ default: () => ({ __status: 500, text: 'boom' }) });
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK] }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.degraded, true);
    assert.equal(res.obj.verifier, null);
    assert.equal(res.obj.blocks[0].status, 'dict_checked');
    assert.equal(calls.reserve, 1);
    assert.equal(calls.release, 1);
    assert.equal(calls.settle.length, 0);
    assert.equal(calls.cachePut.length, 0);
    assert.equal(res.obj.remaining, 20);
  } finally { f.restore(); }
});

test('M1 无 ARK key：直接词典降级、不占额度', async () => {
  const f = makeFetch({});
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify({ DASHSCOPE_API_KEY: 'q' }, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK] }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.degraded, true);
    assert.equal(res.obj.verifier, null);
    assert.equal(calls.reserve, 0);
    assert.equal(f.calls.length, 0);
  } finally { f.restore(); }
});

test('空 reading：按原文对齐，不返回 parse_align_failed，给真实选项', async () => {
  const f = makeFetch({ 'ark.cn': blindOk({ '1': 'きみをおもうと、よるもねむれぬ。つきあってください。' }) });
  try {
    const { deps } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', {
      dir: 'ja2zh', blocks: [{ id: '1', source: '君を想うと、夜も眠れぬ。付き合ってください。', reading: '' }],
      context: { genre: '例句' }
    }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.blocks[0].status, 'verified');
    assert.equal(res.obj.blocks[0].issues.includes('parse_align_failed'), false);
    assert.equal(res.obj.blocks[0].sentences.length, 2);
    assert.ok(res.obj.blocks[0].options.length >= 1);
    assert.equal(res.obj.blocks[0].options[0].default, true);
  } finally { f.restore(); }
});

test('降级回退：多模型一成一败时保留成功模型给出的选项', async () => {
  const f = makeFetch({
    'ark.cn': blindOk({ '1': 'たつ。' }),
    'dashscope': () => ({ __status: 500, text: 'boom' })
  });
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', {
      dir: 'ja2zh', blocks: [{ id: '1', source: '龘。', reading: '' }], mode: 'dual_cross_score'
    }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.degraded, true);
    assert.equal(res.obj.verifier, null);
    assert.equal(res.obj.blocks[0].status, 'ambiguous');
    assert.equal(res.obj.blocks[0].issues.includes('parse_align_failed'), false);
    assert.ok(res.obj.blocks[0].options.length >= 1);
    assert.equal(res.obj.blocks[0].options[0].reading, 'たつ。');
    assert.equal(calls.release, 1);
    assert.equal(calls.settle.length, 0);
    assert.equal(calls.cachePut.length, 0);
  } finally { f.restore(); }
});

test('额度用完 429；缓存命中不扣额度', async () => {
  const f = makeFetch({});
  try {
    const used = makeDeps({ deps: { aiUsed: async () => 20 } });
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK] }, '*', {}, used.deps);
    assert.equal(res.status, 429);
    assert.equal(used.calls.reserve, 0);
    const cached = makeDeps({ cacheBody: JSON.stringify({ verifier: 'ark', blocks: [{ id: '1', status: 'verified', reading: GOOD_READING, options: [], issues: [], rejected: [] }] }) });
    const hit = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [BAD_BLOCK] }, '*', {}, cached.deps);
    assert.equal(hit.status, 200);
    assert.equal(hit.obj.cacheHit, true);
    assert.equal(hit.obj.remaining, 20);
    assert.equal(cached.calls.reserve, 0);
    assert.equal(cached.calls.bump.length, 1);
    assert.equal(cached.calls.bump[0][3], 'reading');
  } finally { f.restore(); }
});

test('M3 dual：两模型盲读 + 分歧句匿名互评', async () => {
  const oov = { id: '1', source: '龘。', reading: 'たつ。' };
  const f = makeFetch({
    'ark.cn': (body) => (sysOf(body).includes('读音核对评审')
      ? { a: 3, b: 1, winner: 'A', reason: '' }
      : { items: [{ id: '1', reading: 'たつ。' }] }),
    'dashscope': () => ({ items: [{ id: '1', reading: 'だつ。' }] })
  });
  try {
    const { deps } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: [oov], mode: 'dual_cross_score' }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.verifier, 'ark+qwen');
    const reviews = f.calls.filter((c) => sysOf(c.body).includes('读音核对评审'));
    assert.equal(reviews.length, 1);
    assert.ok(userOf(reviews[0].body).includes('原文：龘。'));
    assert.equal(res.obj.blocks[0].status, 'ambiguous');
    assert.equal(res.obj.blocks[0].options[0].reading, 'たつ。');
  } finally { f.restore(); }
});

test('M4 dictionary_first：dict_unique 块不调模型；多读块 enum 评审只选不写', async () => {
  const f = makeFetch({
    'ark.cn': (body) => (sysOf(body).includes('读音核对评审')
      ? { pick: 'A', reason: '' }
      : { items: [{ id: '2', reading: 'ひとりでいく。' }] })
  });
  try {
    const { deps, calls } = makeDeps();
    const blocks = [
      { id: '1', source: '付き合ってください。', reading: 'つきあってください。' },
      { id: '2', source: '一人で行く。', reading: 'いちにんでいく。' }
    ];
    const res = await handleReadingVerify(ENV, 'u1', { dir: 'ja2zh', blocks: blocks, mode: 'dictionary_first' }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.mode, 'dictionary_first');
    assert.equal(res.obj.blocks[0].status, 'dict_checked');
    const blind = f.calls.filter((c) => sysOf(c.body).includes('读音标注员'));
    assert.equal(blind.length, 1);
    assert.ok(userOf(blind[0].body).includes('一人で行く。'));
    assert.ok(!userOf(blind[0].body).includes('付き合ってください。'));
    const adj = f.calls.filter((c) => sysOf(c.body).includes('读音核对评审'));
    assert.equal(adj.length, 1);
    assert.ok(userOf(adj[0].body).includes('候选：'));
    assert.equal(calls.reserve, 1);
  } finally { f.restore(); }
});

test('auto_escalate：全部 dict_unique 时走本地词典，不调模型', async () => {
  const f = makeFetch({});
  try {
    const { deps, calls } = makeDeps();
    const res = await handleReadingVerify(ENV, 'u1', {
      dir: 'ja2zh', mode: 'auto_escalate',
      blocks: [{ id: '1', source: '付き合ってください。', reading: 'つきあってください。' }]
    }, '*', {}, deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.mode, 'local_only');
    assert.equal(calls.reserve, 0);
    assert.equal(f.calls.length, 0);
  } finally { f.restore(); }
});

test('handleAdminReadingBatch：强制模式、不扣额度、带 usage', async () => {
  const f = makeFetch({ 'ark.cn': blindOk({ '1': GOOD_READING }) });
  try {
    const { deps, calls } = makeDeps();
    const res = await handleAdminReadingBatch(ENV, { dir: 'ja2zh', blocks: [BAD_BLOCK], mode: 'qwen_gen_doubao_verify' }, '*', deps);
    assert.equal(res.status, 200);
    assert.equal(res.obj.ok, true);
    assert.equal(res.obj.mode, 'qwen_gen_doubao_verify');
    assert.equal(res.obj.blocks[0].status, 'verified');
    assert.ok(res.obj.usage && res.obj.usage.pt > 0);
    assert.equal(calls.reserve, 0);
    assert.equal(calls.settle.length, 0);
    assert.equal(calls.cachePut.length, 0);
  } finally { f.restore(); }
});

test('planMode：模型不可用时 plan=null 走降级；双模型缺一也是降级', () => {
  assert.equal(planMode('qwen_gen_doubao_verify', ['dict_unique'], { ark: null, qwen: {} }).plan, null);
  assert.equal(planMode('dual_cross_score', ['dict_unique'], { ark: {}, qwen: null }).plan, null);
  assert.deepEqual(planMode('qwen_gen_doubao_verify', ['dict_unique'], { ark: {}, qwen: {} }).plan, ['ark']);
  assert.deepEqual(planMode('doubao_gen_qwen_verify', ['dict_unique'], { ark: {}, qwen: {} }).plan, ['qwen']);
  assert.deepEqual(planMode('local_only', ['dict_unique'], { ark: {}, qwen: {} }).plan, []);
});

test('Ark 调用显式关闭思考，单价按角色读取', async () => {
  const f = makeFetch({ 'ark.cn': blindOk({ '1': GOOD_READING }) });
  try {
    const r = await arkChat(ENV, { model: 'doubao-x', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(r.ok, true);
    assert.deepEqual(f.calls[0].body.thinking, { type: 'disabled' });
  } finally { f.restore(); }
  const env = { ARK_PRICE_IN: '0.8', ARK_PRICE_OUT: '2.0', ARK_READING_PRICE_OUT: '2.7', ARK_CHAT_PRICE_IN: '3.0', ARK_CHAT_PRICE_OUT: '15.0' };
  assert.equal(arkCostMicro(env, 1000000, 1000000, 'reading'), 800000 + 2700000);
  assert.equal(arkCostMicro(env, 1000000, 1000000, 'chat'), 3000000 + 15000000);
  assert.equal(arkCostMicro(env, 1000000, 1000000), 800000 + 2000000);
});

test('缓存种子包含模型名：换模型不会命中旧模型的缓存', async () => {
  const seeds = [];
  const f = makeFetch({ 'ark.cn': blindOk({ '1': GOOD_READING }) });
  try {
    for (const m of ['doubao-a', 'doubao-b']) {
      const { deps } = makeDeps({ deps: {
        sha256Hex: async (x) => { seeds.push(x); return 'h:' + m + ':' + seeds.length; },
        modelFor: async (env, key) => (key === 'ai.chat' ? { model: 'qwen-test' } : { model: m })
      } });
      await handleReadingVerify(ENV, 'u1', {
        dir: 'ja2zh', mode: 'qwen_gen_doubao_verify',
        blocks: [{ id: '1', source: BAD_BLOCK.source, reading: BAD_BLOCK.reading }]
      }, '*', {}, deps);
    }
    assert.ok(seeds.length >= 2);
    assert.ok(seeds[0].includes('m:ark:doubao-a'));
    assert.ok(seeds[seeds.length - 1].includes('m:ark:doubao-b'));
  } finally { f.restore(); }
});
