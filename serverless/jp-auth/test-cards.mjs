import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { listCards, saveCards, CARD_MAX } from './src/cards.js';

const DDL = `CREATE TABLE user_cards (
  user_id TEXT NOT NULL, id TEXT NOT NULL, text TEXT NOT NULL,
  orig TEXT NOT NULL DEFAULT '', zh TEXT NOT NULL DEFAULT '', ruby TEXT NOT NULL DEFAULT '',
  src_kind TEXT NOT NULL DEFAULT '', src_id TEXT NOT NULL DEFAULT '', src_name TEXT NOT NULL DEFAULT '',
  audio TEXT NOT NULL DEFAULT '', at_ms INTEGER NOT NULL DEFAULT 0, end_ms INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  author TEXT NOT NULL DEFAULT '', genre TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT '',
  pinyin TEXT NOT NULL DEFAULT '', explain TEXT NOT NULL DEFAULT '', reading_meta TEXT NOT NULL DEFAULT '',
  sentence_key TEXT NOT NULL DEFAULT '', audio_key TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]', next_due INTEGER NOT NULL DEFAULT 0, mastery INTEGER NOT NULL DEFAULT 0,
  origin_agent TEXT NOT NULL DEFAULT '', item_type TEXT NOT NULL DEFAULT 'sentence',
  PRIMARY KEY (user_id, id))`;

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(DDL);
  const env = {
    raw: db,
    DB: {
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            const run = () => st.run(...args);
            return {
              first: async () => { const r = st.get(...args); return r ? Object.assign({}, r) : null; },
              all: async () => ({ results: st.all(...args).map((r) => Object.assign({}, r)) }),
              run: async () => { run(); return { success: true }; }
            };
          }
        };
      }
    }
  };
  return env;
}

function card(over) {
  return Object.assign({
    id: 'c1', text: '君を想うと、夜も眠れぬ。', zh: '一想到你，夜里就睡不着。',
    src: { kind: 'assistant', id: 'assistant', name: '双语助手' },
    added: 1766400000000, updated: 1766400000000
  }, over || {});
}

function getUrl(qs) { return new URL('https://x.test/cards?' + (qs || '')); }

test('save + list: 新字段与 readingMeta 往返', async () => {
  const env = makeEnv();
  const meta = { status: 'verified', kana: 'きみをおもうと、よるもねむれぬ。', sources: ['dict', 'doubao'] };
  const out = await saveCards(env, 'u1', { items: [card({
    ruby: 'きみをおもうと、よるもねむれぬ。', author: '夏目漱石', genre: '例句', lang: 'ja',
    explain: '夜も眠れぬ是古典表达。', readingMeta: meta
  })] });
  assert.equal(out.ok, true);
  assert.equal(out.n, 1);
  const list = await listCards(env, 'u1', getUrl(''));
  assert.equal(list.total, 1);
  const it = list.items[0];
  assert.equal(it.author, '夏目漱石');
  assert.equal(it.genre, '例句');
  assert.equal(it.lang, 'ja');
  assert.equal(it.pinyin, '');
  assert.equal(it.explain, '夜も眠れぬ是古典表达。');
  assert.deepEqual(it.readingMeta, meta);
  assert.deepEqual(it.src, { kind: 'assistant', id: 'assistant', name: '双语助手' });
});

test('save: key 缺失保留旧值，key 存在（含空串）覆盖；旧数据不回写', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [card({ author: '芥川龍之介', genre: '小说', lang: 'ja' })] });
  // 旧客户端只带文本，不带新字段 key：保留
  await saveCards(env, 'u1', { items: [card({ zh: '改译文', updated: 1766400001000 })] });
  let it = (await listCards(env, 'u1', getUrl(''))).items[0];
  assert.equal(it.zh, '改译文');
  assert.equal(it.author, '芥川龍之介');
  assert.equal(it.genre, '小说');
  // 显式清空
  await saveCards(env, 'u1', { items: [card({ zh: '改译文', author: '', genre: '', updated: 1766400002000 })] });
  it = (await listCards(env, 'u1', getUrl(''))).items[0];
  assert.equal(it.author, '');
  assert.equal(it.genre, '');
  // updated_at 更小：不覆盖（LWW）
  await saveCards(env, 'u1', { items: [card({ zh: '过期', author: 'X', updated: 1766399999000 })] });
  it = (await listCards(env, 'u1', getUrl(''))).items[0];
  assert.equal(it.zh, '改译文');
  assert.equal(it.author, '');
});

