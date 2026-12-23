// W83：/chat 对话接口纯函数与流程本地测试。
// 运行：node --test test-chat.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_DAILY_DEFAULT, CHAT_PASS_DAILY_DEFAULT, CHAT_HISTORY_MAX, CHAT_QUESTION_MAX,
  buildChatRequest, buildChatSystem, chatDailyBase, chatPassDaily, cleanChatContext, cleanChatHistory, handleChat
} from './src/chat.js';
import { CHAT_SYS, CHAT_TEXT_ONLY_RULE } from './src/prompts.js';

test('chatDailyBase 读 CHAT_DAILY，非法值回落 5；chatPassDaily 读 CHAT_PASS_DAILY，回落 100', () => {
  assert.equal(CHAT_DAILY_DEFAULT, 5);
  assert.equal(chatDailyBase({}), CHAT_DAILY_DEFAULT);
  assert.equal(chatDailyBase({ CHAT_DAILY: '35' }), 35);
  assert.equal(chatDailyBase({ CHAT_DAILY: 'abc' }), CHAT_DAILY_DEFAULT);
  assert.equal(CHAT_PASS_DAILY_DEFAULT, 100);
  assert.equal(chatPassDaily({}), CHAT_PASS_DAILY_DEFAULT);
  assert.equal(chatPassDaily({ CHAT_PASS_DAILY: '150' }), 150);
  assert.equal(chatPassDaily({ CHAT_PASS_DAILY: 'abc' }), CHAT_PASS_DAILY_DEFAULT);
});

test('buildChatRequest 校验问题', () => {
  assert.equal(buildChatRequest({}).error, '请先输入问题');
  assert.equal(buildChatRequest({ question: '   ' }).error, '请先输入问题');
  assert.equal(buildChatRequest({ question: 'あ'.repeat(CHAT_QUESTION_MAX + 1) }).error, '问题太长了，请分两次问');
  const ok = buildChatRequest({ question: ' 这句什么意思？ ' });
  assert.equal(ok.question, '这句什么意思？');
  assert.deepEqual(ok.history, []);
});

test('cleanChatHistory 过滤角色、单条截断、最多 12 条、超长丢最旧', () => {
  const list = [{ role: 'system', content: 'x' }, ...Array.from({ length: 15 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: 'm' + i
  }))];
  const h = cleanChatHistory(list);
  assert.equal(h.length, CHAT_HISTORY_MAX);
  assert.equal(h[0].content, 'm3');
  assert.equal(cleanChatHistory([{ role: 'user', content: 'a'.repeat(5000) }])[0].content.length, 1500);
  const big = Array.from({ length: 8 }, () => ({ role: 'user', content: 'b'.repeat(1400) }));
  assert.ok(cleanChatHistory(big).reduce((n, m) => n + m.content.length, 0) <= 6000);
});

test('cleanChatContext 只收白名单字段并按上限截断', () => {
  const c = cleanChatContext({
    stage: 'typing', book: '坊っちゃん', sentence: 'あ'.repeat(2000), before: 'b'.repeat(300),
    after: 'c', explanation: 'e'.repeat(2000), progress: '第 3 / 262 句'.repeat(20),
    typed: 't'.repeat(600), errors: '2 错', evil: 'x'
  });
  assert.equal(c.stage, 'typing');
  assert.equal(c.sentence.length, 1200);
  assert.equal(c.before.length, 200);
  assert.equal(c.explanation.length, 1400);
  assert.equal(c.progress.length, 60);
  assert.equal(c.typed.length, 400);
  assert.equal(c.after, 'c');
  assert.equal('evil' in c, false);
  assert.equal(cleanChatContext({ stage: 'other' }).stage, 'reader');
});

test('buildChatSystem 没上下文只用 CHAT_SYS（blocks）/ 文本模式附加短答规则', () => {
  assert.equal(buildChatSystem(cleanChatContext({}), 'blocks'), CHAT_SYS);
  assert.equal(buildChatSystem(cleanChatContext({})), CHAT_SYS + CHAT_TEXT_ONLY_RULE);
  const sys = buildChatSystem(cleanChatContext({
    stage: 'typing', book: '走れメロス（太宰治）', progress: '第 3 / 262 句',
    sentence: '親譲りの無鉄砲で', before: '前句', after: '后句', typed: 'oyayuzuri', errors: '1 错'
  }), 'blocks');
  assert.ok(sys.startsWith(CHAT_SYS));
  assert.ok(sys.includes('书名：走れメロス（太宰治）'));
  assert.ok(sys.includes('练习进度：第 3 / 262 句'));
  assert.ok(sys.includes('当前句：親譲りの無鉄砲で'));
  assert.ok(sys.includes('前一句：前句'));
  assert.ok(sys.includes('后一句：后句'));
  assert.ok(sys.includes('用户打字输入：oyayuzuri'));
  const reader = buildChatSystem(cleanChatContext({ book: '坊っちゃん', sentence: '親譲りの無鉄砲で' }));
  assert.ok(!reader.includes('练习进度：'));
  assert.ok(reader.includes(CHAT_TEXT_ONLY_RULE));
});

