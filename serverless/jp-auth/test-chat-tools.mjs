// W118：助手小工具（读音 / 句型 / 书内检索 / 收藏 / 是否触发工具）。
// 运行：node --test test-chat-tools.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  needsTools, lookupReading, lookupReadingRaw, findPattern, searchBook, searchSaved,
  runChatTool, resetToolCaches, keywordsOf
} from './src/chat_tools.js';

test('needsTools：活用/读音/书内/句型/收藏类问题触发，闲聊不触发', () => {
  for (const q of ['助かる的活用是什么', '这个字怎么读', '書名里哪里出现过这句话', '帮我找一下这个句型', '我收过的那句', '动词变形表']) {
    assert.equal(needsTools(q), true, q);
  }
  for (const q of ['你好', '帮我总结一下这段话的语气', '换个说法怎么说更自然']) {
    assert.equal(needsTools(q), false, q);
  }
});

test('lookupReading：词典/人工表命中返回读音；未收录如实说没有；多词拆分', () => {
  const miru = lookupReadingRaw('見る', 'ja');
  assert.equal(miru.found, true);
  assert.deepEqual(miru.readings, ['みる']);

  const iku = lookupReadingRaw('行く', 'ja');
  assert.equal(iku.found, true);
  assert.deepEqual(iku.readings, ['いく', 'ゆく']);

  const zh = lookupReadingRaw('长大', 'zh');
  assert.equal(zh.found, true);
  assert.equal(zh.readings.length >= 1, true);

  const unknown = lookupReadingRaw('不存在词xyz', 'ja');
  assert.equal(unknown.found, false);
  assert.ok(unknown.message.includes('没有收录'));

  const multi = lookupReading({ text: '見る 行く', lang: 'ja' });
  assert.equal(multi.ok, true);
  assert.equal(multi.items.length, 2);
  assert.equal(multi.items[0].found, true);
  assert.equal(multi.items[1].found, true);
});

test('findPattern：按句型/含义查例句与出处', () => {
  const r = findPattern({ query: '〜は〜です' });
  assert.equal(r.ok, true);
  assert.ok(r.results.length >= 1);
  assert.equal(r.results[0].id, 'p001');
  assert.ok(r.results[0].pattern.includes('は'));
  assert.ok(r.results[0].examples.length >= 1);
  const lv = findPattern({ query: 'です', level: 'N5' });
  assert.equal(lv.ok, true);
  assert.equal(lv.results.every((x) => x.level === 'N5'), true);
  const none = findPattern({ query: 'zzzz-not-found' });
  assert.equal(none.results.length, 0);
  assert.ok(none.note.includes('没有找到'));
});

test('searchBook：按当前书检索并按匹配度返回段落 + 可回跳链接', async () => {
  resetToolCaches();
  const realFetch = globalThis.fetch;
  const manifest = { v: 1, lang: 'ja', books: [{ slug: 'rashomon', title: '羅生門', author: '芥川竜之介', page: 'books/rashomon.html', count: 3 }] };
  const book = {
    slug: 'rashomon', title: '羅生門', author: '芥川竜之介', lang: 'ja', page: 'books/rashomon.html',
    paragraphs: [
      { id: 'b0', chap: 1, text: 'ある日の暮方の事である。一人の下人が、羅生門の下で雨やみを待っていた。', tr: '那是某天傍晚的事。' },
      { id: 'b1', chap: 1, text: '広い門の下には、この男のほかに誰もいない。' },
      { id: 'b2', chap: 1, text: '雨やみを待っていた男は、どこへ行く当てもなかった。' }
    ]
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.includes('manifest-ja.json') ? manifest : (u.includes('/books/ja/rashomon.json') ? book : null);
    return { ok: !!body, json: async () => body || {} };
  };
  try {
    const out = await searchBook({ SITE_URL: 'https://example.test' }, { query: '羅生門の下で雨やみを待っていた' }, { context: { bookSlug: 'rashomon', lang: 'ja' } });
    assert.equal(out.ok, true);
    assert.ok(out.results.length >= 1);
    assert.equal(out.results[0].book, '羅生門');
    assert.equal(out.results[0].para, 'b0');
    assert.equal(out.results[0].url, 'books/rashomon.html?ab=b0&asent=0#b0');
    assert.ok(out.note.includes('链接'));

    const noHit = await searchBook({ SITE_URL: 'https://example.test' }, { query: '完全に存在しないキーワードxyz' }, { context: { bookSlug: 'rashomon' } });
    assert.equal(noHit.ok, true);
    assert.equal(noHit.results.length, 0);
    assert.ok(noHit.note.includes('没有找到'));

    const uploaded = await searchBook({ SITE_URL: 'https://example.test' }, { query: '雨やみ' }, { context: { bookSlug: 'cnp:abc123' } });
    assert.equal(uploaded.ok, true);
    assert.equal(uploaded.results.length, 0);
    assert.ok(uploaded.note.includes('上传的书'));
  } finally {
    globalThis.fetch = realFetch;
    resetToolCaches();
  }
});

test('searchBook：索引取不到时返回明确错误，不编造结果', async () => {
  resetToolCaches();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network'); };
  try {
    const out = await searchBook({ SITE_URL: 'https://example.test' }, { query: '雨やみ' }, { context: { bookSlug: 'rashomon' } });
    assert.equal(out.ok, false);
    assert.ok(out.error.includes('索引'));
  } finally {
    globalThis.fetch = realFetch;
    resetToolCaches();
  }
});

test('searchSaved：查用户收藏的句子（SQL 用参数绑定，失败不抛）', async () => {
  let argsSeen = null;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) { argsSeen = { sql, args }; return { all: async () => ({ results: [{ text: '助かる', orig: '迷子の子が助かった。', zh: '迷路的孩子得救了。', ruby: '', src_kind: 'book', src_name: '羅生門', author: '芥川竜之介', added: 1, tags: '' }] }) }; }
        };
      }
    }
  };
  const out = await searchSaved(env, 'u1', { query: '助かる' });
  assert.equal(out.ok, true);
  assert.equal(out.items.length, 1);
  assert.ok(out.items[0].text.includes('助かった'));
  assert.equal(argsSeen.args[0], 'u1');
  assert.ok(argsSeen.sql.includes('user_id = ?'));
  const empty = await searchSaved({}, 'u1', { query: '助かる' });
  assert.equal(empty.ok, true);
  assert.equal(empty.items.length, 0);
});

test('runChatTool：未知工具 / 报错参数返回 ok:false，不抛出', async () => {
  const unknown = await runChatTool({}, 'u1', 'nope', {}, {});
  assert.equal(unknown.ok, false);
  const bad = await runChatTool({}, 'u1', 'conjugate_ja', {}, {});
  assert.equal(bad.ok, false);
  const read = await runChatTool({}, 'u1', 'lookup_reading', { text: '食べる', lang: 'ja' }, {});
  assert.equal(read.ok, true);
  assert.equal(read.found, true);
  assert.deepEqual(read.readings, ['たべる']);
});

test('keywordsOf：中日期混排能切出整词与二元组', () => {
  const ks = keywordsOf('「助かる」在书里哪里出现');
  assert.ok(ks.includes('助かる'));
  assert.ok(ks.includes('哪里'));
  assert.ok(ks.length > 3);
});
