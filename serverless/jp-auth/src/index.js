'use strict';

import { isMatroska, needsFaststartFix } from './media.js';
import { cueConflictsLang, fromOf, guessLangFromCues, langOfSource } from './lang.js';
import {
  addCueFlag, applyAsrFix, classifyTranslationIssues, cuesFromTranscript, explainGenreRule,
  genreRule, hotwordsFromTerms, lineIssues, mergeAsrFix, mergeGlossary,
  qwenFiletransTranscript, qwenTranscript, markAllCueFlags, normalizeGenre, parseTerms,
  resolveExplainLang, sanitizeCueFlags, sanitizeExplanation, validateExplanation,
  validateTranslations, TRANSLATION_RETRY_BUDGET
} from './quality.js';
import {
  AI_PROMPT_VERSION, EXPLAIN_PROMPT_VERSION, EXPLAIN_PROMPT_VERSION_PREV,
  EXPLAIN_VALIDATOR_VERSION, EXPLAIN_VALIDATOR_VERSION_PREV,
  EXPLAIN_SYS, EXPLAIN_SYS_JA, TRANSLATE_SYS, TRANSLATE_SYS_ZH,
  TRACK_SYS, TRACK_SYS_ZH2JA, GLOSSARY_SYS,
  VERIFY_BACK_RULE, VERIFY_BACK_LITERAL_RULE, VERIFY_TWO_JUDGE_SYS
} from './prompts.js';
import {
  VERIFY_VALIDATOR_VERSION, VERIFY_PROMPT_VERSION,
  checkRoundtrip, parseTwoJudge, combineVerdict, ruleChips, worstVerdict
} from './verify.js';
import { aiCacheGet, aiCachePut } from './cache_store.js';
import { cacheCuesHash, termsTagOf, translateCacheKey } from './cache_keys.js';
import { flagOn, listFlags, loadFlags, setFlag } from './flags.js';
import { writeJobManifest } from './manifest.js';
import { r2Presign } from './r2_sign.js';
import {
  resolveStoragePlan, loadAsrWallet, walletRemaining, asrWalletReserve, asrWalletRefund,
  grantStorageOrder, grantAsrOrder, initialKeepUntil, finishKeepUntil, cleanupExpiredJobs,
  STORE_PLANS, ASR_PACKS, DAY_MS, INGEST_MB, ingestAccount, ingestUsed, ingestFreeOn,
  ingestFreeUsed, ingestMb, ingestQuotaState, walletQuotaState,
  ingestReserveFree, ingestAdjustFree, ingestReleaseReserved
} from './entitlements.js';
import {
  mediaAccessOk, mediaLinks, signedMediaUrl, cleanSha, findMediaCache, writeMediaCache,
  bumpCacheHit, retryBlocked, concurrencyState, dispatchIngestAsr, resumeQueued,
  dispatchQueuedJobs, ingestCostSummary, INGEST_MAX_RETRY,
  parseAsrParts, partKeyOf, QWEN_PART_MAX_SEC, QWEN_FILETRANS_MAX_BYTES
} from './ingest_ext.js';
import { freeTaken as ingestFreeTaken, claimFree as ingestClaimFree } from './free_grants.js';
import { chatDailyBase, chatPassDaily, handleChat } from './chat.js';
import { buildChatRequest, evalChat } from './chat.js';
import { runChatTool } from './chat_tools.js';
import { arkChat, arkModelFor, arkCostMicro } from './ark.js';
import { handleReadingVerify, handleAdminReadingBatch } from './reading_route.js';
import { listCards, saveCards, reviewCard } from './cards.js';
import PRESET from './preset_60.json' with { type: 'json' };
import { ttsObjectKey, ttsAssetPut, touchTtsAsset, cleanupTtsAssets, TTS_SPEED } from './tts_store.js';
import { saveTypingAttempt, typingProgress, typingQuota } from './typing.js';
import { addNeedsReview, listNeedsReview, resolveNeedsReview } from './needs_review.js';
import {
  handlePracticePlan, handlePracticeQuota, handlePracticeRead, handlePracticeSentence
} from './practice.js';
import {
  handlePracticeAttempt, handlePracticeSessionGet, handlePracticeSessionSave
} from './practice_session.js';
import {
  handlePracticeAudio, handlePracticeAudioDel, cleanupPracticeAudio, reconcilePracticeR2, practiceAudioState
} from './practice_audio.js';
import {
  loadActiveOverrides, listOverrides, listSuggestions, addSuggestion, resolveSuggestion
} from './reading_overrides_store.js';

/* 日语小说站 · 账号与权限服务
 *
 * 权限唯一真相在服务端。前端只缓存 state 用来避免首屏闪烁，每次心跳都会拿到新结论。
 *
 *   guest    未登录：基础朗读不限时（前端本地状态，接口不参与）
 *   member   已登记：基础朗读同样不限时，精读工作台开放
 *   paid     access_until 未过期：基础功能一样不限时，AI 讲解 / 翻译的日均次数 ×10
 *
 * 2026-12-08 起基础功能不再按时间计费，decide() 一律给 full + unlimited；
 * daily 表只记阅读心跳，供后台统计与「读满一小时送 10 分钟音色」使用。
 */

const TRIAL_MS = 72 * 3600 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_PER_HOUR = 5;
const IP_MAX_PER_DAY = 5;
const SEND_MAX_PER_DAY = 500;
const VERIFY_FAIL_PER_EMAIL = 8;       // 同一邮箱 1 小时内最多错 8 次
const VERIFY_FAIL_PER_IP = 30;         // 同一 IP 1 小时内最多错 30 次
const VERIFY_FAIL_WINDOW_MS = 3600 * 1000;
const PAY_ORDER_IP_DAILY = 20;         // 同一 IP 每天最多下单次数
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
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
    'Access-Control-Expose-Headers': 'X-TTS-Remaining-Chars, X-TTS-Remaining-Minutes, X-TTS-Source, X-TTS-Model',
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

/* 429 一律带 Retry-After，告诉客户端多久后可以再试（秒）；extra 合并进 JSON 体（如 reason） */
function rateLimited(message, retryAfter, extra) {
  const headers = { 'Retry-After': String(retryAfter || 3600) };
  return json(Object.assign({ ok: false, error: message }, extra || {}), 429, headers);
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
  // 2026-12-08：基础朗读（语音 / 语速 / 重复 / 停顿 / 跟读 / 字号 / 假名 / 深色）不再计时，
  // 注册后一直可用。留出 remaining / unlimited 两个字段，前端按「不计倒计时」处理。
  if (user.access_until && user.access_until > now) {
    return { state: 'paid', full: true, remaining: user.access_until - now, unlimited: true };
  }
  return { state: 'member', full: true, remaining: 0, unlimited: true };
}

async function snapshot(env, userId) {
  const now = Date.now();
  const day = dayInShanghai(now);
  const user = await loadUser(env, userId);
  if (!user) return null;
  const today = await loadDaily(env, userId, day);
  const verdict = decide(user, today, now);
  const wallet = await ensureTtsTrial(env, userId, await loadWallet(env, userId));
  const ttsChars = (wallet && wallet.chars_balance) || 0;

  // tier 是身份，full 是当前这段时间有没有基础功能。
  // 未注册用户没有 token，不走到这里，前端按游客规则算。
  const tier = verdict.state === 'paid' ? 'paid'
    : user.trial_ends_at > now ? 'trial'
      : 'registered';
  if (verdict.state === 'paid') await ensurePassNotice(env, user, now);
  return Object.assign(verdict, {
    tier,
    userId: user.id,
    email: user.email,
    registeredAt: user.created_at,
    trialEndsAt: user.trial_ends_at,
    accessUntil: user.access_until,
    todaySeconds: today ? today.seconds : 0,
    ttsMinutes: Math.round(ttsChars / TTS_CHARS_PER_MIN * 10) / 10,
    ttsChars,
    ttsTrialGranted: !!(wallet && wallet.trial_granted_at),
    // 升级功能只由服务端开；前端不自行判断额度
    features: {
      aiVoice: ttsChars > 0
    },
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
    return rateLimited('这个邮箱请求太频繁，过一会儿再来', 600);
  }

  const ip = clientIp(request);
  const ipToday = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM send_log WHERE ip = ? AND created_at >= ?'
  ).bind(ip, dayStart).first();
  if (ipToday && ipToday.n >= IP_MAX_PER_DAY) {
    return rateLimited('这个网络今天请求得太多了，明天再来吧', 86400);
  }

  const dayCount = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM send_log WHERE created_at >= ?'
  ).bind(dayStart).first();
  if (dayCount && dayCount.n >= SEND_MAX_PER_DAY) {
    console.error('daily send cap reached', dayCount.n);
    return rateLimited('今天寄出的信够多了，明天再来吧', 86400);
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
  return sendResendRaw(env, email, '登录验证码 · ' + code, mailText(code), mailHtml(code));
}

async function sendResendRaw(env, email, subject, text, html, attachments) {
  if (!env.RESEND_KEY) return { ok: false, reason: '缺 RESEND_KEY' };
  const from = env.RESEND_FROM || env.MAIL_FROM;
  if (!from) return { ok: false, reason: '缺 RESEND_FROM' };
  const payload = {
    from: from,
    to: [email],
    subject: subject,
    text: text,
    html: html
  };
  if (attachments && attachments.length) payload.attachments = attachments;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.RESEND_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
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

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}

/* 通用正文走腾讯云 SES（国内邮箱）；验证码还有模板路径，这里只发 Simple 正文。 */
async function sendTencentApi(env, body) {
  if (!env.TENCENT_SECRET_ID || !env.TENCENT_SECRET_KEY) {
    return { ok: false, reason: '缺腾讯云密钥' };
  }
  if (!env.MAIL_FROM) return { ok: false, reason: '缺 MAIL_FROM' };
  const secretId = cleanSecret(env.TENCENT_SECRET_ID, 'SecretId');
  const secretKey = cleanSecret(env.TENCENT_SECRET_KEY, 'SecretKey');
  const host = 'ses.tencentcloudapi.com';
  const region = env.SES_REGION || 'ap-guangzhou';
  const action = 'SendEmail';
  const payload = JSON.stringify(Object.assign({ FromEmailAddress: env.MAIL_FROM }, body));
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
    console.error('SES owner error', err.Code, err.Message);
    return { ok: false, reason: err.Code + ': ' + err.Message };
  }
  if (!res.ok) {
    console.error('SES owner http', res.status, raw.slice(0, 200));
    return { ok: false, reason: 'HTTP ' + res.status };
  }
  return { ok: true };
}

async function sendTencentRaw(env, email, subject, text, html) {
  return sendTencentApi(env, {
    Destination: [email],
    Subject: subject,
    Simple: { Text: toBase64(text), Html: toBase64(html) }
  });
}

async function sendTencentTemplate(env, email, templateId, subject, data) {
  return sendTencentApi(env, {
    Destination: [email],
    Subject: subject,
    Template: { TemplateID: Number(templateId), TemplateData: JSON.stringify(data) }
  });
}

/* 站长订单提醒：Gmail 走 Resend；配了 OWNER_EMAIL_CN 时再用腾讯云 SES 发一份到国内邮箱。 */
async function notifyOwnerNewOrder(env, order) {
  const to = env.OWNER_EMAIL || 'hcpthanks@gmail.com';
  const cn = env.OWNER_EMAIL_CN || '';
  const site = env.SITE_URL || 'https://www.hcpthanks.com';
  const channel = order.channel === 'paypal' ? 'PayPal' : '微信';
  const money = (order.currency === 'USD' ? '$' : '¥') + order.amount;
  const subject = '新订单 #' + order.id + ' · ' + channel + ' ' + money;
  const text = [
    '订单 #' + order.id,
    '商品：' + (order.label || order.sku),
    '邮箱：' + order.email,
    '渠道：' + channel,
    '金额：' + money,
    '备注：' + (order.note || '（没有填）'),
    '时间：' + new Date().toISOString(),
    '',
    '去后台处理：' + site + '/admin.html'
  ].join('\n');
  const html = '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.9;color:#1c1a17">'
    + '<p style="font-size:18px;font-weight:600;margin:0 0 12px">新订单 #' + escHtml(order.id) + '</p>'
    + '<p style="margin:4px 0">商品：' + escHtml(order.label || order.sku) + '</p>'
    + '<p style="margin:4px 0">邮箱：<b>' + escHtml(order.email) + '</b></p>'
    + '<p style="margin:4px 0">渠道：' + escHtml(channel) + '</p>'
    + '<p style="margin:4px 0">金额：<b>' + escHtml(money) + '</b></p>'
    + '<p style="margin:4px 0">备注：' + escHtml(order.note || '（没有填）') + '</p>'
    + '<p style="margin:18px 0"><a href="' + escHtml(site + '/admin.html') + '">打开订单后台</a></p>'
    + '</div>';
  const jobs = [sendResendRaw(env, to, subject, text, html)];
  if (cn && cn !== to) jobs.push((async () => {
    const tid = env.OWNER_TEMPLATE_ID || '';
    let r = { ok: false, reason: '缺 OWNER_TEMPLATE_ID' };
    if (tid) {
      r = await sendTencentTemplate(env, cn, tid, subject, {
        order_id: String(order.id),
        label: String(order.label || order.sku),
        email: String(order.email),
        channel: channel,
        amount: money,
        note: String(order.note || '（没有填）')
      });
      if (r.ok) return r;
      console.error('owner template failed', r.reason || '');
    }
    /* 模板没配或审核挂了：先试 Simple，再退 Resend，不丢提醒 */
    const s = await sendTencentRaw(env, cn, subject, text, html);
    if (s.ok) return s;
    console.error('owner ses fallback to resend', s.reason || '');
    return sendResendRaw(env, cn, subject, text, html);
  })());
  const results = await Promise.all(jobs.map(p => p.catch(e => ({ ok: false, reason: String(e) }))));
  results.forEach((r, i) => {
    if (!r.ok) console.error('owner notify failed', i ? 'ses' : 'resend', r.reason || 'unknown');
  });
  return results[0];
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

async function verifyCode(env, body, request) {
  const email = normalizeEmail(body.email);
  const code = String(body.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) {
    return json({ ok: false, error: '邮箱或验证码不对' }, 400);
  }

  const now = Date.now();
  const ip = clientIp(request);
  const since = now - VERIFY_FAIL_WINDOW_MS;
  const [byEmail, byIp] = await Promise.all([
    env.DB.prepare(
      'SELECT COUNT(*) AS n FROM verify_fails WHERE email = ? AND created_at >= ?'
    ).bind(email, since).first(),
    env.DB.prepare(
      'SELECT COUNT(*) AS n FROM verify_fails WHERE ip = ? AND created_at >= ?'
    ).bind(ip, since).first()
  ]);
  if (((byEmail && byEmail.n) || 0) >= VERIFY_FAIL_PER_EMAIL
      || ((byIp && byIp.n) || 0) >= VERIFY_FAIL_PER_IP) {
    return rateLimited('验证码错误次数太多，过一小时再来', 3600);
  }

  const hash = await sha256Hex(email + ':' + code + ':' + env.AUTH_SECRET);
  const row = await env.DB.prepare(
    'SELECT rowid FROM login_codes WHERE email = ? AND code_hash = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1'
  ).bind(email, hash, now).first();
  if (!row) {
    /* 失败也记账：按邮箱和 IP 双维度限流，6 位码才不会被慢慢试出来。 */
    await env.DB.prepare(
      'INSERT INTO verify_fails (email, ip, created_at) VALUES (?, ?, ?)'
    ).bind(email, ip, now).run();
    await env.DB.prepare('DELETE FROM verify_fails WHERE created_at < ?')
      .bind(now - 2 * 86400 * 1000).run();
    return json({ ok: false, error: '验证码不正确或已过期' }, 401);
  }

  await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();
  await env.DB.prepare('DELETE FROM verify_fails WHERE email = ?').bind(email).run();

  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO users (id, email, created_at, trial_ends_at, access_until) VALUES (?, ?, ?, ?, 0)'
    ).bind(id, email, now, now + TRIAL_MS).run();
    user = { id, email, created_at: now, trial_ends_at: now + TRIAL_MS, access_until: 0 };
    await sendWelcome(env, id, now);
  }

  const token = await issueToken(env, user.id);
  const snap = await snapshot(env, user.id);
  return json(Object.assign({ ok: true, token }, snap));
}

/* 新用户的第一条站内消息：规则写在这里，不往页面上堆小字 */
async function sendWelcome(env, userId, now) {
  const body = [
    '登记好了。读书和朗读一直开着，不收费；从今天起，精读工作台也开了。',
    'AI 讲解每天十次，翻译每天六十次。看过的句子会缓存，重看不计次。',
    '读满一小时，会送你十分钟 AI 音色，大约三千字。那是另一本账，按分钟算。',
    '通票两年 ¥100，讲解和翻译的次数放大十倍；AI 音色按分钟另开，不含在通票里。'
  ].join('\n');
  try {
    await env.DB.prepare(
      'INSERT INTO messages (user_id, title, body, created_at) VALUES (?, ?, ?, ?)'
    ).bind(userId, '登记好了', body, now).run();
  } catch (err) {
    console.error('welcome message failed', err && err.message);
  }
}

const PASS_TITLE = '通票已开通';
const passNoticed = new Set();

async function ensurePassNotice(env, user, now) {
  if (!(user.access_until && user.access_until > now)) return;
  if (passNoticed.has(user.id)) return;
  const until = dayInShanghai(user.access_until);
  const body = [
    '通票到 ' + until + ' 为止：AI 讲解每天一百次，翻译每天六百次。',
    '朗读本来就不限时，站里所有的书都能读；精读工作台也一直开着。',
    'AI 音色不在这张通票里，按分钟另开。精听页另送六十分钟转写，一个账号一次。'
  ].join('\n');
  try {
    await env.DB.prepare(
      'INSERT INTO messages (user_id, title, body, created_at) ' +
      'SELECT ?, ?, ?, ? WHERE NOT EXISTS ' +
      '(SELECT 1 FROM messages WHERE user_id = ? AND title = ?)'
    ).bind(user.id, PASS_TITLE, body, now, user.id, PASS_TITLE).run();
    passNoticed.add(user.id);
  } catch (err) {
    console.error('pass notice failed', err && err.message);
  }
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
  scheduled,
  async fetch(request, env, ctx) {
    const cors = corsHeaders(env, request);
    if (request.method === 'OPTIONS') {
      return new Response('', {
        status: 204,
        headers: Object.assign({ Allow: 'GET, POST, OPTIONS' }, cors)
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    if (request.method === 'GET' && path === '/health') {
      return json({ ok: true, mode: env.MAIL_MODE }, 200, cors);
    }

    /* 假名词典：静态资源，浏览器长期缓存；走 R2 比 GitHub Pages 快得多 */
    if (request.method === 'GET' && path.indexOf('/dict/') === 0) {
      const name = path.slice('/dict/'.length);
      if (!/^[A-Za-z0-9_.-]+\.dat\.gz$/.test(name)) return new Response('not found', { status: 404 });
      const cacheKey = new Request(url.origin + '/dict/' + name);
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
      const obj = await env.SONG_R2.get('dict/' + name);
      if (!obj) return new Response('not found', { status: 404 });
      const resp = new Response(obj.body, {
        headers: {
          'Content-Type': 'application/gzip',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Access-Control-Allow-Origin': '*'
        }
      });
      if (ctx && ctx.waitUntil) ctx.waitUntil(caches.default.put(cacheKey, resp.clone()));
      return resp;
    }

    /* 媒体上传：必须在下面的 request.json() 之前处理，否则请求体会被读走 */
    if (request.method === 'POST' && path === '/ingest') {
      const uid = await readToken(env, request.headers.get('Authorization'));
      if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
      return await ingestUpload(env, uid, request, cors);
    }
    /* P3 跟读录音：原始音频 body，同样要在 request.json() 之前读 */
    if (request.method === 'POST' && path === '/practice/audio') {
      const uid = await readToken(env, request.headers.get('Authorization'));
      return await handlePracticeAudio(env, request, url, cors, uid, practiceDeps());
    }


    let body = {};
    if (request.method === 'POST' || request.method === 'PUT') {
      try { body = await request.json(); } catch { body = {}; }
    }

    try {
      if (request.method === 'POST' && path === '/auth/request-code') {
        const res = await requestCode(env, body, request);
        return withCors(res, cors);
      }
      if (request.method === 'POST' && path === '/auth/verify') {
        return withCors(await verifyCode(env, body, request), cors);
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
      if (request.method === 'GET' && path === '/ai-quota') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        const user = await loadUser(env, uid);
        if (!user) return json({ ok: false, error: '账号不存在' }, 401, cors);
        return json(Object.assign({ ok: true }, await aiQuota(env, uid, aiTierOf(user, Date.now()))), 200, cors);
      }
      if (request.method === 'POST' && path === '/ingest-sign') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestSign(env, uid, body, request, cors);
      }
      if (request.method === 'POST' && path === '/ingest-done') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestDone(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/ingest-asr') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestAsr(env, uid, body, request, cors);
      }
      if (request.method === 'GET' && path === '/ingest-status') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestPoll(env, uid, url, cors, request);
      }
      if (request.method === 'GET' && path === '/ingest-cues') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestCues(env, uid, url, cors, request);
      }
      if (request.method === 'POST' && path === '/ingest-cues') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestCuesImport(env, uid, body, cors);
      }
      if (request.method === 'GET' && path === '/ingest-list') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestList(env, uid, url, cors);
      }
      if (request.method === 'GET' && path === '/ingest-quota') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestQuota(env, uid, request, cors);
      }
      if (request.method === 'POST' && path === '/ingest-del') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestDel(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/ingest-rename') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestRename(env, uid, body, cors);
      }
      if (request.method === 'GET' && path === '/ingest-terms') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestTermsGet(env, uid, url, cors);
      }
      if (request.method === 'POST' && path === '/ingest-terms') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await ingestTermsSet(env, uid, body, cors);
      }
      if (request.method === 'GET' && path === '/tts/voices') {
        return json(await ttsVoices(env, url, cors), 200, cors);
      }
      if (request.method === 'GET' && path === '/tts/wallet') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(await ttsWallet(env, uid), 200, cors);
      }
      if ((request.method === 'GET' || request.method === 'HEAD') && path.indexOf('/song-audio/') === 0) {
        const key = decodeURIComponent(path.slice('/song-audio/'.length));
        /* W78：ingest/ 下的用户文件要带签名（?e=&s=）或管理员密钥；其他前缀仍公开 */
        if (!(await mediaAccessOk(env, key, url, request))) {
          return json({ ok: false, error: '链接已过期，请回到精听页重新打开' }, 403, cors);
        }
        /* P3：练习录音 7 天到期 / 已删 → 410（文字与分数还在，只是没有录音了） */
        if (key.indexOf('practice/') === 0) {
          const st = await practiceAudioState(env, key, Date.now());
          if (st.gone) return json({ ok: false, code: 'audio_gone', error: '录音只保留 7 天，已经清掉了；文字和分数还在' }, 410, cors);
          if (st.missing) return json({ ok: false, error: '没有这个音频' }, 404, cors);
          /* 绑 uid 的短签名：URL 里的 u 必须就是这条录音的主人（通用媒体签名没有 u，不在此列） */
          const sigU = String(url.searchParams.get('u') || '');
          if (sigU && String(st.row.user_id || '') !== sigU) {
            return json({ ok: false, error: '链接已过期，请回到练习页重新打开' }, 403, cors);
          }
        }
        const isHead = request.method === 'HEAD';
        /* 状态码看客户端有没有要 Range，不看 R2 是否回了 range：
           整段取时 R2 也会带 offset 0 的 range，按它判断会把 200 误发成 206。 */
        const hasRange = !!parseRange(request.headers.get('Range'));
        const file = await getSongFile(env, key, request);
        if (!file) return json({ ok: false, error: '没有这个音频' }, 404, cors);
        const headers = new Headers(cors);
        const shown = mediaTypeFor(key, file.contentType);
        headers.set('Content-Type', shown.type);
        headers.set('X-Content-Type-Options', 'nosniff');
        if (!shown.inline) headers.set('Content-Disposition', 'attachment');
        headers.set('Accept-Ranges', 'bytes');
        headers.set('Cache-Control', (key.indexOf('ingest/') === 0 || key.indexOf('practice/') === 0 || key.indexOf('exports/') === 0)
          ? 'private, max-age=3600' : 'public, max-age=31536000, immutable');
        if (file.etag) headers.set('ETag', file.etag);
        if (file.lastModified) headers.set('Last-Modified', file.lastModified);
        if (hasRange && file.range) {
          const start = file.range.start;
          const length = file.range.length;
          headers.set('Content-Range', 'bytes ' + start + '-' + (start + length - 1) + '/' + file.range.total);
          headers.set('Content-Length', String(length));
          return new Response(isHead ? null : file.body, { status: 206, headers });
        }
        if (file.total) headers.set('Content-Length', String(file.total));
        return new Response(isHead ? null : file.body, { status: 200, headers });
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
      if (request.method === 'GET' && path === '/cards') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(Object.assign({ ok: true }, await listCards(env, uid, url)), 200, cors);
      }
      if (request.method === 'POST' && path === '/cards') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        const out = await saveCards(env, uid, body);
        return json(out, out.ok ? 200 : 409, cors);
      }
      if (request.method === 'POST' && path === '/cards/review') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        const out = await reviewCard(env, uid, body);
        return json(out, out.ok ? 200 : (out.status || 400), cors);
      }
      if (request.method === 'POST' && path === '/practice/tts') {
        return await practiceTts(env, body, cors, request);
      }
      if (request.method === 'POST' && path === '/feedback') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await sendFeedback(env, uid, body, cors);
      }
      if (request.method === 'GET' && path === '/admin/chat-requests') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days'), 10) || 7));
        const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 100));
        const flag = String(url.searchParams.get('flag') || '');
        let where = 'created_at >= ?';
        const args = [Date.now() - days * 86400000];
        if (flag === 'error') where += " AND error_code <> ''";
        else if (flag === 'truncated') where += ' AND truncated = 1';
        else if (flag === 'down') where += " AND feedback = 'down'";
        else if (flag === 'tools') where += " AND tools_used <> '' AND tools_used <> '[]'";
        const rows = await env.DB.prepare(
          'SELECT request_id, user_id, day, created_at, latency_ms, stage, scope, model, fallback_model, pt, ct, cost_micro, '
          + 'truncated, fell_back, history_msgs, history_chars, history_dropped, history_clipped, question_chars, reply_chars, '
          + 'question, reply, error_code, error_message, client_aborted, feedback, feedback_text, tools_used '
          + 'FROM chat_requests WHERE ' + where + ' ORDER BY created_at DESC LIMIT ?'
        ).bind(...args, limit).all();
        return json({ ok: true, days: days, items: rows.results || [] }, 200, cors);
      }
      if (request.method === 'POST' && path === '/admin/chat-eval') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
        if (!items.length) return json({ ok: false, error: 'items 为空' }, 400, cors);
        if (!(await aiBudgetOpen(env, dayInShanghai(Date.now())))) {
          return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
        }
        const evalDeps = {
          json: json, aiChat: aiChat, aiChatMsgs: aiChatMsgs, modelFor: modelFor,
          runTool: function (name, args, info) { return runChatTool(env, 'eval', name, args, info); },
          loadFlags: loadFlags, flagOn: flagOn, defaultModel: AI_MODEL_DEFAULT
        };
        const results = [];
        for (const it of items) {
          const req = buildChatRequest({ question: it && it.question, history: it && it.history, context: it && it.context });
          if (req.error) { results.push({ id: String((it && it.id) || ''), ok: false, error: req.error }); continue; }
          const r = await evalChat(env, req, evalDeps);
          results.push(Object.assign({ id: String((it && it.id) || '') }, r));
        }
        return json({ ok: true, results: results }, 200, cors);
      }
      if (request.method === 'GET' && path === '/admin/feedback') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const rows = await env.DB.prepare(
          'SELECT id, user_id, email, kind, page, text, images, created_at FROM feedback ORDER BY created_at DESC LIMIT 200'
        ).all();
        return json({ ok: true, items: rows.results || [] }, 200, cors);
      }
      if (request.method === 'POST' && path === '/tts') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await tts(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/explain') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiExplain(env, uid, body, cors, request);
      }
      if (request.method === 'POST' && path === '/chat') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiChatTurn(env, uid, body, cors, request);
      }
      if (request.method === 'POST' && path === '/chat/feedback') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await chatFeedback(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/reading/verify') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await readingVerifyTurn(env, uid, body, cors, request);
      }
      if (request.method === 'POST' && path === '/admin/reading-batch') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return await handleAdminReadingBatch(env, body, cors, readingDeps());
      }
      if (request.method === 'GET' && path === '/admin/needs-review') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(Object.assign({ ok: true }, await listNeedsReview(env, url)), 200, cors);
      }
      if (request.method === 'POST' && path === '/admin/needs-review') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const act = String((body && body.action) || 'add');
        const out = act === 'resolve' ? await resolveNeedsReview(env, body) : await addNeedsReview(env, body);
        return json(out, out.ok ? 200 : 400, cors);
      }
      if (request.method === 'GET' && path === '/admin/reading-overrides') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(await listOverrides(env), 200, cors);
      }
      if (request.method === 'GET' && path === '/admin/reading-suggestions') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(await listSuggestions(env, url), 200, cors);
      }
      if (request.method === 'POST' && path === '/admin/reading-suggestions') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const act = String((body && body.action) || 'add');
        const out = (act === 'approve' || act === 'reject')
          ? await resolveSuggestion(env, body, 'admin')
          : await addSuggestion(env, body);
        return json(out, out.ok ? 200 : 400, cors);
      }
      if (request.method === 'GET' && path === '/practice/quota') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeQuota(env, request, url, cors, uid, practiceDeps());
      }
      if (request.method === 'GET' && path === '/practice/session') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeSessionGet(env, request, url, cors, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/practice/session') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeSessionSave(env, body, cors, request, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/practice/attempt') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeAttempt(env, body, cors, request, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/practice/audio-del') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeAudioDel(env, body, cors, request, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/practice/plan') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticePlan(env, body, cors, request, uid, practiceDeps());
      }
      if (request.method === 'GET' && path === '/practice/sentence') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeSentence(env, request, url, cors, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/practice/read') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        return await handlePracticeRead(env, body, cors, request, uid, practiceDeps());
      }
      if (request.method === 'POST' && path === '/translate') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiTranslate(env, uid, body, cors, request);
      }
      if (request.method === 'POST' && path === '/translate-track') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiTranslateTrack(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/translate-glossary') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiGlossary(env, uid, body, cors);
      }
      if (request.method === 'POST' && path === '/verify-roundtrip') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return await aiVerifyRoundtrip(env, uid, body, cors, request, ctx);
      }
      if (request.method === 'POST' && path === '/admin/translate-batch') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return await adminTranslateBatch(env, body, cors);
      }
      if (request.method === 'POST' && path === '/admin/verify-batch') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return await adminVerifyBatch(env, body, cors);
      }
      if (path === '/admin/flags' && request.method === 'GET') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(await listFlags(env), 200, cors);
      }
      if (path === '/admin/flags' && request.method === 'POST') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const r = await setFlag(env, body, 'admin');
        return json(r, r.status || 200, cors);
      }
      if (request.method === 'GET' && path === '/admin/verify-stats') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(await adminVerifyStats(env, url.searchParams.get('days')), 200, cors);
      }
      if (request.method === 'POST' && path === '/pay-order') {
        return json(await createPayOrder(env, body, request), 200, cors);
      }
      if (request.method === 'GET' && path === '/pay-orders') {
        if (!isAdmin(env, request)) {
          return json({ ok: false, error: '没有权限' }, 403, cors);
        }
        return json(await listPayOrders(env, url.searchParams.get('status') || 'pending'), 200, cors);
      }
      if (request.method === 'POST' && path === '/pay-order-done') {
        if (!isAdmin(env, request)) {
          return json({ ok: false, error: '没有权限' }, 403, cors);
        }
        return json(await completePayOrder(env, body), 200, cors);
      }
      if (request.method === 'GET' && path === '/admin/stats') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json(await adminStats(env, Number(url.searchParams.get('days')) || 30), 200, cors);
      }
      if (request.method === 'GET' && path === '/admin/model-health') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        return json({ ok: true, roles: await probeAiRoles(env) }, 200, cors);
      }
      if (path === '/admin/models' && request.method === 'GET') {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const out = await listModels(env);
        return json(out, out.code || 200, cors);
      }
      if (path.indexOf('/admin/models/') === 0) {
        if (!isAdmin(env, request)) return json({ ok: false, error: '没有权限' }, 403, cors);
        const parts = path.slice('/admin/models/'.length).split('/');
        const key = decodeURIComponent(parts[0] || '');
        const action = parts[1] || '';
        let out;
        if (!action && request.method === 'PUT') out = await setModel(env, key, body, 'admin');
        else if (action === 'test' && request.method === 'POST') out = await testModel(env, key, body, 'admin');
        else if (action === 'promote' && request.method === 'POST') out = await promoteModel(env, key, body, 'admin');
        else if (action === 'rollback' && request.method === 'POST') out = await rollbackModel(env, key, body, 'admin');
        else out = { ok: false, code: 404, error: '没有这个接口' };
        return json(out, out.code || 200, cors);
      }
      if (request.method === 'GET' && path === '/typing/quota') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        let user = null;
        let tier = '';
        if (uid) {
          user = await loadUser(env, uid);
          if (user) tier = aiTierOf(user, Date.now());
        }
        const fp = url.searchParams.get('fp') || '';
        const ip = request.headers.get('CF-Connecting-IP') || '';
        const out = await typingQuota(env, { uid: user ? uid : '', tier: tier, fp: fp, ip: ip });
        if (out.error) return json({ ok: false, error: out.error, code: out.code || '' }, out.status || 400, cors);
        return json(out, 200, cors);
      }
      if (request.method === 'POST' && path === '/typing/attempts') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        let user = null;
        let tier = '';
        if (uid) {
          user = await loadUser(env, uid);
          if (!user) return json({ ok: false, error: '登录已过期' }, 401, cors);
          tier = aiTierOf(user, Date.now());
        }
        const ip = request.headers.get('CF-Connecting-IP') || '';
        const out = await saveTypingAttempt(env, user ? uid : '', body, {
          tier: tier, fp: body && body.fp, ip: ip
        });
        if (out.error) {
          const extra = out.status === 429
            ? Object.assign({ 'Retry-After': String(out.retryAfter || 3600) }, cors)
            : cors;
          return json({ ok: false, error: out.error, code: out.code || '' }, out.status || 400, extra);
        }
        return json(Object.assign({ ok: true }, out), 200, cors);
      }
      if (request.method === 'GET' && path === '/typing/progress') {
        const uid = await readToken(env, request.headers.get('Authorization'));
        if (!uid) return json({ ok: false, error: '登录已过期' }, 401, cors);
        return json(Object.assign({ ok: true }, await typingProgress(env, uid, url)), 200, cors);
      }
      return json({ ok: false, error: '没有这个接口' }, 404, cors);
    } catch (err) {
      console.error('unhandled', err && (err.stack || err.message) || err);
      const detail = env.MAIL_MODE === 'dev' ? String(err && (err.message || err)) : '服务出了点问题';
      return json({ ok: false, error: detail }, 500, cors);
    }
  }
};

