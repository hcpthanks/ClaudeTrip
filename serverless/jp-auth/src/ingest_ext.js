'use strict';

/* W78 补齐（Phase 3）：
   - /song-audio 私有媒体签名（ingest/ 前缀之外仍公开：演示、主题音频、编曲）；
   - 同用户 SHA-256 去重缓存（表 ingest_media_cache）；
   - 转写重试上限、并发队列（排队任务由轮询 / 定时任务补发）；
   - 后台成本告警指标计算。
   独立成模块，index.js 只做接线，避免主文件继续膨胀。 */

import { asrWalletRefund, ingestAdjustFree } from './entitlements.js';

export const INGEST_MAX_RETRY = 3;
export const DEFAULT_MAX_CONCURRENT = 20;
export const DEFAULT_USER_CONCURRENT = 2;
export const MEDIA_SIGN_TTL_SEC = 24 * 3600;
export const QWEN_PART_MAX_SEC = 300;
export const QWEN_FILETRANS_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const ASR_CRON_ORIGIN = 'https://api.hcpthanks.ccwu.cc';

/* 同步接口单次硬上限 300 秒；300–600 秒由浏览器拆成 ≤300 秒的音轨段（每段一行）。
   返回 [{key,start_ms,bytes}]；空串 / 脏数据按空数组处理。 */
export function parseAsrParts(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch (e) { return []; }
  }
  if (!Array.isArray(v)) return [];
  return v.filter((p) => p && typeof p.key === 'string' && p.key)
    .map((p) => ({
      key: p.key,
      start_ms: Math.max(0, Math.round(Number(p.start_ms) || 0)),
      bytes: Math.max(0, Math.round(Number(p.bytes) || 0))
    }));
}

export function partKeyOf(key, i) {
  return String(key || '').replace(/\.[^.]+$/, '') + '.p' + Number(i) + '.m4a';
}

/* ---------- 媒体签名 ---------- */

