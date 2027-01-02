// W83：/chat 对话接口纯函数与流程本地测试。
// 运行：node --test test-chat.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_DAILY_DEFAULT, CHAT_PASS_DAILY_DEFAULT, CHAT_HISTORY_MAX, CHAT_HISTORY_CHARS, CHAT_MSG_CHARS, CHAT_QUESTION_MAX, CHAT_MAX_TOKENS,
  buildChatRequest, buildChatSystem, chatDailyBase, chatPassDaily, cleanChatContext, cleanChatHistory, handleChat, evalChat
} from './src/chat.js';
import { CHAT_PROMPT_VERSION, CHAT_SYS } from './src/prompts.js';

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

test('cleanChatHistory 成对裁剪：丢坏角色 / 孤立消息，超长单条首尾摘录（不整对丢弃）', () => {
  const raw = [
    { role: 'assistant', content: '开场白' },
    { role: 'system', content: 'x' },
    { role: 'user', content: '问一' }, { role: 'assistant', content: '答一' },
    { role: 'assistant', content: '多出来的答' },
    { role: 'user', content: '没答的问' },
    { role: 'user', content: '问二' }, { role: 'assistant', content: '答二' }
  ];
  const h = cleanChatHistory(raw);
  assert.deepEqual(h.list.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.deepEqual(h.list.map((m) => m.content), ['问一', '答一', '问二', '答二']);
  assert.equal(h.clipped, 0);

  const long = cleanChatHistory([
    { role: 'user', content: 'u'.repeat(CHAT_MSG_CHARS + 1) }, { role: 'assistant', content: '答一' },
    { role: 'user', content: '问二' }, { role: 'assistant', content: 'a'.repeat(CHAT_MSG_CHARS + 1) },
    { role: 'user', content: '问三' }, { role: 'assistant', content: '答三' }
  ]);
  assert.equal(long.list.length, 6, '长回答不再整对丢弃');
  assert.equal(long.clipped, 2);
  assert.ok(long.list[0].content.includes('中间省略'));
  assert.ok(long.list[3].content.includes('中间省略'));
  assert.equal(long.list[4].content, '问三');
  assert.equal(long.list[5].content, '答三');
  const one = cleanChatHistory([{ role: 'user', content: 'a'.repeat(5000) }, { role: 'assistant', content: 'b' }]);
  assert.equal(one.list.length, 2);
  assert.equal(one.clipped, 1);
  assert.ok(one.list[0].content.length <= CHAT_MSG_CHARS + 8);
  const edge = cleanChatHistory([{ role: 'user', content: 'x'.repeat(CHAT_MSG_CHARS) }, { role: 'assistant', content: 'y'.repeat(CHAT_MSG_CHARS) }]);
  assert.equal(edge.list.length, 2);
  assert.equal(edge.list[0].content.length, CHAT_MSG_CHARS);
  assert.equal(edge.clipped, 0);
});

test('cleanChatHistory 预算：最多 24 条（12 轮）/ 6000 字，保留最新成对消息且以 user 开头', () => {
  const pairs = Array.from({ length: 15 }, (_, i) => ([
    { role: 'user', content: '问' + i }, { role: 'assistant', content: '答' + i }
  ])).flat();
  const h = cleanChatHistory(pairs);
  assert.equal(CHAT_HISTORY_MAX, 24);
  assert.equal(h.list.length, CHAT_HISTORY_MAX);
  assert.equal(h.dropped, 3);
  assert.equal(h.list[0].role, 'user');
  assert.equal(h.list[0].content, '问3');
  assert.equal(h.list[h.list.length - 1].role, 'assistant');
  assert.equal(h.list[h.list.length - 1].content, '答14');

  const big = Array.from({ length: 4 }, (_, i) => ([
    { role: 'user', content: String(i).repeat(1400) }, { role: 'assistant', content: String(i).repeat(1400) }
  ])).flat();
  const kept = cleanChatHistory(big);
  assert.ok(kept.list.reduce((n, m) => n + m.content.length, 0) <= CHAT_HISTORY_CHARS);
  assert.equal(kept.list.length, 4);
  assert.equal(kept.list[0].content[0], '2');
  assert.equal(kept.list[kept.list.length - 1].content[0], '3');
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

test('buildChatSystem 没上下文只用 CHAT_SYS；有上下文拼【当前内容】', () => {
  assert.equal(buildChatSystem(cleanChatContext({})), CHAT_SYS);
  const sys = buildChatSystem(cleanChatContext({
    stage: 'typing', book: '走れメロス（太宰治）', progress: '第 3 / 262 句',
    sentence: '親譲りの無鉄砲で', before: '前句', after: '后句', typed: 'oyayuzuri', errors: '1 错'
  }));
  assert.ok(sys.startsWith(CHAT_SYS));
  assert.ok(sys.includes('书名：走れメロス（太宰治）'));
  assert.ok(sys.includes('练习进度：第 3 / 262 句'));
  assert.ok(sys.includes('当前句：親譲りの無鉄砲で'));
  assert.ok(sys.includes('前一句：前句'));
  assert.ok(sys.includes('后一句：后句'));
  assert.ok(sys.includes('用户打字输入：oyayuzuri'));
  assert.ok(!CHAT_SYS.includes('四栏'));
  assert.ok(!CHAT_SYS.includes('只回答语言学习'));
  const reader = buildChatSystem(cleanChatContext({ book: '坊っちゃん', sentence: '親譲りの無鉄砲で' }));
  assert.ok(!reader.includes('练习进度：'));
  assert.ok(reader.includes('当前句：親譲りの無鉄砲で'));
});

test('CHAT_SYS 带一致性规则，保留自由 Markdown 与简体中文口径，版本已升', () => {
  assert.equal(CHAT_PROMPT_VERSION, 8);
  for (const kw of ['先给结论', '上一条说错了', '以原句为准', '没把握', '引用原句', '不编造上下文之外', '简体中文', 'Markdown', '看不到更早的对话', '系统提供工具时']) {
    assert.ok(CHAT_SYS.includes(kw), '缺少：' + kw);
  }
  assert.ok(CHAT_SYS.includes('【已有讲解】'));
  assert.ok(!CHAT_SYS.includes('四栏'));
  assert.ok(!CHAT_SYS.includes('只回答语言学习'));
});

test('cleanChatContext 支持 listen / 选区 与译文；已撤的 para 归到当前句', () => {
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
  assert.equal(cleanChatContext({ stage: 'reader', scope: 'para', sentence: '第一句。第二句。' }).scope, 'sent');
  assert.equal(cleanChatContext({ stage: 'listen' }).scope, 'cue');
  assert.equal(cleanChatContext({ stage: 'reader', scope: 'bogus' }).scope, 'sent');
  assert.equal(cleanChatContext({ stage: 'typing' }).scope, '');
});

test('buildChatSystem 精听 / 选区 用各自的标签；para 按当前句处理', () => {
  const listen = buildChatSystem(cleanChatContext({
    stage: 'listen', book: '走れメロス', sentence: '女房も無い。', translation: '也没有妻子。',
    before: 'メロスには父も、母も無い。', after: '十六の、内気な妹と二人暮しだ。'
  }));
  assert.ok(listen.includes('当前字幕：女房も無い。'));
  assert.ok(listen.includes('字幕译文：也没有妻子。'));
  assert.ok(listen.includes('上一条字幕：メロスには父も、母も無い。'));
  assert.ok(listen.includes('下一条字幕：十六の、内気な妹と二人暮しだ。'));
  const sel = buildChatSystem(cleanChatContext({
    stage: 'reader', scope: 'sel', sentence: '全文。', selection: '野を越え山越え', translation: '译文',
    before: '前句', after: '后句'
  }));
  assert.ok(sel.includes('所在句：全文。'));
  assert.ok(sel.includes('选中文字：野を越え山越え'));
  assert.ok(sel.includes('译文：译文'));
  assert.ok(sel.includes('前一句：前句'));
  assert.ok(sel.includes('后一句：后句'));
  const para = buildChatSystem({ stage: 'reader', scope: 'para', sentence: '第一句。第二句。', translation: '整段译文', before: '前句', after: '后句' });
  assert.ok(para.includes('当前句：第一句。第二句。'));
  assert.ok(para.includes('译文：整段译文'));
  assert.ok(para.includes('前一句：前句'));
  assert.ok(para.includes('后一句：后句'));
  assert.ok(!para.includes('当前段落：'));
  assert.ok(!para.includes('段落译文：'));
  const withExp = buildChatSystem(cleanChatContext({
    stage: 'reader', book: '坊っちゃん', sentence: '親譲りの無鉄砲で', explanation: '【句意】…'
  }));
  assert.ok(withExp.includes('【已有讲解】\n【句意】…'));
});

function fakeDeps(over) {
  const calls = { reserve: 0, release: 0, settle: 0, chat: null };
  const deps = {
    json: (obj, status) => ({ obj: obj, status: status }),
    withCors: (res) => res,
    rateLimited: (msg, retryAfter, extra) => ({
      obj: Object.assign({ ok: false, error: msg }, extra || {}), status: 429, retryAfter: retryAfter
    }),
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
    aiChat: async (env, key, cfg, sys, question, maxTokens, history, opts) => {
      calls.chat = { key: key, sys: sys, question: question, maxTokens: maxTokens, history: history, opts: opts };
      return { ok: true, reply: '这是解释。', pt: 10, ct: 5, finishReason: 'stop' };
    },
    defaultModel: 'qwen3.8-flash',
    estIn: 1,
    estOut: 1
  };
  Object.assign(deps, over || {});
  return { deps: deps, calls: calls };
}

test('handleChat 正常流程：占位、带历史调用、结算、返回剩余次数与未截断标记', async () => {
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
  assert.equal(res.obj.truncated, false);
  assert.equal(res.obj.fellBack, false);
  assert.equal(calls.reserve, 1);
  assert.equal(calls.settle, 1);
  assert.equal(calls.release, 0);
  assert.equal(calls.chat.key, 'ai.chat');
  assert.equal(calls.chat.history.length, 2);
  assert.ok(calls.chat.sys.includes('当前句：親譲りの無鉄砲で'));
});

test('buildChatRequest 忽略旧 format / gen 字段，只留问题、历史与上下文', () => {
  const req = buildChatRequest({ question: '给几句例句', format: 'blocks', gen: 'doubao' });
  assert.equal(req.question, '给几句例句');
  assert.equal('format' in req, false);
  assert.equal('gen' in req, false);
});

test('handleChat 统一自由回答，max_tokens 固定为 CHAT_MAX_TOKENS(3000)，temperature 0.15', async () => {
  const { deps, calls } = fakeDeps();
  await handleChat({}, 'u1', { question: '给例句', format: 'blocks', gen: 'doubao' }, '*', {}, deps);
  assert.equal(calls.chat.maxTokens, CHAT_MAX_TOKENS);
  assert.equal(CHAT_MAX_TOKENS, 3000);
  assert.equal(calls.chat.key, 'ai.chat');
  assert.deepEqual(calls.chat.opts, { temperature: 0.15 });
});

test('handleChat 透出 truncated（finish_reason=length）与 fellBack', async () => {
  const cut = fakeDeps({
    aiChat: async (env, key, cfg, sys, question, maxTokens, history, opts) => {
      cut.calls.chat = { maxTokens: maxTokens, opts: opts };
      return { ok: true, reply: '被截断的回答', pt: 10, ct: 5, finishReason: 'length', fellBack: true };
    }
  });
  const res = await handleChat({}, 'u1', { question: '长问题' }, '*', {}, cut.deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.truncated, true);
  assert.equal(res.obj.fellBack, true);
  assert.equal(res.obj.remaining, 4);
  assert.deepEqual(cut.calls.chat.opts, { temperature: 0.15 });
  const pre = fakeDeps({ aiChat: async () => ({ ok: true, reply: 'x', pt: 1, ct: 1, truncated: true }) });
  assert.equal((await handleChat({}, 'u1', { question: '问' }, '*', {}, pre.deps)).obj.truncated, true);
});

test('handleChat 忽略手动 doubao 选择，始终走 ai.chat（Qwen）', async () => {
  const { deps, calls } = fakeDeps();
  const res = await handleChat({}, 'u1', { question: '给例句', gen: 'doubao' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.gen, 'qwen');
  assert.equal(res.obj.mode, 'auto');
  assert.equal(calls.chat.key, 'ai.chat');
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

test('handleChat 429 带机器可读 reason：个人额度 quota / IP ip / 当日预算 budget', async () => {
  const quota = await handleChat({}, 'u1', { question: '问' }, '*', {}, fakeDeps({ aiUsed: async () => 5 }).deps);
  assert.equal(quota.status, 429);
  assert.equal(quota.obj.reason, 'quota');
  assert.equal(quota.obj.error, '今天的提问次数用完了');
  assert.equal(quota.retryAfter, 3600);

  const rsv = await handleChat({}, 'u1', { question: '问' }, '*', {}, fakeDeps({
    aiReserve: async () => ({ ok: false, reason: 'limit' })
  }).deps);
  assert.equal(rsv.status, 429);
  assert.equal(rsv.obj.reason, 'quota');
  assert.equal(rsv.obj.error, '今天的提问次数用完了');
  assert.equal(rsv.retryAfter, 3600);

  const ip = await handleChat({}, 'u1', { question: '问' }, '*', {}, fakeDeps({
    aiIpKey: async () => 'ip-key',
    aiIpOn: () => true,
    aiUsed: async (env, key, day, kind) => (kind === 'chat_ip' ? 100 : 0)
  }).deps);
  assert.equal(ip.status, 429);
  assert.equal(ip.obj.reason, 'ip');
  assert.equal(ip.obj.error, '这个网络今天的提问次数用完了，明天再来');

  const budget = await handleChat({}, 'u1', { question: '问' }, '*', {}, fakeDeps({
    aiBudgetOpen: async () => false
  }).deps);
  assert.equal(budget.status, 429);
  assert.equal(budget.obj.reason, 'budget');
  assert.equal(budget.obj.error, '今天的 AI 额度已满，请明天再来');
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

test('P5：practice 上下文（stage / scores / errors / 读音 / 默写）清洗与系统提示词拼接', () => {
  const c = cleanChatContext({
    stage: 'practice', book: '练习', sentence: '今日はいい天気ですね。', reading: 'きょうはいいてんきですね。',
    translation: '今天天气真好。', typed: '下書き', errors: 'missing:は@1; extra:あ@3', scores: '听 80 / 写 90 / 合计 85',
    progress: '第 2 / 5 句', before: '前句', after: '后句', explanation: '【讲解】…',
    selection: 'x'.repeat(999), bogus: 'ignored'
  });
  assert.equal(c.stage, 'practice');
  assert.equal(c.scope, '');
  assert.equal(c.scores, '听 80 / 写 90 / 合计 85');
  assert.equal(c.typed, '下書き');
  assert.equal(c.bogus, undefined);
  const sys = buildChatSystem(c);
  assert.ok(sys.startsWith(CHAT_SYS));
  for (const kw of ['练习进度：第 2 / 5 句', '当前句：今日はいい天気ですね。', '读音：きょうはいいてんきですね。', '译文：今天天气真好。', '本次分数：听 80 / 写 90 / 合计 85', '我的默写：下書き', '错误项：missing:は@1; extra:あ@3']) {
    assert.ok(sys.includes(kw), '缺少：' + kw);
  }
  // 旧客户端 practice 以外的 stage 仍按旧规则归类
  assert.equal(cleanChatContext({ stage: 'nope' }).stage, 'reader');
  assert.equal(cleanChatContext({ stage: 'reader' }).scope, 'sent');
  // 练习 errors 上限 300，其他 120
  assert.equal(cleanChatContext({ stage: 'practice', errors: 'x'.repeat(400) }).errors.length, 300);
  assert.equal(cleanChatContext({ stage: 'typing', errors: 'x'.repeat(400) }).errors.length, 120);
});

/* ---------- W118 升级：整段上下文 / 历史压缩 / 工具 / 流式 / 审计 ---------- */

test('W118 cleanChatContext / buildChatSystem 带整段、前后段节选、书名 slug 与材料语言', () => {
  const c = cleanChatContext({
    stage: 'reader', scoped: 'x', book: '羅生門', bookSlug: 'rashomon', lang: 'ja',
    sentence: 'ある日の暮方の事である。', paragraph: 'ある日の暮方の事である。一人の下人が、羅生門の下で雨やみを待っていた。',
    nearby: '前一段。\n后一段。', translation: '某天傍晚。', before: '前句', after: '后句'
  });
  assert.equal(c.bookSlug, 'rashomon');
  assert.equal(c.lang, 'ja');
  assert.equal(c.paragraph.length > 10, true);
  assert.equal(c.nearby, '前一段。\n后一段。');
  const sys = buildChatSystem(c);
  assert.ok(sys.includes('材料语言：日语'));
  assert.ok(sys.includes('当前段（整段）：ある日の暮方の事である。'));
  assert.ok(sys.includes('上下文节选（前后段）：前一段。'));
  const zh = cleanChatContext({ stage: 'reader', lang: 'zh', paragraph: '整段中文' });
  assert.ok(buildChatSystem(zh).includes('材料语言：中文'));
  assert.equal(cleanChatContext({ lang: 'en' }).lang, '');
});

test('W118 历史超长回答被摘录保留：2269 字回答仍进历史，返回 history_clipped', async () => {
  const { deps, calls } = fakeDeps();
  const longA = '助かる是五段动词。'.repeat(220); // > 2269 字
  const res = await handleChat({}, 'u1', {
    question: '继续',
    history: [
      { role: 'user', content: '助かる的活用？' },
      { role: 'assistant', content: longA }
    ]
  }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.history_clipped, 1);
  assert.equal(res.obj.history_dropped, 0);
  assert.equal(calls.chat.history.length, 2);
  assert.equal(calls.chat.history[0].content, '助かる的活用？');
  assert.ok(calls.chat.history[1].content.includes('中间省略'));
  assert.ok(calls.chat.history[1].content.includes('助かる是五段动词'));
});

test('W118 工具流程：活用类问题走有界工具循环，合并两轮 token 只结算一次', async () => {
  let settled = null;
  const seen = { tool: null, rounds: [] };
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1', 'chat.stream': '1' }),
    flagOn: (v) => v === '1' || v === 'true',
    aiSettle: async (env, uid, day, kind, opt) => { settled = opt; },
    runTool: async (name, args) => { seen.tool = { name: name, args: args }; return { ok: true, classZh: '五段动词（一类动词）', forms: [{ key: 'masu', label: 'ます形（礼貌）', form: '助かります' }] }; },
    aiChatMsgs: async (env, key, cfg, msgs, maxTokens, opts) => {
      seen.rounds.push(msgs.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? (m.role === 'tool' ? m.content : m.content.slice(0, 60)) : m.content, tool_calls: m.tool_calls || null, tool_call_id: m.tool_call_id || '' })));
      if (msgs[msgs.length - 1].role !== 'tool') {
        return { ok: true, reply: '', toolCalls: [{ id: 'call_1', name: 'conjugate_ja', args: '{"verb":"助かる"}' }], model: 'qwen3.8-flash', pt: 100, ct: 20, finishReason: 'tool_calls' };
      }
      return { ok: true, reply: '助かる是五段动词（一类），ます形是助かります。', model: 'qwen3.8-flash', pt: 200, ct: 50, finishReason: 'stop' };
    }
  });
  const res = await handleChat({}, 'u1', { question: '助かる的活用是什么？' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.ok(res.obj.reply.includes('五段动词'));
  assert.deepEqual(res.obj.tools, ['conjugate_ja']);
  assert.equal(seen.tool.name, 'conjugate_ja');
  assert.deepEqual(seen.tool.args, { verb: '助かる' });
  assert.equal(seen.rounds.length, 2);
  const second = seen.rounds[1];
  assert.equal(second[second.length - 1].role, 'tool');
  assert.equal(second[second.length - 1].tool_call_id, 'call_1');
  assert.ok(second[second.length - 1].content.includes('助かります'));
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 0);
  assert.deepEqual(settled, { pt: 300, ct: 70, cost: 123 });
});

test('W118 非工具问题仍走原来的单次 aiChat；工具开关关闭时也不走工具', async () => {
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1', 'chat.stream': '1' }),
    flagOn: (v) => v === '1',
    runTool: async () => { throw new Error('不应调用'); },
    aiChatMsgs: async () => { throw new Error('不应调用 aiChatMsgs'); }
  });
  const res = await handleChat({}, 'u1', { question: '帮我总结一下这段话的语气' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(calls.chat.key, 'ai.chat');
  assert.equal(res.obj.reply, '这是解释。');

  const off = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '0', 'chat.stream': '1' }),
    flagOn: (v) => v === '1',
    runTool: async () => { throw new Error('不应调用'); },
    aiChatMsgs: async () => { throw new Error('不应调用'); }
  });
  const res2 = await handleChat({}, 'u1', { question: '助かる的活用是什么？' }, '*', {}, off.deps);
  assert.equal(res2.status, 200);
  assert.equal(off.calls.chat.key, 'ai.chat');
});

