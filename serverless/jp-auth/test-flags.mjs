'use strict';

/* feature_flags 自测：node test-flags.mjs（不联网，使用内存假 DB） */

import assert from 'node:assert/strict';
import { FLAG_DEFAULTS, flagOn, getFlag, listFlags, loadFlags, resetFlagCache, setFlag } from './src/flags.js';

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed += 1;
    console.log('ok ' + name);
  });
}

function makeDb(rows, events) {
  const dbRows = Object.assign({}, rows || {});
  const dbEvents = events || [];
  const calls = [];
  return {
    calls, dbRows, dbEvents,
    prepare(sql) {
      const st = { sql, args: [] };
      return {
        bind(...args) { st.args = args; return this; },
        async all() {
          if (sql.includes('FROM feature_flags') && sql.includes('SELECT key, value FROM')) {
            return { results: Object.keys(dbRows).map(k => ({ key: k, value: dbRows[k].value })) };
          }
          if (sql.includes('FROM feature_flags ORDER BY')) {
            return { results: Object.keys(dbRows).map(k => dbRows[k]) };
          }
          if (sql.includes('FROM feature_flag_events')) return { results: dbEvents };
          throw new Error('unexpected select: ' + sql);
        },
        async first() {
          if (sql.includes('SELECT value FROM feature_flags')) return dbRows[st.args[0]] || null;
          throw new Error('unexpected first: ' + sql);
        },
        async run() {
          calls.push(st);
          if (sql.includes('INSERT INTO feature_flags')) {
            const [key, value, def, note, at, by] = st.args;
            dbRows[key] = Object.assign({}, dbRows[key], { key, value, default_value: def, note, updated_at: at, updated_by: by });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO feature_flag_events')) {
            const [key, oldValue, newValue, by, at] = st.args;
            dbEvents.unshift({ id: dbEvents.length + 1, key, old_value: oldValue, new_value: newValue, updated_by: by, created_at: at });
            return { meta: { changes: 1 } };
          }
          throw new Error('unexpected run: ' + sql);
        }
      };
    }
  };
}

await test('D1 读取失败时回安全默认值（cache.v2=0）', async () => {
  resetFlagCache();
  const env = { DB: { prepare() { throw new Error('no table'); } } };
  const flags = await loadFlags(env, { fresh: true });
  assert.equal(flags['cache.v2'], '0');
  assert.equal(flags['reading.block_format'], '1');
  assert.equal(flags['gate3.retry'], '1');
  assert.equal(await getFlag(env, 'cache.v2', { fresh: true }), '0');
});

await test('D1 覆盖值生效，未知键被忽略', async () => {
  resetFlagCache();
  const db = makeDb({ 'cache.v2': { key: 'cache.v2', value: '1' }, 'evil.key': { key: 'evil.key', value: '1' } });
  const flags = await loadFlags({ DB: db }, { fresh: true });
  assert.equal(flags['cache.v2'], '1');
  assert.equal(Object.prototype.hasOwnProperty.call(flags, 'evil.key'), false);
});

await test('flagOn 只认真值', async () => {
  for (const v of ['1', 'true', 'on', 'YES', ' yes ']) assert.equal(flagOn(v), true);
  for (const v of ['0', 'false', '', null, undefined, 'off']) assert.equal(flagOn(v), false);
});

await test('setFlag 写值、写审计并让缓存失效', async () => {
  resetFlagCache();
  const db = makeDb({}, []);
  const env = { DB: db };
  await loadFlags(env);
  const res = await setFlag(env, { key: 'cache.v2', value: '1', note: '低峰切换' }, 'admin');
  assert.equal(res.ok, true);
  assert.equal(res.oldValue, FLAG_DEFAULTS['cache.v2']);
  assert.equal(res.newValue, '1');
  assert.equal(db.dbRows['cache.v2'].value, '1');
  assert.equal(db.dbEvents[0].old_value, '0');
  assert.equal(db.dbEvents[0].new_value, '1');
  const flags = await loadFlags(env);
  assert.equal(flags['cache.v2'], '1');
});

await test('setFlag 拒绝未知开关与超长值', async () => {
  const db = makeDb({}, []);
  const env = { DB: db };
  assert.equal((await setFlag(env, { key: 'evil.key', value: '1' }, 'admin')).status, 400);
  assert.equal((await setFlag(env, { key: 'cache.v2', value: 'x'.repeat(81) }, 'admin')).status, 400);
  assert.equal(db.dbEvents.length, 0);
});

await test('listFlags 返回全部默认键与事件', async () => {
  resetFlagCache();
  const db = makeDb({ 'cache.v2': { key: 'cache.v2', value: '1', default_value: '0', note: '', updated_at: 1, updated_by: 'admin' } },
    [{ id: 1, key: 'cache.v2', old_value: '0', new_value: '1', updated_by: 'admin', created_at: 1 }]);
  const out = await listFlags({ DB: db });
  assert.equal(out.ok, true);
  assert.equal(out.flags.length, Object.keys(FLAG_DEFAULTS).length);
  assert.equal(out.flags.find(f => f.key === 'cache.v2').value, '1');
  assert.equal(out.events.length, 1);
});

console.log('\n' + passed + ' passed');
