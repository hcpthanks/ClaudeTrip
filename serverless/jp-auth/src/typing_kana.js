/* W87 打字练习：かな IME 整句上屏（T9）的归一化、候选与下一键计算。不碰 DOM。
   与 typing-engine.js 一起加载；页面里通过 window.TypingKana 调用。 */
(function (root) {
  "use strict";

  var JA_PUNCT = /[\s。、，．！？!?.,…「」『』（）()【】\[\]：:；;・“”‘’"]/g;

  function kataToHira(s) {
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0x30a1 && c <= 0x30f6) out += String.fromCharCode(c - 0x60);
      else out += s.charAt(i);
    }
    return out;
  }

  function normalizeJa(text) {
    var s = String(text == null ? "" : text);
    if (s.normalize) s = s.normalize("NFKC");
    return kataToHira(s).replace(JA_PUNCT, "");
  }

  function candidates(item) {
    var out = [];
    if (item && item.reading) out.push({ kind: "reading", text: normalizeJa(item.reading) });
    if (item && item.display) out.push({ kind: "display", text: normalizeJa(item.display) });
    return out;
  }

  function bestCandidate(item, normalizedTyped) {
    var cs = candidates(item);
    var best = cs[0] || { kind: "display", text: "" };
    var bestErr = Infinity;
    var typed = Array.from(String(normalizedTyped || ""));
    for (var i = 0; i < cs.length; i++) {
      var e = root.TypingEngine.editDistance(Array.from(cs[i].text), typed);
      if (e < bestErr) { bestErr = e; best = cs[i]; }
    }
    return { kind: best.kind, text: best.text, error: bestErr === Infinity ? 0 : bestErr };
  }

  /* 整句判分：对 reading / display 两个候选都算一遍，取错处更少的那个。 */
  function scoreWhole(item, typed) {
    var nt = normalizeJa(typed);
    var best = bestCandidate(item, nt);
    var sc = root.TypingEngine.score(best.text, nt, "ja", item && item.grading_config);
    sc.target = best.kind;
    return sc;
  }

  /* 当前单元接下来可打的键（罗马字 alts 里与已打前缀匹配的下一字符）。 */
  function nextKeys(units, feed) {
    if (!units || !feed || feed.done || feed.unit >= units.length) return [];
    var u = units[feed.unit];
    var keys = [];
    (u.alts || []).forEach(function (a) {
      if (a.indexOf(feed.typed) === 0 && a.length > feed.typed.length) {
        var ch = a.charAt(feed.typed.length);
        if (keys.indexOf(ch) < 0) keys.push(ch);
      }
    });
    return keys;
  }

  /* 已完成的单元里出现过的键（键盘上淡化显示）。 */
  function doneKeys(units, feed) {
    var seen = {};
    if (!units || !feed) return [];
    for (var i = 0; i < Math.min(feed.unit, units.length); i++) {
      var alt = units[i].alts && units[i].alts[0];
      if (!alt) continue;
      for (var j = 0; j < alt.length; j++) seen[alt.charAt(j)] = 1;
    }
    return Object.keys(seen);
  }

  root.TypingKana = {
    kataToHira: kataToHira,
    normalizeJa: normalizeJa,
    candidates: candidates,
    bestCandidate: bestCandidate,
    scoreWhole: scoreWhole,
    nextKeys: nextKeys,
    doneKeys: doneKeys
  };
})(typeof window !== "undefined" ? window : globalThis);
