'use strict';

/* W88 / 阶段二 S1：打字练习成绩服务端复核（POST /typing/attempts）与进度查询（GET /typing/progress）。
 *
 * 判分唯一真源是 build/typing_engine.js 与 build/typing_kana.js；src/ 下是逐字副本
 * （test-typing-engine-sync.mjs 比较 sha256；改引擎先改生成器再拷贝）。
 * mode：ja = romaji | kana（かな IME 整句上屏，比对 reading / display），zh = direct。
 *
 * 答案快照来源：Worker 直接 fetch 站点静态 JSON
 *   `${TYPING_ITEMS_BASE || SITE_URL}/assets/typing/items_<lang>.json`
 * 按 lang 在 isolate 内存缓存 120 秒；快照拉不到时返回 503 拒绝写入，不放行客户端分数。
 * （不选 R2 typing/items/<lang>.json：省掉构建后的上传步骤，快照随站点 docs 发布同步更新。）
 *
 * 请求里的 accuracy / cpm / errors 一律忽略，由 replay / score 重算后落库。
 * item_id 仍是 `<lang>:<sentence_id>@<item_version>`；找不到 400 unknown_item，
 * 版本不一致 400 stale_item（前端收到后退回本机结果展示，不重试）。
 * 限流：按用户上海自然日已落库条数（typing_attempts.user_id + created_at），默认 2000 / 日，超限 429。
 * idem_key 沿用 migrate-w80.sql 的全局 UNIQUE：UUID 碰撞可忽略，不重建表。
 */

import './typing_engine.js';
import './typing_kana.js';

const TE = globalThis.TypingEngine;
const KN = globalThis.TypingKana;
const LANGS = new Set(['ja', 'zh']);
const MODES = new Set(['romaji', 'kana', 'direct']);
export const TYPING_DAILY_ANON_DEFAULT = 10;
export const TYPING_DAILY_REG_DEFAULT = 20;
export const TYPING_DAILY_PASS_DEFAULT = 1000;
const SNAPSHOT_TTL_MS = 120 * 1000;
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const SNAPSHOT_CACHE = new Map();

