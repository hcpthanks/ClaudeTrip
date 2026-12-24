'use strict';

/* ai_cache 读写。W77：src 只作来源统计列，不参与缓存键。 */

import { AI_PROMPT_VERSION } from './prompts.js';

export async function aiCacheGet(env, key) {
  try {
    const row = await env.DB.prepare('SELECT body FROM ai_cache WHERE hash = ?').bind(key).first();
    return (row && row.body) || '';
  } catch (e) {
    return '';
  }
}

export async function aiCachePut(env, key, kind, model, body, src) {
  const source = String(src || '').trim().slice(0, 120);
  try {
    await env.DB.prepare(
      'INSERT INTO ai_cache (hash, kind, model, prompt_ver, body, created_at, src) VALUES (?, ?, ?, ?, ?, ?, ?) '
      + "ON CONFLICT(hash) DO UPDATE SET body = excluded.body, "
      + "src = CASE WHEN excluded.src != '' THEN excluded.src ELSE ai_cache.src END"
    ).bind(key, kind, model, AI_PROMPT_VERSION, body, Date.now(), source).run();
  } catch (e) {
    // 缓存写失败不影响本次返回
  }
}
