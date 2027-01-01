/* P4 打字运行时单元：假名读音 → units（拗音合并 / 促音 / 长音 / 拨音 + 别名表）→ 罗马音。
   与 build/typing_build.py 的 build_units 同一套表与规则（参数化，不碰 DOM 与存储）。
   给「我的句子 / 收藏」临时题用：卡片带读音时现场生成 units / reading / char_units。 */
(function (root) {
  "use strict";

  var ROWS = "あ a|い i|う u|え e|お o|か ka|き ki|く ku|け ke|こ ko|さ sa|し shi si|す su|せ se|そ so|"
    + "た ta|ち chi ti|つ tsu tu|て te|と to|な na|に ni|ぬ nu|ね ne|の no|は ha|ひ hi|ふ fu hu|へ he|ほ ho|"
    + "ま ma|み mi|む mu|め me|も mo|や ya|ゆ yu|よ yo|ら ra|り ri|る ru|れ re|ろ ro|わ wa|を o wo|"
    + "が ga|ぎ gi|ぐ gu|げ ge|ご go|ざ za|じ ji zi|ず zu|ぜ ze|ぞ zo|だ da|ぢ ji di|づ zu du|で de|ど do|"
    + "ば ba|び bi|ぶ bu|べ be|ぼ bo|ぱ pa|ぴ pi|ぷ pu|ぺ pe|ぽ po|ゔ vu|"
    + "きゃ kya|きゅ kyu|きょ kyo|しゃ sha sya|しゅ shu syu|しょ sho syo|ちゃ cha tya|ちゅ chu tyu|ちょ cho tyo|"
    + "にゃ nya|にゅ nyu|にょ nyo|ひゃ hya|ひゅ hyu|ひょ hyo|みゃ mya|みゅ myu|みょ myo|りゃ rya|りゅ ryu|りょ ryo|"
    + "ぎゃ gya|ぎゅ gyu|ぎょ gyo|じゃ ja zya jya|じゅ ju zyu jyu|じょ jo zyo jyo|びゃ bya|びゅ byu|びょ byo|"
    + "ぴゃ pya|ぴゅ pyu|ぴょ pyo";

  var KANA_ALTS = {};
  ROWS.split("|").forEach(function (cell) {
    var parts = cell.trim().split(/\s+/);
    if (parts.length > 1 && parts[0]) KANA_ALTS[parts[0]] = parts.slice(1);
  });
  var SMALL_Y = "ゃゅょ";
  var VOWEL_START = "あいうえおやゆよ";
  var KANA_RE = /^[\u3041-\u3096\u30fc]+$/;

  function unitAlts(k, raw, i, units) {
    if (k === "っ") {
      var nxt = raw[i + 1] ? KANA_ALTS[raw[i + 1]] : null;
      var seen = {};
      var chars = [];
      (nxt || []).forEach(function (a) { if (a && a[0] && !seen[a[0]]) { seen[a[0]] = 1; chars.push(a[0]); } });
      return chars.sort();
    }
    if (k === "ー") {
      var v = "";
      if (units.length && units[units.length - 1].alts && units[units.length - 1].alts.length) {
        var prim = units[units.length - 1].alts[0];
        if (prim && "aeiou".indexOf(prim[prim.length - 1]) >= 0) v = prim[prim.length - 1];
      }
      return v ? ["-", v] : ["-"];
    }
    if (k === "ん") {
      var nx = raw[i + 1] || "";
      if (nx && VOWEL_START.indexOf(nx[0]) >= 0) return ["nn", "n'"];
      return ["n", "nn", "n'"];
    }
    return KANA_ALTS[k] ? KANA_ALTS[k].slice() : null;
  }

  /* 假名读音 → units：[{kana, alts}]；不合法返回 null。 */
  function buildUnits(reading) {
    var r = String(reading == null ? "" : reading);
    if (!r || !KANA_RE.test(r)) return null;
    var raw = [];
    Array.from(r).forEach(function (ch) {
      if (SMALL_Y.indexOf(ch) >= 0 && raw.length) raw[raw.length - 1] += ch;
      else raw.push(ch);
    });
    var units = [];
    for (var i = 0; i < raw.length; i++) {
      var alts = unitAlts(raw[i], raw, i, units);
      if (!alts || !alts.length) return null;
      units.push({ kana: raw[i], alts: alts });
    }
    return units || null;
  }

  function isKana(ch) { return ("ぁ" <= ch && ch <= "ゖ") || ("ァ" <= ch && ch <= "ヺ") || ch === "ー"; }
  function kataToHira(ch) {
    var c = ch.charCodeAt(0);
    return (c >= 0x30a1 && c <= 0x30f6) ? String.fromCharCode(c - 0x60) : ch;
  }
  function graphemes(s) {
    var str = String(s == null ? "" : s);
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      var seg = new Intl.Segmenter("ja", { granularity: "grapheme" });
      var out = [];
      for (var part of seg.segment(str)) out.push(part.segment);
      return out;
    }
    return Array.from(str);
  }

  /* 字素 → units 下标区间 [start, end)（与 Python _char_units 同形状，运行时简化版：
     假名从后往前对齐到读音假名，其余按顺序均分；没有读音的标点给 null）。 */
  function charUnits(display, units) {
    var gs = graphemes(display);
    var ns = gs.length;
    if (!ns || !units || !units.length) return [];
    var uKana = [];
    units.forEach(function (u) { Array.from(String(u.kana || "")).forEach(function (ch) { uKana.push(ch); }); });
    var anchors = {};
    var cursor = uKana.length - 1;
    for (var i = ns - 1; i >= 0; i--) {
      var ch = gs[i];
      if (!isKana(ch)) continue;
      var want = kataToHira(ch);
      for (var p = cursor; p >= 0; p--) {
        if (uKana[p] === want || (want === "ー" && uKana[p] === "ー")) {
          anchors[i] = p;
          cursor = p - 1;
          break;
        }
      }
    }
    /* 读音字符下标 → units 下标（按 unit.kana 长度累计） */
    function unitAtKana(kpos) {
      var acc = 0;
      for (var u = 0; u < units.length; u++) {
        var len = Array.from(String(units[u].kana || "")).length;
        if (kpos >= acc && kpos < acc + len) return u;
        acc += len;
      }
      return -1;
    }
    var ai = Object.keys(anchors).map(Number).sort(function (a, b) { return a - b; });
    var out = new Array(ns).fill(null);
    var prevI = 0, prevU = 0;
    function splitRange(start, end, n) {
      var total = Math.max(0, end - start);
      var res = [];
      for (var k = 0; k < n; k++) {
        var a = start + Math.floor((2 * k * total + n) / (2 * n));
        var b = start + Math.floor((2 * (k + 1) * total + n) / (2 * n));
        res.push(b > a ? [a, b] : null);
      }
      return res;
    }
    var marks = ai.concat([ns]);
    marks.forEach(function (nextI) {
      var nextU = nextI < ns ? unitAtKana(anchors[nextI]) : units.length;
      if (nextU < 0) nextU = units.length;
      var segN = nextI - prevI;
      if (segN > 0) {
        var seg = splitRange(prevU, nextU, segN);
        for (var k = 0; k < segN; k++) out[prevI + k] = seg[k];
      }
      if (nextI < ns) {
        var au = unitAtKana(anchors[nextI]);
        if (au >= 0) out[nextI] = [au, au + 1];
        prevI = nextI + 1;
        prevU = au >= 0 ? au + 1 : nextU;
      }
    });
    return out;
  }

  /* 给临时题补 reading / units / char_units；读音不合法返回 null。 */
  function enrichJa(reading) {
    var raw = String(reading == null ? "" : reading);
    var clean = "";
    Array.from(raw).forEach(function (ch) { clean += kataToHira(ch); });
    clean = clean.replace(/[^\u3041-\u3096\u30fc]/g, "");
    if (!clean) return null;
    var units = buildUnits(clean);
    if (!units) return null;
    return { reading: clean, units: units };
  }

  root.TypingUnits = {
    KANA_ALTS: KANA_ALTS,
    buildUnits: buildUnits,
    charUnits: charUnits,
    enrichJa: enrichJa,
    graphemes: graphemes,
    isKana: isKana
  };
})(typeof window !== "undefined" ? window : globalThis);