async function withCors(res, cors) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/* 媒体响应头：只内联音视频和常见位图；其它类型（尤其 text/html、svg）
   一律按附件返回，避免上传的文件在 API 域里被执行。扩展名只作兜底，
   因为客户端声明的 Content-Type 不一定可信。 */
const MEDIA_TYPE_EXT = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  ogg: 'audio/ogg', opus: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif'
};

function mediaTypeFor(key, contentType) {
  const raw = String(contentType || '').split(';')[0].trim().toLowerCase();
  const safe = /^(audio|video)\/[a-z0-9.+-]+$/.test(raw)
    || /^image\/(png|jpeg|jpg|webp|gif)$/.test(raw);
  if (safe) return { type: raw, inline: true };
  const ext = String(key || '').split('.').pop().toLowerCase();
  const guess = MEDIA_TYPE_EXT[ext];
  if (guess) return { type: guess, inline: true };
  return { type: 'application/octet-stream', inline: false };
}

async function getSongFile(env, key, request) {
  if (!/^[A-Za-z0-9/_.-]+$/.test(key) || key.indexOf('..') >= 0) return null;
  const want = request ? parseRange(request.headers.get('Range')) : null;
  if (env.SONG_R2) {
    const obj = await env.SONG_R2.get(key, want ? { range: want } : undefined);
    if (!obj) return null;
    const total = obj.size;
    const info = obj.range && typeof obj.range.offset === 'number'
      ? { start: obj.range.offset, length: obj.range.length, total }
      : null;
    return {
      body: obj.body,
      contentType: (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream',
      total,
      range: info,
      etag: obj.httpEtag || (obj.etag ? '"' + obj.etag + '"' : ''),
      lastModified: obj.uploaded ? new Date(obj.uploaded).toUTCString() : ''
    };
  }
  const res = await caches.default.match(new Request('https://song-cache.local/' + key));
  if (!res) return null;
  return {
    body: res.body,
    contentType: res.headers.get('Content-Type') || 'application/octet-stream',
    total: Number(res.headers.get('Content-Length') || 0),
    range: null,
    etag: res.headers.get('ETag') || '',
    lastModified: res.headers.get('Last-Modified') || ''
  };
}

/* 只认单段 bytes=start-end / bytes=start-；多段与后缀式不处理，交给浏览器整段取 */
function parseRange(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  const hasStart = m[1] !== '';
  const hasEnd = m[2] !== '';
  if (!hasStart) return null;
  const offset = Number(m[1]);
  if (!hasEnd) return { offset };
  const length = Number(m[2]) - offset + 1;
  return length > 0 ? { offset, length } : null;
}

/* ---------- W34 音视频导入：上传与回收 ----------
   上传走 Worker 流式写入 R2，不把文件读进内存。
   Key 规则 ingest/<free|paid>/<uid>/<uuid>.<ext>；W78 起 /song-audio 只认签名或管理员密钥。 */

const MEDIA_EXT = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac'
};

/* 文件名去掉控制字符、限长，列表里显示用 */
function cleanName(v) {
  return String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
}

async function ingestUpload(env, uid, request, cors) {
  if (!env.SONG_R2) return json({ ok: false, error: '存储未配置' }, 503, cors);
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = MEDIA_EXT[type];
  if (!ext) return json({ ok: false, error: '只支持视频或音频文件' }, 415, cors);
  /* mkv 浏览器基本放不了，收进来只会得到黑屏；让用户先转 mp4/H.264 */
  if (ext === 'mkv') {
    return json({ ok: false, error: 'mkv 浏览器基本放不了，请先转成 mp4（H.264）' }, 415, cors);
  }
  const { user, paid, plan, limits, gift, freeCap, wallet } = await ingestAccount(env, uid);
  if (!paid && !ingestFreeOn(env)) {
    return json({ ok: false, error: '视频精听目前只对付费用户开放' }, 403, cors);
  }
  if (plan.inGrace) {
    return json({ ok: false, error: '存储空间已到期，现在是 30 天只读宽限期，续费后才能继续上传' }, 403, cors);
  }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (!len) return json({ ok: false, error: '缺少文件大小' }, 411, cors);
  if (len > limits.fileMb * INGEST_MB) {
    return json({ ok: false, error: '单个文件最多 ' + limits.fileMb + 'MB（当前档位）' }, 413, cors);
  }
  if (len > QWEN_FILETRANS_MAX_BYTES) {
    return json({
      ok: false, code: 'need_compress', limitBytes: QWEN_FILETRANS_MAX_BYTES,
      error: '文件超过 2GB，请先在页面压缩到 2GB 以内再上传'
    }, 413, cors);
  }
  const used = await ingestUsed(env, uid, limits.days);
  const asrUsed = paid ? used.seconds : ingestFreeUsed(user);
  const cap = paid ? limits.asrMin * 60 : freeCap;
  const wq = plan.mode === 'wallet' ? walletQuotaState(wallet, Date.now()) : null;
  if (wq ? wq.stop : asrUsed >= cap) {
    return json({ ok: false, error: '转写额度已用完，新的上传需要开通精听包或加购分钟包' }, 413, cors);
  }
  if (used.bytes + len > limits.totalMb * INGEST_MB) {
    return json({
      ok: false,
      error: '空间不够：已用 ' + ingestMb(used.bytes) + 'MB，上限 ' + limits.totalMb + 'MB'
    }, 413, cors);
  }
  if (!paid && !gift && !(await ingestClaimFree(env, uid, request,
    new URL(request.url).searchParams.get('fp') || '', user))) {
    return json({
      ok: false,
      error: '免费体验每个网络和设备只能领取一次；新的上传需要开通精听包'
    }, 403, cors);
  }
  const id = crypto.randomUUID();
  const key = 'ingest/' + (paid ? 'paid' : 'free') + '/' + uid + '/' + id + '.' + ext;
  const name = cleanName(new URL(request.url).searchParams.get('name'));
  await env.SONG_R2.put(key, request.body, { httpMetadata: { contentType: type } });
  /* Content-Type 可以伪造（改后缀的 mkv），落盘后按文件头再拦一次 */
  if (await isMatroska(env, key)) {
    await env.SONG_R2.delete(key);
    return json({ ok: false, error: 'mkv 浏览器基本放不了，请先转成 mp4（H.264）' }, 415, cors);
  }
  /* 客户端本来会整理索引；这里兜底，防止整理失败后坏文件静默上线 */
  if (await needsFaststartFix(env, key)) {
    await env.SONG_R2.delete(key);
    return json({ ok: false, error: '视频索引在文件末尾，播放会一直缓冲。请重新上传，页面会自动整理。' }, 422, cors);
  }
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO ingest_jobs (id, user_id, object_key, name, status, bytes, created_at, updated_at, keep_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, uid, key, name, 'uploaded', len, now, now, initialKeepUntil(plan, now)).run();
  return json({ ok: true, id: id, key: key, size: len }, 200, cors);
}

async function ingestReclaim(env, key) {
  if (!env.SONG_R2 || !key) return;
  try { await env.SONG_R2.delete(key); } catch (e) { }
  const now = Date.now();
  await env.DB.prepare(
    'UPDATE ingest_jobs SET status = ?, deleted_at = ?, updated_at = ? WHERE object_key = ?'
  ).bind('deleted', now, now, key).run();
}

/* 精听额度：免费 / 老精听包 / 存储档，规则和数值见 src/entitlements.js（W78）。 */
/* 免费体验领取限制见 src/free_grants.js（W79）。 */

/* 提交转写时先占用时长，防止并发提交绕过额度。 */
/* 转写额度分级（W55）：95% 提示续费，98% 拒绝新任务，100% 终止。
   只用于「是否还能开始新任务」；已完成任务的实际时长在 ingestPoll 里校正。 */

async function ingestQuota(env, uid, request, cors) {
  const now = Date.now();
  const { user, paid, plan, limits, gift, freeCap, wallet } = await ingestAccount(env, uid);
  const used = await ingestUsed(env, uid, limits.days);
  const fp = new URL(request.url).searchParams.get('fp') || '';
  const freeUsed = ingestFreeUsed(user);
  /* 通票赠送的额度跟账号走，不受 IP / 设备限制。 */
  const taken = !paid && !gift && await ingestFreeTaken(env, uid, request, fp, user);
  const walletMode = plan.mode === 'wallet';
  const walletLeft = walletRemaining(wallet, now);
  const asrCap = walletMode ? Math.max(1, walletLeft) : (paid ? limits.asrMin * 60 : freeCap);
  const qs = walletMode ? walletQuotaState(wallet, now)
    : ingestQuotaState(paid ? used.seconds : freeUsed, asrCap);
  /* W109：基础额度到 98% / 100% 但加购钱包还有分钟时，新任务仍可继续（先扣钱包）。 */
  const canUseWallet = walletLeft > 0;
  const stopNow = qs.stop && !canUseWallet;
  const displayDays = plan.mode === 'free' ? plan.keepDays
    : (plan.mode === 'legacy' ? plan.keepDays
      : Math.max(0, Math.ceil(((plan.expiresAt || now) - now) / DAY_MS)));
  return json({
    ok: true,
    tier: paid ? 'paid' : 'free',
    planTier: plan.tier,
    freeOn: ingestFreeOn(env),
    freeBlocked: taken,
    freeUsedSeconds: freeUsed,
    giftSeconds: gift,
    walletSeconds: walletLeft,
    walletExpiresAt: wallet ? Number(wallet.expires_at) || 0 : 0,
    fileBytes: limits.fileMb * INGEST_MB,
    totalBytes: limits.totalMb * INGEST_MB,
    usedBytes: used.bytes,
    asrLimitSeconds: asrCap,
    asrUsedSeconds: walletMode ? 0 : qs.used,
    asrUsedPercent: walletMode ? 0 : qs.percent,
    asrWarn95: walletMode ? walletLeft > 0 && walletLeft < 300 : qs.warn,
    asrStop98: walletMode ? walletLeft <= 0 : stopNow,
    days: displayDays,
    plan: {
      tier: plan.tier, mode: plan.mode, writeOk: plan.writeOk !== false, inGrace: !!plan.inGrace,
      expiresAt: plan.expiresAt || 0, graceUntil: plan.graceUntil || 0,
      quotaBytes: plan.quotaBytes, fileBytes: plan.fileBytes, keepDays: plan.keepDays || 0,
      subtitleDays: displayDays
    },
    asr: {
      mode: plan.mode, remainingSeconds: walletMode ? walletLeft : qs.remaining,
      limitSeconds: asrCap, usedSeconds: walletMode ? 0 : qs.used,
      expiresAt: walletMode && wallet ? Number(wallet.expires_at) || 0 : 0
    }
  }, 200, cors);
}

async function ingestSign(env, uid, body, request, cors) {
  const type = String(body.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = MEDIA_EXT[type];
  if (!ext) return json({ ok: false, error: '只支持视频或音频文件' }, 415, cors);
  if (ext === 'mkv') {
    return json({ ok: false, error: 'mkv 浏览器基本放不了，请先转成 mp4（H.264）' }, 415, cors);
  }
  const { user, paid, plan, limits, gift, freeCap, wallet } = await ingestAccount(env, uid);
  if (!paid && !ingestFreeOn(env)) {
    return json({ ok: false, error: '视频精听目前只对付费用户开放' }, 403, cors);
  }
  if (plan.inGrace) {
    return json({ ok: false, error: '存储空间已到期，现在是 30 天只读宽限期，续费后才能继续上传' }, 403, cors);
  }
  const size = Number(body.size) || 0;
  if (!size) return json({ ok: false, error: '缺少文件大小' }, 411, cors);
  if (size > limits.fileMb * INGEST_MB) {
    return json({ ok: false, error: '单个文件最多 ' + limits.fileMb + 'MB（当前档位）' }, 413, cors);
  }
  /* 单次 qwen（同步 / filetrans）都只收 ≤2GB；>2GB 在浏览器先压缩到 2GB 以内再上传。
     选片上限仍是 3GB（limits.fileMb），这里拦的是「未压缩直传」。 */
  if (size > QWEN_FILETRANS_MAX_BYTES) {
    return json({
      ok: false, code: 'need_compress', limitBytes: QWEN_FILETRANS_MAX_BYTES,
      error: '文件超过 2GB，请先在页面压缩到 2GB 以内再上传'
    }, 413, cors);
  }
  /* W78 同用户去重：同一指纹已经转写过就直接复用，不重传、不占额度 */
  const sha = cleanSha(body.sha256);
  if (sha) {
    const hit = await findMediaCache(env, uid, sha, Date.now());
    if (hit) {
      await bumpCacheHit(env, hit.id);
      return json({
        ok: true, dedupe: true, id: hit.id, status: hit.status,
        cues: hit.cue_count || 0, name: hit.name || ''
      }, 200, cors);
    }
  }
  const used = await ingestUsed(env, uid, limits.days);
  const asrUsed = paid ? used.seconds : ingestFreeUsed(user);
  const cap = paid ? limits.asrMin * 60 : freeCap;
  const qs = plan.mode === 'wallet' ? walletQuotaState(wallet, Date.now()) : ingestQuotaState(asrUsed, cap);
  const subsOnly = !!body.subs_only;
  const walletLeft = walletRemaining(wallet, Date.now());
  if (qs.stop && !subsOnly && !(walletLeft > 0)) {
    const full = qs.ratio >= 1;
    return json({
      ok: false,
      error: full
        ? '转写额度已到 100%，已强制停止。续费后再继续'
        : '转写额度已用到 ' + qs.percent + '%，新的转写已停止。续费未成功，请开通精听包后再试',
      code: full ? 'quota_stop_100' : 'quota_stop_98',
      usedPercent: qs.percent,
      remainingSeconds: qs.remaining
    }, 403, cors);
  }
  if (used.bytes + size > limits.totalMb * INGEST_MB) {
    return json({
      ok: false,
      error: '空间不够：已用 ' + ingestMb(used.bytes) + 'MB，上限 ' + limits.totalMb + 'MB'
    }, 413, cors);
  }
  if (!paid && !gift && !subsOnly && !(await ingestClaimFree(env, uid, request, body.fp, user))) {
    return json({
      ok: false,
      error: '免费体验每个网络和设备只能领取一次；新的上传需要开通精听包'
    }, 403, cors);
  }
  const id = crypto.randomUUID();
  const tier = paid ? 'paid' : 'free';
  const key = 'ingest/' + tier + '/' + uid + '/' + id + '.' + ext;
  const putUrl = await r2Presign(env, 'PUT', key, 900);
  if (!putUrl) return json({ ok: false, error: '存储密钥未配置' }, 503, cors);
  /* 300–600 秒的同步快路：浏览器把音轨拆成 2–3 段 ≤300 秒的 m4a，随主文件一起传。
     段 key 由主 key 派生，不额外建任务；未声明 parts 的任务完全不生成。 */
  const wantParts = Math.max(0, Math.floor(Number(body.parts) || 0));
  if (wantParts > 0 && (wantParts < 2 || wantParts > 3)) {
    return json({ ok: false, error: '音频分段数只能是 2 或 3' }, 400, cors);
  }
  const partUploads = [];
  for (let i = 0; i < wantParts; i++) {
    const pk = partKeyOf(key, i);
    const pu = await r2Presign(env, 'PUT', pk, 900);
    if (!pu) return json({ ok: false, error: '存储密钥未配置' }, 503, cors);
    partUploads.push({ key: pk, url: pu });
  }
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO ingest_jobs (id, user_id, object_key, name, status, created_at, updated_at, keep_until, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, uid, key, cleanName(body.name), 'pending_upload', now, now, initialKeepUntil(plan, now), sha || null).run();
  return json({
    ok: true, id: id, key: key, url: putUrl, expiresIn: 900, contentType: type,
    parts: partUploads, partContentType: 'audio/mp4',
    quotaWarn: qs.warn, usedPercent: qs.percent, remainingSeconds: qs.remaining
  }, 200, cors);
}

async function ingestDone(env, uid, body, cors) {
  const id = String(body.id || '');
  if (!id) return json({ ok: false, error: '缺少任务 id' }, 400, cors);
  const row = await env.DB.prepare(
    'SELECT * FROM ingest_jobs WHERE id = ? AND user_id = ?'
  ).bind(id, uid).first();
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  const head = env.SONG_R2 ? await env.SONG_R2.head(row.object_key) : null;
  if (!head) return json({ ok: false, error: '文件还没上传成功' }, 409, cors);
  /* 预签名直传不经过 Worker，这里按文件头补一次 mkv 检查 */
  if (await isMatroska(env, row.object_key)) {
    await ingestReclaim(env, row.object_key);
    return json({ ok: false, error: 'mkv 浏览器基本放不了，请先转成 mp4（H.264）' }, 415, cors);
  }
  if (await needsFaststartFix(env, row.object_key)) {
    await ingestReclaim(env, row.object_key);
    return json({ ok: false, error: '视频索引在文件末尾，播放会一直缓冲。请重新上传，页面会自动整理。' }, 422, cors);
  }
  const { paid, plan, limits } = await ingestAccount(env, uid);
  if (!paid && !ingestFreeOn(env)) {
    await ingestReclaim(env, row.object_key);
    return json({ ok: false, error: '视频精听目前只对付费用户开放' }, 403, cors);
  }
  if (plan.inGrace) {
    await ingestReclaim(env, row.object_key);
    return json({ ok: false, error: '存储空间已到期，现在是 30 天只读宽限期，续费后才能继续上传' }, 403, cors);
  }
  /* 预签名不校验 Content-Length，body.size 可能是假的；以 R2 里的实际大小为准。 */
  if (head.size > limits.fileMb * INGEST_MB) {
    await ingestReclaim(env, row.object_key);
    return json({ ok: false, error: '单个文件最多 ' + limits.fileMb + 'MB（当前档位）' }, 413, cors);
  }
  const used = await ingestUsed(env, uid, limits.days, id);
  if (used.bytes + head.size > limits.totalMb * INGEST_MB) {
    await ingestReclaim(env, row.object_key);
    return json({
      ok: false,
      error: '空间不够：已用 ' + ingestMb(used.bytes) + 'MB，上限 ' + limits.totalMb + 'MB'
    }, 413, cors);
  }
  /* 300–600 秒同步分段：客户端在 /ingest-done 里说明每段起点，段 key 由主 key 派生。 */
  const partMeta = [];
  if (Array.isArray(body.parts) && body.parts.length) {
    const rawParts = body.parts;
    if (rawParts.length < 2 || rawParts.length > 3) {
      return json({ ok: false, error: '音频分段数只能是 2 或 3' }, 400, cors);
    }
    let prevStart = -1;
    for (let i = 0; i < rawParts.length; i++) {
      const start = Math.max(0, Math.round(Number(rawParts[i] && rawParts[i].start_ms) || 0));
      if (i === 0 && start !== 0) return json({ ok: false, error: '音频分段必须从 0 开始' }, 400, cors);
      if (start <= prevStart) return json({ ok: false, error: '音频分段起点要递增' }, 400, cors);
      const pk = partKeyOf(row.object_key, i);
      const ph = env.SONG_R2 ? await env.SONG_R2.head(pk) : null;
      if (!ph || !(ph.size > 0)) {
        return json({ ok: false, error: '音频分段还没上传成功，请重试' }, 409, cors);
      }
      if (ph.size > ASR_PART_MAX_BYTES) {
        for (let j = 0; j < rawParts.length; j++) {
          try { await env.SONG_R2.delete(partKeyOf(row.object_key, j)); } catch (e) { }
        }
        return json({ ok: false, error: '音频分段太大，请缩短单个文件' }, 413, cors);
      }
      partMeta.push({ key: pk, start_ms: start, bytes: ph.size });
      prevStart = start;
    }
  }
  await env.DB.prepare(
    'UPDATE ingest_jobs SET status = ?, bytes = ?, asr_parts = ?, updated_at = ? WHERE id = ?'
  ).bind('uploaded', head.size, partMeta.length ? JSON.stringify(partMeta) : null, Date.now(), id).run();
  return json({ ok: true, key: row.object_key, size: head.size, parts: partMeta.length }, 200, cors);
}

/* ---------- 媒体转写（fun-asr filetrans，异步任务轮询） ---------- */

const ASR_SUBMIT = 'https://dashscope.aliyuncs.com/api/v1/services/audio/asr/transcription';
const ASR_TASK = 'https://dashscope.aliyuncs.com/api/v1/tasks/';
const ASR_MODEL = 'fun-asr';
/* W73：qwen-audio-3.1-asr-flash（多模态生成接口，同步返回词级时间戳与标点）。
   2026-12-18 实测：演唱 + 日英混排（明日晴れるかな 297 秒）明显优于 fun-asr，
   普通朗读主题与真值仅写法差异。2026-12-27 实测同步接口单次硬上限仍是 300 秒
   （450 秒直调返回 AUDIO_DURATION_TOO_LONG: over service process (300s)）。
   因此 0–300 秒单段同步；300–600 秒由上传页拆 2–3 段 ≤300 秒音轨、同步并行识别后合并;
   >600 秒或时长未知走 qwen-audio-3.1-asr-flash-filetrans（≤12 小时 / 2GB）。
   两条 qwen 路径都失败才回退 fun-asr。三者都支持 terms → parameters.vocabulary 热词。 */
const QWEN_ASR_MODEL = 'qwen-audio-3.1-asr-flash';
const QWEN_ASR_FILETRANS_MODEL = 'qwen-audio-3.1-asr-flash-filetrans';
const QWEN_ASR_URL = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation';
const QWEN_ASR_MAX_SEC = 600;
const QWEN_SYNC_PART_MAX_SEC = QWEN_PART_MAX_SEC;
const QWEN_ASR_CLAIM_STALE_MS = 120000;
const QWEN_ASR_TASK_ID = 'qwen-run';
const ASR_PART_MAX_BYTES = 200 * 1024 * 1024;
const ASR_MAX_CUES = 20000;
const INGEST_FIX_MAX = 600; // asr_fix 误写=正写 表字符上限

/* W71/W72：fun-asr 参数适配层。A2 已实测：华北2 fun-asr 支持 parameters.vocabulary
   （即时热词，键=热词，值=权重 1~5）。只从任务术语表取词；没有术语时仍返回 {}。 */
function asrParamsFor(glossary, fix) {
  const vocab = hotwordsFromTerms(glossary, fix);
  if (!Object.keys(vocab).length) return {};
  return { parameters: { vocabulary: vocab } };
}

/* 媒体播放 / 回源地址见 ingest_ext.js 的 signedMediaUrl（W78 起 ingest/ 文件带签名） */

async function ingestRow(env, uid, id) {
  if (!id) return null;
  return await env.DB.prepare(
    'SELECT * FROM ingest_jobs WHERE id = ? AND user_id = ?'
  ).bind(id, uid).first();
}

/* W73：账号级术语 / 纠错（表 user_terms，迁移 migrate-w73.sql）。缺表时按空处理，
   老环境不报错；保存任务术语时写入，/ingest-asr 提交前并入任务。 */
async function userTermsGet(env, uid) {
  try {
    const row = await env.DB.prepare(
      'SELECT glossary, asr_fix FROM user_terms WHERE user_id = ?'
    ).bind(uid).first();
    return {
      glossary: String((row && row.glossary) || ''),
      asr_fix: String((row && row.asr_fix) || '')
    };
  } catch (e) {
    return { glossary: '', asr_fix: '' };
  }
}

async function userTermsPut(env, uid, glossary, asr_fix) {
  await env.DB.prepare(
    'INSERT INTO user_terms (user_id, glossary, asr_fix, updated_at) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(user_id) DO UPDATE SET glossary = excluded.glossary, ' +
    'asr_fix = excluded.asr_fix, updated_at = excluded.updated_at'
  ).bind(uid, glossary, asr_fix, Date.now()).run();
}

/* 把账号级术语 / 纠错并入任务（任务自己的同键条目优先）并落回 ingest_jobs，
   让热词 parameters.vocabulary、转写后 applyAsrFix、精听页展示读同一份。 */
async function inheritUserTerms(env, uid, row) {
  /* W109：术语不再自动从账号级 user_terms 串进新任务（上一条视频的译名会带偏这一条）。
     账号级术语只在页面上显式勾选共享时写入；任务自己的术语在 ensureTerms / /ingest-terms 里写。 */
  return row;
}

async function markIngest(env, id, status, error) {
  const now = Date.now();
  if (error === undefined) {
    await env.DB.prepare('UPDATE ingest_jobs SET status = ?, updated_at = ? WHERE id = ?')
      .bind(status, now, id).run();
  } else {
    await env.DB.prepare('UPDATE ingest_jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?')
      .bind(status, String(error || '').slice(0, 300), now, id).run();
  }
}

const asrDispatchDeps = () => ({
  submit: submitAsyncAsrTask, fun: submitFunAsrTask, markFailed: markIngest,
  qwenModel: QWEN_ASR_MODEL, qwenMaxSec: QWEN_ASR_MAX_SEC,
  qwenPartMaxSec: QWEN_SYNC_PART_MAX_SEC,
  filetransMaxBytes: QWEN_FILETRANS_MAX_BYTES,
  filetransModel: QWEN_ASR_FILETRANS_MODEL, asrModel: ASR_MODEL
});

async function ingestAsr(env, uid, body, request, cors) {
  const id = String(body.id || '');
  let row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  if (retryBlocked(row)) {
    return json({
      ok: false, code: 'retry_limit',
      error: '这个文件已经重试 ' + INGEST_MAX_RETRY + ' 次都没成功，请换个文件或联系站长'
    }, 429, cors);
  }
  if (row.status === 'ready') return json({ ok: true, id, status: 'ready', cues: row.cue_count || 0 }, 200, cors);
  if (Number(row.bytes) > QWEN_FILETRANS_MAX_BYTES) {
    return json({
      ok: false, code: 'need_compress', limitBytes: QWEN_FILETRANS_MAX_BYTES,
      error: '文件超过 2GB，请先在页面压缩到 2GB 以内再上传'
    }, 413, cors);
  }
  if (row.status === 'queued') return json({ ok: true, id, status: 'queued' }, 200, cors);
  if (row.status === 'asr' && (row.asr_task_id || row.model === QWEN_ASR_MODEL)) {
    return json({ ok: true, id, status: 'asr' }, 200, cors);
  }
  if (!env.DASHSCOPE_API_KEY) return json({ ok: false, error: '转写服务未配置' }, 503, cors);
  /* W73：提交识别前先继承账号级术语 / 纠错（重传不再丢），热词与转写后纠正都吃这一份 */
  row = await inheritUserTerms(env, uid, row);

  const { user, paid, plan, limits, freeCap, wallet } = await ingestAccount(env, uid);
  const nowMs = Date.now();
  const used = await ingestUsed(env, uid, limits.days);
  const cap = paid ? limits.asrMin * 60 : freeCap;
  const asrUsed = paid ? used.seconds : ingestFreeUsed(user);
  const qs = plan.mode === 'wallet' ? walletQuotaState(wallet, nowMs) : ingestQuotaState(asrUsed, cap);
  /* 客户端报的时长不可全信：先占位、出结果后按实际时长校正；付费档超了才作废。 */
  const est = Number(body.seconds) || Number(row.audio_seconds) || 0;
  const estSec = Math.max(0, Math.round(Number(est) || 0));
  let source = '';
  if (plan.mode === 'wallet' || qs.stop || est > qs.remaining) {
    /* 存储档只吃钱包；免费 / 老精听包在原额度不够时也能用钱包里的分钟（加购包）。 */
    if (await asrWalletReserve(env, uid, estSec, nowMs, id)) {
      source = 'wallet';
    } else if (plan.mode === 'wallet') {
      const left = walletRemaining(await loadAsrWallet(env, uid), nowMs);
      return json({
        ok: false,
        error: '转写分钟不够：剩余 ' + Math.floor(left / 60) + ' 分钟，不够这个文件。续费或加购分钟包后再试',
        code: 'quota_stop_100', usedPercent: 100, remainingSeconds: left
      }, 403, cors);
    } else if (qs.stop) {
      const full = qs.ratio >= 1;
      return json({
        ok: false,
        error: full
          ? '转写额度已到 100%，已强制停止。续费后再继续'
          : '转写额度已用到 ' + qs.percent + '%，新的转写已停止。续费未成功，请开通精听包后再试',
        code: full ? 'quota_stop_100' : 'quota_stop_98',
        usedPercent: qs.percent, remainingSeconds: qs.remaining
      }, 403, cors);
    } else {
      return json({
        ok: false,
        error: '剩余转写额度 ' + Math.ceil(qs.remaining / 60) + ' 分钟，不够这个文件；到 100% 会强制停止',
        code: 'quota_stop_100', usedPercent: qs.percent, remainingSeconds: qs.remaining
      }, 403, cors);
    }
  } else if (!paid) {
    /* 免费档先占住时长，防止同时提交多个任务绕过一次性额度 */
    if (!(await ingestReserveFree(env, uid, est, cap))) {
      return json({ ok: false, error: '剩余转写额度不够这个文件' }, 403, cors);
    }
    source = 'free';
  } else {
    source = 'legacy';
  }
  await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = ?, asr_source = ? WHERE id = ?')
    .bind(estSec, source, id).run();
  if (row.status === 'failed') {
    await env.DB.prepare('UPDATE ingest_jobs SET retry_count = COALESCE(retry_count, 0) + 1 WHERE id = ?').bind(id).run();
  }
  const after = source === 'wallet'
    ? { warn: false, percent: 0, remaining: Math.max(0, walletRemaining(wallet, nowMs) - estSec) }
    : (function () {
      const p2 = ingestQuotaState(asrUsed + est, cap);
      return { warn: p2.warn || qs.warn, percent: p2.percent, remaining: p2.remaining };
    })();
  /* W78 并发队列：全局 / 单用户同时转写数到上限就先排队，进度由轮询或 cron 补发 */
  const job = Object.assign({}, row, { reserved_seconds: estSec, asr_source: source });
  const conc = await concurrencyState(env, uid, id);
  if (conc.full) {
    await env.DB.prepare("UPDATE ingest_jobs SET status = ?, queued_at = ?, error = NULL, updated_at = ? WHERE id = ?")
      .bind('queued', nowMs, nowMs, id).run();
    return json({
      ok: true, id, status: 'queued', quotaWarn: after.warn,
      usedPercent: after.percent, remainingSeconds: after.remaining
    }, 200, cors);
  }
  const out = await dispatchIngestAsr(env, uid, job, request, asrDispatchDeps(), after);
  return json(out.payload, out.status, cors);
}

/* W73：异步提交（qwen filetrans / fun-asr 共用；同一提交接口与轮询接口）。 */
async function submitAsyncAsrTask(env, model, row, fileUrl) {
  const res = await fetch(ASR_SUBMIT, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + env.DASHSCOPE_API_KEY,
      'Content-Type': 'application/json',
      'X-DashScope-Async': 'enable'
    },
    body: JSON.stringify(Object.assign({ model: model, input: { file_urls: [fileUrl] } },
      asrParamsFor(row.glossary, row.asr_fix)))
  });
  const d = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, d: d, taskId: d && d.output && d.output.task_id };
}

