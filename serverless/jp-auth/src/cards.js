'use strict';

/* W43 句子本同步 + W98 分类字段 / 分面 / 助手去重。
 * 数据表 user_cards（schema.sql；新列见 migrate-w98.sql）。
 * GET /cards：limit/offset/q + author/genre/kind/src_id/from/to + facets=1。
 * POST /cards：LWW（updated_at 大的赢）；新字段 key 存在才覆盖（允许清空），key 缺失保留旧值；
 *   助手卡按 text 去重 live 行，重复的返回 aliases[candidateId]=existingId，不占 2000 上限。 */

export const CARD_MAX = 2000;
export const CARD_BATCH_MAX = 100;
/* P4：SRS 3 → 7 → 14 → 30 天（答错回到次日、掌握度清零）；收藏 / 复习不设过期 */
export const SRS_DAYS = [3, 7, 14, 30];
export const CARD_TYPES = ['sentence', 'word', 'grammar', 'explain'];
export const ORIGIN_AGENTS = ['read', 'write', 'listen', 'ask'];

/* 上海（UTC+8）次日 0 点，毫秒。 */
export function shanghaiNextDay(now) {
  const off = 8 * 3600000;
  const t = Number(now) || Date.now();
  const d = new Date(t + off);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - off;
  return start + 86400000;
}

/* 纯函数：mastery 0..4（对 1 次→3 天，对 2→7，对 3→14，对 4→30，封顶 4）；错 → mastery 0、next_due 次日 0 点。 */
export function srsNext(mastery, correct, now) {
  const t = Number(now) || Date.now();
  const m = Math.max(0, Math.min(4, Math.round(Number(mastery) || 0)));
  if (!correct) return { mastery: 0, next_due: shanghaiNextDay(t), interval_days: 0 };
  const nm = Math.min(4, m + 1);
  const days = SRS_DAYS[nm - 1];
  return { mastery: nm, next_due: t + days * 86400000, interval_days: days };
}

export function clipText(s, n) { return String(s == null ? '' : s).slice(0, n); }

function cleanField(v, n) {
  return clipText(v, n).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();
}

function has(it, key) { return it && Object.prototype.hasOwnProperty.call(it, key) && it[key] !== undefined; }

function parseMeta(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(String(raw));
    return v && typeof v === 'object' ? v : null;
  } catch (e) { return null; }
}

function metaText(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return clipText(v, 4000);
  try { return JSON.stringify(v).slice(0, 4000); } catch (e) { return ''; }
}

function cleanLang(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return s === 'ja' || s === 'zh' ? s : '';
}

function mapRow(r) {
  return {
    id: r.id, text: r.text, orig: r.orig, zh: r.zh, ruby: r.ruby,
    src: { kind: r.src_kind, id: r.src_id, name: r.src_name },
    at: r.at_ms, end: r.end_ms, audio: r.audio, added: r.added, updated: r.updated_at,
    author: r.author || '', genre: r.genre || '', lang: r.lang || '',
    pinyin: r.pinyin || '', explain: r.explain || '',
    readingMeta: parseMeta(r.reading_meta),
    sentenceKey: r.sentence_key || '', audioKey: r.audio_key || '',
    level: r.level || '', tags: parseTags(r.tags), nextDue: Number(r.next_due) || 0,
    mastery: Number(r.mastery) || 0, originAgent: r.origin_agent || '',
    itemType: r.item_type || 'sentence'
  };
}

function parseTags(raw) {
  if (Array.isArray(raw)) return raw.map((x) => clipText(x, 24)).filter(Boolean).slice(0, 8);
  if (!raw) return [];
  try {
    const v = JSON.parse(String(raw));
    if (Array.isArray(v)) return v.map((x) => clipText(x, 24)).filter(Boolean).slice(0, 8);
  } catch (e) { /* 旧数据 / 逗号分隔 */ }
  return String(raw).split(/[,，]/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
}

function cleanTags(v) {
  const arr = Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(/[,，]/) : []);
  return JSON.stringify(arr.map((x) => cleanField(x, 24)).filter(Boolean).slice(0, 8));
}