test('W118 流式：aiChatStream 分片 → SSE meta/delta/done，结算并在审计里记回复', async () => {
  let settled = null, logged = null;
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1', 'chat.stream': '1' }),
    flagOn: (v) => v === '1',
    aiSettle: async (env, uid, day, kind, opt) => { settled = opt; },
    logChat: async (rec) => { logged = rec; },
    aiChatStream: async (env, key, cfg, sys, user, maxTokens, history, opts, onDelta) => {
      onDelta('你好');
      onDelta('！');
      return { ok: true, reply: '你好！', model: 'qwen3.8-flash', pt: 100, ct: 20, finishReason: 'stop' };
    }
  });
  const res = await handleChat({}, 'u1', { question: '打个招呼', stream: true }, '*', {}, deps);
  assert.ok(res && typeof res.text === 'function');
  const text = await res.text();
  assert.ok(text.includes('event: meta'));
  assert.ok(text.includes('event: delta'));
  assert.ok(text.includes('event: done'));
  assert.ok(text.includes('你好'));
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 0);
  assert.deepEqual(settled, { pt: 100, ct: 20, cost: 123 });
  assert.ok(logged);
  assert.equal(logged.reply, '你好！');
  assert.ok(logged.request_id.startsWith('cr_'));
  assert.equal(logged.question, '打个招呼');
});