function submitFunAsrTask(env, row, fileUrl) {
  return submitAsyncAsrTask(env, ASR_MODEL, row, fileUrl);
}

/* P4：cue 稳定 id（删句 / 重排保持不变；编辑原句 / 译文不改它）。缺省按 job|start|text 哈希生成。 */
async function cueUidFor(jobId, c) {
  const given = String((c && c.cue_uid) || '').trim();
  if (/^[A-Za-z0-9_-]{4,32}$/.test(given)) return given;
  const h = await sha256Hex(String(jobId) + '|' + Number((c && c.start_ms) || 0) + '|' + String((c && c.text) || ''));
  return 'cu_' + String(h).slice(0, 12);
}

async function saveCues(env, id, cues) {
  await env.DB.prepare('DELETE FROM ingest_cues WHERE job_id = ?').bind(id).run();
  /* D1 每条语句的绑定参数上限是 100：W71 起一行 7 个参数，P4 加 cue_uid 为 8 个 → 每批 12 行（96） */
  const uids = [];
  for (const c of cues) uids.push(await cueUidFor(id, c));
  for (let i = 0; i < cues.length; i += 12) {
    const chunk = cues.slice(i, i + 12);
    const ph = chunk.map(() => '(?,?,?,?,?,?,?,?)').join(',');
    const vals = [];
    for (let k = 0; k < chunk.length; k++) {
      const c = chunk[k];
      vals.push(id, c.idx, c.start_ms, c.end_ms, c.text, c.tr || null,
        JSON.stringify(sanitizeCueFlags(c.flags)), uids[i + k]);
    }
    await env.DB.prepare(
      'INSERT INTO ingest_cues (job_id, idx, start_ms, end_ms, text, tr, flags, cue_uid) VALUES ' + ph
    ).bind(...vals).run();
  }
}

/* 素材语言：优先用转写结果自带的 language，没有就按逐句加权投票（短句不参与）。
   只分日语 / 中文两种；其它语言留空，翻译按默认（日译中）处理。 */
function langOfTranscript(t0, cues) {
  const raw = String((t0 && (t0.language || t0.lang)) || '').toLowerCase();
  if (raw.indexOf('ja') === 0) return 'ja';
  if (raw.indexOf('zh') === 0 || raw.indexOf('cn') === 0) return 'zh';
  return guessLangFromCues(cues);
}

/* 交叉校验（只提示，不改 lang）：
   - 转写自带语种与逐句文本投票不一致 → 整条任务标 lang_conflict；
   - 转写没给语种（fun-asr）→ 只标与任务语种明显相反的句子（如中文任务里的假名句）。 */
function tagLangConflict(t0, cues, lang) {
  const raw = String((t0 && (t0.language || t0.lang)) || '').toLowerCase();
  const hasRaw = raw.indexOf('ja') === 0 || raw.indexOf('zh') === 0 || raw.indexOf('cn') === 0;
  if (hasRaw) {
    if (guessLangFromCues(cues) !== lang) markAllCueFlags(cues, 'lang_conflict');
    return;
  }
  for (const c of (cues || [])) {
    if (c && cueConflictsLang(c.text, lang)) addCueFlag(c, 'lang_conflict');
  }
}

async function ingestPoll(env, uid, url, cors, request) {
  const id = String(url.searchParams.get('id') || '');
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  if (row.status === 'queued') {
    const q = await resumeQueued(env, uid, row, request, asrDispatchDeps());
    return json(q.payload, q.status, cors);
  }
  if (row.status !== 'asr') {
    return json({ ok: true, id, status: row.status, cues: row.cue_count || 0, error: row.error || '' }, 200, cors);
  }
  /* W73：qwen-audio 路径（同步接口，没有 asr_task_id 或为占位 'qwen-run'） */
  if (row.model === QWEN_ASR_MODEL && (!row.asr_task_id || row.asr_task_id === QWEN_ASR_TASK_ID)) {
    return await pollQwenAsr(env, uid, row, cors, request);
  }
  if (!env.DASHSCOPE_API_KEY || !row.asr_task_id) {
    return json({ ok: true, id, status: 'asr' }, 200, cors);
  }

  const res = await fetch(ASR_TASK + row.asr_task_id, {
    headers: { 'Authorization': 'Bearer ' + env.DASHSCOPE_API_KEY }
  });
  const d = await res.json().catch(() => ({}));
  const st = d && d.output && d.output.task_status;
  if (st === 'PENDING' || st === 'RUNNING') {
    return json({ ok: true, id, status: 'asr' }, 200, cors);
  }
  if (st !== 'SUCCEEDED') {
    /* qwen filetrans 失败时再回退 fun-asr 一次，避免长任务直接失败 */
    if (row.model === QWEN_ASR_FILETRANS_MODEL) {
      const fileUrl = await signedMediaUrl(env, request, row.object_key);
      const fb = await submitFunAsrTask(env, row, fileUrl);
      if (fb.ok && fb.taskId) {
        await env.DB.prepare(
          'UPDATE ingest_jobs SET status = ?, asr_task_id = ?, model = ?, error = NULL, updated_at = ? WHERE id = ?'
        ).bind('asr', fb.taskId, ASR_MODEL, Date.now(), id).run();
        return json({ ok: true, id, status: 'asr' }, 200, cors);
      }
    }
    const err = (d && (d.output && (d.output.message || d.output.task_status))) || '转写失败';
    await ingestReleaseReserved(env, uid, id, row);
    await markIngest(env, id, 'failed', err);
    return json({ ok: false, id, status: 'failed', error: String(err) }, 200, cors);
  }

  const results = (d.output && d.output.results) || [];
  const tu = results[0] && results[0].transcription_url;
  if (!tu) {
    await ingestReleaseReserved(env, uid, id, row);
    await markIngest(env, id, 'failed', '没有拿到转写结果');
    return json({ ok: false, id, status: 'failed', error: '没有拿到转写结果' }, 200, cors);
  }
  const tr = await (await fetch(tu)).json().catch(() => ({}));
  let t0 = ((tr.transcripts || [])[0]) || {};
  if (row.model === QWEN_ASR_FILETRANS_MODEL) t0 = qwenFiletransTranscript(t0);
  return await finishIngest(env, uid, id, row, t0, cuesFromTranscript(t0), cors);
}

/* W73：保存转写结果（两条识别路径共用）：纠错替换 → 语种 → 额度 → 写字幕 → 置 ready。 */
async function finishIngest(env, uid, id, row, t0, cues, cors) {
  /* 识别结果已拿到，分段音轨副本不再需要；失败重试时会重新走 filetrans。 */
  if (parseAsrParts(row && row.asr_parts).length) {
    await cleanupAsrParts(env, row);
    try { await env.DB.prepare('UPDATE ingest_jobs SET asr_parts = NULL WHERE id = ?').bind(id).run(); } catch (e) { }
  }
  applyAsrFix(cues, row.asr_fix);
  if (!cues.length) {
    await ingestReleaseReserved(env, uid, id, row);
    await markIngest(env, id, 'failed', '转写结果里没有句子');
    return json({ ok: false, id, status: 'failed', error: '转写结果里没有句子' }, 200, cors);
  }
  const lang = langOfTranscript(t0, cues);
  tagLangConflict(t0, cues, lang);

  const seconds = Math.round(Number(t0.content_duration_in_milliseconds || 0) / 1000) ||
    Math.round((Number(cues[cues.length - 1].end_ms) || 0) / 1000);
  const { user, paid, plan, limits, freeCap } = await ingestAccount(env, uid);
  const cap = paid ? limits.asrMin * 60 : freeCap;
  let usedNow = 0;
  const isWallet = row.asr_source === 'wallet';
  if (isWallet) {
    /* 存储档 / 加购包：按实际时长结算，多退少补 */
    const reserved = Math.max(0, Number(row.reserved_seconds) || 0);
    const diff = seconds - reserved;
    if (diff > 0 && !(await asrWalletReserve(env, uid, diff, Date.now(), id))) {
      await env.DB.prepare(
        'UPDATE ingest_jobs SET status = ?, audio_seconds = ?, error = ?, updated_at = ? WHERE id = ?'
      ).bind('failed', seconds, '转写分钟不够，已强制停止', Date.now(), id).run();
      return json({
        ok: false, id, status: 'failed', code: 'quota_stop_100',
        error: '转写分钟不够，已强制停止，结果不交付', usedPercent: 100
      }, 200, cors);
    }
    if (diff < 0) await asrWalletRefund(env, uid, -diff, Date.now(), 'settle', id);
    await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = ? WHERE id = ?')
      .bind(seconds, id).run();
  } else if (paid) {
    const used = await ingestUsed(env, uid, limits.days, id);
    usedNow = used.seconds + seconds;
    /* W109：实际时长超出上限也已经发生费用，不再丢弃结果：照常交付并记满，
       后续新提交会被额度拦住。 */
  } else {
    /* 免费档按实际时长校正；超出部分照记，结果照常交付，后续新任务被拦住。 */
    const reserved = Math.max(0, Number(row.reserved_seconds) || 0);
    usedNow = ingestFreeUsed(user) - reserved + seconds;
    await ingestAdjustFree(env, uid, seconds - reserved);
    await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = ? WHERE id = ?')
      .bind(seconds, id).run();
  }
  try {
    await saveCues(env, id, cues);
  } catch (e) {
    const err = '写入字幕失败：' + String((e && e.message) || e).slice(0, 200);
    if (isWallet) {
      await asrWalletRefund(env, uid, seconds, Date.now(), 'save_failed', id);
      await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = 0 WHERE id = ?')
        .bind(id).run();
    } else if (!paid) {
      await ingestAdjustFree(env, uid, -seconds);
      await env.DB.prepare('UPDATE ingest_jobs SET reserved_seconds = 0 WHERE id = ?')
        .bind(id).run();
    }
    await markIngest(env, id, 'failed', err);
    return json({ ok: false, id, status: 'failed', error: err }, 200, cors);
  }
  const nowDone = Date.now();
  await env.DB.prepare(
    'UPDATE ingest_jobs SET status = ?, cue_count = ?, audio_seconds = ?, lang = ?, error = NULL, updated_at = ?, keep_until = ? WHERE id = ?'
  ).bind('ready', cues.length, seconds, lang, nowDone, finishKeepUntil(plan, nowDone), id).run();
  await writeMediaCache(env, uid, row.sha256 || '', id, nowDone);
  try { await writeJobManifest(env, row, cues, { lang: lang, model: row.model || '' }); }
  catch (e) { console.error('manifest write failed', (e && e.message) || e); }
  let quotaInfo = null;
  if (isWallet) {
    const left = walletRemaining(await loadAsrWallet(env, uid), nowDone);
    quotaInfo = { warn: left > 0 && left < 300, percent: 0, remaining: left };
  } else {
    const qsNow = ingestQuotaState(usedNow, cap);
    quotaInfo = { warn: qsNow.warn, percent: qsNow.percent, remaining: qsNow.remaining };
  }
  return json({
    ok: true, id, status: 'ready', cues: cues.length, seconds,
    quotaWarn: quotaInfo.warn, usedPercent: quotaInfo.percent, remainingSeconds: quotaInfo.remaining
  }, 200, cors);
}

function qwenFormatOfKey(key) {
  const ext = String(key || '').split('.').pop().toLowerCase();
  if (ext === 'm4a' || ext === 'mov') return 'mp4';
  return ext || 'mp4';
}

/* 300–600 秒分段：每段独立同步调用（单次 ≤300 秒），返回的句子时间从 0 起，
   按分段 start_ms 平移后再交给 cuesFromTranscript。 */
function shiftQwenTranscript(t0, offsetMs) {
  const off = Math.max(0, Math.round(Number(offsetMs) || 0));
  const out = { sentences: [], content_duration_in_milliseconds: 0 };
  const inMs = Number(t0 && t0.content_duration_in_milliseconds) || 0;
  out.content_duration_in_milliseconds = inMs + off;
  for (const s of (t0 && Array.isArray(t0.sentences) ? t0.sentences : [])) {
    const words = (Array.isArray(s.words) ? s.words : []).map((w) => Object.assign({}, w, {
      begin_time: (Number(w.begin_time) || 0) + off,
      end_time: (Number(w.end_time) || 0) + off
    }));
    out.sentences.push(Object.assign({}, s, {
      begin_time: (Number(s.begin_time) || 0) + off,
      end_time: (Number(s.end_time) || 0) + off,
      words: words
    }));
  }
  return out;
}

function mergeQwenPartTranscripts(list, parts) {
  const out = { sentences: [], content_duration_in_milliseconds: 0 };
  (list || []).forEach((t0, i) => {
    if (!t0) return;
    const shifted = shiftQwenTranscript(t0, parts[i] && parts[i].start_ms);
    for (const s of shifted.sentences) out.sentences.push(s);
    out.content_duration_in_milliseconds = Math.max(out.content_duration_in_milliseconds,
      Number(shifted.content_duration_in_milliseconds) || 0);
  });
  if (!out.sentences.length) return null;
  out.sentences.sort((a, b) => (a.begin_time - b.begin_time) || (a.end_time - b.end_time));
  return out;
}

async function qwenSyncCall(env, row, fileUrl, fmtKey) {
  try {
    const asp = asrParamsFor(row.glossary, row.asr_fix);
    const qparams = { format: qwenFormatOfKey(fmtKey || row.object_key) };
    if (asp.parameters && asp.parameters.vocabulary) qparams.vocabulary = asp.parameters.vocabulary;
    const res = await fetch(QWEN_ASR_URL, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.DASHSCOPE_API_KEY,
        'Content-Type': 'application/json',
        'X-DashScope-SSE': 'disable'
      },
      body: JSON.stringify({
        model: QWEN_ASR_MODEL,
        input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: fileUrl } }] }] },
        parameters: qparams
      })
    });
    const payload = await res.json().catch(() => ({}));
    return res.ok ? qwenTranscript(payload) : null;
  } catch (e) {
    return null;
  }
}

async function cleanupAsrParts(env, row) {
  const parts = parseAsrParts(row && row.asr_parts);
  if (!parts.length || !env.SONG_R2) return;
  for (const p of parts) {
    try { await env.SONG_R2.delete(p.key); } catch (e) { }
  }
}

/* W73：同步调用 qwen-audio-3.1-asr-flash 并落字；一次只让一个轮询请求去跑（asr_task_id 占位），
   失败或超时回退 filetrans / fun-asr 异步任务，不让用户任务卡死。 */
async function pollQwenAsr(env, uid, row, cors, request) {
  const id = row.id || '';
  const now = Date.now();
  const claim = await env.DB.prepare(
    "UPDATE ingest_jobs SET asr_task_id = ?, updated_at = ? WHERE id = ? AND status = 'asr' " +
    "AND (asr_task_id = '' OR asr_task_id IS NULL OR (asr_task_id = ? AND updated_at < ?))"
  ).bind(QWEN_ASR_TASK_ID, now, id, QWEN_ASR_TASK_ID, now - QWEN_ASR_CLAIM_STALE_MS).run();
  if (!claim.meta || !claim.meta.changes) return json({ ok: true, id, status: 'asr' }, 200, cors);

  const fileUrl = await signedMediaUrl(env, request, row.object_key);
  const parts = parseAsrParts(row.asr_parts);
  let t0 = null;
  if (parts.length >= 2) {
    const partUrls = await Promise.all(parts.map((p) => signedMediaUrl(env, request, p.key)));
    const each = await Promise.all(parts.map((p, i) => qwenSyncCall(env, row, partUrls[i], p.key)));
    if (each.every(Boolean)) t0 = mergeQwenPartTranscripts(each, parts);
  } else {
    t0 = await qwenSyncCall(env, row, fileUrl, row.object_key);
  }
  if (t0) {
    return await finishIngest(env, uid, id, row, t0, cuesFromTranscript(t0), cors);
  }
  /* 同步失败先回退 qwen filetrans 异步任务，再不行回退 fun-asr；都失败才按失败处理并退回预占额度 */
  await cleanupAsrParts(env, row);
  let fbModel = QWEN_ASR_FILETRANS_MODEL;
  let sub = await submitAsyncAsrTask(env, fbModel, row, fileUrl);
  if (!sub.ok || !sub.taskId) {
    fbModel = ASR_MODEL;
    sub = await submitFunAsrTask(env, row, fileUrl);
  }
  if (sub.ok && sub.taskId) {
    await env.DB.prepare(
      'UPDATE ingest_jobs SET status = ?, asr_task_id = ?, model = ?, asr_parts = NULL, error = NULL, updated_at = ? WHERE id = ?'
    ).bind('asr', sub.taskId, fbModel, Date.now(), id).run();
    return json({ ok: true, id, status: 'asr' }, 200, cors);
  }
  const d = sub.d;
  const err = (d && (d.message || (d.output && d.output.message))) || '转写失败';
  await ingestReleaseReserved(env, uid, id, row);
  await markIngest(env, id, 'failed', err);
  return json({ ok: false, id, status: 'failed', error: String(err) }, 200, cors);
}

async function ingestCues(env, uid, url, cors, request) {
  const id = String(url.searchParams.get('id') || '');
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  const rows = await env.DB.prepare(
    'SELECT idx, start_ms, end_ms, text, tr, flags, cue_uid FROM ingest_cues WHERE job_id = ? ORDER BY idx'
  ).bind(id).all();
  const cuesOut = [];
  for (const c of (rows.results || [])) {
    let uid = String(c.cue_uid || '');
    if (!uid) {
      /* 旧行（migrate-w113 之前）按同一哈希规则回填一次 */
      uid = await cueUidFor(id, c);
      try { await env.DB.prepare('UPDATE ingest_cues SET cue_uid = ? WHERE job_id = ? AND idx = ?').bind(uid, id, c.idx).run(); } catch (e) { /* 回填失败不阻断 */ }
    }
    cuesOut.push({
      idx: c.idx, start_ms: c.start_ms, end_ms: c.end_ms, text: c.text, tr: c.tr,
      flags: sanitizeCueFlags(c.flags), cue_uid: uid
    });
  }
  /* W109：任务自己的术语直接返回；不再回退账号级（避免上一条视频的译名串进来） */
  return json({
    ok: true, id, status: row.status, name: row.name || '',
    source: row.asr_source || '', updated: row.updated_at || 0,
    lang: row.lang || guessLangFromCues(cuesOut),
    country: (request && request.cf && request.cf.country) || '',
    key: row.object_key, terms: row.glossary || '', fix: row.asr_fix || '', cues: cuesOut,
    /* W78：ingest/ 媒体要签名才能读，精听页用 media.up / media.low（24 小时有效） */
    media: await mediaLinks(env, row.object_key)
  }, 200, cors);
}

async function readJobCues(env, id) {
  const r = await env.DB.prepare(
    'SELECT idx, start_ms, end_ms, text, tr, flags, cue_uid FROM ingest_cues WHERE job_id = ? ORDER BY idx'
  ).bind(id).all();
  const out = [];
  for (const c of (r.results || [])) {
    let uid = String(c.cue_uid || '');
    if (!uid) {
      uid = await cueUidFor(id, c);
      try { await env.DB.prepare('UPDATE ingest_cues SET cue_uid = ? WHERE job_id = ? AND idx = ?').bind(uid, id, c.idx).run(); } catch (e) { /* 回填失败不阻断 */ }
    }
    out.push({
      idx: c.idx, start_ms: c.start_ms, end_ms: c.end_ms, text: c.text || '',
      tr: c.tr || '', flags: sanitizeCueFlags(c.flags), cue_uid: uid
    });
  }
  return out;
}
async function touchJobAfterCues(env, row, cues, extra) {
  const id = row.id;
  const lang = langOfTranscript(null, cues) || row.lang || '';
  const now = Date.now();
  const sets = ['updated_at = ?'];
  const binds = [now];
  if (extra && extra.status) { sets.push('status = ?'); binds.push(extra.status); }
  if (extra && extra.cueCount !== undefined) { sets.push('cue_count = ?'); binds.push(extra.cueCount); }
  if (extra && extra.lang !== undefined) { sets.push('lang = ?'); binds.push(extra.lang); }
  if (extra && extra.resetRetry) { sets.push('retry_count = 0', 'asr_task_id = NULL', 'error = NULL', 'asr_source = ?'); binds.push(extra.asr_source || ''); }
  if (extra && extra.asrSource !== undefined) { sets.push('asr_source = ?'); binds.push(extra.asrSource); }
  binds.push(id);
  await env.DB.prepare('UPDATE ingest_jobs SET ' + sets.join(', ') + ' WHERE id = ?').bind(...binds).run();
  if (extra && extra.manifest === false) return lang;
  try { await writeJobManifest(env, row, cues, { lang: extra && extra.lang !== undefined ? extra.lang : lang, model: row.model || '' }); }
  catch (e) { console.error('manifest write failed', (e && e.message) || e); }
  return lang;
}
/* 导入字幕：用户用 SRT/VTT 覆盖自己的转写结果。
   只改字幕与条数，不动 audio_seconds（转写额度按它算）。
   W109：支持 action = patch / delete_cue / clear_tr / clear_cues，管理弹层用。 */
/* 删除全部字幕：任务回到待转写，保留源媒体与名称，清掉重试状态与 manifest。 */
async function wipeJobCues(env, id, row) {
  await env.DB.prepare('DELETE FROM ingest_cues WHERE job_id = ?').bind(id).run();
  await touchJobAfterCues(env, row, [], {
    status: 'uploaded', cueCount: 0, resetRetry: true, lang: '', manifest: false
  });
  await env.DB.prepare(
    'UPDATE ingest_jobs SET manifest_key = ?, manifest_hash = ?, manifest_version = 0 WHERE id = ?'
  ).bind('', '', id).run().catch(() => {});
}

async function ingestCuesImport(env, uid, body, cors) {
  const id = String((body && body.id) || '');
  const row = await ingestRow(env, uid, id);
  if (!row || row.status === 'deleted') return json({ ok: false, error: '没有这个任务' }, 404, cors);
  const action = String((body && body.action) || '');
  if (action === 'clear_tr') {
    const idx = Number(body.idx);
    if (typeof body.idx === 'number' || body.idx === 0) {
      if (!Number.isInteger(idx) || idx < 0) return json({ ok: false, error: '句子编号不对' }, 400, cors);
      await env.DB.prepare('UPDATE ingest_cues SET tr = NULL WHERE job_id = ? AND idx = ?').bind(id, idx).run();
    } else {
      await env.DB.prepare('UPDATE ingest_cues SET tr = NULL WHERE job_id = ?').bind(id).run();
    }
    const cues = await readJobCues(env, id);
    await touchJobAfterCues(env, row, cues, {});
    return json({ ok: true, id, cleared: true, cues: cues.length }, 200, cors);
  }
  if (action === 'patch') {
    const idx = Number(body.idx);
    if (!Number.isInteger(idx) || idx < 0) return json({ ok: false, error: '句子编号不对' }, 400, cors);
    const old = (await readJobCues(env, id)).find((c) => c.idx === idx);
    if (!old) return json({ ok: false, error: '没有这一句' }, 404, cors);
    const text = body.text !== undefined ? String(body.text).replace(/\s+/g, ' ').trim() : old.text;
    if (!text) return json({ ok: false, error: '字幕不能为空' }, 400, cors);
    if (text.length > 1000) return json({ ok: false, error: '这一句太长' }, 400, cors);
    const tr = body.tr !== undefined ? String(body.tr || '').replace(/\s+/g, ' ').trim().slice(0, 2000) : old.tr;
    let a = body.start_ms !== undefined ? Math.max(0, Math.round(Number(body.start_ms) || 0)) : old.start_ms;
    let b = body.end_ms !== undefined ? Math.round(Number(body.end_ms) || 0) : old.end_ms;
    if (!(b > a)) b = a + 200;
    /* 人工改过原句后清掉 ASR 风险标记，避免旧提示继续挂在修正后的句子上 */
    const setFlags = body.text !== undefined ? ', flags = ?' : '';
    const args = [a, b, text, tr || null];
    if (body.text !== undefined) args.push('[]');
    args.push(id, idx);
    await env.DB.prepare(
      'UPDATE ingest_cues SET start_ms = ?, end_ms = ?, text = ?, tr = ?' + setFlags + ' WHERE job_id = ? AND idx = ?'
    ).bind(...args).run();
    const cues = await readJobCues(env, id);
    await touchJobAfterCues(env, row, cues, {});
    return json({ ok: true, id, idx, start_ms: a, end_ms: b, text, tr }, 200, cors);
  }
  if (action === 'delete_cue') {
    const idx = Number(body.idx);
    if (!Number.isInteger(idx) || idx < 0) return json({ ok: false, error: '句子编号不对' }, 400, cors);
    const cues = (await readJobCues(env, id)).filter((c) => c.idx !== idx);
    /* 删掉最后一句等同清空字幕：直接调 delete_cue 也不能留下 ready + 0 句的状态 */
    if (!cues.length) {
      await wipeJobCues(env, id, row);
      return json({ ok: true, id, status: 'uploaded', cues: 0 }, 200, cors);
    }
    const next = cues.map((c, i) => Object.assign({}, c, { idx: i }));
    await saveCues(env, id, next);
    await touchJobAfterCues(env, row, next, { cueCount: next.length });
    return json({ ok: true, id, cues: next.length }, 200, cors);
  }
  if (action === 'clear_cues') {
    await wipeJobCues(env, id, row);
    return json({ ok: true, id, status: 'uploaded', cues: 0 }, 200, cors);
  }
  /* 只导译文：按 idx 更新，不动原文和时间轴 */
  if (body && Array.isArray(body.trs)) {
    const stmts = [];
    for (const t of body.trs) {
      const i = Number(t && t.idx);
      if (!Number.isInteger(i) || i < 0) continue;
      stmts.push(env.DB.prepare('UPDATE ingest_cues SET tr = ? WHERE job_id = ? AND idx = ?')
        .bind(String((t && t.tr) || '').slice(0, 2000), id, i));
    }
    if (!stmts.length) return json({ ok: false, error: '没有译文' }, 400, cors);
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    const cues = await readJobCues(env, id);
    await touchJobAfterCues(env, row, cues, {});
    return json({ ok: true, id, trs: stmts.length }, 200, cors);
  }
  const raw = (body && Array.isArray(body.cues)) ? body.cues : [];
  if (!raw.length) return json({ ok: false, error: '没有字幕' }, 400, cors);
  if (raw.length > ASR_MAX_CUES) return json({ ok: false, error: '字幕条数太多' }, 400, cors);
  const oldTr = (body && body.keep_tr) ? await readJobCues(env, id) : [];
  const cues = [];
  for (const c of raw) {
    const text = String((c && c.text) || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text.length > 1000) return json({ ok: false, error: '有一句太长' }, 400, cors);
    const tr = String((c && c.tr) || oldTr[cues.length] && oldTr[cues.length].tr || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
    const a = Math.max(0, Math.round(Number(c.start_ms) || 0));
    let b = Math.round(Number(c.end_ms) || 0);
    /* 时间轴非法不拦：结束改成 0.2 秒，保证能播、能高亮 */
    if (!(b > a)) b = a + 200;
    cues.push({ idx: cues.length, start_ms: a, end_ms: b, text: text, tr: tr, flags: [] });
  }
  if (!cues.length) return json({ ok: false, error: '没有可用字幕' }, 400, cors);
  await saveCues(env, id, cues);
  const lang = langOfTranscript(null, cues);
  await env.DB.prepare(
    'UPDATE ingest_jobs SET status = ?, cue_count = ?, lang = ?, error = NULL, updated_at = ?, asr_source = ? WHERE id = ?'
  ).bind('ready', cues.length, lang, Date.now(), 'import', id).run();
  try { await writeJobManifest(env, row, cues, { lang: lang, model: row.model || '' }); }
  catch (e) { console.error('manifest write failed', (e && e.message) || e); }
  return json({ ok: true, id, cues: cues.length, lang: lang }, 200, cors);
}

async function ingestList(env, uid, url, cors) {
  const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 100);
  const offset = Math.max(0, Math.floor(Number(url.searchParams.get('offset')) || 0));
  const rows = await env.DB.prepare(
    'SELECT id, object_key, name, status, cue_count, audio_seconds, created_at, retry_count FROM ingest_jobs ' +
    'WHERE user_id = ? AND status != ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
  ).bind(uid, 'deleted', limit, offset).all();
  const totalRow = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM ingest_jobs WHERE user_id = ? AND status != ?'
  ).bind(uid, 'deleted').first().catch(() => null);
  const items = (rows.results || []).map((r) => ({
    id: r.id,
    name: r.name || '',
    status: r.status,
    cues: r.cue_count || 0,
    seconds: r.audio_seconds || 0,
    retryCount: r.retry_count || 0,
    createdAt: r.created_at
  }));
  return json({ ok: true, items, total: Number(totalRow && totalRow.n) || items.length }, 200, cors);
}