test('save: 非法 lang 置空，控制字符清理，过长裁剪', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [card({ lang: 'en', genre: '  小说\u0007  ', author: 'あ'.repeat(100) })] });
  const it = (await listCards(env, 'u1', getUrl(''))).items[0];
  assert.equal(it.lang, '');
  assert.equal(it.genre, '小说');
  assert.equal(it.author.length, 60);
});

test('list: 关键词与维度筛选（AND 叠加）+ total', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [
    card({ id: 'a', text: '走れメロス', zh: '奔跑吧梅洛斯', author: '太宰治', genre: '小说', src: { kind: 'topic', id: 't1', name: '主题一' }, added: 1000 }),
    card({ id: 'b', text: '吾輩は猫である', zh: '我是猫', author: '夏目漱石', genre: '小说', src: { kind: 'pool', id: 'p1', name: '资料一' }, added: 2000 }),
    card({ id: 'c', text: '银行在那边', zh: '', author: '', genre: '例句', lang: 'zh', src: { kind: 'assistant', id: 'assistant', name: '双语助手' }, added: 3000 })
  ] });
  let r = await listCards(env, 'u1', getUrl('author=夏目漱石'));
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, 'b');
  r = await listCards(env, 'u1', getUrl('genre=小说&kind=topic,listen'));
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, 'a');
  r = await listCards(env, 'u1', getUrl('q=梅洛斯'));
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, 'a');
  r = await listCards(env, 'u1', getUrl('q=夏目'));
  assert.equal(r.items[0].id, 'b');
  r = await listCards(env, 'u1', getUrl('src_id=assistant&kind=assistant'));
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, 'c');
  r = await listCards(env, 'u1', getUrl('from=1500&to=2500'));
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, 'b');
  // 别的用户隔离
  r = await listCards(env, 'u2', getUrl(''));
  assert.equal(r.total, 0);
});

test('facets: 互斥分面（排除自身维度），未标为空串桶，月份按 +8h', async () => {
  const env = makeEnv();
  const t0 = Date.UTC(2026, 11, 20, 18, 0, 0); // 上海 12-21 02:00
  await saveCards(env, 'u1', { items: [
    card({ id: 'a', text: 'A', author: '太宰治', genre: '小说', src: { kind: 'topic', id: 't1', name: '主题一' }, added: t0 }),
    card({ id: 'b', text: 'B', author: '夏目漱石', genre: '小说', src: { kind: 'pool', id: 'p1', name: '资料一' }, added: t0 + 1000 }),
    card({ id: 'c', text: 'C', author: '', genre: '', src: { kind: 'assistant', id: 'assistant', name: '双语助手' }, added: t0 + 2000 })
  ] });
  const r = await listCards(env, 'u1', getUrl('facets=1&genre=小说'));
  const f = r.facets;
  assert.deepEqual(f.authors.slice().sort((a, b) => a.key.localeCompare(b.key)),
    [{ key: '夏目漱石', n: 1 }, { key: '太宰治', n: 1 }].sort((a, b) => a.key.localeCompare(b.key)));
  // genre 维度排除自身筛选：两个 genre 桶都在
  assert.deepEqual(f.genres, [{ key: '小说', n: 2 }, { key: '', n: 1 }]);
  assert.deepEqual(f.sources.map((s) => s.key).sort(), ['pool:p1', 'topic:t1']);
  assert.equal(f.sources.find((s) => s.key === 'topic:t1').name, '主题一');
  assert.equal(f.sources.find((s) => s.key === 'pool:p1').kind, 'pool');
  assert.deepEqual(f.months, [{ key: '2026-12', n: 2 }]);
  // author 维度排除自身：genre=小说 + author=太宰治 时，authors 只受 genre 影响
  const r2 = await listCards(env, 'u1', getUrl('facets=1&genre=小说&author=太宰治'));
  assert.equal(r2.total, 1);
  assert.equal(r2.facets.authors.length, 2);
  assert.equal(r2.facets.authors.find((a) => a.key === '夏目漱石').n, 1);
  // genre 维度只受 author 筛选影响：只剩太宰治的一条
  assert.deepEqual(r2.facets.genres, [{ key: '小说', n: 1 }]);
  // 不带 facets 参数没有 facets 字段
  assert.equal('facets' in (await listCards(env, 'u1', getUrl(''))), false);
});