function cleanItemType(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return CARD_TYPES.indexOf(s) >= 0 ? s : 'sentence';
}

function cleanOrigin(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return ORIGIN_AGENTS.indexOf(s) >= 0 ? s : '';
}

function parseFilters(url) {
  const sp = url.searchParams;
  const kind = String(sp.get('kind') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10);
  return {
    q: String(sp.get('q') || '').replace(/[%_]/g, ' ').trim().slice(0, 80),
    author: String(sp.get('author') || '').trim().slice(0, 60),
    genre: String(sp.get('genre') || '').trim().slice(0, 20),
    kind: kind,
    srcId: String(sp.get('src_id') || '').trim().slice(0, 80),
    from: Math.max(0, parseInt(sp.get('from'), 10) || 0),
    to: Math.max(0, parseInt(sp.get('to'), 10) || 0),
    due: String(sp.get('due') || '') === '1',
    itemType: (() => {
      const it = String(sp.get('item_type') || '').trim().toLowerCase();
      return CARD_TYPES.indexOf(it) >= 0 ? it : '';
    })(),
    sort: String(sp.get('sort') || '').trim().toLowerCase()
  };
}

/* skipDim：facets 互斥分面时排除自身维度（author / genre / source / month）。 */
function buildWhere(uid, f, skipDim) {
  let where = 'user_id = ? AND deleted = 0';
  const params = [uid];
  if (f.due) { where += ' AND next_due > 0 AND next_due <= ?'; params.push(Date.now()); }
  if (f.itemType) { where += ' AND item_type = ?'; params.push(f.itemType); }
  if (f.q) {
    where += ' AND (text LIKE ? OR zh LIKE ? OR orig LIKE ? OR author LIKE ? OR genre LIKE ? OR explain LIKE ?)';
    const like = '%' + f.q + '%';
    params.push(like, like, like, like, like, like);
  }
  if (f.author && skipDim !== 'author') {
    if (f.author === '__none__') where += " AND author = ''";
    else { where += ' AND author = ?'; params.push(f.author); }
  }
  if (f.genre && skipDim !== 'genre') {
    if (f.genre === '__none__') where += " AND genre = ''";
    else { where += ' AND genre = ?'; params.push(f.genre); }
  }
  if (f.kind.length && skipDim !== 'source') {
    where += ' AND src_kind IN (' + f.kind.map(() => '?').join(',') + ')';
    params.push(...f.kind);
  }
  if (f.srcId && skipDim !== 'source') { where += ' AND src_id = ?'; params.push(f.srcId); }
  if (f.from && skipDim !== 'month') { where += ' AND added >= ?'; params.push(f.from); }
  if (f.to && skipDim !== 'month') { where += ' AND added <= ?'; params.push(f.to); }
  return { where: where, params: params };
}

async function facetRows(env, uid, f, skipDim) {
  const w = buildWhere(uid, f, skipDim);
  if (skipDim === 'source') {
    const r = await env.DB.prepare(
      'SELECT src_kind AS kind, src_id AS id, MAX(src_name) AS name, COUNT(*) AS n FROM user_cards WHERE '
      + w.where + ' GROUP BY src_kind, src_id ORDER BY n DESC LIMIT 100'
    ).bind(...w.params).all();
    return (r.results || []).map((x) => ({
      key: String(x.kind || '') + ':' + String(x.id || ''), kind: x.kind || '', id: x.id || '', name: x.name || '', n: Number(x.n) || 0
    }));
  }
  let expr = 'author';
  if (skipDim === 'genre') expr = 'genre';
  if (skipDim === 'month') expr = "strftime('%Y-%m', added / 1000, 'unixepoch', '+8 hours')";
  const r = await env.DB.prepare(
    'SELECT ' + expr + ' AS k, COUNT(*) AS n FROM user_cards WHERE ' + w.where + ' GROUP BY k ORDER BY n DESC, k LIMIT 100'
  ).bind(...w.params).all();
  return (r.results || []).map((x) => ({ key: x.k == null ? '' : String(x.k), n: Number(x.n) || 0 }));
}

