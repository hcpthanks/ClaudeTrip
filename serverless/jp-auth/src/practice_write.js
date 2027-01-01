'use strict';

/* 四智能体练习 P4：写 Agent（出句合规校验 validateGeneratedSentence + 默写批改 scoreWrite + 分数合并 combineScores）。
   scoreWrite 复用 typing_engine.js（src 下与 build/ 逐字同步，见 test-typing-engine-sync.mjs）。
   error_items 形状与 practice_speak 一致：{type, expected, actual, position, hint, source:'write'}；
   type 只有 missing / extra / substitution（写错 / 漏写 / 多写）；position 是参考句（NFC、保留标点、去空白）的字素下标。 */

import './typing_engine.js';

const TE = globalThis.TypingEngine;

export const LEVEL_MAX_CHARS = { N5: 22, N4: 28, N3: 36, N2: 45, N1: 55 };
export const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'];
export const TOPICS = ['日常', '教材', '新闻'];
const KANA_RE = /^[0-9\u3041-\u3096\u30a1-\u30fa\u30fc\u3001\u3002\uff01\uff1f!?\s]+$/;
const JA_RE = /^[0-9\u3000-\u303f\u3040-\u30ff\u4e00-\u9fff々〆ヶー\uff01-\uff1f\s]+$/;
const END_RE = /[。！？!?…」』）)]$/;
const BAN_RE = /(青空文庫|著作権|https?:\/\/|www\.|©|Copyright)/i;

function clip(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }

function graphemes(s) { return TE.splitGraphemes(String(s == null ? '' : s), 'ja'); }

function coreLen(s) {
  return graphemes(s).filter(function (g) { return !/[\s。、，．！？!?.,…「」『』（）()：:；;・]/.test(g); }).length;
}

/* 出句合规：级别 / 题材 / 长度 / 日文脚本 / 读音串 / 结尾 / 重复 / 版权标记。
   opts: {level, topic, recent:[ja...]}；返回 {ok, violations:[中文原因]}。 */
/* 句面合规（原文维度；eval 离线基准只有原文时也用这个）。 */
export function validateSentenceJa(jaIn, opts) {
  const o = opts || {};
  const out = { ok: true, violations: [] };
  function bad(msg) { out.ok = false; out.violations.push(msg); return out; }
  const ja = String(jaIn == null ? '' : jaIn).trim();
  if (!ja) return bad('缺字段');
  const level = String(o.level || 'N3');
  const topic = String(o.topic || '日常');
  if (LEVELS.indexOf(level) < 0) return bad('级别非法');
  if (TOPICS.indexOf(topic) < 0) return bad('题材非法');
  if (BAN_RE.test(ja)) return bad('含版权 / 链接标记');
  if (/[A-Za-z]/.test(ja)) return bad('混入拉丁字母');
  if (!JA_RE.test(ja)) return bad('含日文以外的字符');
  const gj = graphemes(ja);
  if (gj.length < 4) return bad('句子太短');
  const maxLen = LEVEL_MAX_CHARS[level] || 36;
  if (gj.length > maxLen) return bad('超过该级别长度上限（' + maxLen + ' 字）');
  if (coreLen(ja) < 4) return bad('有效字太少');
  if (!END_RE.test(ja)) return bad('没有句末标点');
  const recent = Array.isArray(o.recent) ? o.recent : [];
  const normJa = ja.replace(/\s+/g, '');
  for (const r of recent) {
    if (String(r == null ? '' : r).replace(/\s+/g, '') === normJa) return bad('与之前的句子重复');
  }
  return out;
}