async function ingestDel(env, uid, body, cors) {
  const id = String(body.id || '');
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  if (row.status !== 'deleted') {
    await cleanupAsrParts(env, row);
    await ingestReclaim(env, row.object_key);
  }
  return json({ ok: true, id, status: 'deleted' }, 200, cors);
}

async function ingestRename(env, uid, body, cors) {
  const id = String(body.id || '');
  const name = cleanName(body.name).slice(0, 120);
  if (!id) return json({ ok: false, error: '缺少任务编号' }, 400, cors);
  if (!name) return json({ ok: false, error: '名字不能为空' }, 400, cors);
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  await env.DB.prepare(
    'UPDATE ingest_jobs SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  ).bind(name, Date.now(), id, uid).run();
  return json({ ok: true, id, name }, 200, cors);
}

/* W71：上传任务的术语单一真源（glossary = 原文=译文 / 人物行；asr_fix = 误写=正写）。 */
async function ingestTermsGet(env, uid, url, cors) {
  const id = String(url.searchParams.get('id') || '');
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  const mine = await userTermsGet(env, uid);
  return json({
    ok: true, id, terms: row.glossary || '', fix: row.asr_fix || '',
    mineTerms: mine.glossary, mineFix: mine.asr_fix
  }, 200, cors);
}

/* W72：用户保存识别纠错后，立即修正已出字幕里的误写（不改时间轴、不动译文）；
   被改的句子补 term_fixed 标记。返回改动行数。 */
async function applyFixToStoredCues(env, id, fix) {
  const rows = await env.DB.prepare(
    'SELECT idx, text, flags FROM ingest_cues WHERE job_id = ? ORDER BY idx'
  ).bind(id).all();
  const cues = (rows.results || []).map(c => ({
    idx: c.idx, text: c.text, flags: sanitizeCueFlags(c.flags)
  }));
  const before = cues.map(c => c.text);
  applyAsrFix(cues, fix);
  const changed = cues.filter((c, i) => c.text !== before[i]);
  for (let i = 0; i < changed.length; i += 50) {
    const chunk = changed.slice(i, i + 50);
    await env.DB.batch(chunk.map(c => env.DB.prepare(
      'UPDATE ingest_cues SET text = ?, flags = ? WHERE job_id = ? AND idx = ?'
    ).bind(c.text, JSON.stringify(sanitizeCueFlags(c.flags)), id, c.idx)));
  }
  return changed.length;
}

async function ingestTermsSet(env, uid, body, cors) {
  const id = String((body && body.id) || '');
  const row = await ingestRow(env, uid, id);
  if (!row) return json({ ok: false, error: '没有这个任务' }, 404, cors);
  const terms = String((body && body.terms) || '').replace(/\r/g, '').trim().slice(0, AI_TRACK_TERMS_MAX);
  const fix = String((body && body.fix) || '').replace(/\r/g, '').trim().slice(0, INGEST_FIX_MAX);
  const oldFix = String(row.asr_fix || '');
  await env.DB.prepare(
    'UPDATE ingest_jobs SET glossary = ?, asr_fix = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  ).bind(terms, fix, Date.now(), id, uid).run();
  /* W73：默认同时存为账号级「我的术语 / 纠错」，下一次上传的 /ingest-asr 自动继承；
     前端勾掉「以后上传也用」时传 share:false，只改当前任务。 */
  const shared = !(body && body.share === false);
  if (shared) await userTermsPut(env, uid, terms, fix);
  let fixedCues = 0;
  if (fix !== oldFix && row.status === 'ready') {
    fixedCues = await applyFixToStoredCues(env, id, fix);
  }
  return json({ ok: true, id, terms: terms, fix: fix, fixedCues: fixedCues, shared: shared }, 200, cors);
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
const TTS_DEFAULT_MODEL = 'qwen-audio-3.1-tts-flash';
const TTS_ENDPOINT = 'https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer';
const TTS_LONG_JA = 60;  // 超过这个长度才在读点后插停顿
const TTS_LONG_ZH = 40;
const TTS_BREAK_MS = 200;
const TTS_CACHE_BASE = 'https://tts-cache.hcpthanks.com/';

/* ---------- 模型角色（W25） ----------
   tts.default 等 key 只表示用途，具体模型放 D1；改表即热切换，60 秒内生效。
   读取顺序：D1 active → 环境变量 → 调用方给的常量。 */
const MODEL_CFG_TTL_MS = 60 * 1000;
const MODEL_CFG_CACHE = new Map();

async function modelFor(env, key, envModel) {
  const now = Date.now();
  const hit = MODEL_CFG_CACHE.get(key);
  if (hit && now - hit.at < MODEL_CFG_TTL_MS) return hit;
  let row = null;
  try {
    row = await env.DB.prepare(
      "SELECT model, fallback FROM model_config WHERE key = ? AND status = 'active'"
    ).bind(key).first();
  } catch (e) {
    // 迁移还没执行的环境：走环境变量 / 常量
  }
  const out = {
    at: now,
    model: (row && row.model) || envModel || '',
    fallback: (row && row.fallback) || ''
  };
  MODEL_CFG_CACHE.set(key, out);
  return out;
}

function resetModelCache() { MODEL_CFG_CACHE.clear(); }

/* ---------- 音色注册表（W26） ----------
   voice_config + voice_model 决定「当前模型下有哪些音色、映射到哪个百炼音色」。 */
const VOICE_CFG_TTL_MS = 60 * 1000;
const VOICE_CFG_CACHE = new Map();

async function voiceRegistry(env, model) {
  const key = 'm:' + model;
  const hit = VOICE_CFG_CACHE.get(key);
  if (hit && Date.now() - hit.at < VOICE_CFG_TTL_MS) return hit.rows;
  const rs = await env.DB.prepare(
    'SELECT v.id, v.label_zh, v.label_ja, v.lang, v.tier, v.enabled, v.sort, '
    + 'm.provider_voice, m.sample_url '
    + 'FROM voice_config v LEFT JOIN voice_model m '
    + 'ON m.voice_id = v.id AND m.model = ? '
    + 'WHERE v.enabled = 1 ORDER BY v.sort'
  ).bind(model).all();
  const rows = (rs && rs.results) || [];
  VOICE_CFG_CACHE.set(key, { at: Date.now(), rows });
  return rows;
}

function resetVoiceCache() { VOICE_CFG_CACHE.clear(); }

async function providerVoiceFor(env, model, voiceId, lang) {
  const rows = await voiceRegistry(env, model);
  const row = rows.find(r => r.id === voiceId);
  if (!row || !row.provider_voice) return '';
  if (lang) {
    const langs = String(row.lang || 'ja').split(',').map(s => s.trim());
    if (langs.indexOf(lang) < 0) return '';
  }
  return row.provider_voice;
}

/* 样本地址带一个模型短哈希做缓存版本：换模型不吃旧缓存，又不把上游模型名
   明文放在公开接口里（W31 之后仍可从 X-TTS-Model 看到，那里需要登录）。 */
function sampleUrlFor(id, lang, version) {
  return 'tts-samples/' + lang + '-' + id + '.mp3?v=' + encodeURIComponent(version);
}

async function ttsVoices(env, url, cors) {
  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  const model = cfg.model || TTS_DEFAULT_MODEL;
  const sampleVer = (await sha256Hex('tts-voices|' + model)).slice(0, 8);
  const want = String(url.searchParams.get('lang') || '').toLowerCase();
  const rows = await voiceRegistry(env, model);
  let list = rows.map(r => {
    const langs = String(r.lang || 'ja').split(',').map(s => s.trim()).filter(Boolean);
    const samples = {};
    for (const l of langs) samples[l] = r.sample_url || sampleUrlFor(r.id, l, sampleVer);
    return {
      id: r.id,
      labelZh: r.label_zh,
      labelJa: r.label_ja,
      lang: langs[0] || 'ja',
      langs,
      tier: r.tier || 'standard',
      samples,
      supported: !!r.provider_voice
    };
  });
  if (want) list = list.filter(v => v.langs.indexOf(want) >= 0);
  return { ok: true, voices: list };
}

/* ---------- 模型管理（W27）：候选 → 测试 → 晋升 → 回滚 ---------- */

const MODEL_KEY_RE = /^[a-z][a-z0-9._-]{1,39}$/;

// 固定样本：日文/中文、长短句、有无标点各占几条，用来横向比较候选模型
const TTS_TEST_TEXTS = [
  '山はまだ冬の山で、この小さな駅はもう春でした。',
  '台詞が耳に落ちてくる。語気も間も、そのまま。',
  'メニュー、貼り紙、隣の席の話し声。もう背景音じゃない。',
  '新刊の発売日、読んだのは原書だった。訳本はまだ出ていない。',
  '彼はしばらく黙って、それから窓の外を見た。',
  '雨が降りそうな午後で、町の音が少し遠かった。',
  '「行くの？」と聞くと、彼女は答えずに笑った。',
  '本を閉じて、しおりを挟んで、また開いた。',
  '秋天到了，屋外下着小雨。',
  '我这一生，尽是耻。',
  '风起了，还是要试着活下去。',
  '路走到一半，前面没有人，后面也没有。',
  '故乡的院子还在那里，只是门锁换了。',
  '他说完这句话，屋子里安静了很久。',
  '字都认得，声音却要重新学一遍。',
  '回头看，童年的院子还站在那儿。',
  '这是一个没有标点的长句用来观察模型自己如何断句和换气看看它会不会一口气读到底不给自己留一点停顿的地方',
  'この文には句読点がありませんモデルが自分でどこで息継ぎをするか見てみましょう',
  '第一句。第二句？第三句！第四句——第五句……',
  '一、二、三、四、五、六、七、八、九、十。'
];

function safeEqual(a, b) {
  a = String(a == null ? '' : a);
  b = String(b == null ? '' : b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAdmin(env, request) {
  const key = request.headers.get('X-Admin-Key') || '';
  /* 没配 ADMIN_KEY 时一律拒绝；绝不能退回某个默认值，否则漏配即放行。 */
  return !!env.ADMIN_KEY && safeEqual(key, env.ADMIN_KEY);
}

async function logModelEvent(env, key, fromModel, toModel, action, actor, detail) {
  try {
    await env.DB.prepare(
      'INSERT INTO model_events (key, from_model, to_model, action, actor, detail, created_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(key, fromModel || null, toModel || null, action, actor || 'admin',
      typeof detail === 'string' ? detail : JSON.stringify(detail || {}), Date.now()).run();
  } catch (e) { /* 审计写失败不影响主操作 */ }
}

function modelRowOut(r) {
  return {
    key: r.key, model: r.model, fallback: r.fallback || '',
    candidate: r.candidate || '', candidateAt: r.candidate_at || 0,
    status: r.status, note: r.note || '',
    updatedAt: r.updated_at || 0, updatedBy: r.updated_by || ''
  };
}

async function listModels(env) {
  let models = [], events = [];
  try {
    models = ((await env.DB.prepare('SELECT * FROM model_config ORDER BY key').all()).results || []).map(modelRowOut);
    events = ((await env.DB.prepare(
      'SELECT id, key, from_model, to_model, action, actor, detail, created_at '
      + 'FROM model_events ORDER BY created_at DESC LIMIT 20'
    ).all()).results || []);
  } catch (e) {
    return { ok: false, code: 503, error: '模型表还没有建（先跑 migrate-w27.sql）' };
  }
  return { ok: true, models, events };
}

async function setModel(env, key, body, actor) {
  if (!MODEL_KEY_RE.test(key)) return { ok: false, code: 400, error: '角色 key 不合法' };
  const model = String((body && body.model) || '').trim();
  if (!model) return { ok: false, code: 400, error: '缺少 model' };
  const now = Date.now();
  let row = null;
  try {
    row = await env.DB.prepare('SELECT * FROM model_config WHERE key = ?').bind(key).first();
  } catch (e) {
    return { ok: false, code: 503, error: '模型表还没有建（先跑 migrate-w27.sql）' };
  }
  if (!row) {
    await env.DB.prepare(
      'INSERT INTO model_config (key, model, fallback, candidate, candidate_at, params, status, note, updated_at, updated_by) '
      + 'VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)'
    ).bind(key, model, String(body.fallback || ''), body.params ? JSON.stringify(body.params) : null,
      body.status || 'active', String(body.note || ''), now, actor).run();
    await logModelEvent(env, key, null, model, 'add', actor, { note: body.note || '' });
    resetModelCache(); resetVoiceCache();
    return { ok: true, key, model, mode: 'add' };
  }
  const mode = body.mode === 'replace' ? 'replace' : 'candidate';
  if (mode === 'replace') {
    const old = row.model;
    await env.DB.prepare(
      'UPDATE model_config SET model = ?, fallback = ?, note = ?, updated_at = ?, updated_by = ? WHERE key = ?'
    ).bind(model, body.fallback !== undefined ? String(body.fallback) : (row.fallback || ''),
      body.note !== undefined ? String(body.note) : (row.note || ''), now, actor, key).run();
    await logModelEvent(env, key, old, model, 'update', actor, { fallback: row.fallback || '', note: body.note || '' });
    resetModelCache(); resetVoiceCache();
    return { ok: true, key, model, mode: 'replace' };
  }
  await env.DB.prepare(
    'UPDATE model_config SET candidate = ?, candidate_at = ?, note = ?, updated_at = ?, updated_by = ? WHERE key = ?'
  ).bind(model, now, body.note !== undefined ? String(body.note) : (row.note || ''), now, actor, key).run();
  await logModelEvent(env, key, row.model, model, 'test', actor, { note: body.note || '' });
  return { ok: true, key, model, candidate: model, active: row.model, mode: 'candidate' };
}

async function promoteModel(env, key, body, actor) {
  const row = await env.DB.prepare('SELECT * FROM model_config WHERE key = ?').bind(key).first();
  if (!row) return { ok: false, code: 404, error: '没有这个角色' };
  const next = String((body && body.model) || row.candidate || '').trim();
  if (!next) return { ok: false, code: 400, error: '没有候选模型' };
  if (next === row.model) return { ok: false, code: 400, error: '候选与当前模型相同' };
  const old = row.model;
  const prevFallback = row.fallback || '';
  await env.DB.prepare(
    'UPDATE model_config SET model = ?, fallback = ?, candidate = NULL, candidate_at = NULL, '
    + 'status = ?, updated_at = ?, updated_by = ? WHERE key = ?'
  ).bind(next, old, 'active', Date.now(), actor, key).run();
  await logModelEvent(env, key, old, next, 'promote', actor,
    { fallback: prevFallback, note: (body && body.note) || '' });
  resetModelCache(); resetVoiceCache();
  return { ok: true, key, model: next, fallback: old };
}

async function rollbackModel(env, key, body, actor) {
  const ev = await env.DB.prepare(
    'SELECT * FROM model_events WHERE key = ? AND action IN (\'promote\', \'update\') '
    + 'ORDER BY created_at DESC LIMIT 1'
  ).bind(key).first();
  if (!ev || !ev.from_model) return { ok: false, code: 400, error: '没有可回滚的记录' };
  const row = await env.DB.prepare('SELECT * FROM model_config WHERE key = ?').bind(key).first();
  let prevFallback = '';
  try { prevFallback = JSON.parse(ev.detail || '{}').fallback || ''; } catch (e) { }
  await env.DB.prepare(
    'UPDATE model_config SET model = ?, fallback = ?, candidate = NULL, candidate_at = NULL, '
    + 'updated_at = ?, updated_by = ? WHERE key = ?'
  ).bind(ev.from_model, prevFallback, Date.now(), actor, key).run();
  await logModelEvent(env, key, row ? row.model : '', ev.from_model, 'rollback', actor,
    { restoredFromEvent: ev.id, note: (body && body.note) || '' });
  resetModelCache(); resetVoiceCache();
  return { ok: true, key, model: ev.from_model, fallback: prevFallback };
}

async function testModel(env, key, body, actor) {
  if (!key.startsWith('tts.')) {
    return { ok: false, code: 501, error: '文本模型的测试接口留到 W31' };
  }
  const apiKey = env.DASHSCOPE_API_KEY;
  if (!apiKey) return { ok: false, code: 503, error: '服务还没有配置' };
  const row = await env.DB.prepare('SELECT * FROM model_config WHERE key = ?').bind(key).first();
  const model = String((body && body.model) || (row && (row.candidate || row.model)) || '').trim();
  if (!model) return { ok: false, code: 400, error: '没有要测试的模型' };
  const limitRaw = parseInt((body && body.limit), 10);
  const limit = Math.max(1, Math.min(TTS_TEST_TEXTS.length, limitRaw > 0 ? limitRaw : TTS_TEST_TEXTS.length));
  const voiceId = String((body && body.voice) || 'huan');
  const voice = await providerVoiceFor(env, model, voiceId, 'ja');
  if (!voice) return { ok: false, code: 400, error: '没有这个音色' };

  const items = [];
  const t0 = Date.now();
  for (const text of TTS_TEST_TEXTS.slice(0, limit)) {
    const started = Date.now();
    const lang = /[぀-ヿ]/.test(text) ? 'ja' : 'zh';
    try {
      const up = await synthTts(apiKey, model,
        { text, voice, format: 'mp3', sample_rate: 24000, language_hints: [lang] });
      if (!up.ok) {
        items.push({ text: text.slice(0, 24), lang, ms: Date.now() - started, ok: false, error: String(up.status) + ' ' + String(up.text).slice(0, 100) });
        continue;
      }
      const audio = await fetch(up.url);
      if (!audio.ok) {
        items.push({ text: text.slice(0, 24), lang, ms: Date.now() - started, ok: false, error: '音频下载 ' + audio.status });
        continue;
      }
      const buf = await audio.arrayBuffer();
      items.push({ text: text.slice(0, 24), lang, ms: Date.now() - started, ok: true, bytes: buf.byteLength });
    } catch (e) {
      items.push({ text: text.slice(0, 24), lang, ms: Date.now() - started, ok: false, error: String(e && e.message || e).slice(0, 100) });
    }
  }
  const okCount = items.filter(x => x.ok).length;
  const result = { ok: true, key, model, voice, totalMs: Date.now() - t0, okCount, failCount: items.length - okCount, items };
  await logModelEvent(env, key, row && row.model, model, 'test', actor,
    { ok: okCount, fail: items.length - okCount, totalMs: result.totalMs, limit });
  return result;
}

/* 上游请求统一加超时：百炼偶发 3–4 秒才回，卡住时不要一直占着 Worker */
const UPSTREAM_TIMEOUT_MS = 20000;
async function fetchWithTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms || UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(url, Object.assign({}, opts || {}, { signal: ctl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function synthTts(apiKey, model, input) {
  let upstream;
  try {
    upstream = await fetchWithTimeout(TTS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, input })
    });
  } catch (e) {
    return { ok: false, status: 504, text: 'upstream timeout' };
  }
  if (!upstream.ok) {
    return { ok: false, status: upstream.status, text: (await upstream.text()).slice(0, 300) };
  }
  const data = await upstream.json();
  const url = data && data.output && data.output.audio && data.output.audio.url;
  if (!url) return { ok: false, status: 502, text: JSON.stringify(data).slice(0, 300) };
  return { ok: true, url };
}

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
      '读满一小时，送你 10 分钟 AI 朗读音色。设置面板里的龙安欢、龙安灵心、龙安风悦、许南川、凪可以用了。', now).run();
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

function audioResponse(buf, cors, remaining, source, model) {
  const left = Math.max(0, remaining);
  return new Response(buf, {
    status: 200,
    headers: Object.assign({}, cors, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-TTS-Remaining-Chars': String(left),
      'X-TTS-Remaining-Minutes': String(Math.round(left / TTS_CHARS_PER_MIN * 10) / 10),
      'X-TTS-Source': source,
      'X-TTS-Model': model || ''
    })
  });
}

function escapeXml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* 只在长句里插停顿；短句保持模型自己的韵律（B1 原句那种读法） */
function buildTtsSsml(text, lang) {
  const limit = lang === 'zh' ? TTS_LONG_ZH : TTS_LONG_JA;
  if (text.length <= limit) return null;
  const withBreaks = escapeXml(text).replace(/[、，；：]/g, m => m + '<break time="' + TTS_BREAK_MS + 'ms"/>');
  if (withBreaks.indexOf('<break') < 0) return null;
  return '<speak>' + withBreaks + '</speak>';
}

async function tts(env, uid, body, cors) {
  const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
  const voiceId = String((body && body.voice) || '');
  const lang = body && body.lang === 'zh' ? 'zh' : 'ja';
  if (!text) return json({ ok: false, error: '没有要朗读的文字' }, 400, cors);
  if (text.length > TTS_MAX_CHARS) return json({ ok: false, error: '这一句太长了' }, 400, cors);

  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  const primaryModel = cfg.model || TTS_DEFAULT_MODEL;
  // 音色 → 百炼 voice 由注册表按模型查；主模型没有这个音色时用回退模型的映射
  let usedModel = primaryModel;
  let voice = await providerVoiceFor(env, primaryModel, voiceId, lang);
  if (!voice && cfg.fallback && cfg.fallback !== primaryModel) {
    const fv = await providerVoiceFor(env, cfg.fallback, voiceId, lang);
    if (fv) { voice = fv; usedModel = cfg.fallback; }
  }
  if (!voice) {
    return json({ ok: false, error: '这个音色当前的朗读模型不支持', code: 'voice_unsupported' }, 400, cors);
  }

  const autoBreak = !(body && body.break === false);
  const ssml = autoBreak ? buildTtsSsml(text, lang) : null;
  const flags = await loadFlags(env);
  const useR2 = !!(env.SONG_R2 && flagOn(flags['tts_r2']));
  const r2Key = useR2
    ? await ttsObjectKey({ voice: voiceId || 'default', lang: lang, hashText: ssml || text })
    : '';

  /* P4：命中顺序 R2 → 旧 Cache API → 合成。R2 命中不扣费，last_access_at 一天最多写一次。 */
  if (useR2 && r2Key) {
    try {
      const obj = await env.SONG_R2.get(r2Key);
      if (obj) {
        await touchTtsAsset(env, r2Key, Date.now());
        let w = await loadWallet(env, uid);
        w = await ensureTtsTrial(env, uid, w);
        const leftR2 = (w && w.chars_balance) || 0;
        return audioResponse(await obj.arrayBuffer(), cors, leftR2, 'r2', usedModel);
      }
    } catch (e) { /* R2 读失败：继续走旧缓存 / 合成 */ }
  }

  const keysFor = m => sha256Hex('tts3|' + m + '|' + voice + '|' + lang + '|' + text);
  let cacheKey = await keysFor(usedModel);
  let cached = await cacheGetTts(cacheKey);

  // 之前用回退模型生成过的音频也复用，避免每次都重试主模型
  if (!cached && cfg.fallback && cfg.fallback !== usedModel) {
    const fk = await keysFor(cfg.fallback);
    const fc = await cacheGetTts(fk);
    if (fc) { cached = fc; cacheKey = fk; usedModel = cfg.fallback; }
  }

  let wallet = await loadWallet(env, uid);
  wallet = await ensureTtsTrial(env, uid, wallet);
  const now = Date.now();
  const balance = (wallet && wallet.chars_balance) || 0;
  const expired = !!(wallet && wallet.expires_at && wallet.expires_at < now);

  /* 缓存命中不扣费：重听、跟读重复不产生成本 */
  if (cached) {
    return audioResponse(await cached.arrayBuffer(), cors, balance, 'cache', usedModel);
  }
  if (expired || balance <= 0) {
    return json({ ok: false, error: 'AI 音色需要先开通', remaining: 0 }, 402, cors);
  }
  if (balance < text.length) {
    return json({ ok: false, error: 'AI 音色余额不足', remaining: balance }, 402, cors);
  }

  const apiKey = env.DASHSCOPE_API_KEY;
  if (!apiKey) return json({ ok: false, error: '服务还没有配置' }, 503, cors);

  /* 先原子占位：并发请求都看到同一个余额时，只有扣减成功的那些继续合成。 */
  const charge = text.length;
  const paid = await env.DB.prepare(
    'UPDATE tts_wallet SET chars_balance = chars_balance - ?, updated_at = ? '
    + 'WHERE user_id = ? AND chars_balance >= ? AND (expires_at = 0 OR expires_at > ?)'
  ).bind(charge, now, uid, charge, now).run();
  if (!(paid && paid.meta && Number(paid.meta.changes) > 0)) {
    return json({ ok: false, error: 'AI 音色余额不足', remaining: 0 }, 402, cors);
  }
  const refundTts = async () => {
    try {
      await env.DB.prepare(
        'UPDATE tts_wallet SET chars_balance = chars_balance + ?, updated_at = ? WHERE user_id = ?'
      ).bind(charge, Date.now(), uid).run();
    } catch (e) {
      console.error('tts refund failed', e && (e.message || e));
    }
  };

  const input = {
    text: ssml || text,
    voice,
    format: 'mp3',
    sample_rate: 24000,
    language_hints: [lang]
  };
  if (ssml) input.enable_ssml = true;

  let up = await synthTts(apiKey, usedModel, input);
  // 模型下线、名称变更、或 Key 没有该模型权限（403）时自动回退；
  // 不重试 5xx，避免把临时故障放大
  if (!up.ok && (up.status === 400 || up.status === 403 || up.status === 404)
      && cfg.fallback && cfg.fallback !== usedModel) {
    console.error('tts fallback', usedModel, up.status, up.text);
    const fm = cfg.fallback;
    const fk = await keysFor(fm);
    const fhit = await cacheGetTts(fk);
    if (fhit) { await refundTts(); return audioResponse(await fhit.arrayBuffer(), cors, balance, 'cache', fm); }
    up = await synthTts(apiKey, fm, input);
    if (up.ok) { usedModel = fm; cacheKey = fk; }
  }
  if (!up.ok) {
    console.error('tts upstream', up.status, up.text);
    await refundTts();
    return json({ ok: false, error: '合成服务暂时不可用' }, 502, cors);
  }
  let audioRes;
  try {
    audioRes = await fetchWithTimeout(up.url);
  } catch (e) {
    await refundTts();
    return json({ ok: false, error: '音频下载失败' }, 502, cors);
  }
  if (!audioRes.ok) { await refundTts(); return json({ ok: false, error: '音频下载失败' }, 502, cors); }
  const buf = await audioRes.arrayBuffer();

  const walletAfter = await loadWallet(env, uid);
  const remaining = Math.max(0, (walletAfter && walletAfter.chars_balance) || 0);
  // 记账失败不影响播放
  try {
    const day = dayInShanghai(now);
    await env.DB.prepare(
      'INSERT INTO tts_usage (user_id, day, chars, model) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT(user_id, day) DO UPDATE SET chars = chars + excluded.chars, model = excluded.model'
    ).bind(uid, day, text.length, usedModel).run();
    await env.DB.prepare(
      'INSERT INTO tts_model_usage (user_id, day, model, chars) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT(user_id, day, model) DO UPDATE SET chars = chars + excluded.chars'
    ).bind(uid, day, usedModel, text.length).run();
  } catch (e) { /* 记账失败不影响播放 */ }

  const cacheResp = new Response(buf.slice(0), {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=2592000' }
  });
  await cachePutTts(cacheKey, cacheResp);

  /* P4：合成结果落 R2 持久层 + tts_asset（收藏引用后可避免 90 天清理） */
  if (useR2 && r2Key) {
    try {
      await env.SONG_R2.put(r2Key, buf.slice(0), { httpMetadata: { contentType: 'audio/mpeg' } });
      await ttsAssetPut(env, {
        key: r2Key, bytes: buf.byteLength, voice: voiceId || 'default', speed: TTS_SPEED,
        text_hash: r2Key.slice(-44, -4), created_at: now, last_access_at: now
      });
    } catch (e) { /* R2 写失败不影响本次播放 */ }
  }

  return audioResponse(buf, cors, remaining, 'api', usedModel);
}

/* P4：系统级标准音合成（预置 60 句）。不扣 tts_wallet；受全站预算熔断；成本记 ai_usage practice_tts。
   仅接受预置句原文 / 读音，避免变成免费 TTS 代理。 */
async function practiceTts(env, body, cors, request) {
  const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const lang = 'ja';
  if (!text) return json({ ok: false, error: '没有要朗读的文字' }, 400, cors);
  const items = (PRESET && Array.isArray(PRESET.items)) ? PRESET.items : [];
  const hit = items.some(it => String(it.ja || '').trim() === text || String(it.kana || '').trim() === text);
  if (!hit) return json({ ok: false, error: '只能合成预置句的标准音' }, 400, cors);
  const now = Date.now();
  const day = dayInShanghai(now);
  const flags = await loadFlags(env);
  if (!flagOn(flags['practice.enabled']) || flagOn(flags['flag.readonly'])) {
    return json({ ok: false, error: '练习正在维护，稍后再试', code: 'practice_off' }, 503, cors);
  }
  const useR2 = !!(env.SONG_R2 && flagOn(flags['tts_r2']));
  if (!useR2) return json({ ok: false, error: '标准音暂不可用', code: 'tts_off' }, 503, cors);
  /* 未登录路由：固定音色 + 每 IP 每日上限（默认 30 次合成），避免扫全部预置句 × 音色刷成本 */
  const ipCapRaw = parseInt(env.PRACTICE_TTS_IP_DAILY, 10);
  const ipCap = ipCapRaw > 0 ? ipCapRaw : 30;
  const ipKey = await aiIpKey(env, aiClientIp(request));
  if (ipKey) {
    const ipUsed = await aiUsed(env, ipKey, day, 'practice_tts_ip');
    if (ipUsed >= ipCap) return json({ ok: false, error: '今天标准音合成次数到上限了，明天再来', reason: 'ip' }, 429, cors);
  }
  if (!(await aiBudgetOpen(env, day))) return json({ ok: false, error: '今天的 AI 额度已满，请明天再来', reason: 'budget' }, 429, cors);
  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  const model = cfg.model || TTS_DEFAULT_MODEL;
  const voiceId = 'nagi';
  let usedModel = model;
  let voice = await providerVoiceFor(env, model, voiceId, lang);
  if (!voice && cfg.fallback && cfg.fallback !== model) {
    const fv = await providerVoiceFor(env, cfg.fallback, voiceId, lang);
    if (fv) { voice = fv; usedModel = cfg.fallback; }
  }
  if (!voice) return json({ ok: false, error: '这个音色当前的朗读模型不支持', code: 'voice_unsupported' }, 400, cors);
  const ssml = buildTtsSsml(text, lang);
  const r2Key = await ttsObjectKey({ voice: voiceId, lang: lang, hashText: ssml || text, preset: true });
  try {
    const obj = await env.SONG_R2.get(r2Key);
    if (obj) {
      await touchTtsAsset(env, r2Key, now);
      return json({ ok: true, key: r2Key, url: '/song-audio/' + r2Key, source: 'r2' }, 200, cors);
    }
  } catch (e) { /* 继续合成 */ }
  const apiKey = env.DASHSCOPE_API_KEY;
  if (!apiKey) return json({ ok: false, error: '服务还没有配置' }, 503, cors);
  const input = { text: ssml || text, voice: voice, format: 'mp3', sample_rate: 24000, language_hints: [lang] };
  if (ssml) input.enable_ssml = true;
  let up = await synthTts(apiKey, usedModel, input);
  if (!up.ok && (up.status === 400 || up.status === 403 || up.status === 404)
      && cfg.fallback && cfg.fallback !== usedModel) {
    up = await synthTts(apiKey, cfg.fallback, input);
    if (up.ok) usedModel = cfg.fallback;
  }
  if (!up.ok) return json({ ok: false, error: '合成服务暂时不可用' }, 502, cors);
  let audioRes;
  try { audioRes = await fetchWithTimeout(up.url); } catch (e) { audioRes = null; }
  if (!audioRes || !audioRes.ok) return json({ ok: false, error: '音频下载失败' }, 502, cors);
  const buf = await audioRes.arrayBuffer();
  try {
    await env.SONG_R2.put(r2Key, buf.slice(0), { httpMetadata: { contentType: 'audio/mpeg' } });
  } catch (e) { return json({ ok: false, error: '标准音保存失败' }, 502, cors); }
  await ttsAssetPut(env, {
    key: r2Key, bytes: buf.byteLength, voice: voiceId, speed: TTS_SPEED,
    text_hash: r2Key.slice(-44, -4), created_at: now, last_access_at: now
  });
  try {
    const perChar = Number(env.TTS_CNY_PER_CHAR) > 0 ? Number(env.TTS_CNY_PER_CHAR) : 0.00014;
    const cost = Math.round(text.length * perChar * 1000000);
    await aiBump(env, 'sys:practice-tts', day, 'practice_tts', { n: 1, cost: cost, tier: 'system' });
    if (ipKey) await aiBump(env, ipKey, day, 'practice_tts_ip', { n: 1, tier: 'ip' });
    if (typeof aiAfterSpend === 'function') await aiAfterSpend(env, day);
  } catch (e) { /* 记账失败不影响播放 */ }
  return json({ ok: true, key: r2Key, url: '/song-audio/' + r2Key, source: 'api' }, 200, cors);
}

/* ---------- AI 讲解 / 翻译（2026-12-06） ----------
   线上用户不填 Key：Worker 用站里的 Key 调模型，按天配额 + 句子级缓存。
   缓存 key 带 prompt 版本与模型名，换模型后旧缓存自然失效。
   阅读页的「我自己接模型」仍然保留，但只是进阶选项。 */

const AI_MAX_TEXT = 600;        // 单句讲解的输入上限（字符）
const AI_MAX_TRANSLATE = 400;   // 单句翻译的输入上限
const AI_TRACK_BATCH = 100;     // 整片翻译单次最多句数
const AI_TRACK_CHARS = 5000;    // 整片翻译单次最多字数
const AI_TRACK_CUES_PER_UNIT = 100; // 每 100 句记 1 次翻译额度
const AI_TRACK_CUE_MAX = 1000; // 整片译单句上限，长句由客户端先切段
const AI_TRACK_TERMS_MAX = 900; // 跨块译名约定 + 人物表的字符上限
// 术语采样随书长放大（≤6000 字整篇、长篇封顶 12000 + 3600），这里也要放开
const GLOSSARY_SAMPLE_MAX = 16000;

/* 模型与价格（2026-12-06 核过百炼目录）。
   别名 qwen3.8-flash 会自动跟着官方升级；改名 / 下线时走 fallback，并给站长发信。
   价格放环境变量，改价不用动代码；这两个常数只是兜底。 */
const AI_MODEL_DEFAULT = 'qwen3.8-flash';
const AI_FALLBACK_DEFAULT = 'qwen-flash';
/* W118：跨厂商兜底——千问主答（日文优先），火山方舟豆包做超时重试 / 备份；Key 只在 Worker env */
const ARK_CHAT_MODEL_DEFAULT = 'doubao-seed-2-2-turbo-261215';
const CHAT_PRIMARY_TIMEOUT_MS = 20000;
const CHAT_FALLBACK_TIMEOUT_MS = 45000;
const AI_PRICE_IN_DEFAULT = 0.8;    // ¥/百万 token
const AI_PRICE_OUT_DEFAULT = 2.7;
const AI_EST_IN = 900;              // 上游没回 usage 时的兜底估算
const AI_EST_OUT = 250;
const AI_IP_DAILY = 100;            // 单个出口 IP 每日上限，付费不限
const AI_ALERT_LEVELS = [0.5, 0.8, 1];

function aiTierOf(user, now) {
  if (!user) return '';
  if (user.access_until && user.access_until > now) return 'paid';
  if (user.trial_ends_at > now) return 'trial';
  return 'registered';
}

function aiLimit(env, kind, tier) {
  const paid = tier === 'paid';
  if (kind === 'chat') return paid ? chatPassDaily(env) : chatDailyBase(env);
  if (kind === 'reading') {
    const base = parseInt(env.READING_DAILY, 10) || 8;
    return paid ? (parseInt(env.READING_PASS_DAILY, 10) || 200) : base;
  }
  if (kind === 'practice_sent') {
    return paid ? (parseInt(env.PRACTICE_PASS_DAILY, 10) || 300) : (parseInt(env.PRACTICE_DAILY, 10) || 30);
  }
  if (kind === 'practice_sec') {
    return paid ? (parseInt(env.PRACTICE_PASS_SECONDS, 10) || 18000) : (parseInt(env.PRACTICE_SECONDS, 10) || 300);
  }
  if (kind === 'practice_call') {
    return paid ? (parseInt(env.PRACTICE_PASS_CALLS, 10) || 300) : (parseInt(env.PRACTICE_CALLS, 10) || 60);
  }
  let base;
  if (kind === 'explain') base = parseInt(env.EXPLAIN_DAILY, 10) || 10;
  else if (kind === 'verify') base = parseInt(env.VERIFY_DAILY, 10) || 20;
  else base = parseInt(env.TRANSLATE_DAILY, 10) || 60;
  return paid ? base * 10 : base;
}

async function aiUsed(env, uid, day, kind) {
  const row = await env.DB.prepare(
    'SELECT n FROM ai_usage WHERE user_id = ? AND day = ? AND kind = ?'
  ).bind(uid, day, kind).first();
  return (row && row.n) || 0;
}

/* 讲解 / 翻译今天还剩多少：前端只用来显示，额度判定仍在各接口里 */
async function aiQuota(env, uid, tier) {
  const day = dayInShanghai(Date.now());
  const [explain, translate, verify, chat, reading] = await Promise.all([
    aiUsed(env, uid, day, 'explain'),
    aiUsed(env, uid, day, 'translate'),
    aiUsed(env, uid, day, 'verify'),
    aiUsed(env, uid, day, 'chat'),
    aiUsed(env, uid, day, 'reading')
  ]);
  return {
    explain: { used: explain, limit: aiLimit(env, 'explain', tier) },
    translate: { used: translate, limit: aiLimit(env, 'translate', tier) },
    verify: { used: verify, limit: aiLimit(env, 'verify', tier) },
    chat: { used: chat, limit: aiLimit(env, 'chat', tier) },
    reading: { used: reading, limit: aiLimit(env, 'reading', tier) }
  };
}

const FEEDBACK_KINDS = { bug: '问题', idea: '建议', content: '内容错误', other: '其他' };

function feedbackKind(kind) {
  return Object.prototype.hasOwnProperty.call(FEEDBACK_KINDS, kind) ? kind : 'other';
}

async function sendFeedback(env, uid, body, cors) {
  const text = String((body && body.text) || '').trim();
  if (!text) return json({ ok: false, error: '写一点内容再发' }, 400, cors);
  if (text.length > 5000) return json({ ok: false, error: '反馈太长了，5000 字以内' }, 400, cors);

  const kind = feedbackKind(String((body && body.kind) || 'other'));
  const page = String((body && body.page) || '').slice(0, 500);
  const ua = String((body && body.ua) || '').slice(0, 500);
  const contact = String((body && body.contact) || '').slice(0, 120);
  const user = await loadUser(env, uid);
  const email = String((user && user.email) || contact || '');
  const imgs = Array.isArray(body && body.images) ? body.images.slice(0, 3) : [];
  const vids = Array.isArray(body && body.videos) ? body.videos.slice(0, 1) : [];

  const atts = [];
  let total = 0;
  for (const im of imgs) {
    const raw = String((im && im.data) || '');
    const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,/i.exec(raw);
    const b64 = (m ? raw.slice(m[0].length) : raw).replace(/\s+/g, '');
    const type = String((m ? m[1] : (im && im.type) || '')).toLowerCase();
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/.test(type) || !b64) continue;
    if (!/^[A-Za-z0-9+/=]+$/.test(b64.slice(0, 400))) continue;
    const size = Math.floor(b64.length * 3 / 4);
    if (size > 3.5 * 1024 * 1024) {
      return json({ ok: false, error: '单张图片超过 3.5MB，压缩后再发' }, 413, cors);
    }
    total += size;
    if (total > 8 * 1024 * 1024) {
      return json({ ok: false, error: '图片合计太大，最多 8MB' }, 413, cors);
    }
    const ext = type.indexOf('png') >= 0 ? 'png' : type.indexOf('webp') >= 0 ? 'webp'
      : type.indexOf('gif') >= 0 ? 'gif' : 'jpg';
    atts.push({
      filename: '截图-' + (atts.length + 1) + '.' + ext,
      content: b64
    });
  }

  /* 短视频（≤10MB）随反馈邮件作为附件；超过 10MB 由前端先拦，这里再判一次 */
  let videoCount = 0;
  for (const vd of vids) {
    const raw = String((vd && vd.data) || '');
    const m = /^data:(video\/(?:mp4|webm|quicktime|x-m4v));base64,/i.exec(raw);
    const b64 = (m ? raw.slice(m[0].length) : raw).replace(/\s+/g, '');
    const type = String((m ? m[1] : (vd && vd.type) || '')).toLowerCase();
    const size = Math.max(Number(vd && vd.size) || 0, Math.floor(b64.length * 3 / 4));
    if (!/^video\/(mp4|webm|quicktime|x-m4v)$/.test(type) || !b64) continue;
    if (!/^[A-Za-z0-9+/=]+$/.test(b64.slice(0, 400))) continue;
    if (size > 10 * 1024 * 1024) {
      return json({ ok: false, error: '视频超过 10MB，录短一点再发' }, 413, cors);
    }
    const ext = type.indexOf('webm') >= 0 ? 'webm' : type.indexOf('quicktime') >= 0 ? 'mov' : 'mp4';
    atts.push({ filename: '录屏-' + (videoCount + 1) + '.' + ext, content: b64 });
    videoCount++;
  }

  const now = Date.now();
  try {
    const cnt = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM feedback WHERE user_id = ? AND created_at > ?'
    ).bind(uid, now - 86400000).first();
    if ((Number(cnt && cnt.n) || 0) >= 10) {
      return json({ ok: false, error: '今天发得有点多，明天再发' }, 429, cors);
    }
  } catch (e) { /* 表还没建也照常发信 */ }

  try {
    await env.DB.prepare(
      'INSERT INTO feedback (user_id, email, kind, page, text, images, created_at) VALUES (?,?,?,?,?,?,?)'
    ).bind(uid, email, kind, page, text.slice(0, 5000), atts.length - videoCount, now).run();
  } catch (e) { /* 记录失败不挡发信 */ }

  const to = env.FEEDBACK_EMAIL || 'hcpthanks@163.com';
  const subject = '站内反馈 · ' + FEEDBACK_KINDS[kind] + ' · ' + (email || uid);
  const lines = [
    '类型：' + FEEDBACK_KINDS[kind],
    '账号：' + (email || '（未登记邮箱）') + ' / ' + uid,
    '页面：' + (page || '（没带）'),
    '浏览器：' + (ua || '（没带）'),
    '时间：' + new Date(now).toISOString(),
    '',
    text,
    '',
    atts.length
      ? '附件：图片 ' + (atts.length - videoCount) + ' 张' + (videoCount ? '、视频 ' + videoCount + ' 个' : '')
      : '没有附件'
  ];
  const html = '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.8;color:#1c1a17">'
    + '<p><b>' + escHtml(FEEDBACK_KINDS[kind]) + '</b> · ' + escHtml(email || uid) + '</p>'
    + '<p style="color:#6b645b;font-size:13px">页面：' + escHtml(page || '（没带）')
    + '<br>浏览器：' + escHtml(ua || '（没带）')
    + '<br>时间：' + escHtml(new Date(now).toISOString()) + '</p>'
    + '<p style="white-space:pre-wrap;border-top:1px dashed #d8d2c8;padding-top:12px">' + escHtml(text) + '</p>'
    + '<p style="color:#6b645b;font-size:13px">' + (atts.length
      ? '附件：图片 ' + (atts.length - videoCount) + ' 张' + (videoCount ? '、视频 ' + videoCount + ' 个' : '')
      : '没有附件') + '</p>'
    + '</div>';

  const r = await sendResendRaw(env, to, subject, lines.join('\n'), html, atts);
  if (!r.ok) console.error('feedback mail failed', r.reason || 'unknown');
  return json({ ok: true, mailed: !!r.ok }, 200, cors);
}

function aiPrices(env) {
  const pin = parseFloat(env.AI_PRICE_IN);
  const pout = parseFloat(env.AI_PRICE_OUT);
  return {
    pin: pin > 0 ? pin : AI_PRICE_IN_DEFAULT,
    pout: pout > 0 ? pout : AI_PRICE_OUT_DEFAULT
  };
}

// 金额以「百万分之一元」存整数，避免浮点累加误差；¥20 = 20,000,000
function aiCostMicro(env, pt, ct) {
  const p = aiPrices(env);
  return Math.round(pt * p.pin + ct * p.pout);
}

async function aiBump(env, uid, day, kind, opt) {
  const o = opt || {};
  const hit = o.hit ? 1 : 0;
  const n = Math.max(1, Math.round(o.n || 1));
  const pt = Math.max(0, Math.round(o.pt || 0));
  const ct = Math.max(0, Math.round(o.ct || 0));
  const cost = hit ? 0 : Math.max(0, Math.round(o.cost || 0));
  const tier = String(o.tier || '').slice(0, 16);
  try {
    await env.DB.prepare(
      'INSERT INTO ai_usage (user_id, day, kind, n, hits, pt, ct, cost_micro, tier) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(user_id, day, kind) DO UPDATE SET '
      + 'n = n + excluded.n, hits = hits + excluded.hits, pt = pt + excluded.pt, '
      + 'ct = ct + excluded.ct, cost_micro = cost_micro + excluded.cost_micro, '
      + "tier = CASE WHEN excluded.tier <> '' THEN excluded.tier ELSE tier END"
    ).bind(uid, day, kind, hit ? 0 : n, hit, pt, ct, cost, tier).run();
    return true;
  } catch (e) {
    // 记账失败不挡住用户
    return false;
  }
}

/* 配额预留（W55）：上限判断下沉到数据库，INSERT 和 UPDATE 两条分支共用同一套校验。
   - INSERT ... SELECT ... WHERE：新用户首次插入也走 WHERE，不再依赖应用层兜底。
   - ON CONFLICT ... WHERE n + excluded.n <= ?6：累加已有行同样受约束。
   返回 { ok, reason }：reason=limit 是正常超限，reason=db 是数据库异常，调用方分开处理。 */
async function aiReserve(env, uid, day, kind, limit, tier, units) {
  const add = Math.max(1, Math.round(Number(units) || 1));
  if (add > limit) return { ok: false, reason: 'limit' };
  try {
    const r = await env.DB.prepare(
      'INSERT INTO ai_usage (user_id, day, kind, n, hits, pt, ct, cost_micro, tier) '
      + 'SELECT ?1, ?2, ?3, ?4, 0, 0, 0, 0, ?5 '
      + 'WHERE ?4 <= ?6 '
      + 'ON CONFLICT(user_id, day, kind) DO UPDATE SET '
      + 'n = n + excluded.n, '
      + "tier = CASE WHEN excluded.tier <> '' THEN excluded.tier ELSE tier END "
      + 'WHERE n + excluded.n <= ?6'
    ).bind(uid, day, kind, add, String(tier || '').slice(0, 16), limit).run();
    if (r && r.meta && Number(r.meta.changes) > 0) return { ok: true };
    return { ok: false, reason: 'limit' };
  } catch (e) {
    console.error('ai reserve failed', kind, e && (e.message || e));
    return { ok: false, reason: 'db' };
  }
}

async function aiRelease(env, uid, day, kind, units) {
  const sub = Math.max(1, Math.round(Number(units) || 1));
  try {
    await env.DB.prepare(
      'UPDATE ai_usage SET n = CASE WHEN n - ? < 0 THEN 0 ELSE n - ? END '
      + 'WHERE user_id = ? AND day = ? AND kind = ?'
    ).bind(sub, sub, uid, day, kind).run();
  } catch (e) {
    console.error('ai release failed', kind, e && (e.message || e));
  }
}

async function aiSettle(env, uid, day, kind, opt) {
  const o = opt || {};
  const pt = Math.max(0, Math.round(o.pt || 0));
  const ct = Math.max(0, Math.round(o.ct || 0));
  const cost = Math.max(0, Math.round(o.cost || 0));
  if (!pt && !ct && !cost) return;
  try {
    await env.DB.prepare(
      'UPDATE ai_usage SET pt = pt + ?, ct = ct + ?, cost_micro = cost_micro + ? '
      + 'WHERE user_id = ? AND day = ? AND kind = ?'
    ).bind(pt, ct, cost, uid, day, kind).run();
  } catch (e) {
    console.error('ai settle failed', kind, e && (e.message || e));
  }
}

async function aiDaySpend(env, day) {
  try {
    const row = await env.DB.prepare(
      'SELECT COALESCE(SUM(cost_micro),0) AS cost, COALESCE(SUM(n),0) AS calls, '
      + 'COALESCE(SUM(hits),0) AS hits FROM ai_usage '
      + "WHERE day = ? AND kind IN ('explain','translate','verify','chat','reading','practice_call','practice_asr','practice_tts')"
    ).bind(day).first();
    return {
      cost: Number(row && row.cost) || 0,
      calls: Number(row && row.calls) || 0,
      hits: Number(row && row.hits) || 0
    };
  } catch (e) {
    return { cost: 0, calls: 0, hits: 0 };
  }
}

function aiDailyCapCny(env) {
  const v = parseFloat(env.AI_DAILY_CNY);
  return v > 0 ? v : 20;
}

// 用户规模到一个台阶就把熔断抬一档；后台统计页会对照当前人数给建议值
function aiRecommendedCapCny(totalUsers) {
  if (totalUsers >= 10000) return 200;
  if (totalUsers >= 5000) return 100;
  if (totalUsers >= 2000) return 50;
  return 20;
}

// 全站日预算熔断：超阈值只允许缓存命中，不再产生新调用
async function aiBudgetOpen(env, day) {
  const maxCalls = parseInt(env.AI_DAILY_BUDGET, 10) || 30000;
  const s = await aiDaySpend(env, day);
  if (s.calls >= maxCalls) return false;
  return s.cost < aiDailyCapCny(env) * 1e6;
}

/* 出口 IP 软上限：防止换号刷额度。先只记账不拦截，观察一周再打开。
   只存加盐哈希，不落原始 IP。 */
function aiClientIp(request) {
  if (!request || !request.headers) return '';
  const raw = request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For') || '';
  return String(raw).split(',')[0].trim();
}

function aiIpOn(env) {
  const v = String(env.AI_IP_ENFORCE || '0');
  return v === '1' || v === 'true';
}

async function aiIpKey(env, ip) {
  if (!ip) return '';
  return 'ip:' + await sha256Hex('aiip|' + (env.AI_IP_SALT || env.AUTH_SECRET || 'jp') + '|' + ip);
}

// 同一天同一类提醒只发一封；返回 true 表示这次该发
async function aiAlertOnce(env, kind, day) {
  try {
    const r = await env.DB.prepare(
      'INSERT OR IGNORE INTO alert_log (kind, day, created_at) VALUES (?, ?, ?)'
    ).bind(kind, day, Date.now()).run();
    return !!((r.meta && r.meta.changes) || 0);
  } catch (e) {
    return false;
  }
}

async function notifyOwnerAi(env, subject, lines) {
  const to = env.OWNER_EMAIL || '';
  if (!to) return;
  const text = lines.join('\n');
  if (env.MAIL_MODE === 'dev') {
    console.log('ai alert (dev)', subject, '\n' + text);
    return;
  }
  const html = '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.9;color:#1c1a17">'
    + '<p style="font-size:17px;font-weight:600;margin:0 0 10px">' + escHtml(subject) + '</p>'
    + lines.map(l => '<p style="margin:3px 0">' + escHtml(l) + '</p>').join('')
    + '</div>';
  const r = await sendResendRaw(env, to, subject, text, html).catch(() => ({ ok: false }));
  if (!r.ok) console.error('ai alert mail failed', r.reason || '');
}

// 每次真实调用之后看一眼当天总额，跨过 50% / 80% / 100% 就提醒一次
async function aiAfterSpend(env, day) {
  const s = await aiDaySpend(env, day);
  const cap = aiDailyCapCny(env);
  const pct = cap > 0 ? s.cost / (cap * 1e6) : 0;
  let level = 0;
  for (const l of AI_ALERT_LEVELS) if (pct >= l) level = l;
  if (!level) return;
  const label = String(Math.round(level * 100));
  if (!(await aiAlertOnce(env, 'ai_' + label, day))) return;
  const cny = (s.cost / 1e6).toFixed(2);
  await notifyOwnerAi(env,
    'AI 日预算已用到 ' + label + '% · ¥' + cny + ' / ¥' + cap,
    [
      '日期：' + day,
      '花费：¥' + cny + '（熔断线 ¥' + cap + '）',
      '调用：' + s.calls + ' 次，缓存命中 ' + s.hits + ' 次',
      level >= 1 ? '熔断已触发：今天的讲解与翻译只返回缓存结果。' : '还能继续，留意用量。',
      '',
      '后台：' + (env.SITE_URL || 'https://www.hcpthanks.com') + '/admin.html'
    ]
  );
}

/* 模型探针：每周一次，确认配置里的模型还在架。
   只发一条 1 token 的请求，成本可以忽略。 */
const AI_HEALTH_KEYS = ['ai.explain', 'ai.translate', 'ai.chat'];

async function probeAiRoles(env) {
  const out = [];
  for (const key of AI_HEALTH_KEYS) {
    const cfg = await modelFor(env, key, env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
    const model = cfg.model || AI_MODEL_DEFAULT;
    const t0 = Date.now();
    const r = await aiCall(env, model, '只回复 ok', 'ping', 1);
    out.push({
      key: key,
      model: model,
      fallback: cfg.fallback || '',
      ok: !!r.ok,
      status: r.ok ? 200 : (r.status || 0),
      ms: Date.now() - t0,
      error: r.ok ? '' : (r.error || '')
    });
  }
  return out;
}

async function scheduled(event, env, ctx) {
  const cron = String((event && event.cron) || '');
  const run = (async () => {
    try {
      const c = await cleanupExpiredJobs(env, Date.now(), 200);
      if (c && c.removed) console.log('cleanup expired ingest jobs', c.removed);
      const n = await dispatchQueuedJobs(env, asrDispatchDeps(), 5);
      if (n) console.log('queued ingest dispatched', n);
      /* P3：练习录音 7 天到期清理 + R2 对账（以 R2 list 为准反查 D1） */
      const pa = await cleanupPracticeAudio(env, Date.now(), 200);
      if (pa && pa.removed) console.log('practice audio expired cleanup', pa.removed);
      const pr = await reconcilePracticeR2(env, Date.now());
      if (pr && (pr.deleted || pr.marked)) console.log('practice r2 reconcile', JSON.stringify(pr));
      /* P4：标准音 TTS 90 天未访问且无收藏引用 → 删对象 + 行（收藏即 pin） */
      const ta = await cleanupTtsAssets(env, Date.now(), 200);
      if (ta && ta.removed) console.log('tts asset cleanup', ta.removed);
      /* W118：助手请求审计 30 天清理 */
      const cr = await cleanupChatRequests(env, Date.now(), 30);
      if (cr) console.log('chat requests cleanup', cr);
    } catch (e) {
      console.error('cleanup failed', e && (e.stack || e.message) || e);
    }
    /* 每日 cron 只做到期清理；周一 09:00 的那次顺带跑模型探针 */
    if (cron && cron !== '0 1 * * 1') return;
    try {
      const roles = await probeAiRoles(env);
      const bad = roles.filter(r => !r.ok);
      if (!bad.length) return;
      await notifyOwnerAi(env,
        'AI 模型探针失败：' + bad.map(b => b.model).join(' / '),
        bad.map(b => b.key + ' → ' + b.model + '，HTTP ' + b.status).concat([
          'Worker 在 400/403/404 时会自动用 fallback 顶上，但请尽快确认模型是否下线或改名。'
        ])
      );
    } catch (e) {
      console.error('scheduled probe failed', e && (e.stack || e.message) || e);
    }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(run);
  else await run;
}

async function aiCallMessages(env, model, messages, maxTokens, opts) {
  const apiKey = env.DASHSCOPE_API_KEY;
  if (!apiKey) return { ok: false, status: 503, error: '服务还没有配置', code: 'no_key' };
  const o = opts && typeof opts === 'object' ? opts : {};
  const temperature = typeof o.temperature === 'number' ? o.temperature : 0.3;
  const url = env.ASSIST_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
  const payload = {
    model,
    messages,
    temperature: temperature,
    max_tokens: maxTokens,
    // qwen3.8-flash 默认带思考，讲解这种任务不需要；关掉能省一半以上的输出 token
    enable_thinking: false
  };
  if (Array.isArray(o.tools) && o.tools.length) payload.tools = o.tools;
  if (o.toolChoice) payload.tool_choice = o.toolChoice;
  const timeoutMs = Number(o.timeoutMs) || 0;
  let ctrl = null, timer = null, timedOut = false;
  if (typeof AbortController !== 'undefined' && (timeoutMs > 0 || o.signal)) {
    ctrl = new AbortController();
    if (o.signal) {
      if (o.signal.aborted) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
      else {
        try {
          o.signal.addEventListener('abort', function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, { once: true });
        } catch (e) { /* ignore */ }
      }
    }
    if (timeoutMs > 0) {
      timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (e) { /* ignore */ } }, timeoutMs);
    }
  }
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : (o.signal || undefined)
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    if (o.signal && o.signal.aborted) return { ok: false, status: 499, error: '已停止', aborted: true };
    if (timedOut) return { ok: false, status: 504, error: 'AI 响应超时', code: 'timeout' };
    return { ok: false, status: 502, error: 'AI 服务暂时不可用', code: 'network' };
  }
  if (!res.ok) {
    if (timer) clearTimeout(timer);
    console.error('ai upstream', model, res.status, (await res.text()).slice(0, 300));
    return { ok: false, status: res.status, error: 'AI 服务暂时不可用', code: 'upstream' };
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    if (timer) clearTimeout(timer);
    if (o.signal && o.signal.aborted) return { ok: false, status: 499, error: '已停止', aborted: true };
    if (timedOut) return { ok: false, status: 504, error: 'AI 响应超时', code: 'timeout' };
    return { ok: false, status: 502, error: 'AI 返回异常', code: 'bad_json' };
  }
  if (timer) clearTimeout(timer);
  const choice = data && data.choices && data.choices[0];
  const msg = choice && choice.message ? choice.message : {};
  const reply = String(msg.content || '').trim();
  const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const toolCalls = rawCalls.map(function (tc, i) {
    const fn = (tc && tc.function) || {};
    return {
      id: tc && tc.id ? String(tc.id) : ('call_' + i),
      name: String(fn.name || ''),
      args: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {})
    };
  }).filter(function (c) { return c.name; });
  if (!reply && !toolCalls.length) return { ok: false, status: 502, error: 'AI 没有返回内容', code: 'empty' };
  const usage = (data && data.usage) || {};
  const finishReason = choice && choice.finish_reason != null ? String(choice.finish_reason) : '';
  return {
    ok: true,
    reply,
    toolCalls,
    model,
    vendor: 'qwen',
    pt: Number(usage.prompt_tokens) || 0,
    ct: Number(usage.completion_tokens) || 0,
    finishReason: finishReason,
    truncated: finishReason === 'length'
  };
}

