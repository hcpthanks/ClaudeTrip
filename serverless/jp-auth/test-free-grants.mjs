'use strict';

/* W79 免费体验领取限制自测：node --test test-free-grants.mjs
 * 假 D1，只测 src/free_grants.js 纯逻辑，不联网。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import { canonicalEmail, grantPairs, freeTaken, claimFree } from './src/free_grants.js';

function fakeEnv(cap = 0) {
  const rows = []; // { key, kind, user_id, created_at }
  let seq = 0;
  const DB = {
    prepare(sql) {
      return {
        bind(...a) {
          return {
            async first() {
              if (sql.includes('SELECT 1 AS x FROM ingest_free_grants WHERE user_id = ?')) {
                return rows.some(r => r.user_id === a[0]) ? { x: 1 } : null;
              }
              if (sql.includes('SELECT COUNT(DISTINCT user_id) AS n FROM ingest_free_grants')) {
                const set = new Set(rows.filter(r => r.created_at >= a[0]).map(r => r.user_id));
                return { n: set.size };
              }
              return null;
            },
            async all() {
              if (sql.includes('SELECT key, user_id FROM ingest_free_grants WHERE key IN')) {
                const keys = new Set(a);
                return { results: rows.filter(r => keys.has(r.key)).map(r => ({ key: r.key, user_id: r.user_id })) };
              }
              return { results: [] };
            },
            async run() {
              if (sql.startsWith('INSERT OR IGNORE INTO ingest_free_grants')) {
                const [key, kind, user_id, created_at] = a;
                if (!rows.some(r => r.key === key)) rows.push({ key, kind, user_id, created_at });
                return { meta: { changes: 1 } };
              }
              if (sql.startsWith('DELETE FROM ingest_free_grants WHERE key = ? AND user_id = ?')) {
                const i = rows.findIndex(r => r.key === a[0] && r.user_id === a[1]);
                if (i >= 0) rows.splice(i, 1);
                return { meta: { changes: i >= 0 ? 1 : 0 } };
              }
              return { meta: { changes: 0 } };
            }
          };
        }
      };
    }
  };
  const env = { DB, rows, AUTH_SECRET: 'test-secret', _seq: () => ++seq };
  if (cap > 0) env.INGEST_FREE_DAILY_CLAIMS = String(cap);
  return env;
}

function req({ ip = '1.1.1.1', ua = 'UA-1', lang = 'zh-CN' } = {}) {
  const h = new Headers();
  if (ip) h.set('CF-Connecting-IP', ip);
  if (ua) h.set('User-Agent', ua);
  if (lang) h.set('Accept-Language', lang);
  return { headers: h };
}

test('canonicalEmail：Gmail 去点去 +tag，其它域名去 +tag', () => {
  assert.equal(canonicalEmail('A.B+foo@Gmail.com'), 'ab@gmail.com');
  assert.equal(canonicalEmail('a.b@googlemail.com'), 'ab@googlemail.com');
  assert.equal(canonicalEmail('user+tag@qq.com'), 'user@qq.com');
  assert.equal(canonicalEmail('user.name@qq.com'), 'user.name@qq.com');
  assert.equal(canonicalEmail(''), '');
});

test('同一 IP 换设备/换邮箱不能再领', async () => {
  const env = fakeEnv();
  assert.equal(await claimFree(env, 'u1', req(), 'fp-A', { email: 'a@gmail.com' }), true);
  assert.equal(await claimFree(env, 'u2', req({ ip: '1.1.1.1', ua: 'UA-2' }), 'fp-B', { email: 'b@gmail.com' }), false);
});

test('换 IP 但同设备指纹不能再领', async () => {
  const env = fakeEnv();
  assert.equal(await claimFree(env, 'u1', req(), 'fp-A', { email: 'a@gmail.com' }), true);
  assert.equal(await claimFree(env, 'u2', req({ ip: '2.2.2.2', ua: 'UA-2' }), 'fp-A', { email: 'b@gmail.com' }), false);
});

test('换 IP 换设备但同 Gmail 别名不能再领', async () => {
  const env = fakeEnv();
  assert.equal(await claimFree(env, 'u1', req(), 'fp-A', { email: 'a.b+x@gmail.com' }), true);
  assert.equal(await claimFree(env, 'u2', req({ ip: '2.2.2.2', ua: 'UA-2' }), 'fp-B', { email: 'ab+y@gmail.com' }), false);
});

test('缺全部信号时拒绝（旧版会放行）', async () => {
  const env = fakeEnv();
  const empty = { headers: new Headers() };
  assert.equal(await claimFree(env, 'u1', empty, '', {}), false);
});

test('领取过的账号自己再次领取不受影响', async () => {
  const env = fakeEnv();
  assert.equal(await claimFree(env, 'u1', req(), 'fp-A', { email: 'a@gmail.com' }), true);
  assert.equal(await claimFree(env, 'u1', req({ ip: '9.9.9.9', ua: 'UA-9' }), 'fp-Z', { email: 'z@qq.com' }), true);
  assert.equal(await freeTaken(env, 'u1', req(), 'fp-A', { email: 'a@gmail.com' }), false);
});

test('默认不设全站每日上限：真实新用户不会被拦', async () => {
  const env = fakeEnv();
  for (let i = 0; i < 25; i++) {
    const ok = await claimFree(env, 'u' + i, req({ ip: `10.0.0.${i}`, ua: 'UA-' + i }), 'fp-' + i, { email: `${i}@qq.com` });
    assert.equal(ok, true, 'user ' + i);
  }
});

test('显式配置每日全站上限时：达到上限后新账号拒绝', async () => {
  const env = fakeEnv(2);
  assert.equal(await claimFree(env, 'u1', req({ ip: '1.1.1.1', ua: 'UA-1' }), 'fp-1', { email: '1@qq.com' }), true);
  assert.equal(await claimFree(env, 'u2', req({ ip: '2.2.2.2', ua: 'UA-2' }), 'fp-2', { email: '2@qq.com' }), true);
  assert.equal(await claimFree(env, 'u3', req({ ip: '3.3.3.3', ua: 'UA-3' }), 'fp-3', { email: '3@qq.com' }), false);
  assert.equal(await freeTaken(env, 'u3', req({ ip: '3.3.3.3', ua: 'UA-3' }), 'fp-3', { email: '3@qq.com' }), true);
});

test('grantPairs 覆盖 ip / fp / ua / email 四类信号', async () => {
  const env = fakeEnv();
  const pairs = await grantPairs(env, req(), 'fp-A', { email: 'a@gmail.com' });
  assert.deepEqual(pairs.map(p => p[0]).sort(), ['email', 'fp', 'ip', 'ua']);
});