export function validateGeneratedSentence(s, opts) {
  const o = opts || {};
  const src = s || {};
  const ja = String(src.ja == null ? '' : src.ja).trim();
  const kana = String(src.kana == null ? '' : src.kana).trim();
  const zh = String(src.zh == null ? '' : src.zh).trim();
  if (!ja || !kana || !zh) return { ok: false, violations: ['缺字段'] };
  const jaV = validateSentenceJa(ja, o);
  if (!jaV.ok) return jaV;
  const level = String(o.level || 'N3');
  const topic = String(o.topic || '日常');
  const bad = function (msg) { return { ok: false, violations: [msg] }; };
  if (BAN_RE.test(zh) || BAN_RE.test(kana)) return bad('含版权 / 链接标记');
  if (!KANA_RE.test(kana)) return bad('读音串含假名以外的字符');
  const kn = coreLen(kana);
  const jn = Math.max(1, coreLen(ja));
  if (kn < 2) return bad('读音串太短');
  if (kn > jn * 2.2 + 4 || kn < jn * 0.4 - 2) return bad('读音串长度与原文不相称');
  if (!/[\u4e00-\u9fff\u3041-\u3096\u30a1-\u30fa]/.test(zh)) return bad('译文不是中文');
  if (LEVELS.indexOf(level) < 0 || TOPICS.indexOf(topic) < 0) return bad('级别或题材非法');
  return { ok: true, violations: [] };
}

/* 把 ops 转成 error_items；position 用参考句 raw grapheme 下标（去空白后每个字素保留原始下标）。 */
function gradeAgainst(ref, input) {
  const raw = graphemes(String(ref == null ? '' : ref).normalize('NFC'));
  const exp = [], posMap = [];
  for (let i = 0; i < raw.length; i++) {
    if (/\s/.test(raw[i])) continue;
    exp.push(raw[i]);
    posMap.push(i);
  }
  const act = graphemes(String(input == null ? '' : input).normalize('NFC')).filter(function (g) { return !/\s/.test(g); });
  const ops = TE.align(exp, act);
  const errors = [];
  let matched = 0, ei = 0;
  for (const op of ops) {
    if (op.type === 'match') { matched++; ei++; continue; }
    if (op.type === 'replace') {
      errors.push({ type: 'substitution', expected: op.e, actual: op.a, position: posMap[ei] == null ? ei : posMap[ei], hint: '「' + op.e + '」写成了「' + op.a + '」', source: 'write' });
      ei++;
    } else if (op.type === 'missing') {
      errors.push({ type: 'missing', expected: op.e, actual: '', position: posMap[ei] == null ? ei : posMap[ei], hint: '缺了「' + op.e + '」', source: 'write' });
      ei++;
    } else {
      const pos = (ei < posMap.length) ? posMap[ei] : (raw.length || 0);
      errors.push({ type: 'extra', expected: '', actual: op.a, position: pos, hint: '多了「' + op.a + '」', source: 'write' });
    }
  }
  const total = Math.max(exp.length, act.length, 1);
  const accuracy = Math.round(Math.max(0, 1 - errors.length / total) * 100);
  return { score: accuracy, matched: matched, total: exp.length, errors: errors };
}

/* 默写批改：对参考句（汉字原文）与假名读音各自对齐，取分高的一边（支持写汉字或写假名）。
   返回 {score, against, matched, total, errors}；score 0–100。 */
export function scoreWrite(o) {
  const opt = o || {};
  const input = String(opt.input == null ? '' : opt.input).trim();
  const ref = String(opt.reference == null ? '' : opt.reference).trim();
  const kana = String(opt.kana == null ? '' : opt.kana).trim();
  if (!ref) return { score: null, against: '', matched: 0, total: 0, errors: [] };
  if (!input) return { score: 0, against: 'ja', matched: 0, total: graphemes(ref).length, errors: [] };
  const a = gradeAgainst(ref, input);
  let best = { score: a.score, against: 'ja', matched: a.matched, total: a.total, errors: a.errors };
  if (kana && kana.replace(/\s+/g, '') !== ref.replace(/\s+/g, '')) {
    const b = gradeAgainst(kana, input);
    if (b.score > best.score) best = { score: b.score, against: 'kana', matched: b.matched, total: b.total, errors: b.errors };
  }
  return best;
}

/* 合并提交：听 / 写两项都有取平均分（四舍五入），只有一项取该项，都没有 null。 */
export function combineScores(speak, write) {
  const s = (speak == null || speak === '') ? null : Number(speak);
  const w = (write == null || write === '') ? null : Number(write);
  const okS = s != null && isFinite(s), okW = w != null && isFinite(w);
  if (!okS && !okW) return null;
  if (okS && !okW) return Math.round(s);
  if (!okS && okW) return Math.round(w);
  return Math.round((s + w) / 2);
}

export function sanitizeWriteInput(v) { return clip(v, 500); }
