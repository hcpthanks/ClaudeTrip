'use strict';

/* W78 收费与权限底座自测：node --test test-pricing.mjs
 * 只测 src/entitlements.js 的纯逻辑 + 假 D1，不联网。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GIB, DAY_MS, freePlan, legacyPlan, resolveStoragePlan, initialKeepUntil, finishKeepUntil,
  tierForQuota, loadAsrWallet, walletRemaining, asrWalletReserve, asrWalletRefund,
  asrWalletGrant, grantStorageOrder, grantAsrOrder, cleanupExpiredJobs, STORE_PLANS, ASR_PACKS
} from './src/entitlements.js';

function fakeEnv() {
  const db = { wallets: {}, plans: {}, ledger: [], jobs: [] };
  const deletedKeys = [];
  return {
    db, deletedKeys,
    SONG_R2: { async delete(key) { deletedKeys.push(key); } },
    DB: {
      prepare(sql) {
        return {
          bind(...a) {
            return {
              async first() {
                if (sql.startsWith('SELECT * FROM asr_wallet')) return db.wallets[a[0]] || null;
                if (sql.startsWith('SELECT * FROM storage_plans')) return db.plans[a[0]] || null;
                return null;
              },
              async all() {
                if (sql.includes('FROM ingest_jobs WHERE deleted_at IS NULL AND keep_until IS NOT NULL')) {
                  const [now, lim] = a;
                  return {
                    results: db.jobs
                      .filter(j => !j.deleted_at && j.keep_until != null && j.keep_until <= now)
                      .sort((x, y) => x.keep_until - y.keep_until).slice(0, lim)
                  };
                }
                return { results: [] };
              },
              async run() {
                if (sql.startsWith('INSERT INTO asr_wallet')) {
                  const [uid, rem, exp, up] = a;
                  db.wallets[uid] = { user_id: uid, remaining_sec: rem, expires_at: exp, updated_at: up };
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE asr_wallet SET remaining_sec = remaining_sec - ?')) {
                  const [n, up, uid, need, now] = a;
                  const w = db.wallets[uid];
                  if (!w || w.remaining_sec < need || !(w.expires_at > now)) return { meta: { changes: 0 } };
                  w.remaining_sec -= n; w.updated_at = up;
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE asr_wallet SET remaining_sec = remaining_sec + ?')) {
                  const [n, up, uid] = a;
                  const w = db.wallets[uid];
                  if (!w) return { meta: { changes: 0 } };
                  w.remaining_sec += n; w.updated_at = up;
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE asr_wallet SET remaining_sec = ?, expires_at = ?')) {
                  const [rem, exp, up, uid] = a;
                  db.wallets[uid] = { user_id: uid, remaining_sec: rem, expires_at: exp, updated_at: up };
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('INSERT INTO asr_ledger')) {
                  const [user_id, job_id, delta_sec, reason, order_id, created_at] = a;
                  db.ledger.push({ user_id, job_id, delta_sec, reason, order_id, created_at });
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('INSERT INTO storage_plans')) {
                  const [user_id, tier, quota_bytes, file_bytes, expires_at, grace_until, updated_at] = a;
                  db.plans[user_id] = { user_id, tier, quota_bytes, file_bytes, expires_at, grace_until, updated_at };
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE storage_plans SET tier')) {
                  const [tier, quota_bytes, file_bytes, expires_at, grace_until, updated_at, uid] = a;
                  db.plans[uid] = { user_id: uid, tier, quota_bytes, file_bytes, expires_at, grace_until, updated_at };
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE ingest_jobs SET keep_until = ? WHERE user_id')) {
                  const [ku, uid, cmp] = a;
                  db.jobs.forEach(j => {
                    if (j.user_id === uid && !j.deleted_at && (j.keep_until == null || j.keep_until < cmp)) j.keep_until = ku;
                  });
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith('UPDATE ingest_jobs SET status = ?, deleted_at = ?')) {
                  const [st, del, up, id] = a;
                  const j = db.jobs.find(x => x.id === id);
                  if (j) { j.status = st; j.deleted_at = del; j.updated_at = up; }
                  return { meta: { changes: 1 } };
                }
                return { meta: { changes: 0 } };
              }
            };
          }
        };
      }
    }
  };
}

const NOW = 1800000000000;

test('免费档默认：3GB 空间 / 单文件 3GB / 60 分钟 / 源文件 7 天', () => {
  const p = freePlan({});
  assert.equal(p.tier, 'free');
  assert.equal(p.quotaBytes, 3 * GIB);
  assert.equal(p.fileBytes, 3 * GIB);
  assert.equal(p.asrMin, 60);
  assert.equal(p.keepDays, 7);
  assert.equal(p.windowDays, 30);
  assert.equal(p.paid, false);
});

test('环境变量能覆盖免费档', () => {
  const p = freePlan({ INGEST_FREE_TOTAL_MB: '1024', INGEST_FREE_KEEP_DAYS: '3' });
  assert.equal(p.quotaBytes, GIB);
  assert.equal(p.keepDays, 3);
  assert.equal(p.windowDays, 30);
});

test('老精听包：10GB / 单文件 3GB / 600 分钟 / 365 天', () => {
  const p = legacyPlan({}, NOW + DAY_MS);
  assert.equal(p.mode, 'legacy');
  assert.equal(p.paid, true);
  assert.equal(p.quotaBytes, 10 * GIB);
  assert.equal(p.fileBytes, 3 * GIB);
  assert.equal(p.asrMin, 600);
  assert.equal(p.keepDays, 365);
});

test('存储档生效期：可写；宽限期：只读；过期：回落老精听包或免费', () => {
  const row = { tier: 'store100', quota_bytes: 100 * GIB, file_bytes: 3 * GIB, expires_at: NOW + 1000, grace_until: NOW + 1000 + 30 * DAY_MS };
  const a = resolveStoragePlan({}, { user: { ingest_until: 0 }, storageRow: row, now: NOW });
  assert.equal(a.tier, 'store100'); assert.equal(a.mode, 'wallet'); assert.equal(a.writeOk, true);
  const g = resolveStoragePlan({}, { user: {}, storageRow: row, now: NOW + 2000 });
  assert.equal(g.tier, 'store100'); assert.equal(g.inGrace, true); assert.equal(g.writeOk, false);
  const after = resolveStoragePlan({}, { user: {}, storageRow: row, now: NOW + 1000 + 31 * DAY_MS });
  assert.equal(after.tier, 'free');
  const legacyAfter = resolveStoragePlan({}, { user: { ingest_until: NOW + 10 * 365 * DAY_MS }, storageRow: row, now: NOW + 1000 + 31 * DAY_MS });
  assert.equal(legacyAfter.tier, 'legacy_ingest');
});

test('keep_until：免费按完成 +7 天；存储档到宽限截止', () => {
  const free = freePlan({});
  assert.equal(finishKeepUntil(free, NOW), NOW + 7 * DAY_MS);
  const row = { tier: 'store100', quota_bytes: 100 * GIB, file_bytes: 3 * GIB, expires_at: NOW + 10 * DAY_MS, grace_until: NOW + 40 * DAY_MS };
  const sp = resolveStoragePlan({}, { user: {}, storageRow: row, now: NOW });
  assert.equal(initialKeepUntil(sp, NOW), NOW + 40 * DAY_MS);
  assert.equal(finishKeepUntil(sp, NOW), NOW + 40 * DAY_MS);
});

test('钱包占额：够就扣、不够失败；过期余额不算', async () => {
  const env = fakeEnv();
  await asrWalletGrant(env, 'u1', 600, NOW + 10 * DAY_MS, NOW, 'test', null);
  assert.equal(walletRemaining(await loadAsrWallet(env, 'u1'), NOW), 600);
  assert.equal(await asrWalletReserve(env, 'u1', 200, NOW, 'j1'), true);
  assert.equal(env.db.wallets.u1.remaining_sec, 400);
  assert.equal(await asrWalletReserve(env, 'u1', 500, NOW, 'j2'), false);
  assert.equal(env.db.wallets.u1.remaining_sec, 400);
  await asrWalletRefund(env, 'u1', 100, NOW, 'release', 'j1');
  assert.equal(env.db.wallets.u1.remaining_sec, 500);
  assert.equal(walletRemaining(env.db.wallets.u1, NOW + 11 * DAY_MS), 0);
});

test('grantStorageOrder：新购 / 续费顺延 / 升级取高，并把分钟记进钱包', async () => {
  const env = fakeEnv();
  const g1 = await grantStorageOrder(env, 'u1', 'store100', NOW);
  assert.equal(g1.quotaBytes, 100 * GIB);
  assert.equal(g1.expiresAt, NOW + 365 * DAY_MS);
  assert.equal(g1.graceUntil, NOW + 395 * DAY_MS);
  assert.equal(env.db.wallets.u1.remaining_sec, 1200 * 60);
  assert.equal(env.db.wallets.u1.expires_at, g1.graceUntil);
  assert.equal(env.db.plans.u1.tier, 'store100');

  const g2 = await grantStorageOrder(env, 'u1', 'store100', NOW + DAY_MS);
  assert.equal(g2.expiresAt, g1.expiresAt + 365 * DAY_MS, '续费从原到期日顺延');
  assert.equal(env.db.wallets.u1.remaining_sec, 2400 * 60, '续费再加 1200 分钟');

  const g3 = await grantStorageOrder(env, 'u1', 'store500', NOW + 2 * DAY_MS);
  assert.equal(g3.tier, 'store500');
  assert.equal(g3.quotaBytes, 500 * GIB);
  assert.equal(env.db.wallets.u1.remaining_sec, (2400 + 6000) * 60);
});

test('存储档续费顺延现有文件的 keep_until', async () => {
  const env = fakeEnv();
  env.db.jobs.push({ id: 'j1', user_id: 'u1', keep_until: NOW + 5, deleted_at: null });
  const g = await grantStorageOrder(env, 'u1', 'store100', NOW);
  assert.equal(env.db.jobs[0].keep_until, g.graceUntil);
});

test('grantAsrOrder：加购包从现有到期或今天起顺延 365 天；过期旧余额先作废', async () => {
  const env = fakeEnv();
  const g1 = await grantAsrOrder(env, 'u1', 'asr1000', NOW, 7);
  assert.equal(g1.minutes, 1000);
  assert.equal(g1.expiresAt, NOW + 365 * DAY_MS);
  assert.equal(env.db.wallets.u1.remaining_sec, 1000 * 60);
  const g2 = await grantAsrOrder(env, 'u1', 'asr3000', NOW + DAY_MS, 8);
  assert.equal(g2.expiresAt, g1.expiresAt + 365 * DAY_MS);
  assert.equal(env.db.wallets.u1.remaining_sec, 4000 * 60);
  assert.equal(env.db.ledger.filter(x => x.order_id === 8).length, 1);

  const env2 = fakeEnv();
  env2.db.wallets.u1 = { user_id: 'u1', remaining_sec: 999, expires_at: NOW - 1, updated_at: 0 };
  await grantAsrOrder(env2, 'u1', 'asr1000', NOW, 9);
  assert.equal(env2.db.wallets.u1.remaining_sec, 1000 * 60, '过期余额不复活');
});

test('cleanupExpiredJobs：删 R2 对象并把任务标 deleted', async () => {
  const env = fakeEnv();
  env.db.jobs.push(
    { id: 'a', user_id: 'u1', object_key: 'k/a.mp3', keep_until: NOW - 10, deleted_at: null },
    { id: 'b', user_id: 'u1', object_key: 'k/b.mp3', keep_until: NOW + 10, deleted_at: null },
    { id: 'c', user_id: 'u1', object_key: 'k/c.mp3', keep_until: NOW - 5, deleted_at: NOW - 1 }
  );
  const r = await cleanupExpiredJobs(env, NOW, 10);
  assert.equal(r.removed, 1);
  assert.deepEqual(env.deletedKeys, ['k/a.mp3']);
  assert.equal(env.db.jobs[0].deleted_at, NOW);
  assert.equal(env.db.jobs[1].deleted_at, null);
});

test('tierForQuota 与商品表一致', () => {
  assert.equal(tierForQuota(100 * GIB), 'store100');
  assert.equal(tierForQuota(500 * GIB), 'store500');
  assert.equal(tierForQuota(1024 * GIB), 'store1t');
  assert.equal(STORE_PLANS.store100.asrMin, 1200);
  assert.equal(STORE_PLANS.store500.asrMin, 6000);
  assert.equal(STORE_PLANS.store1t.asrMin, 12000);
  assert.equal(ASR_PACKS.asr3000.minutes, 3000);
});

test('Worker 的 PAY_SKUS 含 6 个新商品且价格对齐计划', () => {
  const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
  for (const [sku, amount] of [['store100', 198], ['store500', 898], ['store1t', 1798],
    ['asr1000', 20], ['asr3000', 58], ['asr10000', 168]]) {
    assert.ok(new RegExp(sku + ": \\{ amount: " + amount + ",").test(src), sku + ' 价格缺失');
  }
  assert.ok(src.includes('grantStorageOrder(env, user.id, row.sku, now)'));
  assert.ok(src.includes('grantAsrOrder(env, user.id, row.sku, now, id)'));
});