async function aiCall(env, model, system, user, maxTokens) {
  return aiCallMessages(env, model, [{ role: 'system', content: system }, { role: 'user', content: user }], maxTokens);
}

/* W118：主答模型 + 跨厂商兜底链。主模型（千问，日文优先）先跑；
   失败 / 超时后按顺序：火山方舟豆包（超时重试 / 备份）→ 同厂备用（若配置）。
   两个 Key 只在 Worker env（DASHSCOPE_API_KEY / ARK_API_KEY），不写前端代码。 */
async function chatModelTargets(env, cfg) {
  const primary = (cfg && cfg.model) || AI_MODEL_DEFAULT;
  const chain = [];
  let arkModel = '';
  try {
    arkModel = await arkModelFor(env, { modelFor: modelFor }, 'ai.chat.doubao', env.ARK_CHAT_MODEL || ARK_CHAT_MODEL_DEFAULT);
  } catch (e) { arkModel = ''; }
  if (arkModel && arkModel !== primary) chain.push({ vendor: 'doubao', model: arkModel });
  const qfb = (cfg && cfg.fallback) || (primary === AI_MODEL_DEFAULT ? AI_FALLBACK_DEFAULT : '');
  if (qfb && qfb !== primary && !chain.some(function (x) { return x.model === qfb; })) chain.push({ vendor: 'qwen', model: qfb });
  return { primary: primary, chain: chain };
}

function priceChatOut(env, out) {
  if (!out || !out.ok) return out;
  const pt = Number(out.pt) || 0;
  const ct = Number(out.ct) || 0;
  if (typeof out.costMicro !== 'number') {
    out.costMicro = out.vendor === 'doubao' ? arkCostMicro(env, pt, ct, 'chat') : aiCostMicro(env, pt, ct);
  }
  return out;
}

async function noteModelFallback(env, key, primary, out) {
  const fbModel = String((out && out.model) || '');
  if (!fbModel) return;
  await logModelEvent(env, key || 'ai', primary, fbModel, 'fallback', 'worker', String((out && out.primaryError) || ''));
  const day = dayInShanghai(Date.now());
  if (await aiAlertOnce(env, 'model_fallback_' + (key || 'ai'), day)) {
    await notifyOwnerAi(env, 'AI 模型已自动回退：' + primary + ' → ' + fbModel, [
      '角色：' + (key || 'ai'),
      '主模型返回：' + String((out && out.primaryError) || '失败'),
      '备用厂商：' + ((out && out.vendor === 'doubao') ? '火山方舟（豆包）' : '通义千问'),
      '本次请求已用备用模型完成。',
      '请到后台确认模型是否下线或改名。'
    ]);
  }
}

