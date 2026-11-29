'use strict';

/* 日语小说站 · 账号与权限服务
 *
 * 权限唯一真相在服务端。前端只缓存 state 用来避免首屏闪烁，每次心跳都会拿到新结论。
 *
 *   guest    未登录，首次打开 15 分钟（本地记，接口不参与）
 *   member   注册后 72 小时内，全功能
 *   daily    当天首次请求即赠送 15 分钟全功能
 *   limited  今天这 15 分钟已用完
 *   daily    今日满 10 分钟，领到当天 15 分钟
 *   limited  今日 15 分钟已用完
 *   paid     access_until 未过期
 */

const TRIAL_MS = 72 * 3600 * 1000;
const DAILY_GRANT_MS = 15 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_PER_HOUR = 5;
const IP_MAX_PER_DAY = 5;
const SEND_MAX_PER_DAY = 500;
const PING_STEP_SEC = 15;
const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

const ALLOWED_ORIGINS = new Set([
  'https://hcpthanks.com',
  'https://www.hcpthanks.com',
  'https://hcpthanks.github.io',
  'http://localhost:4311',
  'http://127.0.0.1:4311',
  'http://localhost:4321',
  'http://127.0.0.1:4321',
  'http://localhost:8902',
  'http://127.0.0.1:8902',
  'http://localhost:8903',
  'http://127.0.0.1:8903'
]);

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin') || '';
  const devLike = env.MAIL_MODE === 'dev';
  const ok = ALLOWED_ORIGINS.has(origin) || (devLike && (origin === 'null' || origin === ''));
  return {
    'Access-Control-Allow-Origin': ok ? origin || '*' : 'https://hcpthanks.com',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-TTS-Remaining-Chars, X-TTS-Remaining-Minutes, X-TTS-Source',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {})
  });
}

