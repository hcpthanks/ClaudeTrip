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
const TYPING_DAILY_DEFAULT = 2000;
const SNAPSHOT_TTL_MS = 120 * 1000;
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const SNAPSHOT_CACHE = new Map();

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

export function typingDailyLimit(env) {
  const n = parseInt(env && env.TYPING_DAILY, 10);
  return Number.isFinite(n) && n > 0 ? n : TYPING_DAILY_DEFAULT;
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
  if (row.mode === 'romaji') {
    const st = replayRomaji(item.units || [], row.input_text);
    return {
      accuracy: st.totalKeys ? round2(st.correctKeys / st.totalKeys * 100) : 0,
      errors: st.errors,
      cpm: Math.round(st.unit / minutes),
      unit: st.unit
    };
  }
  if (row.mode === 'kana') {
    const sc = KN.scoreWhole(item, row.input_text);
    return {
      accuracy: round2(sc.accuracy),
      errors: sc.errors,
      cpm: Math.round(sc.matched / minutes),
      unit: sc.matched,
      target: sc.target
    };
  }
  const s = TE.score(item.display, row.input_text, 'zh', item.grading_config);
  return {
    accuracy: round2(s.accuracy),
    errors: s.errors,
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

async function overRateLimit(env, uid, now) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM typing_attempts WHERE user_id = ? AND created_at >= ?'
  ).bind(uid, dayStartShanghai(now)).first();
  return ((row && row.n) || 0) >= typingDailyLimit(env);
}

export async function saveTypingAttempt(env, uid, body, deps) {
  const opts = deps || {};
  const v = validateAttempt(body);
  if (!v.ok) return fail(400, 'bad_request', v.error);
  const row = v.row;
  if (!modeAllowed(row.lang, row.mode)) return fail(400, 'bad_request', 'mode 不合法');
  const now = opts.now ? opts.now() : Date.now();
  let over = false;
  try {
    over = await overRateLimit(env, uid, now);
  } catch (e) {
    return fail(503, 'db_unavailable', '服务暂时不可用，稍后再试');
  }
  if (over) {
    const retryAfter = Math.max(1, Math.ceil((dayStartShanghai(now) + DAY_MS - now) / 1000));
    return fail(429, 'rate_limited', '今天的打字记录够多了，明天再来吧', { retryAfter: retryAfter });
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
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO typing_attempts ' +
    '(user_id, item_id, sentence_id, skill, lang, mode, input_text, duration_ms, accuracy, cpm, errors, item_version, idem_key, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    uid, row.item_id, row.sentence_id, row.skill, row.lang, row.mode, row.input_text,
    row.duration_ms, g.accuracy, g.cpm, g.errors, row.item_version, row.idem_key, now
  ).run();
  const changes = res && res.meta ? (res.meta.changes || 0) : 0;
  return {
    ok: true, saved: changes > 0,
    accuracy: g.accuracy, cpm: g.cpm, errors: g.errors, item_version: row.item_version
  };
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
