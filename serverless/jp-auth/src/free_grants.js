'use strict';

/* 免费体验 60 分钟的领取限制（W79）：
   - 原先只按客户端自报的 fp + IP 记一次，换 IP/清浏览器/换邮箱别名就能再领；
   - 现在同时记 IP、设备指纹、服务端 UA+语言 头、规范化邮箱（Gmail 去点去 +tag，其它去 +tag）；
   - 任一项被别人占用即拒（保持原来的“宁可错杀同网段”不宽松口径）；
   - 缺信号不再放行（旧代码 pairs 为空时 return true）；
   - 每日全站领取上限默认关闭（不拦真实新用户）；需要应急熔断时再配
     INGEST_FREE_DAILY_CLAIMS=正整数，才会按上海自然日限制全站新领取数。
   哈希落库都带 AUTH_SECRET 盐，库里不留原文。 */

export function canonicalEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  const at = e.indexOf('@');
  if (at < 0) return e;
  let local = e.slice(0, at);
  const dom = e.slice(at + 1);
  local = local.split('+')[0];
  if (dom === 'gmail.com' || dom === 'googlemail.com') local = local.replace(/\./g, '');
  return local + '@' + dom;
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function clientIp(request) {
  const cf = String((request && request.headers.get('CF-Connecting-IP')) || '').trim();
  const real = String((request && request.headers.get('X-Real-IP')) || '').trim();
  const loop = !cf || cf === '127.0.0.1' || cf === '::1' || cf === '::ffff:127.0.0.1';
  if (real && loop) return real;
  return cf || real;
}

export async function grantPairs(env, request, fp, user) {
  const salt = String(env.AUTH_SECRET || 'jp-ingest');
  const pairs = [];
  const ip = clientIp(request);
  if (ip) pairs.push(['ip', 'ip:' + await sha256Hex(salt + '|ip|' + ip)]);
  const f = String(fp || '').replace(/\s+/g, '').slice(0, 300);
  if (f) pairs.push(['fp', 'fp:' + await sha256Hex(salt + '|fp|' + f)]);
  const h = request && request.headers;
  const ua = String((h && h.get('User-Agent')) || '').trim();
  const lang = String((h && h.get('Accept-Language')) || '').trim();
  if (ua || lang) pairs.push(['ua', 'ua:' + await sha256Hex(salt + '|ua|' + ua + '|' + lang)]);
  const email = canonicalEmail(user && user.email);
  if (email) pairs.push(['email', 'email:' + await sha256Hex(salt + '|email|' + email)]);
  return pairs;
}

async function grantRows(env, pairs) {
  if (!pairs.length) return [];
  const ph = pairs.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    'SELECT key, user_id FROM ingest_free_grants WHERE key IN (' + ph + ')'
  ).bind(...pairs.map(p => p[1])).all();
  return rows.results || [];
}

export async function hasGrant(env, uid) {
  const own = await env.DB.prepare(
    'SELECT 1 AS x FROM ingest_free_grants WHERE user_id = ? LIMIT 1'
  ).bind(uid).first();
  return !!own;
}

function shanghaiDayStart(now) {
  return Math.floor((now + 8 * 3600 * 1000) / 86400000) * 86400000 - 8 * 3600 * 1000;
}

async function dailyCapReached(env, now) {
  const cap = Number(env.INGEST_FREE_DAILY_CLAIMS || 0);
  if (!Number.isFinite(cap) || cap <= 0) return false;
  const r = await env.DB.prepare(
    'SELECT COUNT(DISTINCT user_id) AS n FROM ingest_free_grants WHERE created_at >= ?'
  ).bind(shanghaiDayStart(now)).first();
  return ((r && r.n) || 0) >= cap;
}

/* 只读判断：这个网络 / 设备 / 邮箱是不是已经被别的账号领过，或今日名额已满。 */
export async function freeTaken(env, uid, request, fp, user) {
  if (await hasGrant(env, uid)) return false;
  const rows = await grantRows(env, await grantPairs(env, request, fp, user));
  if (rows.some(r => r.user_id !== uid)) return true;
  return dailyCapReached(env, Date.now());
}

/* 首次使用免费档时把各信号登记下来；任一被占用或今日名额已满则拒绝。 */
export async function claimFree(env, uid, request, fp, user) {
  if (await hasGrant(env, uid)) return true;
  const pairs = await grantPairs(env, request, fp, user);
  if (!pairs.length) return false;
  const now = Date.now();
  if (await dailyCapReached(env, now)) return false;
  for (const p of pairs) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO ingest_free_grants (key, kind, user_id, created_at) VALUES (?, ?, ?, ?)'
    ).bind(p[1], p[0], uid, now).run();
  }
  const rows = await grantRows(env, pairs);
  if (rows.some(r => r.user_id !== uid)) {
    /* 只回滚本次写进去、属于自己、且被冲突挡住的那几行 */
    for (const p of pairs) {
      await env.DB.prepare('DELETE FROM ingest_free_grants WHERE key = ? AND user_id = ?')
        .bind(p[1], uid).run();
    }
    return false;
  }
  return true;
}
