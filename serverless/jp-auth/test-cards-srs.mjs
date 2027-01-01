'use strict';

/* P4 收藏扩列 / SRS / due 视图 / LWW 不碰调度字段 自测：node --test test-cards-srs.mjs */

import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { listCards, saveCards, reviewCard, srsNext, shanghaiNextDay, SRS_DAYS } from './src/cards.js';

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
  return {
    raw: db,
    DB: {
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            return {
              first: async () => { const r = st.get(...args); return r ? Object.assign({}, r) : null; },
              all: async () => ({ results: st.all(...args).map((r) => Object.assign({}, r)) }),
              run: async () => { const r = st.run(...args); return { success: true, meta: { changes: Number(r.changes || 0) } }; }
            };
          }
        };
      }
    }
  };
}

const HOUR = 3600000;
const DAY = 24 * HOUR;

function card(over) {
  return Object.assign({
    id: 'c1', text: '君を想うと、夜も眠れぬ。', zh: '一想到你。',
    src: { kind: 'reader', id: 'kokoro', name: '心' },
    added: 1766400000000, updated: 1766400000000
  }, over || {});
}

test('SRS 纯函数：对 1→3d、对 2→7d、对 3→14d、对 4→30d、封顶 30；错 → mastery 0 + 次日上海 0 点', () => {
  assert.deepEqual(SRS_DAYS, [3, 7, 14, 30]);
  const now = Date.parse('2027-01-01T03:00:00Z'); // 上海 11:00
  assert.deepEqual(srsNext(0, true, now), { mastery: 1, next_due: now + 3 * DAY, interval_days: 3 });
  assert.deepEqual(srsNext(1, true, now), { mastery: 2, next_due: now + 7 * DAY, interval_days: 7 });
  assert.deepEqual(srsNext(2, true, now), { mastery: 3, next_due: now + 14 * DAY, interval_days: 14 });
  assert.deepEqual(srsNext(3, true, now), { mastery: 4, next_due: now + 30 * DAY, interval_days: 30 });
  assert.equal(srsNext(4, true, now).next_due, now + 30 * DAY);
  assert.equal(srsNext(4, true, now).mastery, 4);
  const bad = srsNext(3, false, now);
  assert.equal(bad.mastery, 0);
  assert.equal(bad.interval_days, 0);
  // 2027-01-02 00:00 +08 = 2027-01-01T16:00:00Z
  assert.equal(bad.next_due, Date.parse('2027-01-01T16:00:00Z'));
  assert.equal(shanghaiNextDay(Date.parse('2027-01-01T16:00:00Z')), Date.parse('2027-01-02T16:00:00Z'));
});

test('扩列字段往返 + 新卡当天到期 + 整卡 LWW 不碰 next_due / mastery', async () => {
  const env = makeEnv();
  const out = await saveCards(env, 'u1', { items: [card({
    sentenceKey: 'reader:kokoro:0:0', audioKey: 'tts/nagi/1/abc.mp3', level: 'n3',
    tags: ['生词', '读错的音'], originAgent: 'write', itemType: 'sentence'
  })] });
  assert.equal(out.ok, true);
  let it = (await listCards(env, 'u1', new URL('https://x.test/cards'))).items[0];
  assert.equal(it.sentenceKey, 'reader:kokoro:0:0');
  assert.equal(it.audioKey, 'tts/nagi/1/abc.mp3');
  assert.equal(it.level, 'N3');
  assert.deepEqual(it.tags, ['生词', '读错的音']);
  assert.equal(it.originAgent, 'write');
  assert.equal(it.itemType, 'sentence');
  assert.equal(it.mastery, 0);
  assert.ok(it.nextDue > 0);

  // 复习一次（对）→ mastery 1、next_due 往后 3 天
  const rv = await reviewCard(env, 'u1', { id: 'c1', correct: true });
  assert.equal(rv.ok, true);
  assert.equal(rv.mastery, 1);
  assert.equal(rv.interval_days, 3);
  // 再推整卡（改译文）：调度字段不被客户端覆盖
  await saveCards(env, 'u1', { items: [card({ zh: '新译文', updated: 1766400005000 })] });
  it = (await listCards(env, 'u1', new URL('https://x.test/cards'))).items[0];
  assert.equal(it.zh, '新译文');
  assert.equal(it.mastery, 1);
  assert.equal(it.nextDue, rv.next_due);
  assert.equal(it.sentenceKey, 'reader:kokoro:0:0');
});

test('reviewCard：错 → 清掌握度回次日；未知 id 404；非 sentence 类型过滤', async () => {
  const env = makeEnv();
  await saveCards(env, 'u1', { items: [card({ id: 'w1', itemType: 'word', text: '眠い', originAgent: 'ask' })] });
  assert.equal((await reviewCard(env, 'u1', { id: 'w1', result: 'good' })).mastery, 1);
  const bad = await reviewCard(env, 'u1', { id: 'w1', result: 'bad' });
  assert.equal(bad.mastery, 0);
  assert.ok(bad.next_due > Date.now());
  assert.equal((await reviewCard(env, 'u1', { id: 'nope', correct: true })).status, 404);
  /* 缺结果 / 非法结果 → 400，不把掌握度清零 */
  assert.equal((await reviewCard(env, 'u1', { id: 'w1' })).status, 400);
  assert.equal((await reviewCard(env, 'u1', { id: 'w1', result: 'weird' })).status, 400);
  const words = await listCards(env, 'u1', new URL('https://x.test/cards?item_type=word'));
  assert.equal(words.total, 1);
  const sent = await listCards(env, 'u1', new URL('https://x.test/cards?item_type=sentence'));
  assert.equal(sent.total, 0);
});

test('due=1 只回到期卡、sort=due 按到期升序；未到期不出现', async () => {
  const env = makeEnv();
  const now = Date.now();
  await saveCards(env, 'u1', { items: [
    card({ id: 'a', text: '一', updated: now }),
    card({ id: 'b', text: '二', updated: now })
  ] });
  // 把 b 推到 3 天后，a 设成过去
  env.raw.prepare('UPDATE user_cards SET next_due = ? WHERE id = ?').run(now + 3 * DAY, 'b');
  env.raw.prepare('UPDATE user_cards SET next_due = ? WHERE id = ?').run(now - HOUR, 'a');
  const due = await listCards(env, 'u1', new URL('https://x.test/cards?due=1&sort=due'));
  assert.equal(due.total, 1);
  assert.equal(due.items.length, 1);
  assert.equal(due.items[0].id, 'a');
  const all = await listCards(env, 'u1', new URL('https://x.test/cards'));
  assert.equal(all.total, 2);
});
