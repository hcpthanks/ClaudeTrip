'use strict';

/* 待人工复核队列（P0）：管理员读音核对失败句落 needs_review，人工补录后标记 resolved。
 * 权限判定（isAdmin）在 index.js 路由层；本模块只做校验与读写。 */

const MAX_TASK = 20;
const MAX_GENRE = 20;
const MAX_SNIPPET = 300;
const MAX_ISSUES = 2000;
const MAX_CLASS = 40;
const MAX_RESOLUTION = 1000;
const DAY_MS = 24 * 3600 * 1000;

function clip(v, n) {
  return String(v == null ? '' : v).trim().slice(0, n);
}

function normIssues(v) {
  if (Array.isArray(v)) {
    try { return JSON.stringify(v).slice(0, MAX_ISSUES); } catch (e) { return '[]'; }
  }
  if (typeof v === 'string' && v.trim()) return v.trim().slice(0, MAX_ISSUES);
  return '[]';
}

export async function listNeedsReview(env, url) {
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
  const task = clip(url.searchParams.get('task'), MAX_TASK);
  const all = url.searchParams.get('all') === '1';
  const where = [];
  const args = [];
  if (task) { where.push('task = ?'); args.push(task); }
  if (!all) where.push('resolved = 0');
  const sql = 'SELECT id, task, genre, issues, snippet, failure_class, resolved, resolution, resolved_at, created_at'
    + ' FROM needs_review' + (where.length ? ' WHERE ' + where.join(' AND ') : '')
    + ' ORDER BY created_at DESC LIMIT ' + limit;
  try {
    const rows = await env.DB.prepare(sql).bind(...args).all();
    return { items: rows.results || [], limit };
  } catch (e) {
    /* 迁移前旧表没有 resolved / resolution 列：退回旧列，全部视为未处理。 */
    const oldSql = 'SELECT id, task, genre, issues, snippet, failure_class, created_at FROM needs_review'
      + (task ? ' WHERE task = ?' : '') + ' ORDER BY created_at DESC LIMIT ' + limit;
    const rows = await env.DB.prepare(oldSql).bind(...(task ? [task] : [])).all();
    const items = (rows.results || []).map(function (r) {
      return Object.assign({}, r, { resolved: 0, resolution: '', resolved_at: 0 });
    });
    return { items: items, limit: limit, legacy: true };
  }
}

export async function addNeedsReview(env, body) {
  const b = body || {};
  const task = clip(b.task || 'reading', MAX_TASK) || 'reading';
  const genre = clip(b.genre, MAX_GENRE);
  const snippet = clip(b.snippet, MAX_SNIPPET);
  if (!snippet) return { ok: false, error: '缺少原文' };
  const issues = normIssues(b.issues);
  const failureClass = clip(b.failure_class, MAX_CLASS);
  const now = Date.now();
  const since = now - DAY_MS;
  try {
    const seen = await env.DB.prepare(
      'SELECT id FROM needs_review WHERE task = ? AND snippet = ? AND failure_class = ? AND created_at >= ? LIMIT 1'
    ).bind(task, snippet, failureClass, since).first();
    if (seen) return { ok: true, id: seen.id, duplicate: true };
  } catch (e) { /* 查询失败时继续尝试写入 */ }
  const r = await env.DB.prepare(
    'INSERT INTO needs_review (task, genre, issues, snippet, failure_class, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(task, genre, issues, snippet, failureClass, now).run();
  let id = (r && r.meta && r.meta.last_row_id) || 0;
  if (!id) {
    try {
      const row = await env.DB.prepare(
        'SELECT id FROM needs_review WHERE task = ? AND snippet = ? AND failure_class = ? ORDER BY id DESC LIMIT 1'
      ).bind(task, snippet, failureClass).first();
      if (row) id = row.id;
    } catch (e) { /* 没有 id 也不影响写入结果 */ }
  }
  return { ok: true, id: id };
}

export async function resolveNeedsReview(env, body) {
  const b = body || {};
  const id = parseInt(b.id, 10);
  if (!id || id < 1) return { ok: false, error: '缺少编号' };
  const resolution = clip(b.resolution, MAX_RESOLUTION);
  if (!resolution) return { ok: false, error: '请填写人工结果' };
  const r = await env.DB.prepare(
    'UPDATE needs_review SET resolved = 1, resolution = ?, resolved_at = ? WHERE id = ?'
  ).bind(resolution, Date.now(), id).run();
  if (!r || !r.meta || !r.meta.changes) return { ok: false, error: '没有这条待复核' };
  return { ok: true, id: id, resolution: resolution };
}
