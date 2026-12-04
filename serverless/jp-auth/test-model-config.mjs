// W25 模型角色读取顺序与 60 秒缓存的本地测试。
// 运行：node --test test-model-config.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 仓库没有 package.json type=module；index.js 无相对 import，读到 data URL 里执行即可
const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const { modelFor, resetModelCache } = mod;

function envWith(row, envModel, opts = {}) {
  return {
    TTS_MODEL: envModel,
    DB: {
      prepare() {
        return {
          bind(key) {
            return {
              async first() {
                if (opts.throw) throw new Error('no table');
                if (typeof row === 'function') return row(key);
                return row;
              }
            };
          }
        };
      }
    }
  };
}

test('D1 active 行优先于环境变量', async () => {
  resetModelCache();
  const env = envWith({ model: 'db-model', fallback: 'db-fb' }, 'env-model');
  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  assert.equal(cfg.model, 'db-model');
  assert.equal(cfg.fallback, 'db-fb');
});

test('没有 D1 行时回退环境变量', async () => {
  resetModelCache();
  const env = envWith(null, 'env-model');
  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  assert.equal(cfg.model, 'env-model');
});

test('模型表不存在时不影响启动', async () => {
  resetModelCache();
  const env = envWith(null, 'env-model', { throw: true });
  const cfg = await modelFor(env, 'tts.default', env.TTS_MODEL);
  assert.equal(cfg.model, 'env-model');
});

test('60 秒内命中缓存，不再查 D1', async () => {
  resetModelCache();
  let calls = 0;
  const env = envWith(() => { calls++; return { model: 'db-model', fallback: '' }; }, 'env');
  await modelFor(env, 'tts.default', env.TTS_MODEL);
  await modelFor(env, 'tts.default', env.TTS_MODEL);
  assert.equal(calls, 1);
});

test('resetModelCache 后重新读 D1', async () => {
  resetModelCache();
  let model = 'a';
  const env = envWith(() => ({ model, fallback: '' }), 'env');
  assert.equal((await modelFor(env, 'tts.default', env.TTS_MODEL)).model, 'a');
  model = 'b';
  assert.equal((await modelFor(env, 'tts.default', env.TTS_MODEL)).model, 'a');
  resetModelCache();
  assert.equal((await modelFor(env, 'tts.default', env.TTS_MODEL)).model, 'b');
});