export async function hmacB64(secret, payload) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let s = '';
  for (let i = 0; i < sig.length; i++) s += String.fromCharCode(sig[i]);
  return btoa(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function isPrivateMediaKey(key) {
  const k = String(key || '');
  return k.indexOf('ingest/') === 0 || k.indexOf('practice/') === 0 || k.indexOf('exports/') === 0
    || k.indexOf('manifests/') === 0
    || (k.indexOf('tts/') === 0 && k.indexOf('tts/preset/') !== 0);
}

function mediaPayload(key, exp) {
  return 'media:' + key + ':' + exp;
}

export async function signedMediaPath(secret, key, ttlSec, nowMs) {
  const now = Number(nowMs) || Date.now();
  const exp = Math.floor((now + (ttlSec || MEDIA_SIGN_TTL_SEC) * 1000) / 1000);
  const sig = await hmacB64(secret, mediaPayload(key, exp));
  return '/song-audio/' + key + '?e=' + exp + '&s=' + sig;
}

export async function verifyMediaQuery(secret, key, url, nowMs) {
  if (!secret) return false;
  const exp = Number(url.searchParams.get('e') || 0);
  const sig = String(url.searchParams.get('s') || '');
  if (!exp || exp * 1000 < (Number(nowMs) || Date.now()) || !sig) return false;
  return sameText(sig, await hmacB64(secret, mediaPayload(key, exp)));
}

/* ---------- P3 练习录音：短签名绑 uid（默认 300 秒） ---------- */

export const PRACTICE_AUDIO_SIGN_TTL_SEC = 300;

function practiceAudioPayload(key, uid, exp) {
  return 'paudio:' + key + ':' + uid + ':' + exp;
}

export async function signedPracticeAudioPath(secret, key, uid, ttlSec, nowMs) {
  if (!secret || !key || !uid) return '';
  const now = Number(nowMs) || Date.now();
  const exp = Math.floor((now + (ttlSec || PRACTICE_AUDIO_SIGN_TTL_SEC) * 1000) / 1000);
  const sig = await hmacB64(secret, practiceAudioPayload(key, uid, exp));
  return '/song-audio/' + key + '?e=' + exp + '&u=' + encodeURIComponent(uid) + '&s=' + sig;
}

export async function verifyPracticeAudioQuery(secret, key, url, nowMs) {
  if (!secret) return false;
  const exp = Number(url.searchParams.get('e') || 0);
  const uid = String(url.searchParams.get('u') || '');
  const sig = String(url.searchParams.get('s') || '');
  if (!exp || exp * 1000 < (Number(nowMs) || Date.now()) || !sig || !uid) return false;
  return sameText(sig, await hmacB64(secret, practiceAudioPayload(key, uid, exp)));
}

/* ingest/ / practice/ / exports/ 下的文件要签名或带管理员密钥；其他前缀（demo/、topics/、songs/）照旧公开。
   practice/ 同时接受绑 uid 的短签名（?e=&u=&s=）与通用媒体签名（内部 ASR 取文件用）。 */
export async function mediaAccessOk(env, key, url, request) {
  if (!isPrivateMediaKey(key)) return true;
  const admin = String((request && request.headers.get('X-Admin-Key')) || '');
  if (env.ADMIN_KEY && sameText(admin, String(env.ADMIN_KEY))) return true;
  const secret = String(env.AUTH_SECRET || '');
  if (await verifyMediaQuery(secret, key, url, Date.now())) return true;
  if (String(key || '').indexOf('practice/') === 0) return verifyPracticeAudioQuery(secret, key, url, Date.now());
  return false;
}

function lowKeyOf(key) {
  const s = String(key || '');
  const i = s.lastIndexOf('.');
  if (i < 0) return '';
  const ext = s.slice(i + 1).toLowerCase();
  if (/^(mp4|mov|m4v|webm|mkv)$/.test(ext)) return s.slice(0, i) + '.540.mp4';
  if (/^(mp3|m4a|aac|wav|ogg|flac)$/.test(ext)) return s.slice(0, i) + '.96k.m4a';
  return '';
}

/* 给精听页的两个路径（原片 / 低码率副本），带 24 小时签名 */
export async function mediaLinks(env, key, nowMs) {
  const secret = String(env.AUTH_SECRET || '');
  if (!secret || !key) return null;
  const up = await signedMediaPath(secret, key, MEDIA_SIGN_TTL_SEC, nowMs);
  const lowKey = lowKeyOf(key);
  const low = lowKey ? await signedMediaPath(secret, lowKey, MEDIA_SIGN_TTL_SEC, nowMs) : '';
  return { up: up, low: low };
}

/* Worker 侧给 DashScope 的拉流地址，同样签名 */
export async function signedMediaUrl(env, request, key, ttlSec) {
  const base = String(env.MEDIA_BASE || '').replace(/\/+$/, '') || new URL(request.url).origin;
  const secret = String(env.AUTH_SECRET || '');
  if (!secret) return base + '/song-audio/' + key;
  return base + await signedMediaPath(secret, key, ttlSec || MEDIA_SIGN_TTL_SEC, Date.now());
}

/* ---------- 同用户去重缓存 ---------- */

export function cleanSha(v) {
  const s = String(v || '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(s) ? s : '';
}

export async function findMediaCache(env, uid, sha, nowMs) {
  if (!sha) return null;
  try {
    return await env.DB.prepare(
      'SELECT j.id, j.status, j.cue_count, j.name FROM ingest_media_cache c ' +
      'JOIN ingest_jobs j ON j.id = c.job_id ' +
      "WHERE c.user_id = ? AND c.sha256 = ? AND j.user_id = ? AND j.deleted_at IS NULL AND j.status = 'ready' " +
      'AND (j.keep_until IS NULL OR j.keep_until > ?)'
    ).bind(uid, sha, uid, nowMs).first() || null;
  } catch (e) {
    return null;
  }
}

export async function writeMediaCache(env, uid, sha, jobId, nowMs) {
  if (!sha || !jobId) return;
  try {
    await env.DB.prepare(
      'INSERT INTO ingest_media_cache (user_id, sha256, job_id, created_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT(user_id, sha256) DO UPDATE SET job_id = excluded.job_id, created_at = excluded.created_at'
    ).bind(uid, sha, jobId, nowMs).run();
  } catch (e) { /* 表还没建时不影响主流程 */ }
}

export async function bumpCacheHit(env, jobId) {
  try {
    await env.DB.prepare('UPDATE ingest_jobs SET cache_hit = COALESCE(cache_hit, 0) + 1 WHERE id = ?')
      .bind(jobId).run();
  } catch (e) { }
}

/* ---------- 重试上限 / 并发队列 ---------- */

export function retryBlocked(row) {
  return !!(row && row.status === 'failed' && (Number(row.retry_count) || 0) >= INGEST_MAX_RETRY);
}

export async function concurrencyState(env, uid, excludeId) {
  const maxGlobal = Math.max(1, parseInt(env.INGEST_MAX_CONCURRENT, 10) || DEFAULT_MAX_CONCURRENT);
  const maxUser = Math.max(1, parseInt(env.INGEST_USER_CONCURRENT, 10) || DEFAULT_USER_CONCURRENT);
  const ex = String(excludeId || '');
  const g = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM ingest_jobs WHERE status = 'asr' AND id != ?"
  ).bind(ex).first().catch(() => null);
  const u = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM ingest_jobs WHERE status = 'asr' AND user_id = ? AND id != ?"
  ).bind(uid, ex).first().catch(() => null);
  const active = Number(g && g.n) || 0;
  const mine = Number(u && u.n) || 0;
  return { active: active, mine: mine, maxGlobal: maxGlobal, maxUser: maxUser,
    full: active >= maxGlobal || mine >= maxUser };
}

