// W26 音色注册表：接口输出与「模型不支持该音色」的本地测试。
// 运行：node --test test-voice-registry.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const { ttsVoices, providerVoiceFor, resetVoiceCache, resetModelCache } = mod;

function envWith({ model = 'm1', fallback = '', voices = null, throwVoices = false } = {}) {
  return {
    TTS_MODEL: 'env-model',
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                if (sql.includes('model_config')) return { model, fallback };
                return null;
              },
              async all() {
                if (sql.includes('voice_config')) {
                  if (throwVoices) throw new Error('no table');
                  return { results: voices || [] };
                }
                return { results: [] };
              }
            };
          }
        };
      }
    }
  };
}

const ROWS = [
  { id: 'huan', label_zh: '龙安欢 · 女声', label_ja: '龍安歓・女性', lang: 'ja,zh', tier: 'standard', sort: 10, provider_voice: 'longanhuan_v3.1', sample_url: null },
  { id: 'nagi', label_zh: '凪 · 男声', label_ja: '凪・男性', lang: 'ja', tier: 'standard', sort: 50, provider_voice: 'qwen-audio-3.1-tts-flash-nagi_ja', sample_url: null }
];

test('按语言过滤，样本地址带模型版本哈希', async () => {
  resetVoiceCache(); resetModelCache();
  const env = envWith({ model: 'm1', voices: ROWS });
  const ja = await ttsVoices(env, new URL('https://x/tts/voices?lang=ja'), {});
  assert.equal(ja.model, undefined, '公开接口不返回上游模型名');
  assert.deepEqual(ja.voices.map(v => v.id), ['huan', 'nagi']);
  assert.match(ja.voices[0].samples.ja, /^tts-samples\/ja-huan\.mp3\?v=[0-9a-f]{8}$/);
  assert.match(ja.voices[0].samples.zh, /^tts-samples\/zh-huan\.mp3\?v=[0-9a-f]{8}$/);
  assert.equal(ja.voices[1].samples.zh, undefined);
  const zh = await ttsVoices(env, new URL('https://x/tts/voices?lang=zh'), {});
  assert.deepEqual(zh.voices.map(v => v.id), ['huan']);
});

test('表里没有该模型映射时 supported=false', async () => {
  resetVoiceCache(); resetModelCache();
  const env = envWith({ model: 'm1', voices: [Object.assign({}, ROWS[0], { provider_voice: null })] });
  const out = await ttsVoices(env, new URL('https://x/tts/voices'), {});
  assert.equal(out.voices[0].supported, false);
  assert.equal(await providerVoiceFor(env, 'm1', 'huan'), '');
});

test('音色支持的语言不含请求语言时视为不支持', async () => {
  resetVoiceCache(); resetModelCache();
  const env = envWith({ model: 'm1', voices: ROWS });
  assert.equal(await providerVoiceFor(env, 'm1', 'nagi', 'ja'), 'qwen-audio-3.1-tts-flash-nagi_ja');
  assert.equal(await providerVoiceFor(env, 'm1', 'nagi', 'zh'), '');
  assert.equal(await providerVoiceFor(env, 'm1', 'huan', 'zh'), 'longanhuan_v3.1');
});

test('注册表不存在时退回代码内音色表', async () => {
  resetVoiceCache(); resetModelCache();
  const env = envWith({ model: 'm1', throwVoices: true });
  const out = await ttsVoices(env, new URL('https://x/tts/voices?lang=ja'), {});
  assert.deepEqual(out.voices.map(v => v.id), ['huan', 'lingxin', 'fengyue', 'nanchuan', 'nagi']);
  assert.equal(out.voices[0].labelJa, '龍安歓・女性');
  assert.equal(await providerVoiceFor(env, 'm1', 'nagi'), 'qwen-audio-3.1-tts-flash-nagi_ja');
  assert.equal(await providerVoiceFor(env, 'm1', 'no-such'), '');
});
