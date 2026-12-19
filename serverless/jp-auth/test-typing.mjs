'use strict';

/* W80 打字成绩自测：node --test test-typing.mjs
 * 假 D1，只测 src/typing.js 的校验、幂等与进度聚合，不联网。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAttempt, saveTypingAttempt, typingProgress } from './src/typing.js';

function fakeEnv() {
  const rows = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (sql.startsWith('INSERT OR IGNORE INTO typing_attempts')) {
                const [user_id, item_id, sentence_id, skill, lang, mode, input_text,
                  duration_ms, accuracy, cpm, errors, idem_key, created_at] = args;
                if (rows.some(r => r.idem_key === idem_key)) return { meta: { changes: 0 } };
                rows.push({ user_id, item_id, sentence_id, skill, lang, mode, input_text,
                  duration_ms, accuracy, cpm, errors, idem_key, created_at });
                return { meta: { changes: 1 } };
              }
              throw new Error('unexpected run: ' + sql);
            },
            async all() {
              if (sql.includes('GROUP BY item_id')) {
                const scoped = rows.filter(r => r.user_id === args[0] && (args.length < 2 || r.lang === args[1]));
                const bad = scoped.filter(r => r.errors > 0 || r.accuracy < 90);
                const counts = {};
                bad.forEach(r => { counts[r.item_id] = (counts[r.item_id] || 0) + 1; });
                const results = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
                  .map(id => ({ item_id: id, n: counts[id] }));
                return { results };
              }
              if (sql.includes('ORDER BY created_at DESC')) {
                const scoped = rows.filter(r => r.user_id === args[0] && (args.length < 3 || r.lang === args[1]));
                return { results: scoped.slice().reverse() };
              }
              throw new Error('unexpected all: ' + sql);
            }
          };
        }
      };
    }
  };
  return { DB, rows };
}

const GOOD = {
  item_id: 'ja:book:hashire-merosu:0.1@1',
  sentence_id: 'book:hashire-merosu:0.1',
  lang: 'ja',
  mode: 'romaji',
  input_text: 'kanarazu',
  duration_ms: 12000,
  accuracy: 95.5,
  cpm: 60,
  errors: 1,
  idem_key: 'k-1'
};

test('validateAttempt 接受合法记录，skill 固定 write', () => {
  const v = validateAttempt(GOOD);
  assert.equal(v.ok, true);
  assert.equal(v.row.skill, 'write');
  assert.equal(v.row.duration_ms, 12000);
});

test('validateAttempt 拒绝越界与未知枚举', () => {
  assert.equal(validateAttempt({ ...GOOD, lang: 'en' }).error, 'lang 不合法');
  assert.equal(validateAttempt({ ...GOOD, mode: 'kana' }).error, 'mode 不合法');
  assert.equal(validateAttempt({ ...GOOD, accuracy: 120 }).error, '数值越界');
  assert.equal(validateAttempt({ ...GOOD, duration_ms: 0 }).error, '数值越界');
  assert.equal(validateAttempt({ ...GOOD, input_text: 'x'.repeat(2001) }).error, 'input_text 不合法');
});

test('同一 idem_key 重放只落一条', async () => {
  const env = fakeEnv();
  const a = await saveTypingAttempt(env, 'u1', GOOD);
  const b = await saveTypingAttempt(env, 'u1', GOOD);
  assert.equal(a.saved, true);
  assert.equal(b.saved, false);
  assert.equal(env.rows.length, 1);
});

test('typingProgress 返回最近记录与错题汇总（按 lang 过滤）', async () => {
  const env = fakeEnv();
  await saveTypingAttempt(env, 'u1', { ...GOOD, errors: 2, idem_key: 'k-1' });
  await saveTypingAttempt(env, 'u1', { ...GOOD, accuracy: 100, errors: 0, idem_key: 'k-2' });
  await saveTypingAttempt(env, 'u1', { ...GOOD, item_id: 'zh:book:cn:zhaohua-xishi:0.0@1',
    sentence_id: 'book:cn:zhaohua-xishi:0.0', lang: 'zh', mode: 'direct', idem_key: 'k-3' });
  const out = await typingProgress(env, 'u1', new URL('https://x/typing/progress?lang=ja'));
  assert.equal(out.recent.length, 2);
  assert.deepEqual(out.wrong, [{ item_id: GOOD.item_id, n: 1 }]);
});
