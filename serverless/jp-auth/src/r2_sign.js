'use strict';

/* R2 S3 SigV4 预签名（从 index.js 拆出，W78 文件长度控制）。 */


export function hexOf(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

export async function hmacBin(keyBytes, msg) {
  const k = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  return crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hexOf(buf);
}

export function rfc3986(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

export async function r2Presign(env, method, key, expires) {
  const ak = env.R2_ACCESS_KEY_ID;
  const sk = env.R2_SECRET_ACCESS_KEY;
  const account = env.R2_ACCOUNT_ID;
  if (!ak || !sk || !account) return null;
  const host = account + '.r2.cloudflarestorage.com';
  const bucket = env.R2_BUCKET || 'jp-songs';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = stamp.slice(0, 8);
  const scope = date + '/auto/s3/aws4_request';
  const path = '/' + bucket + '/' + key.split('/').map(rfc3986).join('/');
  const query = [
    'X-Amz-Algorithm=AWS4-HMAC-SHA256',
    'X-Amz-Credential=' + rfc3986(ak + '/' + scope),
    'X-Amz-Date=' + stamp,
    'X-Amz-Expires=' + expires,
    'X-Amz-SignedHeaders=host'
  ].join('&');
  const canonical = [method, path, query, 'host:' + host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['AWS4-HMAC-SHA256', stamp, scope, await sha256Hex(canonical)].join('\n');
  let k = await hmacBin(new TextEncoder().encode('AWS4' + sk), date);
  k = await hmacBin(k, 'auto');
  k = await hmacBin(k, 's3');
  k = await hmacBin(k, 'aws4_request');
  const sig = hexOf(await hmacBin(k, sts));
  return 'https://' + host + path + '?' + query + '&X-Amz-Signature=' + sig;
}