async function buildFacets(env, uid, f) {
  const [authors, genres, sources, months] = await Promise.all([
    facetRows(env, uid, f, 'author'),
    facetRows(env, uid, f, 'genre'),
    facetRows(env, uid, f, 'source'),
    facetRows(env, uid, f, 'month')
  ]);
  return { authors: authors, genres: genres, sources: sources, months: months };
}

/* 句子本列表：分页 + 关键词 + 维度筛选 + 分面；limit 最大 200。 */
export async function listCards(env, uid, url) {
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 50));
  const offset = Math.max(0, parseInt(url.searchParams.get('offset'), 10) || 0);
  const f = parseFilters(url);
  const w = buildWhere(uid, f, '');
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM user_cards WHERE ' + w.where
  ).bind(...w.params).first();
  const cols = 'id, text, orig, zh, ruby, src_kind, src_id, src_name, audio, at_ms, end_ms, added, updated_at, '
    + 'author, genre, lang, pinyin, explain, reading_meta, sentence_key, audio_key, level, tags, next_due, mastery, '
    + 'origin_agent, item_type';
  const order = (f.due && f.sort !== 'added') || f.sort === 'due'
    ? 'next_due ASC, added DESC' : 'added DESC, updated_at DESC';
  const rows = await env.DB.prepare(
    'SELECT ' + cols + ' FROM user_cards WHERE ' + w.where + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?'
  ).bind(...w.params, limit, offset).all();
  const out = {
    items: (rows.results || []).map(mapRow),
    total: Number(countRow && countRow.n) || 0,
    limit: limit,
    offset: offset
  };
  if (String(url.searchParams.get('facets') || '') === '1') {
    try { out.facets = await buildFacets(env, uid, f); } catch (e) { out.facets = null; }
  }
  return out;
}

function cardRowFields(it, now) {
  const src = (it && it.src) || {};
  const updated = Number(it.updated) || Number(it.added) || now;
  return {
    id: clipText(it && it.id, 40),
    text: clipText(it && it.text, 2000),
    orig: clipText(it.orig, 2000),
    zh: clipText(it.zh, 4000),
    ruby: clipText(it.ruby, 2000),
    srcKind: clipText(src.kind, 20),
    srcId: clipText(src.id, 80),
    srcName: clipText(src.name, 120),
    audio: clipText(it.audio, 500),
    at: Number(it.at) || 0,
    end: Number(it.end) || 0,
    added: Number(it.added) || now,
    updated: updated,
    deleted: it.deleted ? 1 : 0,
    author: cleanField(it.author, 60),
    genre: cleanField(it.genre, 20),
    lang: cleanLang(it.lang),
    pinyin: clipText(it.pinyin, 2000),
    explain: clipText(it.explain, 2000),
    meta: metaText(it.readingMeta != null ? it.readingMeta : it.reading_meta),
    hasAuthor: has(it, 'author') ? 1 : 0,
    hasGenre: has(it, 'genre') ? 1 : 0,
    hasLang: has(it, 'lang') ? 1 : 0,
    hasPinyin: has(it, 'pinyin') ? 1 : 0,
    hasExplain: has(it, 'explain') ? 1 : 0,
    hasMeta: (has(it, 'readingMeta') || has(it, 'reading_meta')) ? 1 : 0,
    sentenceKey: cleanField(it.sentenceKey != null ? it.sentenceKey : it.sentence_key, 160),
    audioKey: cleanField(it.audioKey != null ? it.audioKey : it.audio_key, 220),
    level: cleanField(it.level, 4).toUpperCase(),
    tags: cleanTags(it.tags),
    originAgent: cleanOrigin(it.originAgent != null ? it.originAgent : it.origin_agent),
    itemType: cleanItemType(it.itemType != null ? it.itemType : it.item_type),
    hasSentenceKey: (has(it, 'sentenceKey') || has(it, 'sentence_key')) ? 1 : 0,
    hasAudioKey: (has(it, 'audioKey') || has(it, 'audio_key')) ? 1 : 0,
    hasLevel: has(it, 'level') ? 1 : 0,
    hasTags: has(it, 'tags') ? 1 : 0,
    hasOriginAgent: (has(it, 'originAgent') || has(it, 'origin_agent')) ? 1 : 0,
    hasItemType: (has(it, 'itemType') || has(it, 'item_type')) ? 1 : 0
  };
}

