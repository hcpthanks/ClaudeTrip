'use strict';

/* W78 权益与收费底座：存储档（100G / 500G / 1T）、ASR 分钟钱包、免费档规则。
 *
 * 口径（2026-12-19 确认）：
 * - 免费：总空间 3GB、单文件 3GB、转写 60 分钟（一次性）、源文件转写后 7 天清理、字幕保留 180 天。
 * - 老精听包（users.ingest_until）：10GB / 单文件 3GB / 600 分钟 / 365 天，到期不续。
 * - 存储档（store100 / store500 / store1t）：年付，订阅期内可写 + 到期后 30 天只读宽限；
 *   单文件 3GB；自带分钟在购买时记入 asr_wallet，钱包有效期 = 订阅到期 + 30 天宽限。
 * - ASR 加购包（asr1000 / asr3000 / asr10000）：365 天有效，到期从现有到期或今天起顺延。
 * - 所有数值都能用环境变量覆盖，改档不用改代码。
 */

export const MIB = 1024 * 1024;
export const GIB = 1024 * 1024 * 1024;
export const DAY_MS = 86400000;

export const FREE_DEFAULTS = { totalMb: 3072, fileMb: 3072, asrMin: 60, keepDays: 7, windowDays: 30 };
export const LEGACY_DEFAULTS = { totalMb: 10240, fileMb: 3072, asrMin: 600, days: 365 };
export const STORAGE_GRACE_DAYS = 30;
export const STORE_PLAN_DAYS = 365;

export const STORE_PLANS = {
  store100: { quotaBytes: 100 * GIB, fileBytes: 3 * GIB, asrMin: 1200, label: '轻量存储 100G · 一年' },
  store500: { quotaBytes: 500 * GIB, fileBytes: 3 * GIB, asrMin: 6000, label: '中量存储 500G · 一年' },
  store1t: { quotaBytes: 1024 * GIB, fileBytes: 3 * GIB, asrMin: 12000, label: '大容量存储 1T · 一年' }
};

export const ASR_PACKS = {
  asr1000: { minutes: 1000, days: 365, label: '转写加购 · 1000 分钟' },
  asr3000: { minutes: 3000, days: 365, label: '转写加购 · 3000 分钟' },
  asr10000: { minutes: 10000, days: 365, label: '转写加购 · 10000 分钟' }
};

function pickPositive(env, key, fallback) {
  const v = Number(env && env[key]);
  return v > 0 ? v : fallback;
}

export function freePlan(env) {
  const totalMb = pickPositive(env, 'INGEST_FREE_TOTAL_MB', FREE_DEFAULTS.totalMb);
  const fileMb = pickPositive(env, 'INGEST_FREE_FILE_MB', FREE_DEFAULTS.fileMb);
  const asrMin = pickPositive(env, 'INGEST_FREE_ASR_MIN', FREE_DEFAULTS.asrMin);
  const keepDays = pickPositive(env, 'INGEST_FREE_KEEP_DAYS', FREE_DEFAULTS.keepDays);
  const windowDays = pickPositive(env, 'INGEST_FREE_DAYS', FREE_DEFAULTS.windowDays);
  return {
    tier: 'free', mode: 'free', paid: false, writeOk: true,
    quotaBytes: totalMb * MIB, fileBytes: fileMb * MIB, asrMin: asrMin,
    keepDays: keepDays, windowDays: Math.max(windowDays, keepDays)
  };
}

export function legacyPlan(env, until) {
  const totalMb = pickPositive(env, 'INGEST_PAID_TOTAL_MB', LEGACY_DEFAULTS.totalMb);
  const fileMb = pickPositive(env, 'INGEST_PAID_FILE_MB', LEGACY_DEFAULTS.fileMb);
  const asrMin = pickPositive(env, 'INGEST_PAID_ASR_MIN', LEGACY_DEFAULTS.asrMin);
  const days = pickPositive(env, 'INGEST_PAID_DAYS', LEGACY_DEFAULTS.days);
  return {
    tier: 'legacy_ingest', mode: 'legacy', paid: true, writeOk: true,
    quotaBytes: totalMb * MIB, fileBytes: fileMb * MIB, asrMin: asrMin,
    keepDays: days, windowDays: days, expiresAt: Number(until) || 0, graceUntil: 0
  };
}