function dayInShanghai(ms) {
  return new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

function startOfShanghaiDay(ms) {
  return ms - ((ms + SHANGHAI_OFFSET_MS) % 86400000);
}

/* Cloudflare 边缘注入，取不到就归到 'unknown' 桶 */
function clientIp(request) {
  const ip = (request.headers.get('CF-Connecting-IP') || '').trim();
  return ip || 'unknown';
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function issueToken(env, userId) {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = userId + '.' + exp;
  return payload + '.' + await hmac(env.AUTH_SECRET, payload);
}

async function readToken(env, header) {
  const raw = (header || '').replace(/^Bearer\s+/i, '').trim();
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const payload = parts[0] + '.' + parts[1];
  if (await hmac(env.AUTH_SECRET, payload) !== parts[2]) return null;
  if (Number(parts[1]) < Date.now()) return null;
  return parts[0];
}

function normalizeEmail(v) {
  return String(v || '').trim().toLowerCase();
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 254;
}

/* ---------- 权限计算 ---------- */

async function loadUser(env, userId) {
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
}

async function loadDaily(env, userId, day) {
  return env.DB.prepare('SELECT * FROM daily WHERE user_id = ? AND day = ?')
    .bind(userId, day).first();
}

function decide(user, today, now) {
  if (user.access_until && user.access_until > now) {
    return { state: 'paid', full: true, remaining: user.access_until - now };
  }
  if (user.trial_ends_at > now) {
    return { state: 'member', full: true, remaining: user.trial_ends_at - now };
  }
  if (today && today.granted_at) {
    if (now < today.granted_at + DAILY_GRANT_MS) {
      return {
        state: 'daily', full: true,
        remaining: today.granted_at + DAILY_GRANT_MS - now
      };
    }
    return { state: 'limited', full: false, remaining: 0 };
  }
  // 当天还没发过额度：ensureGrant 会在判定前补发
  return { state: 'limited', full: false, remaining: 0 };
}

/* 72 小时结束后，每个自然日第一次请求即赠送 15 分钟，不发第二次 */
async function ensureGrant(env, userId, day, today, user, now) {
  if (user.trial_ends_at > now) return today;
  if (user.access_until && user.access_until > now) return today;
  if (today && today.granted_at) return today;

  if (!today) {
    await env.DB.prepare(
      'INSERT INTO daily (user_id, day, seconds, granted_at, last_ping) VALUES (?, ?, 0, ?, ?)'
    ).bind(userId, day, now, now).run();
    return { user_id: userId, day, seconds: 0, granted_at: now, last_ping: now };
  }
  await env.DB.prepare('UPDATE daily SET granted_at = ? WHERE user_id = ? AND day = ?')
    .bind(now, userId, day).run();
  return Object.assign({}, today, { granted_at: now });
}

async function snapshot(env, userId) {
  const now = Date.now();
  const day = dayInShanghai(now);
  const user = await loadUser(env, userId);
  if (!user) return null;
  let today = await loadDaily(env, userId, day);
  today = await ensureGrant(env, userId, day, today, user, now);
  const verdict = decide(user, today, now);
  const wallet = await ensureTtsTrial(env, userId, await loadWallet(env, userId));
  const ttsChars = (wallet && wallet.chars_balance) || 0;
  return Object.assign(verdict, {
    userId: user.id,
    email: user.email,
    registeredAt: user.created_at,
    trialEndsAt: user.trial_ends_at,
    accessUntil: user.access_until,
    todaySeconds: today ? today.seconds : 0,
    ttsMinutes: Math.round(ttsChars / TTS_CHARS_PER_MIN * 10) / 10,
    ttsChars,
    ttsTrialGranted: !!(wallet && wallet.trial_granted_at),
    day
  });
}

/* ---------- 路由 ---------- */

async function requestCode(env, body, request) {
  const email = normalizeEmail(body.email);
  if (!isEmail(email)) return json({ ok: false, error: '邮箱格式不对' }, 400);

  const now = Date.now();
  const hourAgo = now - 3600 * 1000;
  const dayStart = startOfShanghaiDay(now);

  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM login_codes WHERE email = ? AND created_at > ?'
  ).bind(email, hourAgo).first();
  if (recent && recent.n >= CODE_MAX_PER_HOUR) {
    return json({ ok: false, error: '这个邮箱请求太频繁，过一会儿再来' }, 429);
  }

  const ip = clientIp(request);
  const ipToday = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM send_log WHERE ip = ? AND created_at >= ?'
  ).bind(ip, dayStart).first();
  if (ipToday && ipToday.n >= IP_MAX_PER_DAY) {
    return json({ ok: false, error: '这个网络今天请求得太多了，明天再来吧' }, 429);
  }

  const dayCount = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM send_log WHERE created_at >= ?'
  ).bind(dayStart).first();
  if (dayCount && dayCount.n >= SEND_MAX_PER_DAY) {
    console.error('daily send cap reached', dayCount.n);
    return json({ ok: false, error: '今天寄出的信够多了，明天再来吧' }, 429);
  }

  const rand = new Uint32Array(1);
  crypto.getRandomValues(rand);
  const code = String(100000 + (rand[0] % 900000));
  await env.DB.prepare(
    'INSERT INTO login_codes (email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).bind(email, await sha256Hex(email + ':' + code + ':' + env.AUTH_SECRET), now + CODE_TTL_MS, now).run();
  await env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(now).run();
  await env.DB.prepare('INSERT INTO send_log (ip, created_at) VALUES (?, ?)').bind(ip, now).run();
  await env.DB.prepare('DELETE FROM send_log WHERE created_at < ?').bind(now - 2 * 86400 * 1000).run();

  if (env.MAIL_MODE === 'dev') {
    return json({ ok: true, devMode: true, devCode: code });
  }

  const sent = await sendMail(env, email, code);
  if (!sent.ok) {
    console.error('mail failed', sent.reason || 'unknown');
    return json({ ok: false, error: '验证码没发出去，稍后再试' }, 502);
  }
  return json({ ok: true });
}

/* 国内邮箱走腾讯云；其余（Gmail、iCloud、Outlook、日本运营商等）走 Resend，
 * 因为腾讯云发 Gmail 会被 550 5.7.1 按域名信誉拒收。 */
const SES_DOMAINS = /@(qq\.com|foxmail\.com|163\.com|126\.com|yeah\.net|sina\.com|sina\.cn|sohu\.com|aliyun\.com|139\.com|189\.cn|21cn\.com)$/i;

function prefersSes(email) {
  return SES_DOMAINS.test(email);
}

async function sendMail(env, email, code) {
  if (env.MAIL_MODE === 'dev') return { ok: false, reason: 'dev 模式不发信' };
  if (env.MAIL_MODE === 'resend') return sendResend(env, email, code);
  if (env.MAIL_MODE === 'ses') {
    if (!prefersSes(email) && env.RESEND_KEY) {
      const r = await sendResend(env, email, code);
      if (!r.ok) console.error('resend failed', r.reason || 'unknown');
      return r;
    }
    return sendTencentSes(env, email, code);
  }
  return { ok: false, reason: '未知的 MAIL_MODE' };
}