test('W118 流式失败：退回占位并发送 error 事件（不结算）', async () => {
  let logged = null;
  const { deps, calls } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1', 'chat.stream': '1' }),
    flagOn: (v) => v === '1',
    logChat: async (rec) => { logged = rec; },
    aiChatStream: async () => ({ ok: false, status: 502, error: 'AI 服务暂时不可用' })
  });
  const res = await handleChat({}, 'u1', { question: '问一下', stream: true }, '*', {}, deps);
  const text = await res.text();
  assert.ok(text.includes('event: error'));
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 1);
  assert.equal(calls.settle, 0);
  assert.ok(logged);
  assert.equal(logged.error_code, 'gen_failed');
});

test('W118 审计：配额不足时记录 error_code=quota 与 request_id', async () => {
  let logged = null;
  const { deps } = fakeDeps({
    aiUsed: async () => 5,
    logChat: async (rec) => { logged = rec; }
  });
  const res = await handleChat({}, 'u1', { question: '再问一句' }, '*', {}, deps);
  assert.equal(res.status, 429);
  assert.ok(res.obj.request_id && res.obj.request_id.startsWith('cr_'));
  assert.ok(logged);
  assert.equal(logged.error_code, 'quota');
  assert.equal(logged.question, '再问一句');
  assert.equal(logged.request_id, res.obj.request_id);
});