const UPSERT_SQL =
  'INSERT INTO user_cards (user_id, id, text, orig, zh, ruby, src_kind, src_id, src_name, audio, at_ms, end_ms, added, updated_at, deleted, '
  + 'author, genre, lang, pinyin, explain, reading_meta, '
  + 'sentence_key, audio_key, level, tags, origin_agent, item_type, next_due, mastery) '
  + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
  + 'ON CONFLICT(user_id, id) DO UPDATE SET text=excluded.text, orig=excluded.orig, zh=excluded.zh, ruby=excluded.ruby, '
  + 'src_kind=excluded.src_kind, src_id=excluded.src_id, src_name=excluded.src_name, audio=excluded.audio, '
  + 'at_ms=excluded.at_ms, end_ms=excluded.end_ms, added=excluded.added, updated_at=excluded.updated_at, deleted=excluded.deleted, '
  + 'author = CASE WHEN ? THEN excluded.author ELSE user_cards.author END, '
  + 'genre = CASE WHEN ? THEN excluded.genre ELSE user_cards.genre END, '
  + 'lang = CASE WHEN ? THEN excluded.lang ELSE user_cards.lang END, '
  + 'pinyin = CASE WHEN ? THEN excluded.pinyin ELSE user_cards.pinyin END, '
  + 'explain = CASE WHEN ? THEN excluded.explain ELSE user_cards.explain END, '
  + 'reading_meta = CASE WHEN ? THEN excluded.reading_meta ELSE user_cards.reading_meta END, '
  + 'sentence_key = CASE WHEN ? THEN excluded.sentence_key ELSE user_cards.sentence_key END, '
  + 'audio_key = CASE WHEN ? THEN excluded.audio_key ELSE user_cards.audio_key END, '
  + 'level = CASE WHEN ? THEN excluded.level ELSE user_cards.level END, '
  + 'tags = CASE WHEN ? THEN excluded.tags ELSE user_cards.tags END, '
  + 'origin_agent = CASE WHEN ? THEN excluded.origin_agent ELSE user_cards.origin_agent END, '
  + 'item_type = CASE WHEN ? THEN excluded.item_type ELSE user_cards.item_type END '
  + 'WHERE excluded.updated_at >= user_cards.updated_at';

async function aliasTarget(env, uid, row) {
  if (row.srcKind !== 'assistant' || row.deleted) return '';
  const self = await env.DB.prepare(
    'SELECT id FROM user_cards WHERE user_id = ? AND id = ? AND deleted = 0 LIMIT 1'
  ).bind(uid, row.id).first();
  if (self) return '';
  const hit = await env.DB.prepare(
    'SELECT id FROM user_cards WHERE user_id = ? AND deleted = 0 AND text = ? AND id <> ? ORDER BY added DESC LIMIT 1'
  ).bind(uid, row.text, row.id).first();
  return (hit && hit.id) || '';
}