test('cleanChatContext 支持 listen / 选区 / 整段 与译文', () => {
  const listen = cleanChatContext({
    stage: 'listen', scope: 'cue', book: '走れメロス', sentence: '女房も無い。',
    translation: '也没有妻子。', before: 'メロスには父も、母も無い。', after: '十六の、内気な妹と二人暮しだ。',
    explanation: '【句意】…'
  });
  assert.equal(listen.stage, 'listen');
  assert.equal(listen.scope, 'cue');
  assert.equal(listen.translation, '也没有妻子。');
  const sel = cleanChatContext({
    stage: 'reader', scope: 'sel', sentence: 'きょう未明メロスは村を出発し、野を越え山越え、十里はなれた此のシラクスの市にやって来た。',
    selection: '野を越え山越え', translation: '今天天还没亮……', before: '', after: 'メロスには父も、母も無い。'
  });
  assert.equal(sel.scope, 'sel');
  assert.equal(sel.selection, '野を越え山越え');
  const para = cleanChatContext({ stage: 'reader', scope: 'para', sentence: '第一句。第二句。', translation: '译文' });
  assert.equal(para.scope, 'para');
  assert.equal(cleanChatContext({ stage: 'listen' }).scope, 'cue');
  assert.equal(cleanChatContext({ stage: 'reader', scope: 'bogus' }).scope, 'sent');
  assert.equal(cleanChatContext({ stage: 'typing' }).scope, '');
});

test('buildChatSystem 精听 / 选区 / 整段 用各自的标签', () => {
  const listen = buildChatSystem(cleanChatContext({
    stage: 'listen', book: '走れメロス', sentence: '女房も無い。', translation: '也没有妻子。',
    before: 'メロスには父も、母も無い。', after: '十六の、内気な妹と二人暮しだ。'
  }));
  assert.ok(listen.includes('当前字幕：女房も無い。'));
  assert.ok(listen.includes('字幕译文：也没有妻子。'));
  assert.ok(listen.includes('上一条字幕：メロスには父も、母も無い。'));
  assert.ok(listen.includes('下一条字幕：十六の、内気な妹と二人暮しだ。'));
  const sel = buildChatSystem(cleanChatContext({
    stage: 'reader', scope: 'sel', sentence: '全文。', selection: '野を越え山越え', translation: '译文'
  }));
  assert.ok(sel.includes('所在句：全文。'));
  assert.ok(sel.includes('选中文字：野を越え山越え'));
  const para = buildChatSystem(cleanChatContext({
    stage: 'reader', scope: 'para', sentence: '第一句。第二句。', translation: '整段译文'
  }));
  assert.ok(para.includes('当前段落：第一句。第二句。'));
  assert.ok(para.includes('段落译文：整段译文'));
});

function fakeDeps(over) {
  const calls = { reserve: 0, release: 0, settle: 0, chat: null };
  const deps = {
    json: (obj, status) => ({ obj: obj, status: status }),
    withCors: (res) => res,
    rateLimited: (msg) => ({ obj: { ok: false, error: msg }, status: 429 }),
    aiClientIp: () => '9.9.9.9',
    loadUser: async () => ({ id: 'u1' }),
    aiTierOf: () => 'registered',
    dayInShanghai: () => '2026-12-20',
    aiLimit: (env, kind, tier) => (tier === 'paid' ? 100 : 5),
    aiUsed: async () => 0,
    aiIpKey: async () => '',
    aiIpOn: () => false,
    ipDaily: 100,
    aiBudgetOpen: async () => true,
    aiReserve: async () => { calls.reserve++; return { ok: true }; },
    aiRelease: async () => { calls.release++; },
    aiSettle: async () => { calls.settle++; },
    aiBump: async () => { },
    aiAfterSpend: async () => { },
    aiCostMicro: () => 123,
    modelFor: async () => ({ model: 'qwen3.8-flash' }),
    aiChat: async (env, key, cfg, sys, question, maxTokens, history) => {
      calls.chat = { key: key, sys: sys, question: question, maxTokens: maxTokens, history: history };
      return { ok: true, reply: '这是解释。', pt: 10, ct: 5 };
    },
    defaultModel: 'qwen3.8-flash',
    estIn: 1,
    estOut: 1
  };
  Object.assign(deps, over || {});
  return { deps: deps, calls: calls };
}