test('W118 工具问题 + stream:true：走工具循环后以 SSE 返回完整回答', async () => {
  const { deps } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1', 'chat.stream': '1' }),
    flagOn: (v) => v === '1',
    runTool: async () => ({ ok: true, classZh: '五段动词（一类动词）' }),
    aiChatMsgs: async (env, key, cfg, msgs) => {
      if (msgs[msgs.length - 1].role !== 'tool') return { ok: true, reply: '', toolCalls: [{ id: 'c1', name: 'conjugate_ja', args: '{"verb":"助かる"}' }], model: 'qwen3.8-flash', pt: 10, ct: 5, finishReason: 'tool_calls' };
      return { ok: true, reply: '助かる是五段动词。', model: 'qwen3.8-flash', pt: 20, ct: 10, finishReason: 'stop' };
    }
  });
  const res = await handleChat({}, 'u1', { question: '助かる的活用是什么？', stream: true }, '*', {}, deps);
  const text = await res.text();
  assert.ok(text.includes('event: delta'));
  assert.ok(text.includes('助かる是五段动词。'));
  assert.ok(text.includes('"tools":["conjugate_ja"]'));
});

test('W118 evalChat：与线上同一提示/模型，不占用户额度；工具问题可走工具循环', async () => {
  const { deps } = fakeDeps();
  const req = buildChatRequest({ question: '你好', context: { book: '坊っちゃん', sentence: '親譲りの無鉄砲で' } });
  const out = await evalChat({}, req, deps);
  assert.equal(out.ok, true);
  assert.equal(out.reply, '这是解释。');
  assert.deepEqual(out.tools, []);

  let called = 0;
  const { deps: tdeps } = fakeDeps({
    loadFlags: async () => ({ 'chat.tools': '1' }),
    flagOn: (v) => v === '1',
    runTool: async (name, args) => { called++; return { ok: true, classZh: '五段动词（一类动词）' }; },
    aiChatMsgs: async (env, key, cfg, msgs) => {
      if (msgs[msgs.length - 1].role !== 'tool') return { ok: true, reply: '', toolCalls: [{ id: 'c1', name: 'conjugate_ja', args: '{"verb":"助かる"}' }], model: 'qwen3.8-flash', pt: 10, ct: 5, finishReason: 'tool_calls' };
      return { ok: true, reply: '助かる是五段动词。', model: 'qwen3.8-flash', pt: 20, ct: 10, finishReason: 'stop' };
    }
  });
  const req2 = buildChatRequest({ question: '助かる的活用是什么？' });
  const out2 = await evalChat({}, req2, tdeps);
  assert.equal(out2.ok, true);
  assert.equal(called, 1);
  assert.deepEqual(out2.tools, ['conjugate_ja']);
  assert.equal(out2.pt, 30);
});

