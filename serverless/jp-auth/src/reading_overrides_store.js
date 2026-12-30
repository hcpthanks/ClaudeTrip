'use strict';

/* 读音生效区 / 建议区（P1）：D1 为唯一真源，reading_overrides.json 仅作打包快照与降级兜底。
   - loadActiveOverrides(env) → {version, overrides:{ja:{phrases,words},zh:{phrases,words}}, source:'d1'|'snap'}
   - listOverrides / upsertOverride / addSuggestion / listSuggestions / resolveSuggestion
   生效区每次写入都把 app_config.reading.overrides_version +1。 */

import SNAP from './reading_overrides.json' with { type: 'json' };

const TTL_MS = 30000;
const LANGS = ['ja', 'zh'];
const KINDS = { phrase: 'phrases', phrases: 'phrases', word: 'words', words: 'words' };
let mem = { at: 0, version: '', overrides: null, source: '' };

export function resetOverridesCache() {
  mem = { at: 0, version: '', overrides: null, source: '' };
}

function snapDoc() {
  return {
    ja: { phrases: Object.assign({}, (SNAP.ja && SNAP.ja.phrases) || {}), words: Object.assign({}, (SNAP.ja && SNAP.ja.words) || {}) },
    zh: { phrases: Object.assign({}, (SNAP.zh && SNAP.zh.phrases) || {}), words: Object.assign({}, (SNAP.zh && SNAP.zh.words) || {}) }
  };
}

function emptyDoc() {
  return { ja: { phrases: {}, words: {} }, zh: { phrases: {}, words: {} } };
}