async function releaseOnFail(env, uid, id, row, est) {
  const source = row.asr_source || '';
  if (source === 'wallet') await asrWalletRefund(env, uid, est, Date.now(), 'release', id);
  else if (source === 'free') await ingestAdjustFree(env, uid, -est);
  else return;
  await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = 0 WHERE id = ?').bind(id).run();
}

/* 提交识别（额度已在调用前占好）。deps 由 index.js 传入：
   submit / fun / markFailed 与四个模型常量。after 只在刚提交时传，用于回额度进度。 */
export async function dispatchIngestAsr(env, uid, row, request, deps, after) {
  const id = row.id;
  const est = Math.max(0, Number(row.reserved_seconds) || 0);
  const bytes = Math.max(0, Number(row.bytes) || 0);
  const maxBytes = Number(deps.filetransMaxBytes) > 0 ? Number(deps.filetransMaxBytes) : QWEN_FILETRANS_MAX_BYTES;
  const extra = after ? { quotaWarn: after.warn, usedPercent: after.percent, remainingSeconds: after.remaining } : {};
  const now = Date.now();
  try {
    await env.DB.prepare('UPDATE ingest_jobs SET started_at = COALESCE(started_at, ?) WHERE id = ?')
      .bind(now, id).run();
  } catch (e) { }
  /* 单次 filetrans 规格 ≤2GB（同步同样 ≤2GB）。>2GB 应在浏览器先压缩再上传；
     这里兜底拦住，别把原文件送出去白跑一趟。 */
  if (bytes > maxBytes) {
    await releaseOnFail(env, uid, id, row, est);
    const err = '文件超过 2GB，请先在页面压缩后再上传';
    await deps.markFailed(env, id, 'failed', err);
    return { status: 413, payload: { ok: false, code: 'need_compress', error: err, limitBytes: maxBytes } };
  }
  const partMax = Number(deps.qwenPartMaxSec) > 0 ? Number(deps.qwenPartMaxSec) : QWEN_PART_MAX_SEC;
  const parts = parseAsrParts(row.asr_parts);
  /* 同步快路：≤300 秒直接一次；300–600 秒必须带 2–3 段 ≤300 秒的音轨段。 */
  const syncByParts = est > partMax && parts.length >= 2;
  if (est > 0 && est <= deps.qwenMaxSec && (est <= partMax || syncByParts)) {
    await env.DB.prepare(
      'UPDATE ingest_jobs SET status = ?, asr_task_id = ?, model = ?, error = NULL, updated_at = ? WHERE id = ?'
    ).bind('asr', '', deps.qwenModel, now, id).run();
    return { status: 200, payload: Object.assign({ ok: true, id, status: 'asr' }, extra) };
  }
  const fileUrl = await signedMediaUrl(env, request, row.object_key);
  let usedModel = deps.filetransModel;
  let sub = await deps.submit(env, usedModel, row, fileUrl);
  if (!sub.ok || !sub.taskId) {
    usedModel = deps.asrModel;
    sub = await deps.fun(env, row, fileUrl);
  }
  if (sub.ok && sub.taskId) {
    await env.DB.prepare(
      'UPDATE ingest_jobs SET status = ?, asr_task_id = ?, model = ?, error = NULL, updated_at = ? WHERE id = ?'
    ).bind('asr', sub.taskId, usedModel, now, id).run();
    return { status: 200, payload: Object.assign({ ok: true, id, status: 'asr' }, extra) };
  }
  await releaseOnFail(env, uid, id, row, est);
  const d = sub.d;
  const err = (d && (d.message || (d.output && d.output.message))) || ('提交失败 ' + sub.status);
  await deps.markFailed(env, id, 'failed', err);
  return { status: 502, payload: { ok: false, error: String(err) } };
}

async function claimQueued(env, id) {
  const r = await env.DB.prepare(
    "UPDATE ingest_jobs SET status = 'asr', queued_at = NULL, updated_at = ? WHERE id = ? AND status = 'queued'"
  ).bind(Date.now(), id).run();
  return !!(r.meta && r.meta.changes);
}

/* 排队任务：容量够就抢占并提交，否则继续保持 queued */
export async function resumeQueued(env, uid, row, request, deps) {
  const conc = await concurrencyState(env, uid, row.id);
  if (conc.full) return { status: 200, payload: { ok: true, id: row.id, status: 'queued' } };
  if (!(await claimQueued(env, row.id))) {
    const cur = await env.DB.prepare('SELECT status FROM ingest_jobs WHERE id = ?').bind(row.id).first();
    return { status: 200, payload: { ok: true, id: row.id, status: (cur && cur.status) || 'asr' } };
  }
  const out = await dispatchIngestAsr(env, uid, row, request, deps, null);
  if (out.status !== 200) {
    return { status: 200, payload: { ok: false, id: row.id, status: 'failed', error: out.payload.error || '转写失败' } };
  }
  return out;
}

