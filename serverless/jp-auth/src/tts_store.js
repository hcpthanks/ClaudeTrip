'use strict';

/* 四智能体练习 P4：标准音 TTS 持久层（R2 tts/ 前缀 + D1 tts_asset）。
   键：tts/{voice}/1/{sha1(lang + '|' + hashText)}.mp3；hashText = SSML（长句带 <break>）或原文。
   命中顺序由 index.js 的 tts() 控制：R2 → 旧 Cache API → 合成；合成后同时写 R2 与 Cache API。
   清理：90 天未访问且没有任何活卡 user_cards.audio_key 引用 → 删 R2 对象 + 行（收藏即 pin）。 */

export const TTS_SPEED = '1';
export const TTS_TTL_MS = 90 * 24 * 3600 * 1000;
export const TTS_TOUCH_MS = 24 * 3600 * 1000;

export async function sha1Hex(text) {
  const enc = new TextEncoder().encode(String(text == null ? '' : text));
  const buf = await crypto.subtle.digest('SHA-1', enc);
  return Array.from(new Uint8Array(buf)).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
}

/* 键里的 voice 用注册表音色 id（不是模型内部 provider voice）：音色 id 稳定，模型回退或改名不换键。 */
/* preset=true 是系统级标准音（公开前缀 tts/preset/，访客可播）；用户钱包合成的走 tts/{voice}/1/（私有，需签名）。
   键里的 voice 用注册表音色 id（不是模型内部 provider voice）：音色 id 稳定，模型回退或改名不换键。 */
export async function ttsObjectKey(o) {
  const opt = o || {};
  const voice = String(opt.voice || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48) || 'default';
  const lang = opt.lang === 'zh' ? 'zh' : 'ja';
  const hash = await sha1Hex(lang + '|' + String(opt.hashText == null ? '' : opt.hashText));
  return (opt.preset ? 'tts/preset/' : 'tts/') + voice + '/' + TTS_SPEED + '/' + hash + '.mp3';
}

export async function ttsAssetPut(env, row) {
  if (!env || !env.DB) return;
  try {
    await env.DB.prepare(
      'INSERT INTO tts_asset (key, bytes, voice, speed, text_hash, created_at, last_access_at) VALUES (?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(key) DO UPDATE SET bytes = excluded.bytes, voice = excluded.voice, text_hash = excluded.text_hash, '
      + 'last_access_at = MAX(tts_asset.last_access_at, excluded.last_access_at)'
    ).bind(row.key, Number(row.bytes) || 0, String(row.voice || ''), String(row.speed || TTS_SPEED),
      String(row.text_hash || ''), Number(row.created_at) || Date.now(), Number(row.last_access_at) || Date.now()).run();
  } catch (e) { /* tts_asset 表缺失（未迁移）：不影响播放 */ }
}

/* 播放命中时更新 last_access_at：同一对象一天只写一次，避免每次点听都写 D1。 */
export async function touchTtsAsset(env, key, now) {
  if (!env || !env.DB || !key) return;
  const t = Number(now) || Date.now();
  try {
    await env.DB.prepare('UPDATE tts_asset SET last_access_at = ? WHERE key = ? AND last_access_at < ?')
      .bind(t, key, t - TTS_TOUCH_MS).run();
  } catch (e) { /* 表缺失 / 写失败不影响播放 */ }
}

/* 每日 cron：90 天未访问且无活卡引用（user_cards.audio_key）→ 删 R2 对象 + 行。
   删对象失败不删行（下一轮再试）；没有 SONG_R2 直接跳过。 */
export async function cleanupTtsAssets(env, now, limit) {
  if (!env || !env.SONG_R2 || !env.DB) return { removed: 0, scanned: 0 };
  const t = Number(now) || Date.now();
  const n = Math.max(1, Math.min(500, Number(limit) || 200));
  let rows = [];
  try {
    const r = await env.DB.prepare(
      'SELECT key FROM tts_asset WHERE last_access_at < ? AND key NOT IN ('
      + "SELECT audio_key FROM user_cards WHERE deleted = 0 AND audio_key != ''"
      + ') ORDER BY last_access_at ASC LIMIT ?'
    ).bind(t - TTS_TTL_MS, n).all();
    rows = (r && r.results) || [];
  } catch (e) {
    return { removed: 0, scanned: 0, error: String((e && e.message) || e) };
  }
  let removed = 0;
  for (const row of rows) {
    const key = String((row && row.key) || '');
    if (!key) continue;
    try { await env.SONG_R2.delete(key); } catch (e) { continue; }
    try { await env.DB.prepare('DELETE FROM tts_asset WHERE key = ?').bind(key).run(); removed += 1; } catch (e) { /* 下一轮再删行 */ }
  }
  return { removed: removed, scanned: rows.length };
}