function parseObj(text) {
  try {
    const o = JSON.parse(String(text || '{}'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (e) {
    return {};
  }
}

function clip(v, n) {
  return String(v == null ? '' : v).trim().slice(0, n);
}

export async function loadActiveOverrides(env, opts) {
  const fresh = opts && opts.fresh;
  const now = Date.now();
  if (!fresh && mem.overrides && now - mem.at < TTL_MS) return mem;
  let doc = snapDoc();
  let version = 'snap';
  let source = 'snap';
  try {
    const rows = await env.DB.prepare('SELECT lang, kind, surface, payload FROM reading_overrides').all();
    const list = (rows && rows.results) || [];
    if (list.length) {
      doc = emptyDoc();
      for (const r of list) {
        const lang = LANGS.includes(r.lang) ? r.lang : '';
        const kind = KINDS[r.kind] || '';
        const surface = String(r.surface || '');
        if (!lang || !kind || !surface) continue;
        doc[lang][kind][surface] = parseObj(r.payload);
      }
      const cfg = await env.DB.prepare("SELECT value FROM app_config WHERE key = 'reading.overrides_version'").first();
      version = String((cfg && cfg.value) || '0');
      source = 'd1';
    }
  } catch (e) {
    /* 表未建或 D1 异常：回打包快照 */
  }
  mem = { at: now, version: version, overrides: doc, source: source };
  return mem;
}

export async function listOverrides(env) {
  const rows = await env.DB.prepare(
    'SELECT lang, kind, surface, payload, source, updated_at, updated_by FROM reading_overrides ORDER BY lang, kind, surface'
  ).all();
  const cfg = await env.DB.prepare("SELECT value FROM app_config WHERE key = 'reading.overrides_version'").first();
  return {
    ok: true,
    version: String((cfg && cfg.value) || '0'),
    rows: ((rows && rows.results) || []).map(function (r) {
      return {
        lang: r.lang, kind: KINDS[r.kind] || r.kind, surface: r.surface,
        payload: parseObj(r.payload), source: r.source || '', updated_at: r.updated_at || 0, updated_by: r.updated_by || ''
      };
    })
  };
}

function normalizePayload(body, lang) {
  const b = body || {};
  if (b.payload && typeof b.payload === 'object' && !Array.isArray(b.payload)) return b.payload;
  const reading = clip(b.reading, 400);
  const opts = Array.isArray(b.options) ? b.options.slice(0, 6).filter(function (o) { return o && typeof o === 'object'; }) : [];
  if (opts.length) return { lang: lang, default: reading || '', options: opts };
  if (!reading) return null;
  return { lang: lang, default: reading, options: [{ kana: reading, label: '人工确认' }] };
}

export async function bumpOverridesVersion(env, now) {
  await env.DB.prepare(
    "INSERT INTO app_config (key, value, updated_at) VALUES ('reading.overrides_version', '1', ?) "
    + "ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at"
  ).bind(now).run();
  const row = await env.DB.prepare("SELECT value FROM app_config WHERE key = 'reading.overrides_version'").first();
  return String((row && row.value) || '1');
}

export async function upsertOverride(env, body, actor) {
  const b = body || {};
  const lang = LANGS.includes(b.lang) ? b.lang : '';
  const kind = KINDS[b.kind] || '';
  const surface = clip(b.surface, 80);
  if (!lang) return { ok: false, error: '语言方向不对' };
  if (!kind) return { ok: false, error: '类型不对（phrase / word）' };
  if (!surface) return { ok: false, error: '缺少原文' };
  const payload = normalizePayload(b, lang);
  if (!payload) return { ok: false, error: '缺少读法' };
  const text = JSON.stringify(payload);
  if (text.length > 8000) return { ok: false, error: '读法内容太长' };
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) '
    + 'ON CONFLICT(lang, kind, surface) DO UPDATE SET payload = excluded.payload, source = excluded.source, updated_at = excluded.updated_at, updated_by = excluded.updated_by'
  ).bind(lang, kind, surface, text, clip(b.source, 20) || 'admin', now, now, clip(actor, 40) || 'admin').run();
  const version = await bumpOverridesVersion(env, now);
  resetOverridesCache();
  return { ok: true, version: version, lang: lang, kind: kind, surface: surface };
}

export async function addSuggestion(env, body) {
  const b = body || {};
  const lang = LANGS.includes(b.lang) ? b.lang : '';
  const kind = KINDS[b.kind] || '';
  const surface = clip(b.surface, 80);
  const reading = clip(b.reading, 400);
  if (!lang) return { ok: false, error: '语言方向不对' };
  if (!kind) return { ok: false, error: '类型不对（phrase / word）' };
  if (!surface) return { ok: false, error: '缺少原文' };
  if (!reading && !Array.isArray(b.options)) return { ok: false, error: '缺少读法' };
  const options = Array.isArray(b.options) ? b.options.slice(0, 6) : [];
  const now = Date.now();
  const seen = await env.DB.prepare(
    "SELECT id FROM reading_suggestions WHERE status = 'pending' AND lang = ? AND surface = ? AND reading = ? LIMIT 1"
  ).bind(lang, surface, reading).first();
  if (seen) return { ok: true, id: seen.id, duplicate: true };
  const r = await env.DB.prepare(
    'INSERT INTO reading_suggestions (lang, kind, surface, sentence_hash, reading, options, source, model, confidence, payload, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(lang, kind, surface, clip(b.sentence_hash, 64), reading, JSON.stringify(options), clip(b.source, 20) || 'admin',
    clip(b.model, 60), Number(b.confidence) || 0, JSON.stringify(b.payload && typeof b.payload === 'object' ? b.payload : {}), now).run();
  const id = (r && r.meta && r.meta.last_row_id) || 0;
  return { ok: true, id: id };
}

export async function listSuggestions(env, url) {
  const status = clip(url.searchParams.get('status') || 'pending', 20) || 'pending';
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
  const rows = await env.DB.prepare(
    'SELECT id, lang, kind, surface, sentence_hash, reading, options, source, model, confidence, payload, status, note, created_at, resolved_at, resolved_by '
    + 'FROM reading_suggestions WHERE status = ? ORDER BY created_at DESC LIMIT ' + limit
  ).bind(status).all();
  return { ok: true, status: status, limit: limit, items: (rows && rows.results) || [] };
}

export async function resolveSuggestion(env, body, actor) {
  const b = body || {};
  const id = parseInt(b.id, 10);
  if (!id) return { ok: false, error: '缺少编号' };
  const row = await env.DB.prepare('SELECT * FROM reading_suggestions WHERE id = ?').bind(id).first();
  if (!row) return { ok: false, error: '没有这条建议' };
  if (row.status !== 'pending') return { ok: false, error: '这条已经处理过了' };
  const now = Date.now();
  const action = String(b.action || '').trim();
  if (action === 'reject') {
    await env.DB.prepare("UPDATE reading_suggestions SET status = 'rejected', note = ?, resolved_at = ?, resolved_by = ? WHERE id = ?")
      .bind(clip(b.note, 500), now, clip(actor, 40) || 'admin', id).run();
    return { ok: true, id: id, status: 'rejected' };
  }
  const options = parseObjList(row.options);
  const payload = b.payload && typeof b.payload === 'object' ? b.payload : {
    lang: row.lang, default: row.reading || '',
    options: options.length ? options : [{ kana: row.reading || '', label: '人工确认' }]
  };
  const up = await upsertOverride(env, {
    lang: row.lang, kind: row.kind, surface: row.surface, payload: payload, source: row.source || 'suggestion'
  }, actor);
  if (!up.ok) return up;
  await env.DB.prepare("UPDATE reading_suggestions SET status = 'approved', note = ?, resolved_at = ?, resolved_by = ? WHERE id = ?")
    .bind(clip(b.note, 500), now, clip(actor, 40) || 'admin', id).run();
  return { ok: true, id: id, status: 'approved', version: up.version };
}

function parseObjList(text) {
  try {
    const a = JSON.parse(String(text || '[]'));
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
}