async function sendResend(env, email, code) {
  if (!env.RESEND_KEY) return { ok: false, reason: '缺 RESEND_KEY' };
  const from = env.RESEND_FROM || env.MAIL_FROM;
  if (!from) return { ok: false, reason: '缺 RESEND_FROM' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.RESEND_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: from,
      to: [email],
      subject: '登录验证码 · ' + code,
      text: mailText(code),
      html: mailHtml(code)
    })
  });
  if (res.ok) return { ok: true };
  const raw = await res.text();
  console.error('resend http', res.status, raw.slice(0, 200));
  return { ok: false, reason: 'HTTP ' + res.status };
}

function mailText(code) {
  return '验证码 ' + code + '，十分钟内有效。\n\n如果不是你本人操作，忽略这封邮件即可。';
}

function mailHtml(code) {
  return '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.8;color:#1c1a17">'
    + '<p>登录验证码</p>'
    + '<p style="font-size:28px;letter-spacing:6px;font-weight:600;margin:12px 0">' + code + '</p>'
    + '<p style="color:#6b645b;font-size:13px">十分钟内有效。如果不是你本人操作，忽略这封邮件即可。</p>'
    + '</div>';
}

/* 腾讯云 SES 的 Simple.Text / Simple.Html 要求 Base64（UTF-8） */
function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/* ---------- 腾讯云 SES（TC3-HMAC-SHA256 签名） ---------- */

function toHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hmacKey(keyBytes, msg) {
  const key = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
}

async function tc3Authorization(secretId, secretKey, host, action, region, payload) {
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const service = 'ses';
  const contentType = 'application/json; charset=utf-8';

  const canonicalHeaders =
    'content-type:' + contentType + '\n' +
    'host:' + host + '\n' +
    'x-tc-action:' + action.toLowerCase() + '\n';
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = [
    'POST', '/', '', canonicalHeaders, signedHeaders, await sha256Hex(payload)
  ].join('\n');

  const scope = date + '/' + service + '/tc3_request';
  const stringToSign = [
    'TC3-HMAC-SHA256', String(timestamp), scope, await sha256Hex(canonicalRequest)
  ].join('\n');

  const enc = new TextEncoder();
  const kDate = await hmacKey(enc.encode('TC3' + secretKey), date);
  const kService = await hmacKey(kDate, service);
  const kSigning = await hmacKey(kService, 'tc3_request');
  const signature = toHex(await crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey('raw', kSigning, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    enc.encode(stringToSign)
  ));

  return {
    timestamp,
    authorization: 'TC3-HMAC-SHA256 Credential=' + secretId + '/' + scope +
      ', SignedHeaders=' + signedHeaders + ', Signature=' + signature
  };
}

/* 控制台复制出来的值常带 "SecretId " / "SecretKey " 前缀或引号，统一清掉 */
function cleanSecret(v, label) {
  return String(v || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(new RegExp('^' + label + '\\s*', 'i'), '')
    .trim();
}

async function sendTencentSes(env, email, code) {
  if (!env.TENCENT_SECRET_ID || !env.TENCENT_SECRET_KEY) {
    return { ok: false, reason: '缺腾讯云密钥' };
  }
  if (!env.MAIL_FROM) return { ok: false, reason: '缺 MAIL_FROM' };

  const secretId = cleanSecret(env.TENCENT_SECRET_ID, 'SecretId');
  const secretKey = cleanSecret(env.TENCENT_SECRET_KEY, 'SecretKey');

  const host = 'ses.tencentcloudapi.com';
  const region = env.SES_REGION || 'ap-guangzhou';
  const action = 'SendEmail';
  const subject = '登录验证码';
  const body = {
    FromEmailAddress: env.MAIL_FROM,
    Destination: [email],
    Subject: subject
  };
  if (env.SES_TEMPLATE_ID) {
    body.Template = {
      TemplateID: Number(env.SES_TEMPLATE_ID),
      TemplateData: JSON.stringify({ code: code })
    };
  } else {
    body.Subject = subject + ' · ' + code;
    body.Simple = { Text: toBase64(mailText(code)), Html: toBase64(mailHtml(code)) };
  }
  const payload = JSON.stringify(body);

  const { timestamp, authorization } = await tc3Authorization(
    secretId, secretKey, host, action, region, payload
  );

  const res = await fetch('https://' + host + '/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: authorization,
      'X-TC-Action': action,
      'X-TC-Version': '2020-10-02',
      'X-TC-Region': region,
      'X-TC-Timestamp': String(timestamp)
    },
    body: payload
  });

  const raw = await res.text();
  let data = {};
  try { data = JSON.parse(raw); } catch (e) { }
  const err = data && data.Response && data.Response.Error;
  if (err) {
    console.error('SES error', err.Code, err.Message);
    return { ok: false, reason: err.Code + ': ' + err.Message };
  }
  if (!res.ok) {
    const hdrs = ['server', 'x-tc-requestid', 'x-tc-trace', 'content-type', 'cf-ray']
      .map(k => k + '=' + (res.headers.get(k) || '-')).join(',');
    console.error('SES http', res.status, hdrs, raw.slice(0, 200));
    return { ok: false, reason: 'HTTP ' + res.status + ' | ' + hdrs + ' | ' + raw.slice(0, 120) };
  }
  return { ok: true };
}

