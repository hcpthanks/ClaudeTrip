/* W80 打字判分引擎：无依赖纯函数，浏览器页面与测试共用。
   splitGraphemes / editDistance / align / score / feed —— 不碰 DOM，不读写存储。 */
(function (root) {
  "use strict";

  var PUNCT = /[\s。、，．！？!?.,]/g;

  function normalize(text) {
    return String(text == null ? "" : text).replace(PUNCT, "");
  }

  function splitGraphemes(text, locale) {
    var s = String(text == null ? "" : text);
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      var seg = new Intl.Segmenter(locale || "ja", { granularity: "grapheme" });
      var out = [];
      for (var part of seg.segment(s)) out.push(part.segment);
      return out;
    }
    return Array.from(s);
  }

  function editDistance(a, b) {
    var n = a.length, m = b.length;
    var dp = [];
    for (var i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
    for (i = 0; i <= n; i++) dp[i][0] = i;
    for (var j = 0; j <= m; j++) dp[0][j] = j;
    for (i = 1; i <= n; i++) {
      for (j = 1; j <= m; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[n][m];
  }

  function align(a, b) {
    var n = a.length, m = b.length;
    var dp = [];
    for (var i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
    for (i = 0; i <= n; i++) dp[i][0] = i;
    for (var j = 0; j <= m; j++) dp[0][j] = j;
    for (i = 1; i <= n; i++) {
      for (j = 1; j <= m; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    var ops = [];
    i = n;
    j = m;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
        ops.push({ type: "match", e: a[i - 1], a: b[j - 1] });
        i--;
        j--;
      } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
        ops.push({ type: "replace", e: a[i - 1], a: b[j - 1] });
        i--;
        j--;
      } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
        ops.push({ type: "missing", e: a[i - 1], a: "" });
        i--;
      } else {
        ops.push({ type: "extra", e: "", a: b[j - 1] });
        j--;
      }
    }
    return ops.reverse();
  }

  function score(expected, actual, locale) {
    var e = splitGraphemes(normalize(expected), locale || "ja");
    var a = splitGraphemes(normalize(actual), locale || "ja");
    var ops = align(e, a);
    var matched = 0;
    for (var i = 0; i < ops.length; i++) if (ops[i].type === "match") matched++;
    var errors = ops.length - matched;
    var total = Math.max(e.length, a.length, 1);
    var accuracy = Math.max(0, 1 - errors / total) * 100;
    return {
      accuracy: Math.round(accuracy * 100) / 100,
      matched: matched,
      errors: errors,
      total: e.length,
      ops: ops
    };
  }

  function feed(state, units, ch) {
    if (state.done || state.unit >= units.length) return { state: state, ok: false };
    var unit = units[state.unit];
    var next = state.typed + ch;
    var s = Object.assign({}, state, { totalKeys: state.totalKeys + 1 });
    var ok = false;
    for (var i = 0; i < unit.alts.length; i++) {
      if (unit.alts[i].indexOf(next) === 0) {
        ok = true;
        break;
      }
    }
    if (!ok) {
      s.errors = state.errors + 1;
      return { state: s, ok: false };
    }
    s.correctKeys = state.correctKeys + 1;
    var done = false;
    for (i = 0; i < unit.alts.length; i++) {
      if (unit.alts[i] === next) {
        done = true;
        break;
      }
    }
    if (done) {
      s.unit = state.unit + 1;
      s.typed = "";
      if (s.unit >= units.length) s.done = true;
    } else {
      s.typed = next;
    }
    return { state: s, ok: true };
  }

  root.TypingEngine = {
    normalize: normalize,
    splitGraphemes: splitGraphemes,
    editDistance: editDistance,
    align: align,
    score: score,
    feed: feed
  };
})(typeof window !== "undefined" ? window : globalThis);
