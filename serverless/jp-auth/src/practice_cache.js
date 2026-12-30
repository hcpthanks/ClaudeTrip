'use strict';

/* 四智能体练习 P1 补课（A4）：ai_cache 缓存层。键带 PRACTICE_PROMPT_VERSION，提示词升级自动换键。
   - 句子：pc:sent:v<ver>:<id>（id = gen:<sha12> | input:<sha12>）
   - 读音：pc:read:v<ver>:<lang>:<sha24>（存模型原始读音串，命中时仍按当前读音生效区仲裁）
   - 译文：pc:tr:v<ver>:<to>:<single|lines>:<sha24>
   - 生词：pc:vocab:v<ver>:<sha24>
   - 候选池：pc:pool:v<ver>:<level>:<topic|any>（最近 12 个 gen 句 id，全局共享）
   读写失败一律静默；deps 缺 aiCacheGet / aiCachePut / sha256Hex 时缓存自动关闭。 */

import { PRACTICE_PROMPT_VERSION } from './prompts.js';

const VER = 'v' + PRACTICE_PROMPT_VERSION;
const POOL_MAX = 12;

function cacheOn(deps) {
  return typeof deps.aiCacheGet === 'function' && typeof deps.aiCachePut === 'function';
}

export async function cacheJsonGet(env, deps, key) {
  if (!key || !cacheOn(deps)) return null;
  try {
    const body = await deps.aiCacheGet(env, key);
    if (!body) return null;
    const o = JSON.parse(String(body));
    return o && typeof o === 'object' ? o : null;
  } catch (e) {
    return null;
  }
}

export async function cacheJsonPut(env, deps, key, kind, model, obj, src) {
  if (!key || !cacheOn(deps)) return;
  try {
    await deps.aiCachePut(env, key, kind, model || '', JSON.stringify(obj), src || 'practice');
  } catch (e) { /* 缓存写失败不影响本次返回 */ }
}

async function hashKey(deps, text) {
  if (typeof deps.sha256Hex !== 'function') return '';
  try {
    const h = String(await deps.sha256Hex(String(text == null ? '' : text)));
    return h ? h.slice(0, 24) : '';
  } catch (e) {
    return '';
  }
}

export function sentenceKey(id) {
  return 'pc:sent:' + VER + ':' + id;
}

export async function readCacheKey(deps, lang, text) {
  const h = await hashKey(deps, lang + '|' + text);
  return h ? ('pc:read:' + VER + ':' + lang + ':' + h) : '';
}

export async function transCacheKey(deps, to, format, text) {
  const h = await hashKey(deps, to + '|' + text);
  return h ? ('pc:tr:' + VER + ':' + to + ':' + format + ':' + h) : '';
}

/* 缓存值判定：空读音 / 空译文不算命中（防止坏结果永久生效）。 */
export function cacheReadingOf(c) {
  return c && typeof c.reading === 'string' && c.reading.trim() ? c.reading.trim() : '';
}

export function cacheTextOf(c) {
  return c && typeof c.text === 'string' && c.text.trim() ? c.text.trim() : '';
}

export function cacheVocabHit(c) {
  return !!(c && Array.isArray(c.items));
}

export async function vocabCacheKey(deps, genre, texts) {
  const h = await hashKey(deps, JSON.stringify([genre || '', texts || []]));
  return h ? ('pc:vocab:' + VER + ':' + h) : '';
}

export function poolKey(level, topic) {
  return 'pc:pool:' + VER + ':' + level + ':' + (topic || 'any');
}

export async function sentenceGet(env, deps, id) {
  const o = await cacheJsonGet(env, deps, sentenceKey(id));
  if (!o || o.id !== id || !o.ja || !o.kana) return null;
  return o;
}

export async function sentencePut(env, deps, row) {
  if (!row || !row.id) return;
  await cacheJsonPut(env, deps, sentenceKey(row.id), 'practice_sentence', row.model || '', row, 'practice');
}

export async function poolGet(env, deps, level, topic) {
  const o = await cacheJsonGet(env, deps, poolKey(level, topic));
  const ids = o && Array.isArray(o.ids) ? o.ids.filter(function (x) { return typeof x === 'string' && x; }) : [];
  return ids.slice(-POOL_MAX);
}

export async function poolAdd(env, deps, level, topic, ids) {
  const add = (ids || []).filter(function (x) { return typeof x === 'string' && x; });
  if (!add.length) return;
  const cur = await poolGet(env, deps, level, topic);
  const kept = cur.filter(function (x) { return add.indexOf(x) < 0; });
  const merged = kept.concat(add).slice(-POOL_MAX);
  await cacheJsonPut(env, deps, poolKey(level, topic), 'practice_pool', '', { ids: merged, at: Date.now() }, 'practice');
}