async function verifyCode(env, body) {
  const email = normalizeEmail(body.email);
  const code = String(body.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) {
    return json({ ok: false, error: '邮箱或验证码不对' }, 400);
  }

  const now = Date.now();
  const hash = await sha256Hex(email + ':' + code + ':' + env.AUTH_SECRET);
  const row = await env.DB.prepare(
    'SELECT rowid FROM login_codes WHERE email = ? AND code_hash = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1'
  ).bind(email, hash, now).first();
  if (!row) return json({ ok: false, error: '验证码不正确或已过期' }, 401);

  await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();

  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO users (id, email, created_at, trial_ends_at, access_until) VALUES (?, ?, ?, ?, 0)'
    ).bind(id, email, now, now + TRIAL_MS).run();
    user = { id, email, created_at: now, trial_ends_at: now + TRIAL_MS, access_until: 0 };
  }

  const token = await issueToken(env, user.id);
  const snap = await snapshot(env, user.id);
  return json(Object.assign({ ok: true, token }, snap));
}

async function heartbeat(env, userId) {
  const now = Date.now();
  const day = dayInShanghai(now);
  const user = await loadUser(env, userId);
  if (!user) return json({ ok: false, error: '账号不存在' }, 401);

  const today = await loadDaily(env, userId, day);
  const last = today && today.last_ping ? today.last_ping : 0;
  // 只认两次心跳之间真实经过的秒数，客户端谎报无效
  const delta = Math.max(0, Math.min(PING_STEP_SEC * 2, Math.floor((now - last) / 1000)));

  if (!today) {
    await env.DB.prepare(
      'INSERT INTO daily (user_id, day, seconds, last_ping) VALUES (?, ?, ?, ?)'
    ).bind(userId, day, 0, now).run();
  } else {
    await env.DB.prepare(
      'UPDATE daily SET seconds = seconds + ?, last_ping = ? WHERE user_id = ? AND day = ?'
    ).bind(delta, now, userId, day).run();
  }

  const snap = await snapshot(env, userId);
  return json(Object.assign({ ok: true }, snap));
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(env, request);
    if (request.method === 'OPTIONS') {
      return new Response('', { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    if (request.method === 'GET' && path === '/health') {
      return json({ ok: true, mode: env.MAIL_MODE }, 200, cors);
    }


    let body = {};
    if (request.method === 'POST') {
      try { body = await request.json(); } catch { body = {}; }
    }

    try {
      if (request.method === 'POST' && path === '/auth/request-code') {
        const res = await requestCode(env, body, request);
        return withCors(res, cors);
      }
      if (request.method === 'POST' && path === '/auth/verify') {
        return withCors(await verifyCode(env, body), cors);
      }
      if (request.method === 'POST' && path === '/heartbeat') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return withCors(await heartbeat(env, uid), cors);
      }
      if (request.method === 'GET' && path === '/entitlement') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        const snap = await snapshot(env, uid);
        if (!snap) return json({ ok: false, error: '账号不存在' }, 401, cors);
        return json(Object.assign({ ok: true }, snap), 200, cors);
      }
      if (request.method === 'GET' && path === '/tts/wallet') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(await ttsWallet(env, uid), 200, cors);
      }
      if (request.method === 'POST' && path === '/song-request') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(await songRequest(env, uid, body), 200, cors);
      }
      if (request.method === 'GET' && path === '/song-requests') {
        if ((request.headers.get('X-Admin-Key') || '') !== (env.ADMIN_KEY || '-')) {
          return json({ ok: false, error: '没有权限' }, 403, cors);
        }
        return json(await listSongRequests(env, url.searchParams.get('status') || 'pending'), 200, cors);
      }
      if (request.method === 'POST' && path === '/song-request-done') {
        if ((request.headers.get('X-Admin-Key') || '') !== (env.ADMIN_KEY || '-')) {
          return json({ ok: false, error: '没有权限' }, 403, cors);
        }
        return json(await markSongRequest(env, body), 200, cors);
      }
      if (request.method === 'GET' && path === '/messages') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(Object.assign({ ok: true }, await listMessages(env, uid)), 200, cors);
      }
      if (request.method === 'POST' && path === '/messages/read') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(Object.assign({ ok: true }, await readMessages(env, uid, body)), 200, cors);
      }
      if (request.method === 'POST' && path === '/tts') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await tts(env, uid, body, cors);
      }
      return json({ ok: false, error: '没有这个接口' }, 404, cors);
    } catch (err) {
      console.error('unhandled', err && (err.stack || err.message) || err);
      return json({ ok: false, error: '服务出了点问题' }, 500, cors);
    }
  }
};