/* 当前生效的存储档：存储档（含宽限） > 老精听包 > 免费。 */
export function resolveStoragePlan(env, opts) {
  const now = Number(opts.now) || Date.now();
  const user = opts.user || null;
  const row = opts.storageRow || null;
  if (row && STORE_PLANS[row.tier]) {
    const def = STORE_PLANS[row.tier];
    const expiresAt = Number(row.expires_at) || 0;
    const graceUntil = Number(row.grace_until) || (expiresAt + STORAGE_GRACE_DAYS * DAY_MS);
    if (expiresAt > now) {
      return {
        tier: row.tier, mode: 'wallet', paid: true, writeOk: true,
        quotaBytes: Number(row.quota_bytes) || def.quotaBytes,
        fileBytes: Number(row.file_bytes) || def.fileBytes,
        asrMin: def.asrMin, keepDays: 0, windowDays: 3650,
        expiresAt: expiresAt, graceUntil: graceUntil
      };
    }
    if (graceUntil > now) {
      return {
        tier: row.tier, mode: 'wallet', paid: true, writeOk: false, inGrace: true,
        quotaBytes: Number(row.quota_bytes) || def.quotaBytes,
        fileBytes: Number(row.file_bytes) || def.fileBytes,
        asrMin: def.asrMin, keepDays: 0, windowDays: 3650,
        expiresAt: expiresAt, graceUntil: graceUntil
      };
    }
  }
  if (user && Number(user.ingest_until) > now) return legacyPlan(env, user.ingest_until);
  return freePlan(env);
}

/* 新建任务时的保留截止时间。免费档先用入库 +7 天，转写完成时按「完成 +7 天」再写一次。 */
export function initialKeepUntil(plan, now) {
  const t = Number(now) || Date.now();
  if (plan.mode === 'wallet') return Number(plan.graceUntil) || t + STORE_PLAN_DAYS * DAY_MS;
  if (plan.mode === 'legacy') return t + (Number(plan.keepDays) || LEGACY_DEFAULTS.days) * DAY_MS;
  return t + (Number(plan.keepDays) || FREE_DEFAULTS.keepDays) * DAY_MS;
}

export function finishKeepUntil(plan, now) {
  const t = Number(now) || Date.now();
  if (plan.mode === 'free') return t + (Number(plan.keepDays) || FREE_DEFAULTS.keepDays) * DAY_MS;
  return initialKeepUntil(plan, t);
}

export function tierForQuota(quotaBytes) {
  const q = Number(quotaBytes) || 0;
  let best = 'store100';
  let bestQ = 0;
  for (const [k, v] of Object.entries(STORE_PLANS)) {
    if (q >= v.quotaBytes && v.quotaBytes > bestQ) { best = k; bestQ = v.quotaBytes; }
  }
  return best;
}

/* ---------- ASR 钱包 ---------- */

export async function loadAsrWallet(env, uid) {
  try {
    return await env.DB.prepare('SELECT * FROM asr_wallet WHERE user_id = ?').bind(uid).first();
  } catch (e) {
    return null;
  }
}

export function walletRemaining(wallet, now) {
  if (!wallet) return 0;
  if (!(Number(wallet.expires_at) > now)) return 0;
  return Math.max(0, Math.round(Number(wallet.remaining_sec) || 0));
}

async function addAsrLedger(env, uid, jobId, deltaSec, reason, now, orderId) {
  try {
    await env.DB.prepare(
      'INSERT INTO asr_ledger (user_id, job_id, delta_sec, reason, order_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(uid, jobId || null, deltaSec, String(reason || 'adjust'), orderId || null, now).run();
  } catch (e) { /* 账本写失败不挡主流程 */ }
}

/* 原子占额：只有余额足够且未过期才扣得掉。 */
export async function asrWalletReserve(env, uid, sec, now, jobId) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return true;
  const r = await env.DB.prepare(
    'UPDATE asr_wallet SET remaining_sec = remaining_sec - ?, updated_at = ? ' +
    'WHERE user_id = ? AND remaining_sec >= ? AND expires_at > ?'
  ).bind(n, now, uid, n, now).run();
  if (!(r && r.meta && r.meta.changes > 0)) return false;
  await addAsrLedger(env, uid, jobId, -n, 'reserve', now, null);
  return true;
}

export async function asrWalletRefund(env, uid, sec, now, reason, jobId) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return;
  await env.DB.prepare(
    'UPDATE asr_wallet SET remaining_sec = remaining_sec + ?, updated_at = ? WHERE user_id = ?'
  ).bind(n, now, uid).run();
  await addAsrLedger(env, uid, jobId, n, reason || 'refund', now, null);
}