function envNum(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function clampNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

function round2(v) { return Math.round(v * 100) / 100; }

function fail(status, code, error, extra) {
  return Object.assign({ ok: false, status, code, error }, extra || {});
}

export function dayStartShanghai(ms) {
  return ms - ((ms + SHANGHAI_OFFSET_MS) % DAY_MS);
}

export function typingDailyLimit(env, tier) {
  if (tier === 'anon') return envNum(env && env.TYPING_DAILY_ANON, TYPING_DAILY_ANON_DEFAULT);
  if (tier === 'paid' || tier === 'pass') return envNum(env && env.TYPING_DAILY_PASS, TYPING_DAILY_PASS_DEFAULT);
  return envNum(env && env.TYPING_DAILY_REG, envNum(env && env.TYPING_DAILY, TYPING_DAILY_REG_DEFAULT));
}

export function typingDay(now) {
  return new Date(now + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

export function resetTypingSnapshotCache() {
  SNAPSHOT_CACHE.clear();
}

function splitItemId(id) {
  const m = /^(.*)@(\d+)$/.exec(String(id || ''));
  if (!m) return { base: String(id || ''), version: null };
  return { base: m[1], version: Number(m[2]) };
}

export function modeAllowed(lang, mode) {
  if (lang === 'ja') return mode === 'romaji' || mode === 'kana';
  return mode === 'direct';
}

/* 只收输入与来源字段；accuracy / cpm / errors 由 gradeAttempt 重算，不读请求里的值。 */
export function validateAttempt(body) {
  const b = body || {};
  if (typeof b.item_id !== 'string' || !b.item_id || b.item_id.length > 120) return { error: 'item_id 不合法' };
  if (typeof b.sentence_id !== 'string' || !b.sentence_id || b.sentence_id.length > 160) return { error: 'sentence_id 不合法' };
  if (!LANGS.has(b.lang)) return { error: 'lang 不合法' };
  if (!MODES.has(b.mode)) return { error: 'mode 不合法' };
  if (typeof b.input_text !== 'string' || b.input_text.length > 2000) return { error: 'input_text 不合法' };
  if (typeof b.idem_key !== 'string' || !b.idem_key || b.idem_key.length > 80) return { error: 'idem_key 不合法' };
  const duration = clampNum(b.duration_ms, 1, 3600000);
  if (duration === null) return { error: '数值越界' };
  const version = b.item_version == null || b.item_version === '' ? 1 : clampNum(b.item_version, 1, 1000000);
  if (version === null || !Number.isInteger(version)) return { error: 'item_version 不合法' };
  let strictErrors = 0;
  if (b.strict_errors != null && b.strict_errors !== '') {
    strictErrors = clampNum(b.strict_errors, 0, 200);
    if (strictErrors === null || !Number.isInteger(strictErrors)) return { error: 'strict_errors 不合法' };
  }
  return {
    ok: true,
    row: {
      item_id: b.item_id,
      sentence_id: b.sentence_id,
      skill: 'write',
      lang: b.lang,
      mode: b.mode,
      input_text: b.input_text,
      duration_ms: Math.round(duration),
      item_version: version,
      strict_errors: strictErrors,
      idem_key: b.idem_key
    }
  };
}

function snapshotUrl(env, lang) {
  const base = String((env && (env.TYPING_ITEMS_BASE || env.SITE_URL)) || '').replace(/\/+$/, '');
  return base ? base + '/assets/typing/items_' + lang + '.json' : '';
}

function normalizeSnapshot(lang, raw) {
  if (!raw || raw.lang !== lang || !Array.isArray(raw.items)) throw new Error('snapshot invalid');
  const byId = new Map();
  const byBase = new Map();
  for (const it of raw.items) {
    if (!it || typeof it.id !== 'string' || !it.id) continue;
    if (typeof it.sentence_id !== 'string' || typeof it.display !== 'string') continue;
    const item = Object.assign({}, it, { lang: lang, item_version: Number(it.item_version) || 1 });
    byId.set(item.id, item);
    byBase.set(splitItemId(item.id).base, item);
  }
  if (!byId.size) throw new Error('snapshot empty');
  return { byId: byId, byBase: byBase };
}

async function loadSnapshot(env, lang, deps) {
  const url = snapshotUrl(env, lang);
  if (!url) throw new Error('snapshot url not configured');
  const now = deps.now ? deps.now() : Date.now();
  const hit = SNAPSHOT_CACHE.get(lang);
  if (hit && hit.url === url && now - hit.at < SNAPSHOT_TTL_MS) return hit.data;
  const doFetch = deps.fetch || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) throw new Error('fetch unavailable');
  const res = await doFetch(url, { headers: { Accept: 'application/json' } });
  if (!res || !res.ok) throw new Error('snapshot http ' + (res ? res.status : 'err'));
  const data = normalizeSnapshot(lang, await res.json());
  SNAPSHOT_CACHE.set(lang, { url: url, at: now, data: data });
  return data;
}

export function replayRomaji(units, inputText) {
  let st = { unit: 0, typed: '', totalKeys: 0, correctKeys: 0, errors: 0, done: false };
  for (const ch of String(inputText == null ? '' : inputText)) {
    if (st.done) break;
    st = TE.feed(st, units, ch).state;
  }
  return st;
}

export function gradeAttempt(item, row) {
  const minutes = Math.max(row.duration_ms / 60000, 1e-6);
  const strict = Number(row.strict_errors) || 0;
  if (row.mode === 'romaji') {
    const st = replayRomaji(item.units || [], row.input_text);
    /* R3：打错又改对的键不在 input_text 里，错键次数走 strict_errors 一起计入 errors 与准确率 */
    const total = st.totalKeys + strict;
    return {
      accuracy: total ? round2(st.correctKeys / total * 100) : 0,
      errors: st.errors + strict,
      cpm: Math.round(st.unit / minutes),
      unit: st.unit
    };
  }
  if (row.mode === 'kana') {
    const sc = KN.scoreWhole(item, row.input_text);
    const errors = sc.errors + strict;
    const total = Math.max(sc.total || sc.matched || 0, 1);
    return {
      accuracy: round2(Math.max(0, 1 - errors / total) * 100),
      errors: errors,
      cpm: Math.round(sc.matched / minutes),
      unit: sc.matched,
      target: sc.target
    };
  }
  const s = TE.score(item.display, row.input_text, 'zh', item.grading_config);
  const errors = s.errors + strict;
  const total = Math.max(s.total || s.matched || 0, 1);
  const accuracy = Math.max(0, 1 - errors / total) * 100;
  return {
    accuracy: round2(accuracy),
    errors: errors,
    cpm: Math.round(s.matched / minutes),
    unit: s.matched
  };
}

function resolveItem(snap, row) {
  const exact = snap.byId.get(row.item_id);
  if (exact) {
    if ((Number(exact.item_version) || 1) !== row.item_version) {
      return fail(400, 'stale_item', '题目版本已更新，请刷新后重练');
    }
    return { item: exact };
  }
  const base = splitItemId(row.item_id).base;
  if (snap.byBase.has(base)) return fail(400, 'stale_item', '题目版本已更新，请刷新后重练');
  return fail(400, 'unknown_item', '题目不存在');
}

async function overRateLimit(env, uid, now, tier) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM typing_attempts WHERE user_id = ? AND created_at >= ?'
  ).bind(uid, dayStartShanghai(now)).first();
  return ((row && row.n) || 0) >= typingDailyLimit(env, tier || 'registered');
}

