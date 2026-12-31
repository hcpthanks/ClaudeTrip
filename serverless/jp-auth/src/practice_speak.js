'use strict';

/* 四智能体练习 P3：跟读打分（纯函数，无 I/O）。契约 contracts/practice-scoring.md。
   路线：ASR 转写文本对照参考句（不做音素级强制对齐）→ 字级编辑距离对齐 → 错误分类 error_items → 0–100 参考分。
   参考选择：转写含汉字 → 对照原句 ja；转写纯假名 → 对照参考假名 kana（片假名折叠为平假名）；都没有 → script_uncertain。
   v1 权重全为 1；阈值 / 权重变更时递增 SCORE_VERSION。 */

export const SCORE_VERSION = 2;
export const SCORE_WEIGHTS = {
  long_vowel: 1, geminate: 1, particle: 1, missing: 1, extra: 1, substitution: 1
};
export const LOW_CONF_CAP = 60;
const VOWELS = 'あいうえお';
const PARTICLES = 'はがをにでともへのやかねよ';
const KANJI_RE = /[\u4e00-\u9fff々]/;
const PUNCT_RE = /[\s\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2000-\u206f!-\/:-@\[-`{-~。、！？「」『』（）《》…・]/gu;

/* NFKC → 去空白 / 标点 → 片假名折叠为平假名（保留长音符 ー） */
export function normalizeSpeak(s) {
  const nfkc = String(s == null ? '' : s).normalize('NFKC');
  const stripped = nfkc.replace(PUNCT_RE, '');
  let out = '';
  for (let i = 0; i < stripped.length; i++) {
    const c = stripped.charCodeAt(i);
    if (c >= 0x30a1 && c <= 0x30f6) out += String.fromCharCode(c - 0x60);
    else out += stripped[i];
  }
  out = out.toLowerCase();
  /* 数字与汉字数词同义（ASR 会输出「1杯」或「一杯」）：都折成 #，避免同音写法被算成替换 */
  return out.replace(/[0-9]+/g, '#').replace(/[〇一二三四五六七八九十百千万億]+/g, '#');
}

export function hasKanji(s) {
  return KANJI_RE.test(String(s || ''));
}

function isParticle(ch) { return ch && PARTICLES.indexOf(ch) >= 0; }

function hintOf(type, expected, actual) {
  const e = expected || '';
  const a = actual || '';
  if (type === 'geminate') return a ? '多读了一个促音「っ」（' + e + '→' + a + '）' : '促音「っ」没有读出来（' + e + '）';
  if (type === 'long_vowel') return a ? '多了一个长音（' + e + '→' + a + '）' : '长音没有读到位（' + e + '）';
  if (type === 'particle') return '助词读得不太清楚（' + (e || '—') + '→' + (a || '—') + '）';
  if (type === 'missing') return '漏读了「' + e + '」';
  if (type === 'extra') return '多读了「' + a + '」';
  return '把「' + e + '」读成了「' + a + '」';
}

/* 编辑距离对齐（回溯得到 match / sub / del / ins 操作序列） */
export function alignChars(ref, tr) {
  const n = ref.length, m = tr.length;
  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    dp[i] = new Array(m + 1);
    dp[i][0] = i;
  }
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = ref[i - 1] === tr[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === tr[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      ops.push({ op: 'eq', r: ref[i - 1] });
      i -= 1; j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      ops.push({ op: 'sub', r: ref[i - 1], t: tr[j - 1], pos: i - 1, tp: j - 1 });
      i -= 1; j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      ops.push({ op: 'del', r: ref[i - 1], pos: i - 1 });
      i -= 1;
    } else {
      ops.push({ op: 'ins', t: tr[j - 1], pos: i, tp: j - 1 });
      j -= 1;
    }
  }
  ops.reverse();
  return ops;
}

function classifyOp(op, ref, tr, i) {
  if (op.op === 'del') {
    const ch = op.r;
    if (ch === 'っ') return 'geminate';
    if (ch === 'ー') return 'long_vowel';
    if (isParticle(ch)) return 'particle';
    if (VOWELS.indexOf(ch) >= 0) return 'long_vowel';
    return 'missing';
  }
  if (op.op === 'ins') {
    const ch = op.t;
    if (ch === 'っ') return 'geminate';
    if (ch === 'ー') return 'long_vowel';
    if (isParticle(ch)) return 'particle';
    if (VOWELS.indexOf(ch) >= 0) return 'long_vowel';
    return 'extra';
  }
  const r = op.r, t = op.t;
  if (isParticle(r) || isParticle(t)) return 'particle';
  if (r === 'ー' || t === 'ー') return 'long_vowel';
  return 'substitution';
}

function groupErrors(ops, ref, tr, confidence) {
  const items = [];
  let cur = null;
  for (const op of ops) {
    if (op.op === 'eq') { cur = null; continue; }
    const type = classifyOp(op, ref, tr);
    const exp = op.op === 'ins' ? '' : (op.r || '');
    const act = op.op === 'del' ? '' : (op.t || '');
    const pos = Number.isFinite(op.pos) ? op.pos : 0;
    if (cur && cur.type === type && pos <= cur._end + 1) {
      cur.expected += exp; cur.actual += act; cur._end = pos;
      continue;
    }
    cur = { type: type, expected: exp, actual: act, position: pos, _end: pos };
    items.push(cur);
  }
  return items.map(function (it) {
    return {
      type: it.type, expected: it.expected, actual: it.actual, position: it.position,
      hint: hintOf(it.type, it.expected, it.actual), confidence: confidence
    };
  });
}

function lowConfReason(tr, refUsed, ops, o) {
  if (!tr) return 'empty_transcript';
  if (o.scriptUncertain) return 'script_uncertain';
  const ratio = refUsed.length ? tr.length / refUsed.length : 1;
  if (ratio < 0.5) return 'too_short';
  if (ratio > 1.8) return 'too_long_text';
  const edits = ops.filter(function (x) { return x.op !== 'eq'; }).length;
  if (refUsed.length && edits / refUsed.length > 0.6) return 'too_many_diff';
  const dur = Number(o.durationMs) || 0;
  if (dur >= 800) {
    const cps = tr.length / (dur / 1000);
    if (cps < 1 || cps > 15) return 'duration_mismatch';
  }
  return '';
}

/* 主入口：{ja, kana, transcript, durationMs} → {score, score_version, low_conf, low_conf_reason, unknown, error_items, basis, ref_len} */
export function scoreSpeak(input) {
  const o = input || {};
  const tr = normalizeSpeak(o.transcript);
  const refJa = normalizeSpeak(o.ja);
  const refKana = normalizeSpeak(o.kana);
  let basis = 'ja', refUsed = refJa, scriptUncertain = false;
  if (tr && hasKanji(tr)) {
    basis = 'ja'; refUsed = refJa;
  } else if (refKana) {
    basis = 'kana'; refUsed = refKana;
  } else if (hasKanji(o.ja)) {
    scriptUncertain = true;
  }
  const mora = refKana.length || refUsed.length || 1;
  const base = {
    score: null, score_version: SCORE_VERSION, low_conf: false, low_conf_reason: '',
    unknown: false, error_items: [], basis: basis, ref_len: refUsed.length
  };
  if (!tr) {
    return Object.assign(base, { score: null, low_conf: true, low_conf_reason: 'empty_transcript', unknown: true });
  }
  const ops = alignChars(refUsed, tr);
  const reason = lowConfReason(tr, refUsed, ops, { durationMs: o.durationMs, scriptUncertain: scriptUncertain });
  const lowConf = !!reason;
  const confidence = lowConf ? 0.4 : 0.7;
  const errorItems = groupErrors(ops, refUsed, tr, confidence);
  let weighted = 0;
  for (const it of errorItems) weighted += (SCORE_WEIGHTS[it.type] || 1);
  let score = Math.round(100 * Math.max(0, 1 - weighted / mora));
  if (lowConf) score = Math.min(score, LOW_CONF_CAP);
  return Object.assign(base, {
    score: score, low_conf: lowConf, low_conf_reason: reason, unknown: lowConf,
    error_items: errorItems
  });
}
