'use strict';

/* P4 标准音 TTS 持久层：键格式 / last_access 节流 / 90 天清理排除收藏引用（pin） 自测 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ttsObjectKey, sha1Hex, touchTtsAsset, ttsAssetPut, cleanupTtsAssets, TTS_TTL_MS, TTS_TOUCH_MS } from './src/tts_store.js';

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tts_asset (key TEXT PRIMARY KEY, bytes INTEGER NOT NULL DEFAULT 0, voice TEXT NOT NULL DEFAULT '',
    speed TEXT NOT NULL DEFAULT '1', text_hash TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_access_at INTEGER NOT NULL);
    CREATE TABLE user_cards (user_id TEXT NOT NULL, id TEXT NOT NULL, audio_key TEXT NOT NULL DEFAULT '',
      deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id));`);
  const deleted = [];
  const r2 = { async delete(k) { deleted.push(k); } };
  return {
    raw: db, deleted: deleted, SONG_R2: r2,
    DB: {
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            return {
              first: async () => { const r = st.get(...args); return r ? Object.assign({}, r) : null; },
              all: async () => ({ results: st.all(...args).map((r) => Object.assign({}, r)) }),
              run: async () => { const r = st.run(...args); return { success: true, meta: { changes: Number(r.changes || 0) } }; }
            };
          }
        };
      }
    }
  };
}

test('TTS 键：tts/{voice}/1/{sha1}.mp3；音色 / 语言 / SSML 不同则键不同，同输入稳定', async () => {
  const a = await ttsObjectKey({ voice: 'nagi', lang: 'ja', hashText: '今日はいい天気ですね。' });
  assert.match(a, /^tts\/nagi\/1\/[0-9a-f]{40}\.mp3$/);
  const pre = await ttsObjectKey({ voice: 'nagi', lang: 'ja', hashText: '今日はいい天気ですね。', preset: true });
  assert.match(pre, /^tts\/preset\/nagi\/1\/[0-9a-f]{40}\.mp3$/);
  assert.notEqual(pre, a);
  assert.equal(a, await ttsObjectKey({ voice: 'nagi', lang: 'ja', hashText: '今日はいい天気ですね。' }));
  assert.notEqual(a, await ttsObjectKey({ voice: 'nagi', lang: 'zh', hashText: '今日はいい天気ですね。' }));
  assert.notEqual(a, await ttsObjectKey({ voice: 'huan', lang: 'ja', hashText: '今日はいい天気ですね。' }));
  assert.notEqual(a, await ttsObjectKey({ voice: 'nagi', lang: 'ja', hashText: '今日はいい天気ですね、。<break time="200ms"/>' }));
  assert.equal((await sha1Hex('a')).length, 40);
});

test('touchTtsAsset：一天内只写一次（节流），超过一天才更新', async () => {
  const env = makeEnv();
  const now = 1_800_000_000_000;
  await ttsAssetPut(env, { key: 'tts/nagi/1/a.mp3', bytes: 100, voice: 'nagi', speed: '1', text_hash: 'h', created_at: now, last_access_at: now });
  await touchTtsAsset(env, 'tts/nagi/1/a.mp3', now + 3600 * 1000);
  assert.equal(env.raw.prepare('SELECT last_access_at FROM tts_asset WHERE key = ?').get('tts/nagi/1/a.mp3').last_access_at, now);
  await touchTtsAsset(env, 'tts/nagi/1/a.mp3', now + TTS_TOUCH_MS + 1000);
  assert.equal(env.raw.prepare('SELECT last_access_at FROM tts_asset WHERE key = ?').get('tts/nagi/1/a.mp3').last_access_at, now + TTS_TOUCH_MS + 1000);
});

test('cleanupTtsAssets：90 天未访问才清；被活卡 audio_key 引用的跳过（pin）；墓碑卡不再保护', async () => {
  const env = makeEnv();
  const now = 1_800_000_000_000;
  const old = now - TTS_TTL_MS - 1000;
  await ttsAssetPut(env, { key: 'tts/nagi/1/old-pinned.mp3', bytes: 1, voice: 'nagi', text_hash: 'a', created_at: old, last_access_at: old });
  await ttsAssetPut(env, { key: 'tts/nagi/1/old-free.mp3', bytes: 1, voice: 'nagi', text_hash: 'b', created_at: old, last_access_at: old });
  await ttsAssetPut(env, { key: 'tts/nagi/1/fresh.mp3', bytes: 1, voice: 'nagi', text_hash: 'c', created_at: now, last_access_at: now });
  await ttsAssetPut(env, { key: 'tts/nagi/1/old-gone.mp3', bytes: 1, voice: 'nagi', text_hash: 'd', created_at: old, last_access_at: old });
  env.raw.prepare('INSERT INTO user_cards (user_id, id, audio_key, deleted) VALUES (?, ?, ?, 0)').run('u1', 'c1', 'tts/nagi/1/old-pinned.mp3');
  env.raw.prepare('INSERT INTO user_cards (user_id, id, audio_key, deleted) VALUES (?, ?, ?, 1)').run('u1', 'c2', 'tts/nagi/1/old-gone.mp3');

  const out = await cleanupTtsAssets(env, now, 200);
  assert.equal(out.scanned, 2);
  assert.equal(out.removed, 2);
  assert.deepEqual(env.deleted.sort(), ['tts/nagi/1/old-free.mp3', 'tts/nagi/1/old-gone.mp3'].sort());
  const keys = env.raw.prepare('SELECT key FROM tts_asset ORDER BY key').all().map((r) => r.key);
  assert.deepEqual(keys, ['tts/nagi/1/fresh.mp3', 'tts/nagi/1/old-pinned.mp3']);
});

test('cleanupTtsAssets：删对象失败时保留行（下一轮再试）；没有 R2 跳过', async () => {
  const env = makeEnv();
  const now = 1_800_000_000_000;
  const old = now - TTS_TTL_MS - 1000;
  await ttsAssetPut(env, { key: 'tts/nagi/1/x.mp3', bytes: 1, voice: 'nagi', text_hash: 'x', created_at: old, last_access_at: old });
  env.SONG_R2.delete = async () => { throw new Error('r2 down'); };
  const out = await cleanupTtsAssets(env, now, 10);
  assert.equal(out.removed, 0);
  assert.equal(env.raw.prepare('SELECT COUNT(*) AS n FROM tts_asset').get().n, 1);
  assert.deepEqual(await cleanupTtsAssets({ DB: env.DB }, now, 10), { removed: 0, scanned: 0 });
});
