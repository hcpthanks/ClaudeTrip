'use strict';

/* W88：Worker 侧 src/typing_engine.js 必须与生成器 build/typing_engine.js 逐字一致。
 * 改引擎先改生成器，再拷贝：cp build/typing_engine.js serverless/jp-auth/src/typing_engine.js
 * 运行：node --test test-typing-engine-sync.mjs */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_COPY = path.join(HERE, 'src', 'typing_engine.js');
const WORKER_KANA = path.join(HERE, 'src', 'typing_kana.js');
const WORKER_UNITS = path.join(HERE, 'src', 'typing_units.js');
const GEN_BUILD = path.resolve(HERE, '../../../..', '日语 JP', 'build');
const GENERATOR_COPY = path.join(GEN_BUILD, 'typing_engine.js');
const GENERATOR_KANA = path.join(GEN_BUILD, 'typing_kana.js');
const GENERATOR_UNITS = path.join(GEN_BUILD, 'typing_units.js');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('Worker 引擎副本与生成器 sha256 一致', { skip: !fs.existsSync(GENERATOR_COPY) }, () => {
  assert.ok(fs.existsSync(WORKER_COPY), '缺少 src/typing_engine.js，请从 build/typing_engine.js 拷贝');
  assert.equal(sha256(WORKER_COPY), sha256(GENERATOR_COPY));
});

test('Worker かな归一化副本与生成器 sha256 一致', { skip: !fs.existsSync(GENERATOR_KANA) }, () => {
  assert.ok(fs.existsSync(WORKER_KANA), '缺少 src/typing_kana.js，请从 build/typing_kana.js 拷贝');
  assert.equal(sha256(WORKER_KANA), sha256(GENERATOR_KANA));
});

test('P4：Worker 打字单元副本与生成器 sha256 一致', { skip: !fs.existsSync(GENERATOR_UNITS) }, () => {
  assert.ok(fs.existsSync(WORKER_UNITS), '缺少 src/typing_units.js，请从 build/typing_units.js 拷贝');
  assert.equal(sha256(WORKER_UNITS), sha256(GENERATOR_UNITS));
});

test('Worker 引擎副本可用（globalThis.TypingEngine）', () => {
  const src = fs.readFileSync(WORKER_COPY, 'utf8');
  assert.ok(src.includes('root.TypingEngine'));
  assert.ok(src.includes('typeof window !== "undefined" ? window : globalThis'));
});