/* 授予分钟：过期的旧余额先清掉；到期时间取「现有未过期到期日」与传入到期日的较晚者。 */
export async function asrWalletGrant(env, uid, sec, expiresAt, now, source, orderId) {
  const add = Math.max(0, Math.round(Number(sec) || 0));
  const exp = Number(expiresAt) || 0;
  const row = await loadAsrWallet(env, uid);
  if (!row) {
    await env.DB.prepare(
      'INSERT INTO asr_wallet (user_id, remaining_sec, expires_at, updated_at) VALUES (?, ?, ?, ?)'
    ).bind(uid, add, exp, now).run();
  } else {
    const live = Number(row.expires_at) > now;
    const base = live ? Math.max(0, Number(row.remaining_sec) || 0) : 0;
    const newExp = Math.max(live ? Number(row.expires_at) || 0 : 0, exp);
    await env.DB.prepare(
      'UPDATE asr_wallet SET remaining_sec = ?, expires_at = ?, updated_at = ? WHERE user_id = ?'
    ).bind(base + add, newExp, now, uid).run();
  }
  await addAsrLedger(env, uid, null, add, source || 'grant', now, orderId);
}

/* ---------- 存储档 / 加购包授予（订单确认后调用） ---------- */

export async function grantStorageOrder(env, uid, sku, now) {
  const def = STORE_PLANS[sku];
  if (!def) return null;
  const row = await env.DB.prepare('SELECT * FROM storage_plans WHERE user_id = ?').bind(uid).first();
  const live = !!(row && Number(row.expires_at) > now);
  const base = live ? Number(row.expires_at) : now;
  const expiresAt = base + STORE_PLAN_DAYS * DAY_MS;
  const graceUntil = expiresAt + STORAGE_GRACE_DAYS * DAY_MS;
  const quota = Math.max(live ? Number(row.quota_bytes) || 0 : 0, def.quotaBytes);
  const fileBytes = Math.max(live ? Number(row.file_bytes) || 0 : 0, def.fileBytes);
  const tier = tierForQuota(quota);
  if (!row) {
    await env.DB.prepare(
      'INSERT INTO storage_plans (user_id, tier, quota_bytes, file_bytes, expires_at, grace_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(uid, tier, quota, fileBytes, expiresAt, graceUntil, now).run();
  } else {
    await env.DB.prepare(
      'UPDATE storage_plans SET tier = ?, quota_bytes = ?, file_bytes = ?, expires_at = ?, grace_until = ?, updated_at = ? WHERE user_id = ?'
    ).bind(tier, quota, fileBytes, expiresAt, graceUntil, now, uid).run();
  }
  /* 续费 / 新购：现有未删任务保留期顺延到新到期日 + 宽限 */
  await env.DB.prepare(
    'UPDATE ingest_jobs SET keep_until = ? WHERE user_id = ? AND deleted_at IS NULL AND (keep_until IS NULL OR keep_until < ?)'
  ).bind(graceUntil, uid, graceUntil).run();
  await asrWalletGrant(env, uid, def.asrMin * 60, graceUntil, now, 'plan:' + sku, null);
  return { tier, quotaBytes: quota, expiresAt, graceUntil };
}

export async function grantAsrOrder(env, uid, sku, now, orderId) {
  const def = ASR_PACKS[sku];
  if (!def) return null;
  const row = await loadAsrWallet(env, uid);
  const live = !!(row && Number(row.expires_at) > now);
  const base = live ? Number(row.expires_at) : now;
  const expiresAt = base + def.days * DAY_MS;
  await asrWalletGrant(env, uid, def.minutes * 60, expiresAt, now, 'pack:' + sku, orderId || null);
  return { minutes: def.minutes, expiresAt };
}

/* ---------- 到期清理（每日 cron） ---------- */

export async function cleanupExpiredJobs(env, now, limit) {
  const cap = Math.max(1, Math.min(500, Number(limit) || 200));
  let rows = [];
  try {
    const r = await env.DB.prepare(
      'SELECT id, object_key, asr_parts FROM ingest_jobs WHERE deleted_at IS NULL AND keep_until IS NOT NULL AND keep_until <= ? ORDER BY keep_until LIMIT ?'
    ).bind(now, cap).all();
    rows = (r && r.results) || [];
  } catch (e) {
    return { removed: 0 };
  }
  let removed = 0;
  for (const row of rows) {
    if (env.SONG_R2 && row.object_key) {
      try { await env.SONG_R2.delete(row.object_key); } catch (e) { }
    }
    if (env.SONG_R2 && row.asr_parts) {
      let parts = [];
      try { parts = JSON.parse(row.asr_parts); } catch (e) { parts = []; }
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (p && p.key) { try { await env.SONG_R2.delete(p.key); } catch (e) { } }
        }
      }
    }
    await env.DB.prepare(
      'UPDATE ingest_jobs SET status = ?, deleted_at = ?, updated_at = ? WHERE id = ?'
    ).bind('deleted', now, now, row.id).run();
    removed += 1;
  }
  return { removed: removed };
}

/* ---------- 精听额度公共函数（原在 index.js，W78 拆出） ---------- */

