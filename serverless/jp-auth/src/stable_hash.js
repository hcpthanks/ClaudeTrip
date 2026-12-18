'use strict';

/* Track Q：确定性哈希与规范化（缓存键 v2、manifest 共用）。
   与 Python track_q_gates._hash 保持同一口径：sort_keys + 紧凑分隔符。 */

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export function normalizeCueText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

/* 缓存键的 cues_hash：只取序号与规范化文本，按序号排序；不含 flags / 来源。 */
export async function cacheCuesHash(cues) {
  const rows = (Array.isArray(cues) ? cues : []).map(function (c, pos) {
    const i = Number(c && c.i);
    return { i: Number.isInteger(i) && i >= 0 ? i : pos, text: normalizeCueText(c && c.text) };
  }).sort(function (a, b) {
    return a.i - b.i || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0);
  });
  return sha256Hex(stableStringify(rows));
}

/* manifest 的 cues_hash：与 track_q_gates.normalize_cues 输出字段一致。 */
export async function manifestCuesHash(cues) {
  const rows = (Array.isArray(cues) ? cues : []).map(function (c, pos) {
    const idx = Number(c && c.idx);
    const start = Number(c && c.start_ms);
    const end = Number(c && c.end_ms);
    return {
      idx: Number.isInteger(idx) ? idx : pos,
      start_ms: Number.isFinite(start) ? Math.max(0, Math.round(start)) : 0,
      end_ms: Number.isFinite(end) ? Math.max(0, Math.round(end)) : 0,
      text: normalizeCueText(c && c.text)
    };
  });
  return sha256Hex(stableStringify(rows));
}
