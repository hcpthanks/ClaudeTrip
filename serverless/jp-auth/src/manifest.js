'use strict';

/* Track Q manifest：R2 存完整 JSON，D1 ingest_jobs 存指针与版本。
   同一任务相同内容重复写入是幂等的；内容变化时版本号递增，旧对象不覆盖。 */

import { manifestCuesHash, normalizeCueText, sha256Hex, stableStringify } from './stable_hash.js';

function safeJobId(id) {
  return String(id || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'unknown';
}

function normalizedCues(cues) {
  return (Array.isArray(cues) ? cues : []).map(function (c, pos) {
    const idx = Number(c && c.idx);
    const start = Number(c && c.start_ms);
    const end = Number(c && c.end_ms);
    const tr = normalizeCueText(c && c.tr);
    const row = {
      idx: Number.isInteger(idx) ? idx : pos,
      start_ms: Number.isFinite(start) ? Math.max(0, Math.round(start)) : 0,
      end_ms: Number.isFinite(end) ? Math.max(0, Math.round(end)) : 0,
      text: normalizeCueText(c && c.text)
    };
    if (tr) row.tr = tr;
    return row;
  });
}

export function manifestObjectKey(jobId, version, hash) {
  return 'manifests/' + safeJobId(jobId) + '/v' + version + '-' + String(hash || '').slice(0, 16) + '.json';
}

export async function buildJobManifest(job, cues, opts) {
  const j = job || {};
  const o = opts || {};
  const norm = normalizedCues(cues);
  const sourceMeta = { object_key: j.object_key || '', bytes: Number(j.bytes) || 0, name: j.name || '' };
  const trans = norm.filter(function (c) { return c.tr; }).map(function (c) { return { idx: c.idx, tr: c.tr }; });
  const core = {
    gate_version: 1,
    job_id: j.id || '',
    source_hash: await sha256Hex(stableStringify(sourceMeta)),
    cues_hash: await manifestCuesHash(norm),
    translation_hash: trans.length ? await sha256Hex(stableStringify(trans)) : '',
    lang: String(o.lang || j.lang || ''),
    license: String(j.license || ''),
    model_snapshot: String(o.model || j.model || ''),
    vad_threshold: null,
    hotwords: [],
    cue_count: norm.length,
    created_at: Number(j.created_at) || 0
  };
  const hash = await sha256Hex(stableStringify(core));
  return { core: core, hash: hash, cues: norm };
}

async function readPointer(env, jobId) {
  try {
    const row = await env.DB.prepare(
      'SELECT manifest_key, manifest_hash, manifest_version FROM ingest_jobs WHERE id = ?'
    ).bind(jobId).first();
    return { ok: true, row: row || null };
  } catch (e) {
    return { ok: false, error: 'manifest 列还没有建（先跑 migrate-w77.sql）' };
  }
}

async function objectMatches(env, key, hash) {
  const obj = await env.SONG_R2.get(key);
  if (!obj) return { ok: true, exists: false };
  let raw = '';
  try {
    raw = typeof obj.text === 'function' ? await obj.text() : String(obj);
    const parsed = JSON.parse(raw);
    delete parsed.version;
    return { ok: (await sha256Hex(stableStringify(parsed))) === hash, exists: true };
  } catch (e) {
    return { ok: false, exists: true };
  }
}

export async function writeJobManifest(env, job, cues, opts) {
  if (!env || !env.DB || !env.SONG_R2 || !job || !job.id) return { ok: false, skipped: 'storage' };
  const built = await buildJobManifest(job, cues, opts);
  const ptr = await readPointer(env, job.id);
  if (!ptr.ok) return { ok: false, error: ptr.error };
  const cur = ptr.row || {};
  if (cur.manifest_hash === built.hash && cur.manifest_key) {
    return { ok: true, idempotent: true, key: cur.manifest_key, hash: built.hash, version: Number(cur.manifest_version) || 1 };
  }
  const version = (Number(cur.manifest_version) || 0) + 1;
  const key = manifestObjectKey(job.id, version, built.hash);
  const payload = Object.assign({ version: version }, built.core);
  try {
    const match = await objectMatches(env, key, built.hash);
    if (!match.ok) return { ok: false, error: 'R2 已有对象校验和不一致：' + key };
    if (!match.exists) {
      await env.SONG_R2.put(key, JSON.stringify(payload, null, 2), { httpMetadata: { contentType: 'application/json' } });
    }
  } catch (e) {
    return { ok: false, error: 'R2 写入失败：' + String((e && e.message) || e).slice(0, 120) };
  }
  try {
    await env.DB.prepare(
      'UPDATE ingest_jobs SET manifest_key = ?, manifest_hash = ?, manifest_version = ? WHERE id = ?'
    ).bind(key, built.hash, version, job.id).run();
  } catch (e) {
    return { ok: false, error: 'D1 指针更新失败' };
  }
  return { ok: true, idempotent: false, key: key, hash: built.hash, version: version };
}