async function aiChatMsgs(env, key, cfg, msgs, maxTokens, opts) {
  const targets = await chatModelTargets(env, cfg);
  const o = Object.assign({}, opts && typeof opts === 'object' ? opts : {});
  if (key === 'ai.chat' && o.timeoutMs == null) o.timeoutMs = CHAT_PRIMARY_TIMEOUT_MS;
  const primary = targets.primary;
  const first = await aiCallMessages(env, primary, msgs, maxTokens, o);
  if (first.ok) {
    first.vendor = 'qwen';
    first.primaryModel = primary;
    return priceChatOut(env, first);
  }
  if (first.aborted) return first;
  for (const t of targets.chain) {
    let second;
    if (t.vendor === 'doubao') {
      second = await arkChat(env, {
        model: t.model, messages: msgs,
        temperature: typeof o.temperature === 'number' ? o.temperature : 0.3,
        maxTokens: maxTokens, tools: o.tools, toolChoice: o.toolChoice,
        timeoutMs: CHAT_FALLBACK_TIMEOUT_MS
      });
      if (second && second.ok) {
        second.vendor = 'doubao';
        second.toolCalls = second.toolCalls || [];
        second.truncated = !!second.truncated || second.finishReason === 'length';
      }
    } else {
      second = await aiCallMessages(env, t.model, msgs, maxTokens, o);
      if (second && second.ok) second.vendor = 'qwen';
    }
    if (second && second.ok) {
      second.fellBack = true;
      second.primaryModel = primary;
      second.primaryError = String(first.status || '');
      priceChatOut(env, second);
      console.error('ai model fallback', primary, t.vendor, second.model, first.status);
      await noteModelFallback(env, key, primary, second);
      return second;
    }
    if (second && second.aborted) return second;
  }
  return first;
}

async function aiChat(env, key, cfg, system, user, maxTokens, history, opts) {
  const msgs = [{ role: 'system', content: system }]
    .concat(Array.isArray(history) ? history : [])
    .concat([{ role: 'user', content: user }]);
  return await aiChatMsgs(env, key, cfg, msgs, maxTokens, opts);
}

/* W118：流式对话（SSE）。返回与 aiChat 相同形状；onDelta 收到每个文本分片。
   主模型千问（日文优先）；失败 / 首字节超时（默认 20s）后跨厂商回退豆包（非流式补发，一次 onDelta），
   再到同厂备用 qwen-flash。回退只发生在主模型失败且未向客户端输出内容时；客户端主动停止不重试。 */
async function aiChatStream(env, key, cfg, system, user, maxTokens, history, opts, onDelta) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const targets = await chatModelTargets(env, cfg);
  const primary = targets.primary;
  const msgs = [{ role: 'system', content: system }]
    .concat(Array.isArray(history) ? history : [])
    .concat([{ role: 'user', content: user }]);

  async function runQwen(model) {
    const apiKey = env.DASHSCOPE_API_KEY;
    if (!apiKey) return { ok: false, status: 503, error: '服务还没有配置', code: 'no_key' };
    const url = env.ASSIST_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
    const firstByteMs = Number(o.firstByteTimeoutMs) || CHAT_PRIMARY_TIMEOUT_MS;
    let ctrl = null, timer = null, timedOut = false;
    if (typeof AbortController !== 'undefined') {
      ctrl = new AbortController();
      if (o.signal) {
        if (o.signal.aborted) return { ok: false, status: 499, error: '已停止', aborted: true };
        try {
          o.signal.addEventListener('abort', function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, { once: true });
        } catch (e) { /* ignore */ }
      }
      timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (e) { /* ignore */ } }, firstByteMs);
    }
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({
          model,
          messages: msgs,
          temperature: typeof o.temperature === 'number' ? o.temperature : 0.3,
          max_tokens: maxTokens,
          enable_thinking: false,
          stream: true,
          stream_options: { include_usage: true }
        }),
        signal: ctrl ? ctrl.signal : (o.signal || undefined)
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      if (o.signal && o.signal.aborted) return { ok: false, status: 499, error: '已停止', aborted: true };
      if (timedOut) return { ok: false, status: 504, error: 'AI 响应超时', code: 'timeout' };
      return { ok: false, status: 502, error: 'AI 服务暂时不可用', code: 'network' };
    }
    if (!res.ok) {
      if (timer) clearTimeout(timer);
      console.error('ai upstream stream', model, res.status, (await res.text()).slice(0, 300));
      return { ok: false, status: res.status, error: 'AI 服务暂时不可用', code: 'upstream' };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', reply = '', finishReason = '', usage = null, gotFirst = false;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line || line.indexOf('data:') !== 0) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let j;
          try { j = JSON.parse(data); } catch (e) { continue; }
          if (j && j.usage) usage = j.usage;
          const ch = j && j.choices && j.choices[0];
          if (!ch) continue;
          if (ch.finish_reason) finishReason = String(ch.finish_reason);
          const d = ch.delta && ch.delta.content;
          if (d) {
            gotFirst = true;
            if (timer) { clearTimeout(timer); timer = null; }
            const text = String(d);
            reply += text;
            if (typeof onDelta === 'function') { try { onDelta(text); } catch (e) { /* ignore */ } }
          }
        }
      }
    } catch (e) {
      if (timer) clearTimeout(timer);
      try { await reader.cancel(); } catch (e2) { /* ignore */ }
      if (o.signal && o.signal.aborted) return { ok: false, status: 499, error: '已停止', aborted: true, reply: reply };
      if (timedOut && !gotFirst) return { ok: false, status: 504, error: 'AI 响应超时', code: 'timeout' };
      return { ok: false, status: 499, error: '已停止', aborted: true, reply: reply };
    }
    if (timer) clearTimeout(timer);
    if (!reply) return { ok: false, status: 502, error: 'AI 没有返回内容', code: 'empty' };
    const u = usage || {};
    const out = {
      ok: true,
      reply,
      model,
      vendor: 'qwen',
      pt: Number(u.prompt_tokens) || 0,
      ct: Number(u.completion_tokens) || 0,
      finishReason,
      truncated: finishReason === 'length'
    };
    return priceChatOut(env, out);
  }

  async function runDoubao(model) {
    const r = await arkChat(env, {
      model: model, messages: msgs,
      temperature: typeof o.temperature === 'number' ? o.temperature : 0.3,
      maxTokens: maxTokens, timeoutMs: CHAT_FALLBACK_TIMEOUT_MS
    });
    if (!r || !r.ok) return r || { ok: false, status: 502, error: 'ARK 不可用' };
    const out = {
      ok: true,
      reply: r.reply,
      model: r.model,
      vendor: 'doubao',
      pt: r.pt || 0,
      ct: r.ct || 0,
      finishReason: r.finishReason || '',
      truncated: !!r.truncated || r.finishReason === 'length'
    };
    if (typeof onDelta === 'function' && out.reply) { try { onDelta(out.reply); } catch (e) { /* ignore */ } }
    return priceChatOut(env, out);
  }

  const first = await runQwen(primary);
  if (first.ok) {
    first.primaryModel = primary;
    return first;
  }
  if (first.aborted) return first;
  for (const t of targets.chain) {
    const second = t.vendor === 'doubao' ? await runDoubao(t.model) : await runQwen(t.model);
    if (second && second.ok) {
      second.fellBack = true;
      second.primaryModel = primary;
      second.primaryError = String(first.status || '');
      second.vendor = t.vendor;
      priceChatOut(env, second);
      console.error('ai model fallback stream', primary, t.vendor, second.model, first.status);
      await noteModelFallback(env, key, primary, second);
      return second;
    }
    if (second && second.aborted && o.signal && o.signal.aborted) return second;
  }
  return first;
}

/* W118：请求级审计（chat_requests）。默认写入问题与回答（截断），后台可按用户回查；
   cron 清理 30 天前记录。表未建时静默忽略。 */
async function logChatRequest(env, rec) {
  if (!rec || !env || !env.DB) return;
  try {
    await env.DB.prepare(
      'INSERT INTO chat_requests (request_id, user_id, day, created_at, latency_ms, stage, scope, model, fallback_model, '
      + 'pt, ct, cost_micro, truncated, fell_back, history_msgs, history_chars, history_dropped, history_clipped, '
      + 'question_chars, reply_chars, question, reply, error_code, error_message, client_aborted, feedback, feedback_text, tools_used) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      String(rec.request_id || ''), String(rec.user_id || ''), String(rec.day || ''), Number(rec.created_at) || Date.now(),
      Number(rec.latency_ms) || 0, String(rec.stage || ''), String(rec.scope || ''), String(rec.model || ''), String(rec.fallback_model || ''),
      Number(rec.pt) || 0, Number(rec.ct) || 0, Number(rec.cost_micro) || 0,
      Number(rec.truncated) ? 1 : 0, Number(rec.fell_back) ? 1 : 0,
      Number(rec.history_msgs) || 0, Number(rec.history_chars) || 0,
      Number(rec.history_dropped) || 0, Number(rec.history_clipped) || 0,
      Number(rec.question_chars) || 0, Number(rec.reply_chars) || 0,
      String(rec.question || ''), String(rec.reply || ''),
      String(rec.error_code || ''), String(rec.error_message || ''),
      Number(rec.client_aborted) ? 1 : 0,
      String(rec.feedback || ''), String(rec.feedback_text || ''), String(rec.tools_used || '')
    ).run();
  } catch (e) {
    console.error('chat audit failed', e && (e.message || e));
  }
}

async function cleanupChatRequests(env, nowMs, days) {
  const keep = (days || 30) * 86400000;
  try {
    const r = await env.DB.prepare('DELETE FROM chat_requests WHERE created_at < ?').bind(nowMs - keep).run();
    return (r && r.meta && Number(r.meta.changes)) || 0;
  } catch (e) {
    return 0;
  }
}

/* W118：助手回答点踩/点赞反馈（只允许改自己的请求）。 */
async function chatFeedback(env, uid, body, cors) {
  const rid = String((body && body.request_id) || '').trim();
  const vote = String((body && body.vote) || '').trim().toLowerCase();
  if (!rid || (vote !== 'up' && vote !== 'down' && vote !== '')) {
    return json({ ok: false, error: '参数不对' }, 400, cors);
  }
  const text = String((body && body.text) || '').trim().slice(0, 300);
  try {
    const row = await env.DB.prepare('SELECT request_id FROM chat_requests WHERE request_id = ? AND user_id = ?').bind(rid, uid).first();
    if (!row) return json({ ok: false, error: '没有找到这条问答' }, 404, cors);
    await env.DB.prepare('UPDATE chat_requests SET feedback = ?, feedback_text = ? WHERE request_id = ? AND user_id = ?')
      .bind(vote, text, rid, uid).run();
    return json({ ok: true, request_id: rid, feedback: vote }, 200, cors);
  } catch (e) {
    return json({ ok: false, error: '反馈保存失败，稍后再试' }, 503, cors);
  }
}

/* /chat 的依赖在这里注入，对话逻辑和提示词在 src/chat.js、src/prompts.js。 */
function aiChatTurn(env, uid, body, cors, request) {
  return handleChat(env, uid, body, cors, request, {
    json: json, withCors: withCors, rateLimited: rateLimited, aiClientIp: aiClientIp,
    loadUser: loadUser, aiTierOf: aiTierOf, dayInShanghai: dayInShanghai, aiLimit: aiLimit,
    aiUsed: aiUsed, aiIpKey: aiIpKey, aiIpOn: aiIpOn, ipDaily: AI_IP_DAILY, aiBudgetOpen: aiBudgetOpen,
    aiReserve: aiReserve, aiRelease: aiRelease, aiSettle: aiSettle, aiBump: aiBump,
    aiAfterSpend: aiAfterSpend, aiCostMicro: aiCostMicro, modelFor: modelFor, aiChat: aiChat,
    aiChatMsgs: aiChatMsgs, aiChatStream: aiChatStream,
    runTool: function (name, args, info) { return runChatTool(env, uid, name, args, info); },
    logChat: function (rec) { return logChatRequest(env, rec); },
    loadFlags: loadFlags, flagOn: flagOn,
    defaultModel: AI_MODEL_DEFAULT, estIn: AI_EST_IN, estOut: AI_EST_OUT
  });
}

/* /reading/verify 与 /admin/reading-batch 的依赖注入（W98）；判定在 src/reading.js / reading_route.js。 */
function readingDeps() {
  return {
    json: json, withCors: withCors, rateLimited: rateLimited, aiClientIp: aiClientIp,
    loadUser: loadUser, aiTierOf: aiTierOf, dayInShanghai: dayInShanghai, aiLimit: aiLimit,
    aiUsed: aiUsed, aiReserve: aiReserve, aiRelease: aiRelease, aiSettle: aiSettle, aiBump: aiBump,
    aiAfterSpend: aiAfterSpend, aiCostMicro: aiCostMicro, modelFor: modelFor, aiBudgetOpen: aiBudgetOpen,
    aiIpKey: aiIpKey, aiIpOn: aiIpOn, ipDaily: AI_IP_DAILY, loadFlags: loadFlags, flagOn: flagOn,
    sha256Hex: sha256Hex, aiCacheGet: aiCacheGet, aiCachePut: aiCachePut,
    loadActiveOverrides: loadActiveOverrides,
    defaultModel: AI_MODEL_DEFAULT, estIn: AI_EST_IN, estOut: AI_EST_OUT
  };
}

function practiceDeps() {
  return Object.assign(readingDeps(), {
    aiChat: aiChat, translateCore: translateCore, addSuggestion: addSuggestion, asrSync: practiceAsrSync
  });
}

/* P3 跟读打分：用现有 qwen-audio-3.1-asr-flash 同步转写（≤60 秒），只回文本与时长。失败返回 null。 */
async function practiceAsrSync(env, audioUrl, key) {
  if (!env.DASHSCOPE_API_KEY || !audioUrl) return null;
  const t0 = await qwenSyncCall(env, { object_key: key, glossary: '', asr_fix: '' }, audioUrl, key);
  if (!t0) return null;
  const text = (t0.sentences || []).map(function (s) { return String(s.text || ''); }).join('');
  return { text: text, durationMs: Number(t0.content_duration_in_milliseconds) || 0 };
}

function readingVerifyTurn(env, uid, body, cors, request) {
  return handleReadingVerify(env, uid, body, cors, request, readingDeps());
}

/* 上传任务：以 D1 里的 cue 原文为准，避免客户端把译文 / 改写当原文传进来。
   书籍、单元、资料池没有 ingest_cues 行，才回落到客户端文本。
   同时取 tr，用来诊断「引用对象错位」（引了译文而不是原文）。 */
async function sourceCueText(env, uid, src, idx) {
  const id = String(src || '').trim().slice(0, 80);
  if (!id || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || !Number.isInteger(idx) || idx < 0) {
    return { text: '', tr: '', others: [] };
  }
  const rows = await env.DB.prepare(
    'SELECT c.idx, c.text, c.tr FROM ingest_cues c JOIN ingest_jobs j ON j.id = c.job_id ' +
    'WHERE c.job_id = ? AND c.idx BETWEEN ? AND ? AND j.user_id = ?'
  ).bind(id, Math.max(0, idx - 1), idx + 1, uid).all();
  const list = (rows && rows.results) || [];
  const hit = list.find(row => Number(row.idx) === idx);
  return {
    text: hit ? String(hit.text || '') : '',
    tr: hit ? String(hit.tr || '') : '',
    others: list.filter(row => Number(row.idx) !== idx).map(row => String(row.text || ''))
  };
}

async function aiExplain(env, uid, body, cors, request) {
  const bodyText = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
  const cue = await sourceCueText(env, uid, body && body.src, Number(body && body.cue));
  const sourceFrom = cue.text ? 'server' : 'client';
  const text = String(cue.text || bodyText).replace(/\s+/g, ' ').trim();
  const before = String((body && body.before) || '').slice(0, 200);
  const after = String((body && body.after) || '').slice(0, 200);
  const kind = String((body && body.kind) || 'sentence');
  if (!text) return json({ ok: false, error: '没有要解析的文字' }, 400, cors);
  if (text.length > AI_MAX_TEXT) return json({ ok: false, error: '这一句太长了' }, 400, cors);
  /* 上传任务以转写时存下的 lang 为准；池 / 单元 / 演示没有任务行时，
     才用前端 from，最后按文本兜底。 */
  const srcLang = await langOfSource(env, uid, body && body.src);
  const from = fromOf(srcLang, body, text);

  const cfg = await modelFor(env, 'ai.explain', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  const user = await loadUser(env, uid);
  const tier = aiTierOf(user, Date.now());
  const day = dayInShanghai(Date.now());
  const max = aiLimit(env, 'explain', tier);
  const used = await aiUsed(env, uid, day, 'explain');
  /* 讲解语言以素材方向为准：中文素材→日文讲解，日文素材→中文讲解。
     客户端 explainLang / uiLang 只作参考，冲突时忽略（旧页面、未刷新客户端也会被纠正）。 */
  const explainLang = resolveExplainLang(from);
  const explainZh = explainLang === 'zh';
  /* 缓存键：素材方向 + 体裁 + 讲解语言 + 校验器 / 提示词版本。 */
  const genre = normalizeGenre(body && body.genre);
  const cacheBase = (from === 'zh' ? 'zh2ja|' : '') +
    (genre === 'speech' ? '' : 'genre:' + genre + '|') +
    'validator:' + EXPLAIN_VALIDATOR_VERSION + '|src:' + sourceFrom + '|';
  const cacheText = ['explain', model, EXPLAIN_PROMPT_VERSION, kind, before, text, after].join('|');
  const hash = await sha256Hex('explainLang:' + explainLang + '|' + cacheBase + cacheText);
  /* 老缓存（v4）只在语言口径一致时回落：日文素材 + 中文讲解。
     中文素材的旧讲解是「日语标题 + 中文正文」的坏数据，一律重新生成。 */
  let legacyHash = '';
  if (from !== 'zh' && explainZh) {
    const legacyBase = (genre === 'speech' ? '' : 'genre:' + genre + '|') +
      'validator:' + EXPLAIN_VALIDATOR_VERSION_PREV + '|src:' + sourceFrom + '|';
    const legacyText = ['explain', model, EXPLAIN_PROMPT_VERSION_PREV, kind, before, text, after].join('|');
    legacyHash = await sha256Hex(legacyBase + legacyText);
  }

  const cached = await aiCacheGet(env, hash) || (legacyHash ? await aiCacheGet(env, legacyHash) : null);
  if (cached) {
    await aiBump(env, uid, day, 'explain', { hit: true, tier: tier });
    return json({ ok: true, reply: cached, cached: true, remaining: Math.max(0, max - used) }, 200, cors);
  }
  if (used >= max) return withCors(rateLimited('今天的解析次数用完了', 3600), cors);

  const ipKey = await aiIpKey(env, aiClientIp(request));
  if (ipKey && tier !== 'paid') {
    const ipMax = parseInt(env.AI_IP_DAILY, 10) || AI_IP_DAILY;
    const ipUsed = await aiUsed(env, ipKey, day, 'explain_ip');
    if (aiIpOn(env) && ipUsed >= ipMax) {
      return json({ ok: false, error: '这个网络今天的解析次数用完了，明天再来' }, 429, cors);
    }
  }
  if (!(await aiBudgetOpen(env, day))) {
    return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
  }
  const rsv = await aiReserve(env, uid, day, 'explain', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') {
      return json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    }
    return withCors(rateLimited('今天的解析次数用完了', 3600), cors);
  }

  /* 提示词里的段名跟讲解语言走，模型看到的上下文标记也一致。 */
  const labels = explainZh
    ? { before: '前一句', target: '要讲解的句子', after: '后一句', none: '（无）' }
    : { before: '前の文', target: '解説する文', after: '次の文', none: '（なし）' };
  const fragment = !/[。！？!?」』””）)]$/.test(text);
  const note = explainZh
    ? '（注意：<<<' + labels.target + '>>> 是半句，只讲这一句本身，不要和后一句合并。）'
    : '（注意：<<<' + labels.target + '>>> は文の途中です。この文だけを説明し、次の文と合わせないでください。）';
  const prompt = '<<<' + labels.before + '>>>\n' + (before || labels.none)
    + '\n\n<<<' + labels.target + '>>>\n' + text
    + '\n\n<<<' + labels.after + '>>>\n' + (after || labels.none) + (fragment ? '\n\n' + note : '');
  const fromZh = from === 'zh';
  const rule = explainGenreRule(genre, fromZh, explainZh);
  const sys = (explainZh ? EXPLAIN_SYS : EXPLAIN_SYS_JA) + (rule ? '\n\n' + rule : '');
  let up = await aiChat(env, 'ai.explain', cfg, sys, prompt, 700);
  if (!up.ok) {
    await aiRelease(env, uid, day, 'explain');
    return json({ ok: false, error: up.error }, up.status, cors);
  }

  let pt = up.pt || AI_EST_IN;
  let ct = up.ct || AI_EST_OUT;
  let reply = up.reply;
  /* 门 3：四段齐全、引用能在原句找到、说明里不夹原文；不合格只重试一次。 */
  let check = validateExplanation(reply, text, explainZh, { translation: cue.tr, others: cue.others });
  /* 重试只花在模型自己能改的问题上：语言、四段、空引用。引用锚点全错
     （anchorOk=0）通常是输入 / cue 本身有问题，重试也不会变好。 */
  const retryable = check.issues.some(issue => issue !== 'quote_not_found') || check.anchorOk > 0;
  if (check.issues.length && retryable) {
    const strict = sys + (explainZh
      ? '\n\n上一次输出不合格：' + issueText(check.issues, EXPLAIN_ISSUE_TEXT) +
        '。必须四段齐全；【语法】每条都用「」引用原句里的逐字片段，词典形、原形等改写放〈〉；' +
        '说明文字里不要夹带未翻译的原文；讲解正文必须用中文写，只有「」里的原句保留原文。'
      : '\n\n前回の出力は不合格でした：' + issueText(check.issues, EXPLAIN_ISSUE_TEXT_JA) +
        '。四段を必ず揃え、【文法】の各行は原文の逐字引用を「」で示し、辞書形・原形などの言い換えは〈〉に入れる。' +
        '解説本文に未翻訳の原文を混ぜず、本文は日本語で書く（「」の中の原文だけは原文のまま）。');
    const retry = await aiChat(env, 'ai.explain', cfg, strict, prompt, 700);
    if (retry.ok) {
      pt += retry.pt || 0;
      ct += retry.ct || 0;
      const again = validateExplanation(retry.reply, text, explainZh, { translation: cue.tr, others: cue.others });
      if (again.issues.length <= check.issues.length) {
        reply = retry.reply;
        check = again;
        up = retry;
      }
    }
  }
  await aiSettle(env, uid, day, 'explain', {
    pt: pt, ct: ct, cost: aiCostMicro(env, pt, ct)
  });
  if (ipKey) await aiBump(env, ipKey, day, 'explain_ip', {});
  /* 引用核不上：删掉编造的语法行，不把假引用原样给用户。 */
  let degraded = false;
  if (check.issues.includes('quote_not_found')) {
    const sanitized = sanitizeExplanation(reply, text, explainZh);
    if (sanitized.degraded) {
      reply = sanitized.reply;
      degraded = true;
    }
  }
  /* 不合格 / 降级的讲解不写缓存，下次还能重新讲。 */
  if (!check.issues.length && !degraded) await aiCachePut(env, hash, 'explain', up.model || model, reply);
  await aiAfterSpend(env, day);
  return json({ ok: true, reply: reply, cached: false,
    sourceFrom: sourceFrom, degraded: degraded,
    review: check.issues.length ? check : undefined,
    remaining: Math.max(0, max - used - 1) }, 200, cors);
}

const TRANSLATE_ISSUE_TEXT = {
  empty: '译文为空', copy: '照抄原文',
  kana: '译文里还有日文假名', chinese: '译文里还有中文用字',
  number: '原句里的数字没有保留'
};
const EXPLAIN_ISSUE_TEXT = {
  sections: '四段不齐或顺序不对', no_quotes: '语法段没有用「」引用原句',
  quote_not_found: '引用的片段在原句里找不到', residue: '说明里夹带了未翻译的原文',
  not_japanese: '讲解正文不是日语（只有「」里的中文原句可以是中文）'
};
const EXPLAIN_ISSUE_TEXT_JA = {
  sections: '四段が揃っていない、または順序が違う', no_quotes: '文法の段に「」の引用がない',
  quote_not_found: '引用が原文に見つからない', residue: '解説に未翻訳の原文が混ざっている',
  not_japanese: '解説本文が日本語になっていない'
};

/* 把内部代号翻成模型看得懂的说明，重试提示才有用。 */
function issueText(issues, labels) {
  return (issues || []).map(function (s) {
    if (s.indexOf('term:') === 0) return '术语「' + s.slice(5) + '」没用约定的译名';
    return labels[s] || s;
  }).join('、');
}

/* 翻译内核（唯一入口）：系统提示词拼装、门 3 校验、只重试失败句，都在这里。
 * /translate（format='single'）与 /translate-track（format='lines'）都调它；
 * 管理员批量接口（/admin/translate-batch）与回译核对同样走它，口径只有一套。
 * 提示词来自 prompts.js，体裁规则来自 quality.js；这里不写任何提示词正文。 */
export async function translateCore(env, cfg, opts) {
  const o = opts || {}; const chat = typeof o.chatFn === 'function' ? o.chatFn : function (task, c, s, u, m) { return aiChat(env, task, c, s, u, m); };
  const texts = Array.isArray(o.texts) ? o.texts.map(t => String(t == null ? '' : t)) : [];
  if (!texts.length) return { ok: false, status: 400, error: '没有要翻译的文字' };
  const cueFlags = Array.isArray(o.flags) ? o.flags : [];
  const flagVals = o.featureFlags || (env && env.DB ? await loadFlags(env) : null);
  let retryOn = env.TRACK_Q_GATE3_RETRY !== '0';
  if (retryOn && flagVals && Object.prototype.hasOwnProperty.call(flagVals, 'gate3.retry')) {
    retryOn = flagOn(flagVals['gate3.retry']);
  }
  const retryBudget = retryOn ? TRANSLATION_RETRY_BUDGET : 0;
  const to = o.to === 'ja' ? 'ja' : 'zh';
  const genre = normalizeGenre(o.genre);
  const direction = to === 'ja' ? 'zh2ja' : 'ja2zh';
  const terms = String(o.terms || '').replace(/\r/g, '').trim().slice(0, AI_TRACK_TERMS_MAX);
  const termMap = parseTerms(terms);
  const rule = genreRule(genre, to === 'ja');
  const single = o.format === 'single';
  const baseSys = single
    ? (to === 'ja' ? TRANSLATE_SYS_ZH : TRANSLATE_SYS)
    : (to === 'ja' ? TRACK_SYS_ZH2JA : TRACK_SYS);
  const sys = baseSys + (rule ? '\n\n体裁要求：' + rule : '') + (!single && terms
    ? '\n\n译名约定（只用于统一译名，不得扩写内容，不得出现在译文之外的说明里）：\n' + terms
    : '') + (o.extraSys ? '\n\n' + o.extraSys : '');
  const model = (cfg && cfg.model) || AI_MODEL_DEFAULT;

  if (single) {
    const text = texts[0];
    let up = await chat('ai.translate', cfg, sys, text, 400);
    if (!up.ok) return { ok: false, status: up.status, error: up.error };
    let pt = up.pt || Math.round(text.length * 1.2);
    let ct = up.ct || Math.round(text.length * 1.2);
    let reply = up.reply;
    let issues = lineIssues(text, reply, direction, null);
    if (issues.length && retryBudget > 0) {
      const strict = sys + '\n\n上一次译文不合格（' + issueText(issues, TRANSLATE_ISSUE_TEXT) +
        '）。只输出译文：删掉残留的原文字符，数字照原文保留，不要照抄原文。';
      const again = await chat('ai.translate', cfg, strict, text, 400);
      if (again.ok) {
        up = again; pt += again.pt || 0; ct += again.ct || 0;
        if (!lineIssues(text, again.reply, direction, null).length) reply = again.reply;
        issues = lineIssues(text, reply, direction, null);
      }
    }
    return { ok: true, out: [reply], issues: [issues], pt: pt, ct: ct, model: up.model || model,
      failureClass: issues.length ? classifyTranslationIssues(issues, cueFlags[0]) : '' };
  }

  const lines = texts.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n');
  let pt = 0, ct = 0, usedModel = model;
  const out = new Array(texts.length).fill(null);
  const attempted = new Set();
  const up = await chat('ai.translate', cfg, sys, lines,
    Math.min(4000, texts.length * 80 + 300));
  if (!up.ok) return { ok: false, status: up.status, error: up.error };
  pt += up.pt || 0; ct += up.ct || 0; usedModel = up.model || usedModel;
  const got = parseTrackReply(up.reply, texts.length);
  for (let k = 0; k < texts.length; k++) { if (got[k]) out[k] = got[k]; }

  /* 漏行只重发缺的句子，不整批重试；每条失败句最多消耗一次重试预算。 */
  const missingIdx = [];
  texts.forEach(function (t, i) { if (!out[i]) missingIdx.push(i); });
  if (missingIdx.length && retryBudget > 0) {
    const ask = missingIdx.map(function (i, k) { return (k + 1) + '. ' + texts[i]; }).join('\n');
    const fill = await chat('ai.translate', cfg,
      sys + '\n\n上一次漏了 ' + missingIdx.length + ' 句。下面只列漏掉的句子，' +
      '请按序号从 1 开始逐句补译，输出行数必须等于 ' + missingIdx.length + '。',
      ask, Math.min(4000, missingIdx.length * 80 + 300));
    if (fill.ok) {
      pt += fill.pt || 0; ct += fill.ct || 0; usedModel = fill.model || usedModel;
      const filled = parseTrackReply(fill.reply, missingIdx.length);
      missingIdx.forEach(function (i, k) {
        attempted.add(i);
        if (filled[k]) out[i] = filled[k];
      });
    }
  }

  /* 门 3：规则校验，只重试未通过且不属于 human / cue_error 的句子；
     通过校验的才由调用方写缓存。 */
  const checkIdx = [];
  texts.forEach(function (t, i) { if (out[i]) checkIdx.push(i); });
  const checkTexts = checkIdx.map(function (i) { return texts[i]; });
  const check = validateTranslations(checkTexts, checkIdx.map(function (i) { return out[i]; }), direction, termMap);
  const review = { checked: checkTexts.length, failed: check.bad.length, retried: 0,
    budget: retryBudget, remaining: [] };
  if (check.bad.length && retryBudget > 0) {
    const retryDetails = check.details.filter(function (d) {
      const i = checkIdx[d.idx];
      return !attempted.has(i) && classifyTranslationIssues(d.issues, cueFlags[i]) === 'retryable';
    });
    if (retryDetails.length) {
      const badLines = retryDetails.map(function (d, k) {
        return (k + 1) + '. ' + checkTexts[d.idx] + '\n   问题：' + issueText(d.issues, TRANSLATE_ISSUE_TEXT);
      }).join('\n');
      const strict = sys + '\n\n下面几句上一次未通过校验，只重译这几句：删掉残留的原文字符，' +
        '术语按约定译，数字照原文保留，不要照抄原文。';
      const fix = await chat('ai.translate', cfg, strict, badLines,
        Math.min(4000, retryDetails.length * 90 + 300));
      if (fix.ok) {
        pt += fix.pt || 0; ct += fix.ct || 0; review.retried = retryDetails.length;
        const fixed = parseTrackReply(fix.reply, retryDetails.length);
        retryDetails.forEach(function (d, k) {
          const local = checkIdx[d.idx];
          attempted.add(local);
          if (fixed[k] && !lineIssues(texts[local], fixed[k], direction, termMap).length) out[local] = fixed[k];
        });
      }
    }
  }
  const after = validateTranslations(checkTexts, checkIdx.map(function (i) { return out[i]; }), direction, termMap);
  review.remaining = after.details.map(function (d) {
    const i = checkIdx[d.idx];
    return {
      text: checkTexts[d.idx], issues: d.issues,
      failureClass: classifyTranslationIssues(d.issues, cueFlags[i])
    };
  });
  /* 模型重试后仍没给出来的行不在 checkIdx 里，不能当作“已通过”：补进待复核并返回空。 */
  texts.forEach(function (t, i) {
    if (!out[i]) review.remaining.push({ text: t, issues: ['empty'], failureClass: 'retryable' });
  });
  const issues = texts.map(function (t, i) {
    return out[i] ? lineIssues(t, out[i], direction, termMap) : ['empty'];
  });
  return { ok: true, out: out, issues: issues, pt: pt, ct: ct, model: usedModel, review: review };
}