export const INGEST_MB = 1024 * 1024;
export const INGEST_WARN_RATIO = 0.95;
export const INGEST_STOP_RATIO = 0.98;

export async function ingestAccount(env, uid) {
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(uid).first();
  const now = Date.now();
  let storageRow = null;
  try {
    storageRow = await env.DB.prepare('SELECT * FROM storage_plans WHERE user_id = ?').bind(uid).first();
  } catch (err) { storageRow = null; }
  const plan = resolveStoragePlan(env, { user, storageRow, now });
  const paid = !!plan.paid;
  const limits = {
    totalMb: Math.round(plan.quotaBytes / INGEST_MB),
    fileMb: Math.round(plan.fileBytes / INGEST_MB),
    asrMin: plan.asrMin,
    days: plan.windowDays
  };
  /* W109：加购的 ASR 钱包对所有档位都可见，基础额度用完时可以接着扣钱包。 */
  const wallet = await loadAsrWallet(env, uid).catch(() => null);
  const gift = Math.max(0, Number(user && user.ingest_gift_sec) || 0);
  return { user, paid, plan, limits, wallet, gift, freeCap: (Number(plan.asrMin) || 0) * 60 + gift };
}

/* bytes 只算还在保存期内的文件；秒数按时间窗算所有转写过的任务。 */
export async function ingestUsed(env, uid, days, skipId) {
  const now = Date.now();
  const since = now - days * 86400000;
  const row = await env.DB.prepare(
    'SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL AND COALESCE(keep_until, created_at + ?) > ? THEN bytes ELSE 0 END),0) AS bytes, ' +
    'COALESCE(SUM(CASE WHEN COALESCE(asr_source, \'\') != \'wallet\' THEN audio_seconds ELSE 0 END),0) AS secs ' +
    'FROM ingest_jobs WHERE user_id = ? AND created_at >= ? AND id != ?'
  ).bind(days * 86400000, now, uid, since, skipId || '').first();
  return { bytes: Number(row && row.bytes) || 0, seconds: Number(row && row.secs) || 0 };
}

export function ingestFreeOn(env) {
  return String(env.INGEST_FREE === undefined ? '1' : env.INGEST_FREE) !== '0';
}

export function ingestFreeUsed(user) {
  return Math.max(0, Number(user && user.ingest_free_sec) || 0);
}

export function ingestMb(bytes) {
  return Math.round(bytes / INGEST_MB * 10) / 10;
}

export function ingestQuotaState(usedSec, capSec) {
  const cap = Math.max(1, Number(capSec) || 0);
  const used = Math.max(0, Number(usedSec) || 0);
  const ratio = used / cap;
  return {
    used: used, cap: cap, ratio: ratio,
    percent: Math.min(100, Math.round(ratio * 100)),
    remaining: Math.max(0, cap - used),
    warn: ratio >= INGEST_WARN_RATIO && ratio < INGEST_STOP_RATIO,
    stop: ratio >= INGEST_STOP_RATIO
  };
}

export function walletQuotaState(wallet, now) {
  const remaining = walletRemaining(wallet, now);
  return {
    used: 0, cap: Math.max(1, remaining), ratio: remaining > 0 ? 0 : 1,
    percent: remaining > 0 ? 0 : 100, remaining: remaining, warn: false, stop: remaining <= 0
  };
}

export async function ingestReserveFree(env, uid, add, cap) {
  const n = Math.max(0, Math.round(Number(add) || 0));
  if (!n) return true;
  const r = await env.DB.prepare(
    'UPDATE users SET ingest_free_sec = ingest_free_sec + ? ' +
    'WHERE id = ? AND ingest_free_sec + ? <= ?'
  ).bind(n, uid, n, cap).run();
  return !!(r && r.meta && Number(r.meta.changes) > 0);
}

export async function ingestAdjustFree(env, uid, delta) {
  const d = Math.round(Number(delta) || 0);
  if (!d) return;
  await env.DB.prepare(
    'UPDATE users SET ingest_free_sec = CASE WHEN ingest_free_sec + ? < 0 THEN 0 ' +
    'ELSE ingest_free_sec + ? END WHERE id = ?'
  ).bind(d, d, uid).run();
}

/* 任务失败时退回预占时长：钱包退回钱包，免费档退回免费额度。 */
export async function ingestReleaseReserved(env, uid, jobId, row) {
  const reserved = Math.max(0, Number(row && row.reserved_seconds) || 0);
  if (!reserved) return;
  if (row && row.asr_source === 'wallet') {
    await asrWalletRefund(env, uid, reserved, Date.now(), 'release', jobId);
  } else {
    await ingestAdjustFree(env, uid, -reserved);
  }
  await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = 0 WHERE id = ?')
    .bind(jobId).run();
}