test('W118 跨厂商兜底字段：fellBack + gen=doubao + fallback_vendor + 审计记录主/备模型与豆包成本', async () => {
  let settled = null, logged = null;
  const { deps } = fakeDeps({
    aiSettle: async (env, uid, day, kind, opt) => { settled = opt; },
    logChat: async (rec) => { logged = rec; },
    aiChat: async () => ({
      ok: true, reply: '豆包回答', fellBack: true, vendor: 'doubao',
      primaryModel: 'qwen3.8-flash', model: 'doubao-seed-2-2-turbo-261215',
      pt: 10, ct: 5, costMicro: 105, finishReason: 'stop'
    })
  });
  const res = await handleChat({}, 'u1', { question: '你好' }, '*', {}, deps);
  assert.equal(res.status, 200);
  assert.equal(res.obj.reply, '豆包回答');
  assert.equal(res.obj.fellBack, true);
  assert.equal(res.obj.gen, 'doubao');
  assert.equal(res.obj.fallback_vendor, 'doubao');
  assert.deepEqual(settled, { pt: 10, ct: 5, cost: 105 });
  assert.equal(logged.model, 'qwen3.8-flash');
  assert.equal(logged.fallback_model, 'doubao-seed-2-2-turbo-261215');
  assert.equal(logged.fell_back, 1);
  assert.equal(logged.cost_micro, 105);
});
