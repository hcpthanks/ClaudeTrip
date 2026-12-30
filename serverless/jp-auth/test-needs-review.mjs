'use strict';

/* needs_review 队列自测：node --test test-needs-review.mjs（不联网，使用内存假 DB） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { addNeedsReview, listNeedsReview, resolveNeedsReview } from './src/needs_review.js';

function makeDb(opts) {
  const o = opts || {};
  const rows = (o.rows || []).map(r => Object.assign({}, r));
  let nextId = rows.reduce((m, r) => Math.max(m, r.id || 0), 0) + 1;
  const legacy = !!o.legacy;
  const hasCol = name => !legacy || !['resolved', 'resolution', 'resolved_at'].includes(name);
  const db = {
    rows,
    prepare(sql) {
      const st = { sql, args: [] };
      return {
        bind(...args) { st.args = args; return this; },
        async all() {
          if (!sql.includes('FROM needs_review')) throw new Error('unexpected select: ' + sql);
          if (!legacy && sql.includes('resolved = 0') && sql.includes('resolved,')) {
            /* 新表查询 */
          }
          if (legacy && sql.includes(' resolved')) throw new Error('no such column: resolved');
          let out = rows.slice();
          if (sql.includes('task = ?')) out = out.filter(r => r.task === st.args[0]);
          if (sql.includes('resolved = 0')) out = out.filter(r => !r.resolved);
          out.sort((a, b) => b.created_at - a.created_at);
          const m = /LIMIT (\d+)/.exec(sql);
          if (m) out = out.slice(0, parseInt(m[1], 10));
          return { results: out.map(r => {
            const copy = {};
            for (const k of Object.keys(r)) if (hasCol(k)) copy[k] = r[k];
            return copy;
          }) };
        },
        async first() {
          if (sql.includes('SELECT id FROM needs_review WHERE task = ? AND snippet = ? AND failure_class = ? AND created_at >=')) {
            const [task, snippet, fc, since] = st.args;
            const hit = rows.find(r => r.task === task && r.snippet === snippet && r.failure_class === fc && r.created_at >= since);
            return hit ? { id: hit.id } : null;
          }
          if (sql.includes('SELECT id FROM needs_review WHERE task = ? AND snippet = ? AND failure_class = ? ORDER BY id DESC')) {
            const [task, snippet, fc] = st.args;
            const hits = rows.filter(r => r.task === task && r.snippet === snippet && r.failure_class === fc);
            return hits.length ? { id: hits[hits.length - 1].id } : null;
          }
          throw new Error('unexpected first: ' + sql);
        },
        async run() {
          if (sql.includes('INSERT INTO needs_review')) {
            const [task, genre, issues, snippet, failure_class, created_at] = st.args;
            const id = nextId++;
            rows.push({ id, task, genre, issues, snippet, failure_class, created_at, resolved: 0, resolution: '', resolved_at: 0 });
            return { meta: { last_row_id: id, changes: 1 } };
          }
          if (sql.includes('UPDATE needs_review SET resolved = 1')) {
            const [resolution, resolved_at, id] = st.args;
            const row = rows.find(r => r.id === id);
            if (!row) return { meta: { changes: 0 } };
            row.resolved = 1; row.resolution = resolution; row.resolved_at = resolved_at;
            return { meta: { changes: 1 } };
          }
          throw new Error('unexpected run: ' + sql);
        }
      };
    }
  };
  return db;
}

const url = s => new URL('https://x.test/admin/needs-review' + (s || ''));

test('add 缺原文返回 400 错误', async () => {
  const out = await addNeedsReview({ DB: makeDb() }, {});
  assert.equal(out.ok, false);
  assert.match(out.error, /原文/);
});

test('add 默认 task=reading 并写入 issues JSON', async () => {
  const db = makeDb();
  const out = await addNeedsReview({ DB: db }, { snippet: '今日はいい天気ですね。', issues: [{ code: 'mismatch' }], failure_class: 'ambiguous' });
  assert.equal(out.ok, true);
  assert.equal(out.id, 1);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].task, 'reading');
  assert.equal(db.rows[0].failure_class, 'ambiguous');
  assert.deepEqual(JSON.parse(db.rows[0].issues), [{ code: 'mismatch' }]);
});

test('24 小时内同 task+snippet+failure_class 去重', async () => {
  const db = makeDb();
  const body = { snippet: '同じ文です。', failure_class: 'unverified' };
  const a = await addNeedsReview({ DB: db }, body);
  const b = await addNeedsReview({ DB: db }, body);
  assert.equal(a.id, b.id);
  assert.equal(b.duplicate, true);
  assert.equal(db.rows.length, 1);
});

test('list 默认只回未解决，all=1 回全部，支持 task 过滤', async () => {
  const db = makeDb({ rows: [
    { id: 1, task: 'reading', genre: '', issues: '[]', snippet: 'a', failure_class: '', created_at: 10, resolved: 0, resolution: '', resolved_at: 0 },
    { id: 2, task: 'reading', genre: '', issues: '[]', snippet: 'b', failure_class: '', created_at: 20, resolved: 1, resolution: 'x', resolved_at: 21 },
    { id: 3, task: 'practice', genre: '', issues: '[]', snippet: 'c', failure_class: '', created_at: 30, resolved: 0, resolution: '', resolved_at: 0 }
  ] });
  const open = await listNeedsReview({ DB: db }, url());
  assert.deepEqual(open.items.map(r => r.id), [3, 1]);
  const all = await listNeedsReview({ DB: db }, url('?all=1&task=reading'));
  assert.deepEqual(all.items.map(r => r.id), [2, 1]);
});

test('resolve 需要 id 与人工结果，成功后写入 resolved', async () => {
  const db = makeDb({ rows: [
    { id: 5, task: 'reading', genre: '', issues: '[]', snippet: 'x', failure_class: '', created_at: 1, resolved: 0, resolution: '', resolved_at: 0 }
  ] });
  assert.equal((await resolveNeedsReview({ DB: db }, { id: 5 })).ok, false);
  assert.equal((await resolveNeedsReview({ DB: db }, { resolution: 'y' })).ok, false);
  assert.equal((await resolveNeedsReview({ DB: db }, { id: 99, resolution: 'y' })).ok, false);
  const ok = await resolveNeedsReview({ DB: db }, { id: 5, resolution: 'きょうは' });
  assert.equal(ok.ok, true);
  assert.equal(db.rows[0].resolved, 1);
  assert.equal(db.rows[0].resolution, 'きょうは');
  assert.ok(db.rows[0].resolved_at > 0);
});

test('迁移前旧表：list 退回旧列并补 resolved=0', async () => {
  const db = makeDb({ legacy: true, rows: [
    { id: 1, task: 'reading', genre: '', issues: '[]', snippet: 'old', failure_class: '', created_at: 10 }
  ] });
  const out = await listNeedsReview({ DB: db }, url());
  assert.equal(out.legacy, true);
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].resolved, 0);
});