/* 定时任务补发（客户端已关页时，排队任务靠 cron 兜底） */
export async function dispatchQueuedJobs(env, deps, limit) {
  let rows = [];
  try {
    const q = await env.DB.prepare(
      "SELECT * FROM ingest_jobs WHERE status = 'queued' AND deleted_at IS NULL ORDER BY queued_at LIMIT ?"
    ).bind(Math.max(1, Number(limit) || 5)).all();
    rows = q.results || [];
  } catch (e) {
    return 0;
  }
  let n = 0;
  const req = new Request(ASR_CRON_ORIGIN + '/ingest-asr');
  for (const row of rows) {
    const conc = await concurrencyState(env, row.user_id, row.id);
    if (conc.full) break;
    if (!(await claimQueued(env, row.id))) continue;
    const out = await dispatchIngestAsr(env, row.user_id, row, req, deps, null);
    if (out.status === 200) n++;
  }
  return n;
}

/* ---------- 成本告警（对齐 成本警告表格_20261219：失败率 >5%、去重命中 <70%、重试 ≥3、排队 >300s） ---------- */

/* 后台统计用：读当前队列 / 并发 / 排队时长，并与本期聚合一起算出告警 */
export async function ingestCostSummary(env, agg, todaySec, cny) {
  let q = {};
  try {
    q = (await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM ingest_jobs WHERE deleted_at IS NULL AND status = 'queued') AS queued, " +
      "(SELECT COUNT(*) FROM ingest_jobs WHERE deleted_at IS NULL AND status = 'asr') AS active, " +
      '(SELECT COALESCE(AVG(started_at - queued_at),0) FROM ingest_jobs ' +
      'WHERE queued_at IS NOT NULL AND started_at IS NOT NULL) AS wait_ms'
    ).first()) || {};
  } catch (e) { q = {}; }
  return buildCostAlerts({
    jobs: Number(agg && agg.n) || 0, failed: Number(agg && agg.failed) || 0,
    hits: Number(agg && agg.hits) || 0, retries: Number(agg && agg.retries) || 0,
    retryMax: Number(agg && agg.retryMax) || 0,
    queued: Number(q.queued) || 0, active: Number(q.active) || 0,
    avgWaitSec: (Number(q.wait_ms) || 0) / 1000,
    todayCny: cny(todaySec), dailyWarnCny: Number(env.INGEST_DAILY_WARN_CNY || 10)
  });
}

export function buildCostAlerts(input) {
  const jobs = Number(input.jobs) || 0;
  const failed = Number(input.failed) || 0;
  const hits = Number(input.hits) || 0;
  const retryMax = Number(input.retryMax) || 0;
  const queued = Number(input.queued) || 0;
  const active = Number(input.active) || 0;
  const waitSec = Number(input.avgWaitSec) || 0;
  const todayCny = Number(input.todayCny) || 0;
  const dailyWarn = Number(input.dailyWarnCny) || 0;
  const alerts = [];
  const failRate = jobs > 0 ? failed / jobs : 0;
  const hitRate = (jobs + hits) > 0 ? hits / (jobs + hits) : 0;
  if (jobs > 0 && failRate > 0.05) {
    alerts.push({ code: 'fail_rate', level: 'warn', text: '转写失败率 ' + Math.round(failRate * 100) + '%（超过 5%）' });
  }
  if (retryMax > 0) {
    alerts.push({ code: 'retry_cap', level: 'warn', text: retryMax + ' 个任务重试达到上限（≥3 次）' });
  }
  if (jobs + hits >= 10 && hitRate < 0.7) {
    alerts.push({ code: 'cache_hit', level: 'info', text: 'ASR 去重命中率 ' + Math.round(hitRate * 100) + '%（低于 70%）' });
  }
  if (queued > 0) {
    alerts.push({ code: 'queue', level: 'info', text: '当前 ' + queued + ' 个排队、' + active + ' 个在转写' });
  }
  if (waitSec > 300) {
    alerts.push({ code: 'queue_wait', level: 'warn', text: '平均排队 ' + Math.round(waitSec) + ' 秒（超过 300 秒）' });
  }
  if (dailyWarn > 0 && todayCny > dailyWarn) {
    alerts.push({ code: 'daily_cost', level: 'warn', text: '今日转写成本 ¥' + todayCny + '（超过 ¥' + dailyWarn + '）' });
  }
  return { jobs: jobs, failed: failed, failedRate: failRate, hits: hits, hitRate: hitRate,
    retries: Number(input.retries) || 0, retryMax: retryMax, queued: queued, active: active,
    avgWaitSec: waitSec, todayCny: todayCny, alerts: alerts };
}