async function aiTranslate(env, uid, body, cors, request) {
  const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
  if (!text) return json({ ok: false, error: '没有要翻译的文字' }, 400, cors);
  if (text.length > AI_MAX_TRANSLATE) return json({ ok: false, error: '这一句太长了' }, 400, cors);
  const srcLang = await langOfSource(env, uid, body && body.src);
  const from = fromOf(srcLang, body, text);
  let to = body && body.to === 'ja' ? 'ja' : 'zh';
  /* 源语言是中文时一律译成日文：中文译文对中文原文没有意义。 */
  if (from === 'zh' && to === 'zh') to = 'ja';

  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  const user = await loadUser(env, uid);
  const tier = aiTierOf(user, Date.now());
  const day = dayInShanghai(Date.now());
  const max = aiLimit(env, 'translate', tier);
  const used = await aiUsed(env, uid, day, 'translate');
  const srcTag = String((body && body.src) || '').trim().slice(0, 80);
  const genre = normalizeGenre(body && body.genre);
  const promptVersion = genre === 'speech' ? AI_PROMPT_VERSION : 'g1';
  const cuesHash = await cacheCuesHash([{ i: 0, text: text }]);
  const hash = await translateCacheKey({
    v2: flagOn((await loadFlags(env))['cache.v2']),
    to, model, promptVersion, genre, srcTag, cuesHash, text
  });

  const cached = await aiCacheGet(env, hash);
  if (cached) {
    await aiBump(env, uid, day, 'translate', { hit: true, tier: tier });
    return json({ ok: true, translation: cached, cached: true, remaining: Math.max(0, max - used) }, 200, cors);
  }
  if (used >= max) return withCors(rateLimited('今天的翻译次数用完了', 3600), cors);
  const ipKey = await aiIpKey(env, aiClientIp(request));
  if (ipKey && tier !== 'paid') {
    const ipMax = parseInt(env.AI_IP_DAILY, 10) || AI_IP_DAILY;
    const ipUsed = await aiUsed(env, ipKey, day, 'translate_ip');
    if (aiIpOn(env) && ipUsed >= ipMax) {
      return json({ ok: false, error: '这个网络今天的翻译次数用完了，明天再来' }, 429, cors);
    }
  }
  if (!(await aiBudgetOpen(env, day))) {
    return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
  }
  const rsv = await aiReserve(env, uid, day, 'translate', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') {
      return json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    }
    return withCors(rateLimited('今天的翻译次数用完了', 3600), cors);
  }

  const res = await translateCore(env, cfg, { texts: [text], to: to, genre: genre, format: 'single' });
  if (!res.ok) {
    await aiRelease(env, uid, day, 'translate');
    return json({ ok: false, error: res.error }, res.status, cors);
  }
  const pt = res.pt;
  const ct = res.ct;
  const reply = res.out[0];
  const issues = res.issues[0];
  await aiSettle(env, uid, day, 'translate', {
    pt: pt, ct: ct, cost: aiCostMicro(env, pt, ct)
  });
  if (ipKey) await aiBump(env, ipKey, day, 'translate_ip', {});
  /* 不合格的译文不写缓存，下次还能重新译。 */
  if (!issues.length) await aiCachePut(env, hash, 'translate:' + to, res.model || model, reply, srcTag);
  await aiAfterSpend(env, day);
  return json({ ok: true, translation: reply, cached: false, review: issues.length ? { issues: issues } : undefined,
    remaining: Math.max(0, max - used - 1) }, 200, cors);
}

/* 译名整理：只从字幕里抽人名 / 称谓 / 地名，供整片译做跨块约定。 */
async function aiGlossary(env, uid, body, cors) {
  /* 中文材料的译名约定指向日文，不适用：直接回空，不花额度。 */
  if (body && body.from === 'zh') return json({ ok: true, terms: '', cached: true }, 200, cors);
  const list = body && Array.isArray(body.texts) ? body.texts : [body && body.text];
  // 只压空格，保留换行——【正文摘录】/【候选词】两段要靠换行分开
  const sample = list.map(function (t) { return String(t || ''); }).join('\n')
    .replace(/[ \t　]+/g, ' ').trim().slice(0, GLOSSARY_SAMPLE_MAX);
  if (!sample) return json({ ok: false, error: '没有字幕文字' }, 400, cors);

  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  const user = await loadUser(env, uid);
  const tier = aiTierOf(user, Date.now());
  const day = dayInShanghai(Date.now());
  const hash = await sha256Hex(['glossary', model, AI_PROMPT_VERSION, sample].join('|'));

  const cached = await aiCacheGet(env, hash);
  if (cached) {
    await aiBump(env, uid, day, 'translate', { hit: true, tier: tier });
    return json({ ok: true, terms: cached, cached: true }, 200, cors);
  }

  const max = aiLimit(env, 'translate', tier);
  const used = await aiUsed(env, uid, day, 'translate');
  if (used >= max) {
    return json({ ok: false, error: '今天的翻译次数用完了', remaining: Math.max(0, max - used) }, 429, cors);
  }
  if (!(await aiBudgetOpen(env, day))) {
    return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
  }
  const rsv = await aiReserve(env, uid, day, 'translate', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') {
      return json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    }
    return json({ ok: false, error: '今天的翻译次数用完了', remaining: 0 }, 429, cors);
  }

  const up = await aiChat(env, 'ai.translate', cfg, GLOSSARY_SYS, sample, 1200);
  if (!up.ok) {
    await aiRelease(env, uid, day, 'translate');
    return json({ ok: false, error: up.error }, up.status, cors);
  }

  const terms = parseGlossary(up.reply, sample);
  const pt = up.pt || Math.round(sample.length * 1.2);
  const ct = up.ct || Math.round((up.reply || '').length * 1.2);
  await aiSettle(env, uid, day, 'translate', {
    pt: pt, ct: ct, cost: aiCostMicro(env, pt, ct)
  });
  await aiCachePut(env, hash, 'glossary', model, terms);
  await aiAfterSpend(env, day);
  return json({ ok: true, terms: terms, cached: false, remaining: Math.max(0, max - used - 1) }, 200, cors);
}

/* 模型偶尔会带项目符号或整句解释；只收「原文=译文」与竖线七列。
   术语先按【候选词】过滤：表内条目优先，表外最多留 5 条，最后截到 40 条。 */
function parseGlossary(reply, sample) {
  const terms = [];
  const people = [];
  String(reply || '').split('\n').forEach(function (line) {
    line = line.replace(/^\s*[-・*]\s*/, '').trim();
    if (!line) return;
    if (line.indexOf('|') >= 0) {
      const parts = line.split('|').map(function (s) { return s.trim(); });
      if (parts.length >= 4 && parts[0] && parts[1] && people.length < 12) {
        people.push(parts.slice(0, 7).join('|'));
      }
      return;
    }
    const m = line.match(/^(.+?)\s*[=＝]\s*(.+)$/);
    if (!m) return;
    const a = m[1].trim(), b = m[2].trim();
    if (!a || !b || a.length > 40 || b.length > 60 || terms.length >= 400) return;
    terms.push(a + '=' + b);
  });
  const tail = String(sample || '').split('【候选词】').pop();
  const cand = {};
  if (String(sample || '').indexOf('【候选词】') >= 0) {
    tail.split(/[、,，\s]+/).forEach(function (w) { if (w) cand[w] = 1; });
  }
  const inList = terms.filter(function (t) { return cand[t.slice(0, t.indexOf('='))]; });
  const extra = terms.filter(function (t) { return !cand[t.slice(0, t.indexOf('='))]; }).slice(0, 5);
  const picked = (Object.keys(cand).length ? inList.concat(extra) : terms).slice(0, 40);
  let out = picked.length ? '术语（原文=译文）：\n' + picked.join('\n') : '';
  if (people.length) {
    out += (out ? '\n' : '') + '人物（名字|译名|性别|关系|自称|他人称呼|代词）：\n' + people.join('\n');
  }
  return out.slice(0, AI_TRACK_TERMS_MAX);
}

/* 整片字幕翻译：一次多句，带上下文；命中缓存的句子不扣额度、不调模型。 */
/* W71：上传任务的术语表存在 ingest_jobs.glossary；未迁移 / 非任务 src 返回空。 */
async function jobGlossary(env, uid, src) {
  const id = String(src || '').trim().slice(0, 80);
  if (!id) return '';
  try {
    const row = await env.DB.prepare(
      'SELECT glossary FROM ingest_jobs WHERE id = ? AND user_id = ?'
    ).bind(id, uid).first();
    return row && row.glossary ? String(row.glossary).slice(0, AI_TRACK_TERMS_MAX) : '';
  } catch (e) { return ''; }
}

