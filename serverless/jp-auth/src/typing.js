'use strict';

/* W80 打字练习：成绩落库与进度查询。纯 D1 操作，路由在 index.js。 */

const LANGS = new Set(['ja', 'zh']);
const MODES = new Set(['romaji', 'direct']);

function clampNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return n;
}

export function validateAttempt(body) {
  const b = body || {};
  if (typeof b.item_id !== 'string' || !b.item_id || b.item_id.length > 120) return { error: 'item_id 不合法' };
  if (typeof b.sentence_id !== 'string' || !b.sentence_id || b.sentence_id.length > 160) return { error: 'sentence_id 不合法' };
  if (!LANGS.has(b.lang)) return { error: 'lang 不合法' };
  if (!MODES.has(b.mode)) return { error: 'mode 不合法' };
  if (typeof b.input_text !== 'string' || b.input_text.length > 2000) return { error: 'input_text 不合法' };
  if (typeof b.idem_key !== 'string' || !b.idem_key || b.idem_key.length > 80) return { error: 'idem_key 不合法' };
  const duration = clampNum(b.duration_ms, 1, 3600000);
  const accuracy = clampNum(b.accuracy, 0, 100);
  const cpm = clampNum(b.cpm, 0, 3000);
  const errors = clampNum(b.errors, 0, 10000);
  if (duration === null || accuracy === null || cpm === null || errors === null) return { error: '数值越界' };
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
      accuracy,
      cpm,
      errors: Math.round(errors),
      idem_key: b.idem_key
    }
  };
}

export async function saveTypingAttempt(env, uid, body) {
  const v = validateAttempt(body);
  if (!v.ok) return v;
  const r = v.row;
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO typing_attempts ' +
    '(user_id, item_id, sentence_id, skill, lang, mode, input_text, duration_ms, accuracy, cpm, errors, idem_key, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    uid, r.item_id, r.sentence_id, r.skill, r.lang, r.mode, r.input_text,
    r.duration_ms, r.accuracy, r.cpm, r.errors, r.idem_key, Date.now()
  ).run();
  const changes = res && res.meta ? (res.meta.changes || 0) : 0;
  return { ok: true, saved: changes > 0 };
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