async function sha256Hex(s) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s || '')));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function anonTypingKey(fp, ip) {
  return sha256Hex(String(fp || '').trim() + '|' + String(ip || '').trim());
}

async function anonUsed(env, key, now) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM typing_anon_attempts WHERE fp_key = ? AND day = ?'
  ).bind(key, typingDay(now)).first();
  return (row && row.n) || 0;
}

export async function typingQuota(env, opts) {
  const o = opts || {};
  const now = o.now ? o.now() : Date.now();
  const anon = !o.uid;
  const tier = anon ? 'anon' : (o.tier || 'registered');
  const limit = typingDailyLimit(env, tier);
  let used = 0;
  try {
    if (anon) {
      if (!o.fp) return fail(400, 'device_required', '缺少设备标识');
      const key = await anonTypingKey(o.fp, o.ip);
      used = await anonUsed(env, key, now);
    } else {
      const row = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM typing_attempts WHERE user_id = ? AND created_at >= ?'
      ).bind(o.uid, dayStartShanghai(now)).first();
      used = (row && row.n) || 0;
    }
  } catch (e) {
    return fail(503, 'db_unavailable', '服务暂时不可用，稍后再试');
  }
  return { ok: true, tier: tier, used: used, limit: limit, left: Math.max(0, limit - used) };
}