async function withCors(res, cors) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/* ---------- 编曲请求（仅通票用户；每天 100 句、每周 300 句） ---------- */
const REQ_DAILY_MAX = 100;
const REQ_WEEKLY_MAX = 300;

function shDay(now) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function isoWeek(now) {
  const d = new Date(now + 8 * 3600 * 1000);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const fdow = (first.getUTCDay() + 6) % 7;
  first.setUTCDate(first.getUTCDate() - fdow + 3);
  const week = 1 + Math.round((d - first) / (7 * 24 * 3600 * 1000));
  return d.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}

async function hashText(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function songRequest(env, uid, body) {
  const user = await loadUser(env, uid);
  if (!user) return { ok: false, error: '账号不存在' };
  const now = Date.now();
  if (!(user.access_until && user.access_until > now)) {
    return { ok: false, error: '这功能只对通票用户开放' };
  }
  const book = String(body.book || '').slice(0, 120);
  const para = String(body.para || '').slice(0, 32);
  const text = String(body.text || '').trim().slice(0, 600);
  if (!book || !para || !text) return { ok: false, error: '缺少选段内容' };
  const sentences = Math.max(1, Math.min(8, parseInt(body.sentences, 10) || 1));
  const hash = await hashText(book + '|' + para + '|' + text);
  const day = shDay(now);
  const week = isoWeek(now);

  const dup = await env.DB.prepare(
    "SELECT id, status FROM song_requests WHERE hash = ? AND status IN ('pending','done') LIMIT 1"
  ).bind(hash).first();
  if (dup) return { ok: true, id: dup.id, dup: true, status: dup.status };

  const dSum = await env.DB.prepare(
    'SELECT COALESCE(SUM(sentences),0) AS n FROM song_requests WHERE user_id = ? AND day = ?'
  ).bind(uid, day).first();
  const wSum = await env.DB.prepare(
    'SELECT COALESCE(SUM(sentences),0) AS n FROM song_requests WHERE user_id = ? AND week = ?'
  ).bind(uid, week).first();
  const dn = (dSum && dSum.n) || 0;
  const wn = (wSum && wSum.n) || 0;
  if (dn + sentences > REQ_DAILY_MAX) {
    return { ok: false, error: '今天已登记 ' + dn + ' 句，上限 ' + REQ_DAILY_MAX + ' 句' };
  }
  if (wn + sentences > REQ_WEEKLY_MAX) {
    return { ok: false, error: '本周已登记 ' + wn + ' 句，上限 ' + REQ_WEEKLY_MAX + ' 句' };
  }

  const ins = await env.DB.prepare(
    'INSERT INTO song_requests (user_id, book, para, text, sentences, hash, day, week, created_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).bind(uid, book, para, text, sentences, hash, day, week, now).run();
  return {
    ok: true,
    id: ins.meta && ins.meta.last_row_id,
    day_left: REQ_DAILY_MAX - dn - sentences,
    week_left: REQ_WEEKLY_MAX - wn - sentences
  };
}

async function listSongRequests(env, status) {
  const rows = await env.DB.prepare(
    'SELECT id, user_id, book, para, text, sentences, created_at, status FROM song_requests WHERE status = ? ORDER BY created_at LIMIT 200'
  ).bind(status).all();
  return { ok: true, items: rows.results || [] };
}

async function markSongRequest(env, body) {
  const id = parseInt(body.id, 10);
  if (!id) return { ok: false, error: '缺少 id' };
  const songKey = String(body.song_key || '').slice(0, 64) || null;
  const status = body.status === 'rejected' ? 'rejected' : 'done';
  await env.DB.prepare('UPDATE song_requests SET status = ?, song_key = ? WHERE id = ?')
    .bind(status, songKey, id).run();
  return { ok: true };
}

/* ---------- 站内消息 ---------- */

async function listMessages(env, uid) {
  const rows = await env.DB.prepare(
    'SELECT id, title, body, created_at, read_at FROM messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
  ).bind(uid).all();
  const unread = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND read_at IS NULL'
  ).bind(uid).first();
  return { messages: rows.results || [], unread: (unread && unread.n) || 0 };
}

async function readMessages(env, uid, body) {
  const now = Date.now();
  if (body && body.all) {
    await env.DB.prepare(
      'UPDATE messages SET read_at = ? WHERE user_id = ? AND read_at IS NULL'
    ).bind(now, uid).run();
    return { ok: true };
  }
  const id = parseInt(body && body.id, 10);
  if (!id) return { ok: false, error: '缺少消息 id' };
  await env.DB.prepare(
    'UPDATE messages SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL'
  ).bind(now, id, uid).run();
  return { ok: true };
}

/* ---------- AI 朗读音色（2026-11-29） ---------- */

const TTS_TRIAL_CHARS = 3000;     // 送 10 分钟，300 字/分钟
const TTS_CHARS_PER_MIN = 300;
const TTS_MAX_CHARS = 800;        // 单句上限，防止一次刷掉整本
const TTS_VOICES = new Set(['Chelsie', 'Ethan', 'Cherry', 'Nofish']);
const TTS_CACHE_BASE = 'https://tts-cache.hcpthanks.com/';

async function loadWallet(env, uid) {
  let row = await env.DB.prepare('SELECT * FROM tts_wallet WHERE user_id = ?').bind(uid).first();
  if (row) return row;
  await env.DB.prepare(
    'INSERT OR IGNORE INTO tts_wallet (user_id, trial_granted_at, chars_balance, expires_at, updated_at) VALUES (?, NULL, 0, 0, ?)'
  ).bind(uid, Date.now()).run();
  return env.DB.prepare('SELECT * FROM tts_wallet WHERE user_id = ?').bind(uid).first();
}

/* 注册用户累计读满 1 小时，发一次 10 分钟体验 */
async function ensureTtsTrial(env, uid, wallet) {
  if (!wallet || wallet.trial_granted_at) return wallet;
  const sum = await env.DB.prepare(
    'SELECT COALESCE(SUM(seconds), 0) AS s FROM daily WHERE user_id = ?'
  ).bind(uid).first();
  if (!sum || (sum.s || 0) < 3600) return wallet;
  const now = Date.now();
  const upd = await env.DB.prepare(
    'UPDATE tts_wallet SET trial_granted_at = ?, chars_balance = chars_balance + ?, updated_at = ? WHERE user_id = ? AND trial_granted_at IS NULL'
  ).bind(now, TTS_TRIAL_CHARS, now, uid).run();
  if (upd && upd.meta && upd.meta.changes) {
    await env.DB.prepare(
      'INSERT INTO messages (user_id, title, body, created_at) VALUES (?, ?, ?, ?)'
    ).bind(uid, 'AI 音色体验已到账',
      '读满一小时，送你 10 分钟 AI 朗读音色。设置面板里的 Chelsie、Cherry、Ethan、Nofish 可以用了。', now).run();
  }
  return env.DB.prepare('SELECT * FROM tts_wallet WHERE user_id = ?').bind(uid).first();
}

async function ttsWallet(env, uid) {
  const wallet = await ensureTtsTrial(env, uid, await loadWallet(env, uid));
  const chars = (wallet && wallet.chars_balance) || 0;
  return {
    ok: true,
    minutes: Math.round(chars / TTS_CHARS_PER_MIN * 10) / 10,
    chars,
    trialGranted: !!(wallet && wallet.trial_granted_at),
    expiresAt: (wallet && wallet.expires_at) || 0
  };
}

async function cacheGetTts(key) {
  try {
    return await caches.default.match(new Request(TTS_CACHE_BASE + key));
  } catch (e) {
    return null;
  }
}

async function cachePutTts(key, resp) {
  try {
    await caches.default.put(new Request(TTS_CACHE_BASE + key), resp);
  } catch (e) { /* 缓存不可用不影响主流程 */ }
}

function audioResponse(buf, cors, remaining, source) {
  const left = Math.max(0, remaining);
  return new Response(buf, {
    status: 200,
    headers: Object.assign({}, cors, {
      'Content-Type': 'audio/wav',
      'Cache-Control': 'private, max-age=3600',
      'X-TTS-Remaining-Chars': String(left),
      'X-TTS-Remaining-Minutes': String(Math.round(left / TTS_CHARS_PER_MIN * 10) / 10),
      'X-TTS-Source': source
    })
  });
}

async function tts(env, uid, body, cors) {
  const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
  const voice = String((body && body.voice) || '');
  const lang = body && body.lang === 'zh' ? 'zh' : 'ja';
  if (!text) return json({ ok: false, error: '没有要朗读的文字' }, 400, cors);
  if (text.length > TTS_MAX_CHARS) return json({ ok: false, error: '这一句太长了' }, 400, cors);
  if (!TTS_VOICES.has(voice)) return json({ ok: false, error: '没有这个音色' }, 400, cors);

  const cacheKey = await sha256Hex(lang + '|' + voice + '|' + text);
  const cached = await cacheGetTts(cacheKey);

  let wallet = await loadWallet(env, uid);
  wallet = await ensureTtsTrial(env, uid, wallet);
  const now = Date.now();
  const balance = (wallet && wallet.chars_balance) || 0;
  const expired = !!(wallet && wallet.expires_at && wallet.expires_at < now);

  /* 缓存命中不扣费：重听、跟读重复不产生成本 */
  if (cached) {
    return audioResponse(await cached.arrayBuffer(), cors, balance, 'cache');
  }
  if (expired || balance <= 0) {
    return json({ ok: false, error: 'AI 音色需要先开通', remaining: 0 }, 402, cors);
  }
  if (balance < text.length) {
    return json({ ok: false, error: 'AI 音色余额不足', remaining: balance }, 402, cors);
  }

  const apiKey = env.DASHSCOPE_API_KEY;
  if (!apiKey) return json({ ok: false, error: '服务还没有配置' }, 503, cors);
  if (!apiKey) return json({ ok: false, error: '服务还没有配置' }, 503, cors);

  const upstream = await fetch(
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: 'qwen3-tts-flash',
        input: { text, voice },
        parameters: { language_type: lang === 'zh' ? 'Chinese' : 'Japanese' }
      })
    }
  );
  if (!upstream.ok) {
    console.error('tts upstream', upstream.status, (await upstream.text()).slice(0, 300));
    return json({ ok: false, error: '合成服务暂时不可用' }, 502, cors);
  }
  const data = await upstream.json();
  const audioUrl = data && data.output && data.output.audio && data.output.audio.url;
  if (!audioUrl) {
    console.error('tts upstream shape', JSON.stringify(data).slice(0, 300));
    return json({ ok: false, error: '合成服务返回异常' }, 502, cors);
  }
  const audioRes = await fetch(audioUrl);
  if (!audioRes.ok) return json({ ok: false, error: '音频下载失败' }, 502, cors);
  const buf = await audioRes.arrayBuffer();

  const remaining = Math.max(0, balance - text.length);
  await env.DB.prepare(
    'UPDATE tts_wallet SET chars_balance = ?, updated_at = ? WHERE user_id = ?'
  ).bind(remaining, now, uid).run();
  await env.DB.prepare(
    'INSERT INTO tts_usage (user_id, day, chars) VALUES (?, ?, ?) '
    + 'ON CONFLICT(user_id, day) DO UPDATE SET chars = chars + excluded.chars'
  ).bind(uid, dayInShanghai(now), text.length).run();

  const cacheResp = new Response(buf.slice(0), {
    status: 200,
    headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'public, max-age=2592000' }
  });
  await cachePutTts(cacheKey, cacheResp);

  return audioResponse(buf, cors, remaining, 'api');
}
