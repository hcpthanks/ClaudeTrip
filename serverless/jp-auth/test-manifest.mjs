'use strict';

/* manifest 自测：node test-manifest.mjs（内存假 R2 / D1，不联网） */

import assert from 'node:assert/strict';
import { buildJobManifest, manifestObjectKey, writeJobManifest } from './src/manifest.js';

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed += 1;
    console.log('ok ' + name);
  });
}

function makeEnv() {
  const objects = new Map();
  let pointer = { manifest_key: '', manifest_hash: '', manifest_version: 0 };
  const r2 = {
    objects,
    async head(key) { return objects.has(key) ? { key } : null; },
    async get(key) {
      const v = objects.get(key);
      return v === undefined ? null : { text: async () => v };
    },
    async put(key, value) { objects.set(key, value); }
  };
  const db = {
    prepare(sql) {
      const st = { sql, args: [] };
      return {
        bind(...args) { st.args = args; return this; },
        async first() {
          if (sql.includes('SELECT manifest_key')) return Object.assign({}, pointer);
          throw new Error('unexpected first: ' + sql);
        },
        async run() {
          if (sql.includes('UPDATE ingest_jobs SET manifest_key')) {
            pointer = { manifest_key: st.args[0], manifest_hash: st.args[1], manifest_version: st.args[2] };
            return { meta: { changes: 1 } };
          }
          throw new Error('unexpected run: ' + sql);
        }
      };
    }
  };
  return { env: { DB: db, SONG_R2: r2 }, objects, pointer: () => pointer };
}

const job = { id: 'job-1', object_key: 'ingest/u/a.mp4', bytes: 1234, name: 'a.mp4', created_at: 1700000000000, model: 'fun-asr' };
const cues = [
  { idx: 0, start_ms: 0, end_ms: 1200, text: 'こんにちは。' },
  { idx: 1, start_ms: 1200, end_ms: 2600, text: '元気ですか。' }
];

await test('同一任务重复写入幂等，不新增版本', async () => {
  const { env, objects, pointer } = makeEnv();
  const a = await writeJobManifest(env, job, cues, { lang: 'ja', model: 'fun-asr' });
  const b = await writeJobManifest(env, job, cues, { lang: 'ja', model: 'fun-asr' });
  assert.equal(a.ok, true);
  assert.equal(a.version, 1);
  assert.equal(b.idempotent, true);
  assert.equal(b.key, a.key);
  assert.equal(objects.size, 1);
  assert.equal(pointer().manifest_version, 1);
});

await test('内容变化时版本递增，旧对象保留可回滚', async () => {
  const { env, objects, pointer } = makeEnv();
  const a = await writeJobManifest(env, job, cues, { lang: 'ja', model: 'fun-asr' });
  const changed = cues.map((c, i) => i === 0 ? { ...c, text: 'こんばんは。' } : c);
  const b = await writeJobManifest(env, job, changed, { lang: 'ja', model: 'fun-asr' });
  assert.equal(b.ok, true);
  assert.equal(b.version, 2);
  assert.notEqual(b.key, a.key);
  assert.equal(objects.size, 2);
  assert.ok(objects.has(a.key));
  assert.equal(pointer().manifest_key, b.key);
  assert.equal(JSON.parse(objects.get(b.key)).version, 2);
});

await test('manifest 含 cues_hash / source_hash / 版本字段，键不泄漏路径分隔', async () => {
  const built = await buildJobManifest(job, cues, { lang: 'ja', model: 'fun-asr' });
  assert.equal(built.core.gate_version, 1);
  assert.equal(built.core.job_id, 'job-1');
  assert.equal(built.core.cue_count, 2);
  assert.equal(built.core.cues_hash.length, 64);
  assert.equal(built.core.source_hash.length, 64);
  assert.equal(built.core.translation_hash, '');
  const key = manifestObjectKey('../bad/id', 3, built.hash);
  assert.ok(key.startsWith('manifests/'));
  assert.ok(!key.includes('..'));
});

await test('R2 已有对象校验和不一致时拒绝更新指针', async () => {
  const { env, objects, pointer } = makeEnv();
  const built = await buildJobManifest(job, cues, { lang: 'ja', model: 'fun-asr' });
  const key = manifestObjectKey(job.id, 1, built.hash);
  objects.set(key, JSON.stringify({ version: 1, job_id: 'tampered' }));
  const res = await writeJobManifest(env, job, cues, { lang: 'ja', model: 'fun-asr' });
  assert.equal(res.ok, false);
  assert.ok(res.error.includes('校验和'));
  assert.equal(pointer().manifest_key, '');
});

await test('缺 R2 或 DB 时安全跳过，不抛错', async () => {
  assert.equal((await writeJobManifest({}, job, cues)).ok, false);
  assert.equal((await writeJobManifest({ DB: {}, SONG_R2: null }, job, cues)).skipped, 'storage');
});

console.log('\n' + passed + ' passed');