export async function saveTypingAttempt(env, uid, body, deps) {
  const opts = deps || {};
  const anon = !uid;
  const tier = anon ? 'anon' : (opts.tier || 'registered');
  const v = validateAttempt(body);
  if (!v.ok) return fail(400, 'bad_request', v.error);
  const row = v.row;
  if (!modeAllowed(row.lang, row.mode)) return fail(400, 'bad_request', 'mode 不合法');
  const now = opts.now ? opts.now() : Date.now();
  let akey = '';
  if (anon) {
    const fp = String(opts.fp || '').trim().slice(0, 120);
    if (!fp) return fail(400, 'device_required', '缺少设备标识');
    akey = await anonTypingKey(fp, opts.ip || '');
  }
  let over = false;
  let anonCount = 0;
  try {
    if (anon) {
      anonCount = await anonUsed(env, akey, now);
      over = anonCount >= typingDailyLimit(env, tier);
    } else {
      over = await overRateLimit(env, uid, now, tier);
    }
  } catch (e) {
    return fail(503, 'db_unavailable', '服务暂时不可用，稍后再试');
  }
  if (over) {
    const retryAfter = Math.max(1, Math.ceil((dayStartShanghai(now) + DAY_MS - now) / 1000));
    return fail(429, 'rate_limited', '今天的打字练习次数用完了，明天再来吧', { retryAfter: retryAfter });
  }
  let snap;
  try {
    snap = await loadSnapshot(env, row.lang, opts);
  } catch (e) {
    return fail(503, 'snapshot_unavailable', '题目快照暂时不可用，稍后再试');
  }
  const found = resolveItem(snap, row);
  if (!found.item) return found;
  const item = found.item;
  if (item.lang !== row.lang || item.sentence_id !== row.sentence_id) {
    return fail(400, 'item_mismatch', '题目与提交内容不匹配');
  }
  if (row.mode === 'romaji' && (!Array.isArray(item.units) || !item.units.length)) {
    return fail(400, 'unknown_item', '题目不存在');
  }
  if (row.mode === 'kana' && !item.reading && !item.display) {
    return fail(400, 'unknown_item', '题目不存在');
  }
  const g = gradeAttempt(item, row);
  if (anon) {
    let changes = 0;
    try {
      const res = await env.DB.prepare(
        'INSERT OR IGNORE INTO typing_anon_attempts (idem_key, fp_key, day, created_at) VALUES (?, ?, ?, ?)'
      ).bind(row.idem_key, akey, typingDay(now), now).run();
      changes = res && res.meta ? (res.meta.changes || 0) : 0;
      anonCount = await anonUsed(env, akey, now);
    } catch (e) {
      return fail(503, 'db_unavailable', '服务暂时不可用，稍后再试');
    }
    const lim = typingDailyLimit(env, tier);
    return {
      ok: true, saved: changes > 0, anon: true, tier: 'anon',
      accuracy: g.accuracy, cpm: g.cpm, errors: g.errors, item_version: row.item_version,
      quota: { used: anonCount, limit: lim, left: Math.max(0, lim - anonCount) }
    };
  }
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO typing_attempts ' +
    '(user_id, item_id, sentence_id, skill, lang, mode, input_text, duration_ms, accuracy, cpm, errors, item_version, idem_key, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    uid, row.item_id, row.sentence_id, row.skill, row.lang, row.mode, row.input_text,
    row.duration_ms, g.accuracy, g.cpm, g.errors, row.item_version, row.idem_key, now
  ).run();
  const changes = res && res.meta ? (res.meta.changes || 0) : 0;
  const lim = typingDailyLimit(env, tier);
  const used = Math.min(lim, await countUserToday(env, uid, now));
  return {
    ok: true, saved: changes > 0, tier: tier,
    accuracy: g.accuracy, cpm: g.cpm, errors: g.errors, item_version: row.item_version,
    quota: { used: used, limit: lim, left: Math.max(0, lim - used) }
  };
}

async function countUserToday(env, uid, now) {
  try {
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM typing_attempts WHERE user_id = ? AND created_at >= ?'
    ).bind(uid, dayStartShanghai(now)).first();
    return (row && row.n) || 0;
  } catch (e) {
    return 0;
  }
}

export async function typingProgress(env, uid, url) {
  const lang = url.searchParams.get('lang');
  const hasLang = LANGS.has(lang);
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  const recentSql =
    'SELECT item_id, sentence_id, lang, mode, duration_ms, accuracy, cpm, errors, created_at ' +
    'FROM typing_attempts WHERE user_id = ?' + (hasLang ? ' AND lang = ?' : '') +
    ' ORDER BY created_at DESC LIMIT ?';
  const recentArgs = hasLang ? [uid, lang, limit] : [uid, limit];
  const recent = await env.DB.prepare(recentSql).bind(...recentArgs).all();
  const wrongSql =
    'SELECT item_id, COUNT(*) AS n FROM typing_attempts WHERE user_id = ?' +
    (hasLang ? ' AND lang = ?' : '') +
    ' AND (errors > 0 OR accuracy < 90) GROUP BY item_id ORDER BY n DESC LIMIT 50';
  const wrongArgs = hasLang ? [uid, lang] : [uid];
  const wrong = await env.DB.prepare(wrongSql).bind(...wrongArgs).all();
  return {
    recent: (recent && recent.results) || [],
    wrong: (wrong && wrong.results) || []
  };
}