async function aiTranslateTrack(env, uid, body, cors) {
  const raw = body && Array.isArray(body.cues) ? body.cues : [];
  if (!raw.length) return json({ ok: false, error: '没有要翻译的字幕' }, 400, cors);
  if (raw.length > AI_TRACK_BATCH) {
    return json({ ok: false, error: '一次最多 ' + AI_TRACK_BATCH + ' 句' }, 400, cors);
  }
  let sample = '';
  for (const c of raw) {
    sample += String((c && c.text) || '');
    if (sample.length >= 2000) break;
  }
  const srcLang = await langOfSource(env, uid, body && body.src);
  const from = fromOf(srcLang, body, sample);
  let to = body && body.to === 'ja' ? 'ja' : 'zh';
  if (from === 'zh' && to === 'zh') to = 'ja';   // 中文字幕译成日文，日文字幕仍译成中文
  /* terms：跨块译名约定，每行「原文=译文」，人物行「名字|译名|...」。
     缓存键只带「这一句命中的术语」——改一个译名只失效含这个词的句子。 */
  let terms = String((body && body.terms) || '').replace(/\r/g, '').trim().slice(0, AI_TRACK_TERMS_MAX);
  /* W71：上传任务没传术语时，用服务端存的术语表兜底（单一真源）。 */
  if (!terms) terms = await jobGlossary(env, uid, body && body.src);
  /* 中文素材没有「日语译名约定」：旧任务被错判成 ja 时自动生成的术语表不能再带偏 zh→ja。 */
  if (from === 'zh') terms = '';
  /* 体裁决定提示词里的写法要求（书 / 新闻 / 单元 / 歌词 / 口语）；不传按口语。 */
  const genre = normalizeGenre(body && body.genre);
  const termMap = parseTerms(terms);
  const termLines = terms ? terms.split('\n').filter(Boolean) : [];
  function matchedTerms(text) {
    if (!termLines.length) return '';
    const hit = [];
    for (const line of termLines) {
      const key = line.indexOf('=') >= 0 ? line.split('=')[0] : line.split('|')[0];
      if (key && text.indexOf(key) >= 0) hit.push(line);
    }
    return hit.join('\n');
  }
  /* 来源标签只写 ai_cache.src 列做统计；v2 键不再按来源隔离。 */
  const srcTag = String((body && body.src) || '').trim().slice(0, 80);
  /* 口语沿用旧缓存命名空间；其他体裁单独冷启动，避免把口语译文当成书的译文复用。 */
  const promptVersion = genre === 'speech' ? AI_PROMPT_VERSION : 'g1';

  const items = [];
  let chars = 0;
  for (const c of raw) {    const i = Number(c && c.i);
    const text = String((c && c.text) || '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(i) || i < 0 || !text) continue;
    if (text.length > AI_TRACK_CUE_MAX) return json({ ok: false, error: '这一句太长了' }, 400, cors);
    chars += text.length;
    if (chars > AI_TRACK_CHARS) {
      return json({ ok: false, error: '这一块字幕太长，请分小块' }, 400, cors);
    }
    items.push({ i: i, text: text, flags: sanitizeCueFlags(c && c.flags) });
  }
  if (!items.length) return json({ ok: false, error: '没有要翻译的字幕' }, 400, cors);

  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  /* cues_hash 按句算，与 /translate 单句同一口径。原先按整块 cues 算：同一句换个分块
     （本机缓存残缺、中途刷新续译、改字幕、单句「译这句」后再整片译）就换键整块重翻，
     同一句措辞跟着变、还多花额度。句子文本改了，text 本身也会让键变。 */
  const cueHashByText = new Map();
  for (const it of items) {
    if (!cueHashByText.has(it.text)) {
      cueHashByText.set(it.text, await cacheCuesHash([{ i: 0, text: it.text }]));
    }
  }
  const cacheV2 = flagOn((await loadFlags(env))['cache.v2']);
  const keyFor = async text => {
    const tag = await termsTagOf(matchedTerms(text));
    return translateCacheKey({
      v2: cacheV2, to, model, promptVersion, genre, srcTag, termsTag: tag,
      cuesHash: cueHashByText.get(text) || '', text
    });
  };
  const user = await loadUser(env, uid);
  const tier = aiTierOf(user, Date.now());
  const day = dayInShanghai(Date.now());

  /* 同一块里重复的字幕只翻一次；返回时按 i 回填到每一句 */
  const uniq = new Map();
  const flagsByText = new Map();
  items.forEach(function (it) {
    if (!uniq.has(it.text)) uniq.set(it.text, []);
    uniq.get(it.text).push(it.i);
    if (it.flags && it.flags.length) {
      const cur = flagsByText.get(it.text) || [];
      it.flags.forEach(function (f) { if (cur.indexOf(f) < 0) cur.push(f); });
      flagsByText.set(it.text, cur);
    }
  });
  const texts = Array.from(uniq.keys());

  const out = {};
  const misses = [];
  for (const text of texts) {
    const hash = await keyFor(text);
    const hit = await aiCacheGet(env, hash);
    if (hit) out[text] = hit; else misses.push(text);
  }

  const max = aiLimit(env, 'translate', tier);
  const used = await aiUsed(env, uid, day, 'translate');
  const units = Math.max(1, Math.ceil(misses.length / AI_TRACK_CUES_PER_UNIT));

  /* 全命中不扣额度；有未命中时先原子占位 units，失败退回。 */
  if (misses.length) {
    if (used + units > max) {
      return json({
        ok: false, error: '今天的翻译次数用完了', remaining: Math.max(0, max - used)
      }, 429, cors);
    }
    if (!(await aiBudgetOpen(env, day))) {
      return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
    }
    const rsv = await aiReserve(env, uid, day, 'translate', max, tier, units);
    if (!rsv.ok) {
      if (rsv.reason === 'db') {
        return json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
      }
      return json({ ok: false, error: '今天的翻译次数用完了', remaining: 0 }, 429, cors);
    }
  }

  let pt = 0, ct = 0;
  if (misses.length) {
    const core = await translateCore(env, cfg, {
      texts: misses, to: to, genre: genre, terms: terms, format: 'lines',
      flags: misses.map(function (t) { return flagsByText.get(t) || []; })
    });
    if (!core.ok) {
      await aiRelease(env, uid, day, 'translate', units);
      return json({ ok: false, error: core.error }, core.status, cors);
    }
    pt = core.pt;
    ct = core.ct;
    if (core.review && core.review.remaining && core.review.remaining.length) {
      await recordNeedsReview(env, 'translate', genre, core.review.remaining);
    }
    misses.forEach(function (t, k) { if (core.out[k]) out[t] = core.out[k]; });
    const direction = to === 'ja' ? 'zh2ja' : 'ja2zh';
    for (const text of misses) {
      if (!out[text]) continue;
      /* 没通过校验的译文不缓存，下次还能重新译。 */
      if (lineIssues(text, out[text], direction, termMap).length) continue;
      const hash = await keyFor(text);
      await aiCachePut(env, hash, 'translate:' + to, model, out[text], srcTag);
    }
    return finishTrack(env, items, out, units, misses.length,
      misses.filter(function (t) { return out[t]; }).join('').length, pt, ct, uid, day, tier, max, used,
      cors, core.review || null);
  }

  return finishTrack(env, items, out, units, misses.length, 0, pt, ct, uid, day, tier, max, used, cors, null);
}

/* 收尾：记账、组装返回。单独拆出来是为了让主流程短一点。 */
async function finishTrack(env, items, out, units, missCount, missChars, pt, ct, uid, day, tier, max, used, cors, review) {
  const translations = [];
  const missing = [];
  items.forEach(function (it) {
    if (out[it.text]) {
      const row = { i: it.i, text: out[it.text] };
      if (it.flags && it.flags.length) row.flags = it.flags;
      translations.push(row);
    } else if (missing.indexOf(it.i) < 0) missing.push(it.i);
  });
  if (missCount) {
    const ptAll = pt || Math.round(missChars * 1.2);
    const ctAll = ct || Math.round(missChars * 1.2);
    await aiSettle(env, uid, day, 'translate', {
      pt: ptAll, ct: ctAll, cost: aiCostMicro(env, ptAll, ctAll)
    });
    await aiAfterSpend(env, day);
  } else {
    await aiBump(env, uid, day, 'translate', { hit: true, tier: tier });
  }
  return json({
    ok: true,
    translations: translations,
    missing: missing,
    units: missCount ? units : 0,
    review: review || undefined,
    needsReview: review ? review.remaining.length > 0 : false,
    remaining: Math.max(0, max - used - (missCount ? units : 0))
  }, 200, cors);
}

/* 「1. 译文」按序号取，不按行序；模型偶尔会漏行，漏的交给客户端回落单句。 */
function parseTrackReply(reply, n) {
  const out = {};
  String(reply || '').split('\n').forEach(function (line) {
    const m = line.match(/^\s*(\d+)\s*[.、．:：]\s*(.+?)\s*$/);
    if (!m) return;
    const k = parseInt(m[1], 10) - 1;
    const v = m[2].replace(/^["「『]|["」』]$/g, '').trim();
    if (k >= 0 && k < n && v) out[k] = v;
  });
  return out;
}

/* ---------- 回译核对（双向回归验证）：原句 | 译文 → 回译 → 硬规则 + judge ----------
 * 方向由素材语言决定：日文素材回译成日文比原句，中文素材回译成中文比原句。
 * 硬规则（verify.js）负责拦截，judge 只负责解释差异；任一硬规则不过直接判 bad。
 * 判定 unknown 不写缓存、不计入统计；其余写 ai_cache 与 verify_samples。 */

/* 回译核对内核：回译 → 硬规则 → judge → 合成判定。不碰缓存 / 配额 / 样本表。
   返回 { ok:true, payload, pt, ct, model } 或 { ok:false, status, error }。 */
async function verifyRoundtripCore(env, o) {
  const text = o.text;
  const translation = o.translation;
  const from = o.from === 'zh' ? 'zh' : 'ja';
  const to = from === 'zh' ? 'ja' : 'zh';
  const genre = normalizeGenre(o.genre);
  const termMap = o.terms || {};
  const matched = Object.keys(termMap).filter(k => k && text.indexOf(k) >= 0);
  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const judgeCfg = await modelFor(env, 'ai.explain', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  const termLine = matched.length ? matched.map(k => k + '=' + termMap[k]).join('\n') : '';

  let pt = 0, ct = 0;
  /* ① 两份回译：A 直译（保留原句结构）/ B 自然（流畅表达）。 */
  const backBase = { texts: [translation], to: from, genre: genre, format: 'single', terms: termLine };
  const backPair = await Promise.all([
    translateCore(env, cfg, Object.assign({ extraSys: VERIFY_BACK_LITERAL_RULE }, backBase)),
    translateCore(env, cfg, Object.assign({ extraSys: VERIFY_BACK_RULE }, backBase))
  ]);
  const resA = backPair[0], resB = backPair[1];
  if (!resA.ok) return { ok: false, status: resA.status, error: resA.error };
  if (!resB.ok) return { ok: false, status: resB.status, error: resB.error };
  pt += (resA.pt || 0) + (resB.pt || 0);
  ct += (resA.ct || 0) + (resB.ct || 0);
  const backA = resA.out[0];
  const backB = resB.out[0];

  /* ② 硬规则：两份回译各算一遍。 */
  const hardA = checkRoundtrip({ src: text, back: backA, translation: translation, from: from, to: to, genre: genre, terms: termMap });
  const hardB = checkRoundtrip({ src: text, back: backB, translation: translation, from: from, to: to, genre: genre, terms: termMap });

  /* ③ judge：一次同时评审 A / B，并给出「两份都出现 / 只有一份出现」的对比；两份都硬失败时跳过。 */
  let judgeA = null, judgeB = null, judgeRaw = null;
  let compare = { stable: [], single: [] };
  let judging = false;
  const needJudge = hardA.verdict === 'ok' || hardA.verdict === 'partial'
    || hardB.verdict === 'ok' || hardB.verdict === 'partial';
  if (needJudge) {
    judging = true;
    const prompt = '【原句】\n' + text + '\n\n【译文】\n' + translation +
      '\n\n【回译 A】\n' + backA + '\n\n【回译 B】\n' + backB;
    const jr = await aiChat(env, 'ai.explain', judgeCfg, VERIFY_TWO_JUDGE_SYS, prompt, 900);
    if (jr.ok) {
      pt += jr.pt || 0;
      ct += jr.ct || 0;
      const pj = parseTwoJudge(jr.reply);
      if (pj.ok) {
        judgeA = { ok: true, data: pj.data.a, raw: null };
        judgeB = { ok: true, data: pj.data.b, raw: null };
        judgeRaw = pj.raw;
        compare = { stable: pj.data.both, single: pj.data.single };
      }
    }
  }
  const finA = combineVerdict(hardA, judgeA);
  const finB = combineVerdict(hardB, judgeB);
  const final = {
    verdict: worstVerdict([finA.verdict, finB.verdict]),
    issues: [],
    judge: finA.judge || finB.judge || null,
    judgeRaw: judgeRaw
  };
  const seen = {};
  [finA.issues || [], finB.issues || []].forEach(list => list.forEach(it => {
    const key = (it && it.code ? it.code : '') + '|' + (it && it.detail ? it.detail : '');
    if (seen[key]) return;
    seen[key] = true;
    final.issues.push(it);
  }));
  return {
    ok: true, pt: pt, ct: ct, model: resA.model || resB.model || model,
    payload: {
      back: backA, verdict: final.verdict, issues: final.issues || [], detail: final.judge || null,
      rawJudge: final.judgeRaw || null,
      backs: {
        a: { back: backA, verdict: finA.verdict, chips: ruleChips(hardA), issues: finA.issues || [] },
        b: { back: backB, verdict: finB.verdict, chips: ruleChips(hardB), issues: finB.issues || [] }
      },
      compare: compare,
      direction: from + '>' + to, from: from, to: to, genre: genre, judged: judging
    }
  };
}

async function aiVerifyRoundtrip(env, uid, body, cors, request, ctx) {
  /* body.src 是来源 id（上传任务用于查任务语言），原句在 body.text。 */
  const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
  const translation = String((body && body.translation) || '').replace(/\s+/g, ' ').trim();
  if (!text) return json({ ok: false, error: '没有原句' }, 400, cors);
  if (!translation) return json({ ok: false, error: '没有译文' }, 400, cors);
  if (text.length > 1000) return json({ ok: false, error: '原句太长了' }, 400, cors);
  if (translation.length > 2000) return json({ ok: false, error: '译文太长了' }, 400, cors);

  /* 方向以服务端判定为准，不信任前端传的 from / to：上传任务看任务语言，其次看原句文本。 */
  const srcLang = await langOfSource(env, uid, body && body.src);
  const from = fromOf(srcLang, body, text) === 'zh' ? 'zh' : 'ja';
  const genre = normalizeGenre(body && body.genre);
  const sourceFlags = sanitizeCueFlags(body && body.sourceFlags);
  const termsRaw = String((body && body.terms) || '').replace(/\r/g, '').trim().slice(0, AI_TRACK_TERMS_MAX);
  const termMap = parseTerms(termsRaw);
  const matched = Object.keys(termMap).filter(k => k && text.indexOf(k) >= 0);

  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const judgeCfg = await modelFor(env, 'ai.explain', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  const model = cfg.model || AI_MODEL_DEFAULT;
  const termsHash = matched.length ? (await sha256Hex('terms|' + matched.join('\n'))).slice(0, 16) : '';
  const hash = await sha256Hex([
    'verify', from + '>' + (from === 'zh' ? 'ja' : 'zh'), genre,
    'pv:' + VERIFY_PROMPT_VERSION + '|vv:' + VERIFY_VALIDATOR_VERSION,
    'm:' + model + '|jm:' + (judgeCfg.model || ''),
    termsHash, text, translation
  ].join('|'));

  const user = await loadUser(env, uid);
  const tier = aiTierOf(user, Date.now());
  const day = dayInShanghai(Date.now());
  const max = aiLimit(env, 'verify', tier);
  const used = await aiUsed(env, uid, day, 'verify');

  const cachedBody = await aiCacheGet(env, hash);
  if (cachedBody) {
    let cached = null;
    try { cached = JSON.parse(cachedBody); } catch (e) { cached = null; }
    if (cached) {
      await aiBump(env, uid, day, 'verify', { hit: true, tier: tier });
      return json(Object.assign({ ok: true, cached: true }, cached,
        { remaining: Math.max(0, max - used), sourceFlags: sourceFlags }), 200, cors);
    }
  }

  if (used >= max) return withCors(rateLimited('今天的回译核对次数用完了', 3600), cors);
  const ipKey = await aiIpKey(env, aiClientIp(request));
  if (ipKey && tier !== 'paid' && aiIpOn(env)) {
    const ipMax = parseInt(env.AI_IP_DAILY, 10) || AI_IP_DAILY;
    const ipUsed = await aiUsed(env, ipKey, day, 'verify_ip');
    if (ipUsed >= ipMax) {
      return json({ ok: false, error: '这个网络今天的核对次数用完了，明天再来' }, 429, cors);
    }
  }
  if (!(await aiBudgetOpen(env, day))) {
    return json({ ok: false, error: '今天的 AI 额度已满，请明天再来' }, 429, cors);
  }
  const rsv = await aiReserve(env, uid, day, 'verify', max, tier);
  if (!rsv.ok) {
    if (rsv.reason === 'db') {
      return json({ ok: false, error: '额度服务暂时不可用，请稍后再试' }, 503, cors);
    }
    return withCors(rateLimited('今天的回译核对次数用完了', 3600), cors);
  }

  const core = await verifyRoundtripCore(env, {
    text: text, translation: translation, from: from, genre: genre, terms: termMap
  });
  if (!core.ok) {
    await aiRelease(env, uid, day, 'verify');
    return json({ ok: false, error: core.error }, core.status, cors);
  }
  const payload = core.payload;
  await aiSettle(env, uid, day, 'verify', { pt: core.pt, ct: core.ct, cost: aiCostMicro(env, core.pt, core.ct) });
  if (ipKey) await aiBump(env, ipKey, day, 'verify_ip', {});
  await aiAfterSpend(env, day);
  if (payload.verdict !== 'unknown') {
    await aiCachePut(env, hash, 'verify:' + payload.direction + ':' + genre, core.model, JSON.stringify(payload));
  }

  const srcHash = (await sha256Hex(text + '|' + translation)).slice(0, 24);
  const sample = env.DB.prepare(
    'INSERT INTO verify_samples (user_id, day, genre, direction, src_hash, verdict, issues, flags, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(uid, day, genre, payload.direction, srcHash, payload.verdict,
    JSON.stringify((payload.issues || []).map(x => x.code)), JSON.stringify(sourceFlags), Date.now()).run();
  const safeSample = Promise.resolve(sample).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(safeSample); else await safeSample;

  return json(Object.assign({ ok: true, cached: false }, payload,
    { remaining: Math.max(0, max - used - 1), sourceFlags: sourceFlags }), 200, cors);
}

/* 管理员批量核对：基准集回测（build/roundtrip_report.py）用，不扣用户额度、不写样本表。 */
async function adminVerifyBatch(env, body, cors) {
  const items = body && Array.isArray(body.items) ? body.items : [];
  if (!items.length) return json({ ok: false, error: '没有要核对的条目' }, 400, cors);
  if (items.length > 60) return json({ ok: false, error: '一次最多 60 条' }, 400, cors);
  const out = [];
  for (const it of items) {
    const text = String((it && it.text) || '').replace(/\s+/g, ' ').trim();
    const translation = String((it && it.translation) || '').replace(/\s+/g, ' ').trim();
    if (!text || !translation) { out.push({ ok: false, error: '缺原句或译文' }); continue; }
    if (text.length > 1000 || translation.length > 2000) { out.push({ ok: false, error: '太长了' }); continue; }
    const from = String((it && it.from) || '') === 'zh' || fromOf('', null, text) === 'zh' ? 'zh' : 'ja';
    const core = await verifyRoundtripCore(env, {
      text: text, translation: translation, from: from,
      genre: it && it.genre, terms: parseTerms(String((it && it.terms) || ''))
    });
    out.push(core.ok ? Object.assign({ ok: true }, core.payload) : { ok: false, error: core.error });
  }
  return json({ ok: true, items: out }, 200, cors);
}

/* 管理员批量翻译：离线预译（build/translate_public.py）走这里，与在线链路同一口径。
   不扣任何用户额度，写 ai_cache（src 标签取 body.src，和在线同键）。 */
async function adminTranslateBatch(env, body, cors) {
  const raw = body && Array.isArray(body.items) ? body.items : [];
  if (!raw.length) return json({ ok: false, error: '没有要翻译的句子' }, 400, cors);
  if (raw.length > AI_TRACK_BATCH) {
    return json({ ok: false, error: '一次最多 ' + AI_TRACK_BATCH + ' 句' }, 400, cors);
  }
  const texts = [];
  let chars = 0;
  for (const it of raw) {
    const text = String((it && it.text) || '').replace(/\s+/g, ' ').trim();
    if (!text) return json({ ok: false, error: '有空句子' }, 400, cors);
    if (text.length > AI_TRACK_CUE_MAX) return json({ ok: false, error: '这一句太长了' }, 400, cors);
    chars += text.length;
    if (chars > AI_TRACK_CHARS) return json({ ok: false, error: '这一块太长，请分小块' }, 400, cors);
    texts.push(text);
  }
  const to = body && body.to === 'ja' ? 'ja' : 'zh';
  const genre = normalizeGenre(body && body.genre);
  const terms = String((body && body.terms) || '').replace(/\r/g, '').trim().slice(0, AI_TRACK_TERMS_MAX);
  const cfg = await modelFor(env, 'ai.translate', env.EXPLAIN_MODEL || AI_MODEL_DEFAULT);
  /* 去重后送模型，回填到原位置 */
  const uniq = [];
  const at = [];
  texts.forEach(function (t, i) {
    let k = uniq.indexOf(t);
    if (k < 0) { uniq.push(t); k = uniq.length - 1; }
    at.push(k);
  });
  const core = await translateCore(env, cfg, { texts: uniq, to: to, genre: genre, terms: terms, format: 'lines' });
  if (!core.ok) return json({ ok: false, error: core.error }, core.status, cors);
  const out = at.map(function (k) { return core.out[k] || ''; });
  const issues = at.map(function (k) { return core.issues[k] || []; });
  return json({
    ok: true, to: to, genre: genre, model: core.model,
    translations: out, issues: issues,
    needsReview: core.review ? core.review.remaining.length : 0
  }, 200, cors);
}

/* 门 3 重试后仍不合格的句子进 needs_review，供后台抽样。
   同一任务 / 体裁 / 原文 / 问题 24 小时内只记一条，避免重复翻译刷队列。 */
async function recordNeedsReview(env, task, genre, remaining) {
  if (!remaining || !remaining.length) return;
  const now = Date.now();
  const since = now - 24 * 3600 * 1000;
  for (const item of remaining.slice(0, 20)) {
    const text = String((item && item.text) || '').slice(0, 300);
    if (!text) continue;
    const issues = JSON.stringify((item && item.issues) || []);
    const cls = String((item && item.failureClass) || '').slice(0, 20);
    try {
      const seen = await env.DB.prepare(
        'SELECT id FROM needs_review WHERE task = ? AND genre = ? AND snippet = ? AND issues = ? AND created_at >= ? LIMIT 1'
      ).bind(task, genre || '', text, issues, since).first();
      if (seen) continue;
    } catch (e) { /* 没有该表或查询失败时继续尝试写入 */ }
    try {
      await env.DB.prepare(
        'INSERT INTO needs_review (task, genre, issues, snippet, failure_class, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(task, genre || '', issues, text, cls, now).run();
    } catch (e) { /* 记录失败不影响主流程 */ }
  }
}

async function adminVerifyStats(env, days) {
  const d = Math.min(90, Math.max(1, parseInt(days, 10) || 7));
  const since = dayInShanghai(Date.now() - (d - 1) * 86400000);
  let rows = [];
  try {
    const r = await env.DB.prepare(
      'SELECT day, genre, direction, verdict, flags, COUNT(*) AS n FROM verify_samples '
      + 'WHERE day >= ? GROUP BY day, genre, direction, verdict, flags ORDER BY day DESC'
    ).bind(since).all();
    rows = (r && r.results) || [];
  } catch (e) {
    return { ok: false, error: '核对统计表还没建' };
  }
  const byVerdict = {};
  const byGenre = {};
  const byFlag = {};
  rows.forEach(function (r) {
    const n = Number(r.n) || 0;
    byVerdict[r.verdict] = (byVerdict[r.verdict] || 0) + n;
    const g = byGenre[r.genre] || (byGenre[r.genre] = { ok: 0, partial: 0, bad: 0, unknown: 0 });
    g[r.verdict] = (g[r.verdict] || 0) + n;
    sanitizeCueFlags(r.flags).forEach(function (f) {
      byFlag[f] = (byFlag[f] || 0) + n;
    });
  });
  return { ok: true, days: d, byVerdict: byVerdict, byGenre: byGenre, byFlag: byFlag, rows: rows };
}

/* ---------- 支付订单（W16a）：扫码付款 + 人工核对开通 ---------- */

const PAY_SKUS = {
  pass: { amount: 100, usd: 20, days: 730, label: '通票 · 两年' },
  ingest: { amount: 50, usd: 8, days: 365, label: '精听包 · 一年' },
  /* AI 人声按分钟卖：200 分钟 × 300 字/分钟 = 6 万字符。
     定价基准是百炼 qwen-audio-3.1-tts-plus 每万字符 ¥1.4（¥0.042/分钟），
     加 20% 后取整到 ¥0.05/分钟。 */
  voice: { amount: 10, usd: 2, days: 730, chars: 60000, label: 'AI 人声 · 200 分钟' },
  /* W78（2026-12-19）：存储档年付 + ASR 加购包。数值口径见 src/entitlements.js。 */
  store100: { amount: 198, usd: 29, days: 365, label: '轻量存储 100G · 一年' },
  store500: { amount: 898, usd: 129, days: 365, label: '中量存储 500G · 一年' },
  store1t: { amount: 1798, usd: 259, days: 365, label: '大容量存储 1T · 一年' },
  asr1000: { amount: 20, usd: 3, days: 365, label: '转写加购 · 1000 分钟' },
  asr3000: { amount: 58, usd: 9, days: 365, label: '转写加购 · 3000 分钟' },
  asr10000: { amount: 168, usd: 25, days: 365, label: '转写加购 · 10000 分钟' }
};
const PAY_ORDER_DAILY = 5;

function dayLabel(ms) {
  const d = new Date(ms + SHANGHAI_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

async function createPayOrder(env, body, request) {
  const email = normalizeEmail(body && body.email);
  if (!isEmail(email)) return { ok: false, error: '邮箱格式不对' };
  const sku = String((body && body.sku) || 'pass');
  const def = PAY_SKUS[sku];
  if (!def) return { ok: false, error: '没有这个商品' };
  const now = Date.now();
  const dayStart = startOfShanghaiDay(now);
  const cnt = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM pay_orders WHERE email = ? AND created_at >= ?'
  ).bind(email, dayStart).first();
  if (((cnt && cnt.n) || 0) >= PAY_ORDER_DAILY) {
    return { ok: false, error: '今天的下单次数太多了，明天再来或联系站长' };
  }
  const note = String((body && body.note) || '').slice(0, 300);
  const channel = (body && body.channel) === 'paypal' ? 'paypal' : 'wechat';
  const currency = channel === 'paypal' ? 'USD' : 'CNY';
  const amount = channel === 'paypal' ? def.usd : def.amount;

  /* 10 分钟内同邮箱 + 同 SKU + 同渠道 + 同备注视为重放：返回原单，不重复建单。
     前端重复点击、网络重试都走这里，避免人工对账队列被同一笔订单刷满。 */
  const dup = await env.DB.prepare(
    'SELECT id FROM pay_orders WHERE email = ? AND sku = ? AND channel = ? AND note = ? '
    + 'AND status = ? AND created_at >= ? ORDER BY id DESC LIMIT 1'
  ).bind(email, sku, channel, note, 'pending', now - 10 * 60 * 1000).first();
  if (dup) return { ok: true, id: dup.id, sku, channel, currency, amount, duplicate: true };

  /* 订单接口免登录：按 IP 再兜一层，防止换邮箱绕开 5 单/日。 */
  const ip = clientIp(request);
  const ipCnt = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM pay_log WHERE ip = ? AND created_at >= ?'
  ).bind(ip, dayStart).first();
  if (((ipCnt && ipCnt.n) || 0) >= PAY_ORDER_IP_DAILY) {
    return { ok: false, error: '这个网络今天的下单次数太多了，明天再来或联系站长' };
  }
  await env.DB.prepare('INSERT INTO pay_log (ip, created_at) VALUES (?, ?)').bind(ip, now).run();
  await env.DB.prepare('DELETE FROM pay_log WHERE created_at < ?')
    .bind(now - 2 * 86400 * 1000).run();

  const tokenUser = await readToken(env, request.headers.get('Authorization'));
  const user = tokenUser
    ? await loadUser(env, tokenUser)
    : await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  const ins = await env.DB.prepare(
    'INSERT INTO pay_orders (user_id, email, sku, channel, currency, amount, note, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).bind(user ? user.id : null, email, sku, channel, currency, amount, note, 'pending', now, now).run();
  const id = ins.meta && ins.meta.last_row_id;
  if (user) {
    await env.DB.prepare(
      'INSERT INTO messages (user_id, title, body, created_at) VALUES (?, ?, ?, ?)'
    ).bind(user.id, '订单已收到',
      '收到你的「' + def.label + '」订单，金额 ' + (currency === 'USD' ? '$' + amount : '¥' + amount) +
      '。站长核对付款后会开通，通常 24 小时内；开通后这里会再收到一条消息。', now).run();
  }
  /* 同邮箱 + 同 SKU 10 分钟内只提醒一次：换备注重下单也不会刷站长通知。 */
  const recent = await env.DB.prepare(
    'SELECT id FROM pay_orders WHERE email = ? AND sku = ? AND id <> ? AND created_at >= ? LIMIT 1'
  ).bind(email, sku, id || 0, now - 10 * 60 * 1000).first();
  if (!recent) {
    try {
      await notifyOwnerNewOrder(env, {
        id, label: def.label, email, sku, channel, currency, amount, note
      });
    } catch (e) {
      console.error('owner notify error', e && (e.message || e));
    }
  }
  return { ok: true, id, sku, channel, currency, amount, email };
}

async function listPayOrders(env, status) {
  const st = ['pending', 'done', 'rejected'].indexOf(status) >= 0 ? status : 'pending';
  const rows = await env.DB.prepare(
    'SELECT * FROM pay_orders WHERE status = ? ORDER BY id DESC LIMIT 50'
  ).bind(st).all();
  return { ok: true, status: st, items: rows.results || [] };
}

async function completePayOrder(env, body) {
  const id = parseInt(body && body.id, 10);
  if (!id) return { ok: false, error: '缺少订单 id' };
  const row = await env.DB.prepare('SELECT * FROM pay_orders WHERE id = ?').bind(id).first();
  if (!row) return { ok: false, error: '没有这个订单' };
  if (row.status !== 'pending') return { ok: false, error: '这个订单已经处理过了' };
  const now = Date.now();
  const reject = body.status === 'rejected';

  if (reject) {
    await env.DB.prepare(
      'UPDATE pay_orders SET status = ?, updated_at = ? WHERE id = ?'
    ).bind('rejected', now, id).run();
    if (row.user_id) {
      await env.DB.prepare(
        'INSERT INTO messages (user_id, title, body, created_at) VALUES (?, ?, ?, ?)'
      ).bind(row.user_id, '订单没有通过',
        '你的「' + ((PAY_SKUS[row.sku] && PAY_SKUS[row.sku].label) || row.sku) +
        '」订单没有核对上。如果已经付款，请联系站长并提供付款记录。', now).run();
    }
    return { ok: true, status: 'rejected', id: id };
  }

  const user = row.user_id
    ? await loadUser(env, row.user_id)
    : await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(row.email).first();
  if (!user) return { ok: false, error: '这个邮箱还没登记，先让对方登记再开通' };

  const def = PAY_SKUS[row.sku];
  if (!def) return { ok: false, error: '订单商品不认识' };

  let until = 0;
  let mailTitle = '通票已开通';
  let mailBody = '';
  if (row.sku === 'pass') {
    const base = Math.max(now, user.access_until || 0);
    until = base + def.days * 86400000;
    /* 通票赠送一次精听转写，续费不叠加；额度跟账号走，不受 IP / 设备限制。 */
    const giftMin = Math.max(0, Number(env.INGEST_PASS_GIFT_MIN || 60));
    const giftSec = giftMin * 60;
    await env.DB.prepare(
      'UPDATE users SET access_until = ?, ingest_gift_sec = MAX(ingest_gift_sec, ?) WHERE id = ?'
    ).bind(until, giftSec, user.id).run();
    mailBody = '付款已核对，通票开通到 ' + dayLabel(until) + '。讲解每天一百次，翻译每天六百次，站里所有的书都算。' +
      (giftSec ? '另送 ' + giftMin + ' 分钟精听转写，已记到账号里。' : '');
  } else if (row.sku === 'ingest') {
    const base = Math.max(now, user.ingest_until || 0);
    until = base + def.days * 86400000;
    await env.DB.prepare('UPDATE users SET ingest_until = ? WHERE id = ?').bind(until, user.id).run();
    mailTitle = '精听包已开通';
    mailBody = '付款已核对，精听包开通到 ' + dayLabel(until) + '。10GB 空间、600 分钟转写，文件保留 365 天。';
  } else if (row.sku === 'voice') {
    const wallet = await loadWallet(env, user.id);
    const add = Math.max(0, Number(def.chars) || 0);
    const base = Math.max(now, Number(wallet && wallet.expires_at) || 0);
    until = Math.max(base, now + def.days * 86400000);
    await env.DB.prepare(
      'UPDATE tts_wallet SET chars_balance = chars_balance + ?, expires_at = ?, updated_at = ? WHERE user_id = ?'
    ).bind(add, until, now, user.id).run();
    mailTitle = 'AI 人声已到账';
    mailBody = '付款已核对，' + Math.round(add / 300) + ' 分钟 AI 朗读已记到账号，'
      + dayLabel(until) + ' 前有效。设置面板里选 AI 音色就能用，同一句重听不重复扣。';
  } else if (STORE_PLANS[row.sku]) {
    const g = await grantStorageOrder(env, user.id, row.sku, now);
    until = g ? g.expiresAt : 0;
    mailTitle = '存储空间已开通';
    mailBody = '付款已核对，' + STORE_PLANS[row.sku].label + ' 开通到 ' + dayLabel(until) +
      '：' + Math.round(g.quotaBytes / (1024 * 1024 * 1024)) + 'GB 空间、单文件 3GB、含 ' +
      STORE_PLANS[row.sku].asrMin + ' 分钟转写。到期后还有 30 天只读宽限。';
  } else if (ASR_PACKS[row.sku]) {
    const g = await grantAsrOrder(env, user.id, row.sku, now, id);
    until = g ? g.expiresAt : 0;
    mailTitle = '转写分钟已到账';
    mailBody = '付款已核对，' + ASR_PACKS[row.sku].label + ' 已记到账号，' +
      dayLabel(until) + ' 前有效。';
  } else {
    return { ok: false, error: '订单商品不认识' };
  }

  await env.DB.prepare(
    'UPDATE pay_orders SET status = ?, updated_at = ?, granted_at = ?, user_id = ? WHERE id = ?'
  ).bind('done', now, now, user.id, id).run();
  await env.DB.prepare(
    'INSERT INTO messages (user_id, title, body, created_at) VALUES (?, ?, ?, ?)'
  ).bind(user.id, mailTitle, mailBody, now).run();
  return { ok: true, status: 'done', id: id, userId: user.id, sku: row.sku, until: until };
}

/* 后台统计：订单、注册、付费档位、转写与朗读用量、免费额度成本。
   按 Asia/Shanghai 的日界聚合；只读，不写任何表。 */
function bjDay(ms) {
  return new Date((Number(ms) || Date.now()) + 8 * 3600000).toISOString().slice(0, 10);
}

async function adminStats(env, days) {
  const span = [7, 30, 90].indexOf(Number(days)) >= 0 ? Number(days) : 30;
  const now = Date.now();
  const since = now - span * 86400000;
  const daySince = bjDay(since);
  const db = env.DB;
  const all = (sql, ...args) => {
    const st = db.prepare(sql);
    return (args.length ? st.bind(...args) : st).all().then(r => r.results || []).catch(() => []);
  };
  const first = (sql, ...args) => {
    const st = db.prepare(sql);
    return (args.length ? st.bind(...args) : st).first().catch(() => null);
  };

  const [orderAgg, orderDaily, recent, userAgg, userDaily, ingestAgg, ingestDaily,
    stored, ttsAgg, ttsByModel, readAgg,
    aiAgg, aiDaily, aiByTier, aiTop, aiQuotaRows] = await Promise.all([
    all('SELECT status, channel, currency, sku, COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt ' +
      'FROM pay_orders WHERE created_at >= ? GROUP BY status, channel, currency, sku', since),
    all("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '+8 hours') AS d, status, " +
      'COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM pay_orders WHERE created_at >= ? GROUP BY d, status', since),
    all('SELECT id, email, sku, channel, currency, amount, status, created_at, granted_at ' +
      'FROM pay_orders ORDER BY id DESC LIMIT 20'),
    first('SELECT COUNT(*) AS n, ' +
      'COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END),0) AS newn, ' +
      'COALESCE(SUM(CASE WHEN access_until > ? THEN 1 ELSE 0 END),0) AS paid, ' +
      'COALESCE(SUM(CASE WHEN ingest_until > ? THEN 1 ELSE 0 END),0) AS ingpaid, ' +
      'COALESCE(SUM(CASE WHEN ingest_gift_sec > 0 THEN 1 ELSE 0 END),0) AS gift, ' +
      'COALESCE(SUM(CASE WHEN ingest_free_sec > 0 THEN 1 ELSE 0 END),0) AS freeusers, ' +
      'COALESCE(SUM(ingest_free_sec),0) AS freesec FROM users', since, now, now),
    all("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '+8 hours') AS d, " +
      'COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY d', since),
    first('SELECT COUNT(*) AS n, COALESCE(SUM(audio_seconds),0) AS secs, ' +
      'COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END),0) AS failed, ' +
      'COALESCE(SUM(cache_hit),0) AS hits, COALESCE(SUM(retry_count),0) AS retries, ' +
      'COALESCE(SUM(CASE WHEN retry_count >= 3 THEN 1 ELSE 0 END),0) AS retryMax ' +
      'FROM ingest_jobs WHERE created_at >= ?', 'failed', since),
    all("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '+8 hours') AS d, " +
      'COUNT(*) AS n, COALESCE(SUM(audio_seconds),0) AS secs FROM ingest_jobs WHERE created_at >= ? GROUP BY d', since),
    first('SELECT COUNT(*) AS n, COALESCE(SUM(bytes),0) AS bytes FROM ingest_jobs WHERE deleted_at IS NULL'),
    first('SELECT COALESCE(SUM(chars),0) AS chars, COUNT(DISTINCT user_id) AS users FROM tts_usage WHERE day >= ?', daySince),
    all('SELECT model, COALESCE(SUM(chars),0) AS chars FROM tts_model_usage WHERE day >= ? ' +
      'GROUP BY model ORDER BY chars DESC LIMIT 8', daySince),
    first('SELECT COALESCE(SUM(seconds),0) AS secs, COUNT(DISTINCT user_id) AS users FROM daily WHERE day >= ?', daySince),
    first('SELECT COALESCE(SUM(cost_micro),0) AS cost, COALESCE(SUM(n),0) AS calls, '
      + 'COALESCE(SUM(hits),0) AS hits, COUNT(DISTINCT user_id) AS users FROM ai_usage '
      + "WHERE day >= ? AND kind IN ('explain','translate','verify','chat','reading','practice_call','practice_asr','practice_tts')", daySince),
    all('SELECT day, COALESCE(SUM(n),0) AS calls, COALESCE(SUM(hits),0) AS hits, '
      + 'COALESCE(SUM(cost_micro),0) AS cost FROM ai_usage '
      + "WHERE day >= ? AND kind IN ('explain','translate','verify','chat','reading','practice_call','practice_asr','practice_tts') GROUP BY day ORDER BY day DESC", daySince),
    all('SELECT tier, kind, COALESCE(SUM(n),0) AS calls, COALESCE(SUM(cost_micro),0) AS cost '
      + "FROM ai_usage WHERE day >= ? AND kind IN ('explain','translate','verify','chat','reading','practice_call','practice_asr','practice_tts') GROUP BY tier, kind", daySince),
    all("SELECT user_id, COALESCE(SUM(cost_micro),0) AS cost, COALESCE(SUM(n),0) AS calls "
      + "FROM ai_usage WHERE day >= ? AND kind IN ('explain','translate','verify','chat','reading','practice_call','practice_asr','practice_tts') "
      + "AND user_id NOT LIKE 'ip:%' GROUP BY user_id ORDER BY cost DESC LIMIT 10", daySince),
    /* 今日每人的讲解 / 翻译次数，用来看免费额度打满率（额度按档位算，见 aiLimit） */
    all("SELECT user_id, kind, tier, n FROM ai_usage WHERE day = ? "
      + "AND kind IN ('explain','translate') AND user_id NOT LIKE 'ip:%'", bjDay(now))
  ]);

  const orders = { pending: 0, done: 0, rejected: 0, cny: 0, usd: 0, bySku: {}, byChannel: {} };
  for (const r of orderAgg) {
    const n = Number(r.n) || 0;
    if (orders[r.status] !== undefined) orders[r.status] += n;
    if (r.status !== 'done') continue;
    const amt = Number(r.amt) || 0;
    if (r.currency === 'USD') orders.usd += amt; else orders.cny += amt;
    const sku = orders.bySku[r.sku] || (orders.bySku[r.sku] = { n: 0, cny: 0, usd: 0 });
    sku.n += n;
    if (r.currency === 'USD') sku.usd += amt; else sku.cny += amt;
    const ch = orders.byChannel[r.channel] || (orders.byChannel[r.channel] = { n: 0, cny: 0, usd: 0 });
    ch.n += n;
    if (r.currency === 'USD') ch.usd += amt; else ch.cny += amt;
  }

  const daily = {};
  const dayRow = d => daily[d] || (daily[d] = {
    day: d, orders: 0, done: 0, cny: 0, usd: 0, signups: 0, jobs: 0, asrSeconds: 0
  });
  for (const r of orderDaily) {
    const o = dayRow(r.d);
    o.orders += Number(r.n) || 0;
    if (r.status === 'done') {
      o.done += Number(r.n) || 0;
      if (r.currency === 'USD') o.usd += Number(r.amt) || 0; else o.cny += Number(r.amt) || 0;
    }
  }
  for (const r of userDaily) dayRow(r.d).signups += Number(r.n) || 0;
  for (const r of ingestDaily) {
    const o = dayRow(r.d);
    o.jobs += Number(r.n) || 0;
    o.asrSeconds += Number(r.secs) || 0;
  }

  const rate = Number(env.INGEST_ASR_CNY_PER_HOUR || 0.792);
  const cny = sec => Math.round((Number(sec) || 0) * rate / 3600 * 100) / 100;
  const freeSec = Number(userAgg && userAgg.freesec) || 0;
  const rangeSec = Number(ingestAgg && ingestAgg.secs) || 0;
  const freeMin = Number(env.INGEST_FREE_ASR_MIN || 60);
  const paidMin = Number(env.INGEST_PAID_ASR_MIN || 600);
  const giftMin = Number(env.INGEST_PASS_GIFT_MIN || 60);

  const aiCostMicroSum = Number(aiAgg && aiAgg.cost) || 0;
  const aiCalls = Number(aiAgg && aiAgg.calls) || 0;
  const aiHits = Number(aiAgg && aiAgg.hits) || 0;
  const aiCap = aiDailyCapCny(env);
  const todayKey = dayInShanghai(now);
  const todayAi = (aiDaily || []).find(r => r.day === todayKey) || null;
  const aiTodayCost = Number(todayAi && todayAi.cost) || 0;

  /* 2026-12-08 口径：trial 与 registered 的 AI 额度相同，合并成一档；通票单列 */
  const tierMap = new Map();
  (aiByTier || []).forEach(r => {
    const tier = r.tier === 'trial' ? 'registered' : (r.tier || '未标记');
    const key = tier + '|' + r.kind;
    const cur = tierMap.get(key) || { tier: tier, kind: r.kind, calls: 0, micro: 0 };
    cur.calls += Number(r.calls) || 0;
    cur.micro += Number(r.cost) || 0;
    tierMap.set(key, cur);
  });
  const byTierMerged = Array.from(tierMap.values())
    .map(r => ({ tier: r.tier, kind: r.kind, calls: r.calls, costCny: Math.round(r.micro / 1e4) / 100 }))
    .sort((a, b) => b.calls - a.calls);

  /* 今日免费额度打满率：多少人在讲解 / 翻译上把当天次数用完 */
  const quota = {
    explainUsers: 0, explainFull: 0, translateUsers: 0, translateFull: 0,
    explainLimit: aiLimit(env, 'explain', 'registered'),
    translateLimit: aiLimit(env, 'translate', 'registered')
  };
  (aiQuotaRows || []).forEach(r => {
    const kind = r.kind === 'translate' ? 'translate' : 'explain';
    const n = Number(r.n) || 0;
    const lim = aiLimit(env, kind, r.tier);
    if (kind === 'explain') {
      quota.explainUsers++;
      if (n >= lim) quota.explainFull++;
    } else {
      quota.translateUsers++;
      if (n >= lim) quota.translateFull++;
    }
  });

  const storagePlanRows = await all(
    'SELECT tier, COUNT(*) AS n FROM storage_plans WHERE expires_at > ? GROUP BY tier', now);
  const walletAgg = await first(
    'SELECT COUNT(*) AS n, COALESCE(SUM(remaining_sec),0) AS sec FROM asr_wallet WHERE expires_at > ?', now);
  /* W78 成本告警：队列 / 并发 / 排队时长 / 今日转写成本（阈值见 成本警告表格_20261219） */
  const todaySec = ((ingestDaily || []).find(r => r.d === dayInShanghai(now)) || {}).secs || 0;
  const ingestCost = await ingestCostSummary(env, ingestAgg, todaySec, cny);
  const chatAgg = await first(
    'SELECT COUNT(*) AS n, '
    + "COALESCE(SUM(CASE WHEN error_code <> '' THEN 1 ELSE 0 END),0) AS errors, "
    + 'COALESCE(SUM(truncated),0) AS truncated, COALESCE(SUM(fell_back),0) AS fellback, '
    + "COALESCE(SUM(CASE WHEN feedback = 'down' THEN 1 ELSE 0 END),0) AS down, "
    + "COALESCE(SUM(CASE WHEN feedback = 'up' THEN 1 ELSE 0 END),0) AS up, "
    + 'COALESCE(AVG(latency_ms),0) AS latency, COALESCE(SUM(pt),0) AS pt, COALESCE(SUM(ct),0) AS ct, '
    + 'COALESCE(SUM(cost_micro),0) AS cost, '
    + "COALESCE(SUM(CASE WHEN tools_used <> '' AND tools_used <> '[]' THEN 1 ELSE 0 END),0) AS tools "
    + 'FROM chat_requests WHERE created_at >= ?', since);
  const chatRecent = await all(
    'SELECT request_id, user_id, created_at, latency_ms, stage, scope, model, fallback_model, pt, ct, truncated, fell_back, '
    + 'history_dropped, history_clipped, question, reply, error_code, error_message, feedback, tools_used '
    + 'FROM chat_requests WHERE created_at >= ? ORDER BY created_at DESC LIMIT 30', since);

  return {
    ok: true,
    days: span,
    since: since,
    now: now,
    pricing: {
      storagePlans: storagePlanRows,
      walletUsers: Number(walletAgg && walletAgg.n) || 0,
      walletSeconds: Number(walletAgg && walletAgg.sec) || 0
    },
    orders: {
      pending: orders.pending,
      done: orders.done,
      rejected: orders.rejected,
      cny: orders.cny,
      usd: orders.usd,
      bySku: orders.bySku,
      byChannel: orders.byChannel,
      recent: recent
    },
    users: {
      total: Number(userAgg && userAgg.n) || 0,
      newUsers: Number(userAgg && userAgg.newn) || 0,
      paidActive: Number(userAgg && userAgg.paid) || 0,
      ingestPaid: Number(userAgg && userAgg.ingpaid) || 0,
      giftUsers: Number(userAgg && userAgg.gift) || 0,
      freeUsers: Number(userAgg && userAgg.freeusers) || 0,
      freeSeconds: freeSec
    },
    ingest: {
      jobs: Number(ingestAgg && ingestAgg.n) || 0,
      seconds: rangeSec,
      failed: Number(ingestAgg && ingestAgg.failed) || 0,
      cacheHits: Number(ingestAgg && ingestAgg.hits) || 0,
      retries: Number(ingestAgg && ingestAgg.retries) || 0,
      storedBytes: Number(stored && stored.bytes) || 0,
      storedFiles: Number(stored && stored.n) || 0,
      cost: ingestCost
    },
    tts: {
      chars: Number(ttsAgg && ttsAgg.chars) || 0,
      users: Number(ttsAgg && ttsAgg.users) || 0,
      byModel: ttsByModel
    },
    ai: {
      calls: aiCalls,
      hits: aiHits,
      users: Number(aiAgg && aiAgg.users) || 0,
      costCny: Math.round(aiCostMicroSum / 1e4) / 100,
      hitRate: (aiCalls + aiHits) > 0 ? aiHits / (aiCalls + aiHits) : 0,
      todayCostCny: Math.round(aiTodayCost / 1e4) / 100,
      daily: (aiDaily || []).map(r => ({
        day: r.day,
        calls: Number(r.calls) || 0,
        hits: Number(r.hits) || 0,
        costCny: Math.round((Number(r.cost) || 0) / 1e4) / 100
      })),
      byTier: byTierMerged,
      top: (aiTop || []).map(r => ({
        user: r.user_id,
        calls: Number(r.calls) || 0,
        costCny: Math.round((Number(r.cost) || 0) / 1e4) / 100
      })),
      quota: quota,
      breaker: {
        cny: aiCap,
        todayCny: Math.round(aiTodayCost / 1e4) / 100,
        usedPct: aiCap > 0 ? Math.round(aiTodayCost / (aiCap * 1e6) * 1000) / 10 : 0,
        recommended: aiRecommendedCapCny(Number(userAgg && userAgg.n) || 0)
      },
      ip: {
        limit: parseInt(env.AI_IP_DAILY, 10) || AI_IP_DAILY,
        enforce: aiIpOn(env)
      }
    },
    reading: {
      seconds: Number(readAgg && readAgg.secs) || 0,
      users: Number(readAgg && readAgg.users) || 0
    },
    chat: {
      requests: Number(chatAgg && chatAgg.n) || 0,
      errors: Number(chatAgg && chatAgg.errors) || 0,
      truncated: Number(chatAgg && chatAgg.truncated) || 0,
      fellBack: Number(chatAgg && chatAgg.fellback) || 0,
      down: Number(chatAgg && chatAgg.down) || 0,
      up: Number(chatAgg && chatAgg.up) || 0,
      withTools: Number(chatAgg && chatAgg.tools) || 0,
      avgLatencyMs: Math.round(Number(chatAgg && chatAgg.latency) || 0),
      pt: Number(chatAgg && chatAgg.pt) || 0,
      ct: Number(chatAgg && chatAgg.ct) || 0,
      costCny: Math.round((Number(chatAgg && chatAgg.cost) || 0) / 1e4) / 100,
      recent: chatRecent || []
    },
    daily: Object.keys(daily).sort().reverse().map(k => daily[k]),
    cost: {
      ratePerHour: rate,
      asrRangeCny: cny(rangeSec),
      freeLifetimeCny: cny(freeSec),
      freeFullCny: cny(freeMin * 60)
    },
    limits: { freeMin: freeMin, paidMin: paidMin, giftMin: giftMin }
  };
}

// 供本地测试 / 管理端热更新后清缓存（W25）
export {
  modelFor, resetModelCache, ttsVoices, providerVoiceFor, resetVoiceCache,
  listModels, setModel, testModel, promoteModel, rollbackModel,
  createPayOrder, cuesFromTranscript, chatModelTargets, aiChatMsgs, aiChatStream
};