/* 单次最多 100 条；updated_at 大的赢；新增只算未命中的 id，别名不占 2000 上限。 */
export async function saveCards(env, uid, body) {
  const list = Array.isArray(body && body.items) ? body.items.slice(0, CARD_BATCH_MAX) : [];
  const now = Date.now();
  const rows = [];
  for (const it of list) {
    const row = cardRowFields(it || {}, now);
    if (row.id && row.text) rows.push(row);
  }
  const aliases = {};
  for (const row of rows) {
    const target = await aliasTarget(env, uid, row);
    if (target && target !== row.id) aliases[row.id] = target;
  }
  const active = rows.filter((r) => !aliases[r.id]);
  const ids = Array.from(new Set(active.map((r) => r.id)));
  let existing = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const ph = chunk.map(() => '?').join(',');
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM user_cards WHERE user_id = ? AND deleted = 0 AND id IN (' + ph + ')'
    ).bind(uid, ...chunk).first();
    existing += Number(row && row.n) || 0;
  }
  if (ids.length > existing) {
    const totalRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM user_cards WHERE user_id = ? AND deleted = 0'
    ).bind(uid).first();
    const current = Number(totalRow && totalRow.n) || 0;
    if (current + (ids.length - existing) > CARD_MAX) {
      return { ok: false, error: '句子本最多存 ' + CARD_MAX + ' 句，先删一些再加', code: 'cards_full' };
    }
  }
  let n = 0;
  for (const r of active) {
    await env.DB.prepare(UPSERT_SQL).bind(
      uid, r.id, r.text, r.orig, r.zh, r.ruby,
      r.srcKind, r.srcId, r.srcName, r.audio, r.at, r.end, r.added, r.updated, r.deleted,
      r.author, r.genre, r.lang, r.pinyin, r.explain, r.meta,
      r.sentenceKey, r.audioKey, r.level, r.tags, r.originAgent, r.itemType,
      now, 0,
      r.hasAuthor, r.hasGenre, r.hasLang, r.hasPinyin, r.hasExplain, r.hasMeta,
      r.hasSentenceKey, r.hasAudioKey, r.hasLevel, r.hasTags, r.hasOriginAgent, r.hasItemType
    ).run();
    n++;
  }
  const out = { ok: true, n: n };
  if (Object.keys(aliases).length) out.aliases = aliases;
  return out;
}

/* P4：复习结果只更新调度字段（mastery / next_due），不碰文本 LWW，也不收客户端给的下次时间。
   body: {id, correct:true|false}（兼容 result:'good'|'bad' 或 q:0|2）。 */
export async function reviewCard(env, uid, body) {
  const b = body || {};
  const id = clipText(b.id, 40);
  if (!id) return { ok: false, status: 400, error: '缺少句子 id', code: 'bad_request' };
  /* 必须给明确的复习结果：缺字段 / 非法值返回 400，不能默认当「错」把掌握度清零 */
  let correct = null;
  if (typeof b.correct === 'boolean') correct = b.correct;
  else if (b.correct === 'true' || b.correct === 'false') correct = b.correct === 'true';
  else if (b.result === 'good' || b.result === 'bad') correct = b.result === 'good';
  else if (b.q !== undefined && b.q !== null && Number.isFinite(Number(b.q))) correct = Number(b.q) >= 2;
  if (correct === null) return { ok: false, status: 400, error: '缺少复习结果', code: 'bad_request' };
  const now = Date.now();
  const row = await env.DB.prepare(
    'SELECT id, mastery, next_due FROM user_cards WHERE user_id = ? AND id = ? AND deleted = 0 LIMIT 1'
  ).bind(uid, id).first();
  if (!row) return { ok: false, status: 404, error: '没有这句', code: 'not_found' };
  const nx = srsNext(row.mastery, correct, now);
  /* 只改调度字段：不动 updated_at，避免整卡 LWW 把本机还没推的编辑顶掉 */
  await env.DB.prepare(
    'UPDATE user_cards SET mastery = ?, next_due = ? WHERE user_id = ? AND id = ?'
  ).bind(nx.mastery, nx.next_due, uid, id).run();
  return {
    ok: true, id: id, correct: correct, mastery: nx.mastery, next_due: nx.next_due,
    interval_days: nx.interval_days, reviewed_at: now
  };
}
