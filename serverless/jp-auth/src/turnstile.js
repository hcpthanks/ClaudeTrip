'use strict';

/* W83：Cloudflare Turnstile 服务端校验（/chat 防刷）。
 * TURNSTILE_SECRET 为空时跳过：本地开发 / 尚未开通。
 * 失败关闭：校验服务不可达时不放行，也不扣用户额度。 */

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TOKEN_MAX = 4096;

export async function verifyTurnstile(env, token, remoteip, fetchFn) {
  const secret = (env && env.TURNSTILE_SECRET) || '';
  if (!secret) return { ok: true, skipped: true };
  const t = String(token || '').trim();
  if (!t || t.length > TURNSTILE_TOKEN_MAX) {
    return { ok: false, error: '人机校验缺少凭证，请刷新页面后再试' };
  }
  const form = new URLSearchParams({ secret, response: t });
  if (remoteip) form.set('remoteip', String(remoteip));
  const doFetch = fetchFn || fetch;
  let res;
  try {
    res = await doFetch(TURNSTILE_VERIFY_URL, { method: 'POST', body: form });
  } catch (e) {
    return { ok: false, status: 503, error: '人机校验服务暂时不可用，请稍后再试' };
  }
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (res.ok && data && data.success === true) return { ok: true };
  const codes = data && Array.isArray(data['error-codes']) ? data['error-codes'] : [];
  return { ok: false, error: '人机校验未通过，请刷新页面后再试', codes };
}