test('assistant 去重：同文本已有卡片 → aliases，不写入、不占上限；墓碑不参与', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [card({ id: 't1', text: '付き合ってください。', src: { kind: 'topic', id: 't1', name: '主题一' } })] });
  const out = await saveCards(env, 'u1', { items: [card({ id: 'a1', text: '付き合ってください。' })] });
  assert.equal(out.ok, true);
  assert.equal(out.n, 0);
  assert.deepEqual(out.aliases, { a1: 't1' });
  assert.equal((await listCards(env, 'u1', getUrl(''))).total, 1);
  // 另一个用户的卡不参与去重
  const out2 = await saveCards(env, 'u2', { items: [card({ id: 'a1', text: '付き合ってください。' })] });
  assert.equal(out2.n, 1);
  assert.equal(out2.aliases, undefined);
  // 已有助手卡是墓碑：新助手卡正常写入
  await saveCards(env, 'u1', { items: [card({ id: 'a2', text: '吾輩は猫である。', deleted: 1 })] });
  const out3 = await saveCards(env, 'u1', { items: [card({ id: 'a3', text: '吾輩は猫である。' })] });
  assert.equal(out3.n, 1);
  assert.equal(out3.aliases, undefined);
});

test('assistant 去重：更新自己已存的助手卡不被别名吞掉', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [card({ id: 'a2', text: '吾輩は猫である。', author: '' })] });
  await saveCards(env, 'u1', { items: [card({ id: 't2', text: '吾輩は猫である。', src: { kind: 'topic', id: 't2', name: '主题二' }, added: 1766400005000 })] });
  const out = await saveCards(env, 'u1', { items: [card({ id: 'a2', text: '吾輩は猫である。', author: '夏目漱石', updated: 1766400010000 })] });
  assert.equal(out.aliases, undefined);
  assert.equal(out.n, 1);
  const r = await listCards(env, 'u1', getUrl('kind=assistant'));
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].author, '夏目漱石');
});

test('上限 2000：新 id 超限拒绝，更新已有 id 照常', async () => {
  const env = makeEnv();
  const ins = env.raw.prepare(
    'INSERT INTO user_cards (user_id, id, text, added, updated_at) VALUES (?, ?, ?, ?, ?)'
  );
  for (let i = 0; i < CARD_MAX; i++) ins.run('u1', 'old' + i, '句' + i, 1000 + i, 1000 + i);
  const full = await saveCards(env, 'u1', { items: [card({ id: 'new1', text: '新句子' })] });
  assert.equal(full.ok, false);
  assert.equal(full.code, 'cards_full');
  const upd = await saveCards(env, 'u1', { items: [card({ id: 'old5', text: '句5', zh: '更新', updated: Date.now() })] });
  assert.equal(upd.ok, true);
  assert.equal(upd.n, 1);
  // 助手卡命中已有文本走别名：不算新增
  const alias = await saveCards(env, 'u1', { items: [card({ id: 'a9', text: '句9' })] });
  assert.equal(alias.ok, true);
  assert.equal(alias.n, 0);
  assert.deepEqual(alias.aliases, { a9: 'old9' });
});