test('handleChat 正常流程：占位、带历史调用、结算、返回剩余次数', async () => {
  const { deps, calls } = fakeDeps();
  const res = await handleChat({}, 'u1', {
    question: '再给个例句',
    history: [{ role: 'user', content: '前问' }, { role: 'assistant', content: '前答' }],
    context: { book: '坊っちゃん', sentence: '親譲りの無鉄砲で' }
  }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.ok, true);
  assert.equal(res.obj.reply, '这是解释。');
  assert.equal(res.obj.remaining, 4);
  assert.equal(calls.reserve, 1);
  assert.equal(calls.settle, 1);
  assert.equal(calls.release, 0);
  assert.equal(calls.chat.key, 'ai.chat');
  assert.equal(calls.chat.history.length, 2);
  assert.ok(calls.chat.sys.includes('当前句：親譲りの無鉄砲で'));
});

test('buildChatRequest 透传 format / gen 白名单', () => {
  const blocks = buildChatRequest({ question: '给几句表白的话', format: 'blocks', gen: 'doubao' });
  assert.equal(blocks.format, 'blocks');
  assert.equal(blocks.gen, 'doubao');
  const plain = buildChatRequest({ question: '问', format: 'evil', gen: 'gpt' });
  assert.equal(plain.format, 'text');
  assert.equal(plain.gen, '');
  const auto = buildChatRequest({ question: '问' });
  assert.equal(auto.gen, '');
});

test('handleChat blocks 用 1400 token；text 用 700', async () => {
  const { deps, calls } = fakeDeps();
  await handleChat({}, 'u1', { question: '给例句', format: 'blocks' }, '*', {}, deps);
  assert.equal(calls.chat.maxTokens, 1400);
  await handleChat({}, 'u1', { question: '问' }, '*', {}, deps);
  assert.equal(calls.chat.maxTokens, 700);
});

test('handleChat 手动 gen=doubao 无 ARK key 返回 502，不静默回退', async () => {
  const { deps, calls } = fakeDeps();
  const res = await handleChat({}, 'u1', { question: '给例句', format: 'blocks', gen: 'doubao' }, '*', {}, deps);
  assert.equal(res.status, 502);
  assert.equal(res.obj.code, 'gen_unavailable');
  assert.equal(res.obj.gen, 'doubao');
  assert.equal(res.obj.mode, 'manual');
  assert.equal(calls.release, 1);
});

test('handleChat 自动 + reading.gen=doubao 无 key 时回退 Qwen 并标 fellBack', async () => {
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'reading.block_format': '1', 'reading.gen': 'doubao' }),
    flagOn: (v) => v === '1' || v === 'true'
  });
  const res = await handleChat({}, 'u1', { question: '给例句', format: 'blocks' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.gen, 'qwen');
  assert.equal(res.obj.requestedGen, '');
  assert.equal(res.obj.mode, 'auto');
  assert.equal(res.obj.fellBack, true);
  assert.equal(res.obj.format, 'blocks');
  assert.equal(calls.chat.maxTokens, 1400);
});

test('handleChat reading.block_format=0 时 blocks 退回 text', async () => {
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'reading.block_format': '0', 'reading.gen': '' }),
    flagOn: (v) => v === '1' || v === 'true'
  });
  const res = await handleChat({}, 'u1', { question: '给例句', format: 'blocks' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.format, 'text');
  assert.equal(calls.chat.maxTokens, 700);
});

test('handleChat 通票按 100 次/日算剩余', async () => {
  const { deps } = fakeDeps({ aiTierOf: () => 'paid' });
  const res = await handleChat({}, 'u1', { question: '问' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.remaining, 99);
});

test('handleChat 问题为空 400，不占额度', async () => {
  const { deps, calls } = fakeDeps();
  const res = await handleChat({}, 'u1', { question: '' }, '*', {}, deps);
  assert.equal(res.status, 400);
  assert.equal(calls.reserve, 0);
});

test('handleChat 次数用完 429', async () => {
  const { deps } = fakeDeps({ aiUsed: async () => 5 });
  const res = await handleChat({}, 'u1', { question: '问' }, '*', {}, deps);
  assert.equal(res.status, 429);
});

test('handleChat 模型失败释放占位', async () => {
  const { deps, calls } = fakeDeps({ aiChat: async () => ({ ok: false, status: 502, error: 'AI 服务暂时不可用' }) });
  const res = await handleChat({}, 'u1', { question: '问' }, '*', {}, deps);
  assert.equal(res.status, 502);
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 1);
  assert.equal(calls.settle, 0);
});

test('handleChat 占位失败（db）返回 503', async () => {
  const { deps } = fakeDeps({ aiReserve: async () => ({ ok: false, reason: 'db' }) });
  const res = await handleChat({}, 'u1', { question: '问' }, '*', {}, deps);
  assert.equal(res.status, 503);
});
