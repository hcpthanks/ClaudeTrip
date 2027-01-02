'use strict';

/* Track Q 热切换：D1 feature_flags + feature_flag_events。
   读取失败或表未建时回安全默认值；内存缓存 TTL 30 秒，写后立即失效。 */

export const FLAG_DEFAULTS = Object.freeze({
  'gate3.retry': '1',
  'cache.v2': '0',
  /* W98 读音核对（/reading/verify）：总闸默认 0，先影子回测再开 */
  'reading.enabled': '0',
  'reading.mode': 'qwen_gen_doubao_verify',
  'reading.gen': '',
  'reading.verify': '1',
  'reading.block_format': '1',
  /* W110 四智能体练习：三开关与练习入口（P1 先接 practice.*，三开关在 P6/P7 全面接线） */
  'flag.agent_off': '',
  'flag.prompt_rollback': '0',
  'flag.readonly': '0',
  'practice.enabled': '1',
  'practice.sse': '1',
  /* P4：标准音 TTS 落 R2 持久层（0 = 回旧 Cache API 路径） */
  'tts_r2': '1',
  /* W118 助手升级：小工具 / SSE 流式（1=开；0 可一键回退旧行为） */
  'chat.tools': '1',
  'chat.stream': '1'
});

const FLAG_TTL_MS = 30000;
let flagMem = { at: 0, values: null };

export function resetFlagCache() {
  flagMem = { at: 0, values: null };
}

export function flagOn(value) {
  const v = String(value == null ? '' : value).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

export async function loadFlags(env, opts) {
  const now = Date.now();
  const fresh = opts && opts.fresh;
  if (!fresh && flagMem.values && now - flagMem.at < FLAG_TTL_MS) return flagMem.values;
  const out = Object.assign({}, FLAG_DEFAULTS);
  try {
    const r = await env.DB.prepare('SELECT key, value FROM feature_flags').all();
    for (const row of (r && r.results) || []) {
      if (row && Object.prototype.hasOwnProperty.call(FLAG_DEFAULTS, row.key)) {
        out[row.key] = String(row.value == null ? '' : row.value);
      }
    }
  } catch (e) {
    /* 表未建或 D1 故障：使用安全默认值 */
  }
  flagMem = { at: now, values: out };
  return out;
}

export async function getFlag(env, key, opts) {
  const flags = await loadFlags(env, opts);
  return Object.prototype.hasOwnProperty.call(flags, key) ? flags[key] : (FLAG_DEFAULTS[key] || '');
}

export async function listFlags(env) {
  const rows = [];
  try {
    const r = await env.DB.prepare(
      'SELECT key, value, default_value, note, updated_at, updated_by FROM feature_flags ORDER BY key'
    ).all();
    rows.push(...((r && r.results) || []));
  } catch (e) { /* 表未建时只返回代码默认值 */ }
  const seen = new Set();
  const flags = rows.map(function (r) {
    seen.add(r.key);
    return {
      key: r.key,
      value: String(r.value == null ? '' : r.value),
      defaultValue: r.default_value == null ? (FLAG_DEFAULTS[r.key] || '') : r.default_value,
      note: r.note || '', updatedAt: r.updated_at || 0, updatedBy: r.updated_by || ''
    };
  });
  for (const key of Object.keys(FLAG_DEFAULTS)) {
    if (!seen.has(key)) {
      flags.push({ key: key, value: FLAG_DEFAULTS[key], defaultValue: FLAG_DEFAULTS[key], note: '', updatedAt: 0, updatedBy: '' });
    }
  }
  flags.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
  let events = [];
  try {
    const r = await env.DB.prepare(
      'SELECT id, key, old_value, new_value, updated_by, created_at FROM feature_flag_events ORDER BY id DESC LIMIT 20'
    ).all();
    events = (r && r.results) || [];
  } catch (e) { /* 审计表缺失不阻断列表 */ }
  return { ok: true, flags: flags, events: events };
}

function flagValueText(value) {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') return String(value);
  return String(value == null ? '' : value).trim();
}

export async function setFlag(env, body, actor) {
  const key = String((body && body.key) || '').trim();
  if (!Object.prototype.hasOwnProperty.call(FLAG_DEFAULTS, key)) {
    return { ok: false, status: 400, error: '未知开关' };
  }
  const value = flagValueText(body && body.value);
  if (value.length > 80) return { ok: false, status: 400, error: '开关值太长' };
  const note = String((body && body.note) || '').slice(0, 200);
  try {
    const oldRow = await env.DB.prepare('SELECT value FROM feature_flags WHERE key = ?').bind(key).first();
    const oldValue = oldRow ? String(oldRow.value) : FLAG_DEFAULTS[key];
    const now = Date.now();
    await env.DB.prepare(
      'INSERT INTO feature_flags (key, value, default_value, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value, note = CASE WHEN excluded.note != \'\' THEN excluded.note ELSE feature_flags.note END, '
      + 'updated_at = excluded.updated_at, updated_by = excluded.updated_by'
    ).bind(key, value, FLAG_DEFAULTS[key], note, now, actor || 'admin').run();
    await env.DB.prepare(
      'INSERT INTO feature_flag_events (key, old_value, new_value, updated_by, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(key, oldValue, value, actor || 'admin', now).run();
    resetFlagCache();
    return { ok: true, key: key, oldValue: oldValue, newValue: value, updatedAt: now };
  } catch (e) {
    return { ok: false, status: 503, error: '开关表还没有建（先跑 migrate-w77.sql）' };
  }
}
