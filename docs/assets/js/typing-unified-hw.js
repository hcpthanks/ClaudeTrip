/* 练习台统一输入扩展（W106）：手写临摹读音。
   只在田字格大字上方显示当前字的假名 / 拼音；旁边句子字块不挂读音（去掉原生 data-read）。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  function hwReadings(it, lg) {
    var te = window.TypingEngine;
    var text = String(it.display || "");
    var gs;
    try { gs = te && te.splitGraphemes ? te.splitGraphemes(text, lg) : Array.prototype.slice.call(text); }
    catch (e) { gs = Array.prototype.slice.call(text); }
    var skip = /[\s\p{P}\p{S}\u2460-\u24ff]/u;
    var out = [];
    if (lg === "ja") {
      /* char_units 是 units 下标范围 → 拼出该字对应的 kana；
         拗音两个字素共用一个 unit（き/ょ 都对 [0,1]）时把 unit 的 kana 拆开 */
      var us = it.units || [], cu = it.char_units || [];
      var raw = [], grp = {};
      for (var i = 0; i < gs.length; i++) {
        var seg = cu[i], r0 = "";
        if (us.length && seg && seg[1] > seg[0]) {
          r0 = us.slice(seg[0], seg[1]).map(function (u) { return String(u.kana || ""); }).join("");
          var gkey = seg[0] + ":" + seg[1];
          (grp[gkey] = grp[gkey] || []).push(i);
        }
        raw.push(r0);
      }
      Object.keys(grp).forEach(function (gkey) {
        var idxs = grp[gkey];
        if (idxs.length < 2) return;
        var txt = raw[idxs[0]], L = txt.length;
        idxs.forEach(function (ix, k2) {
          raw[ix] = txt.slice(Math.floor(k2 * L / idxs.length), Math.floor((k2 + 1) * L / idxs.length));
        });
      });
      for (var i2 = 0; i2 < gs.length; i2++) {
        if (skip.test(gs[i2])) continue;
        out.push({ ch: gs[i2], read: raw[i2] || "" });
      }
    } else {
      var py = it.pinyin || [];
      for (var j = 0; j < gs.length; j++) {
        if (skip.test(gs[j])) continue;
        out.push({ ch: gs[j], read: String(py[j] || "") });
      }
    }
    return out;
  }

  function sync(S, it) {
    var hand = $("tyHand");
    if (!hand || hand.hidden || !it || S.form !== "hand") {
      if (hand && hand.hidden) {
        var stale = $("pvHwRead"); if (stale) { stale.hidden = true; stale.textContent = ""; }
      }
      return;
    }
    var lg = S.lang === "zh" ? "zh" : "ja";
    var reads = hwReadings(it, lg);
    var chips = document.querySelectorAll("#tyHandProgress .ty-hand-chip");
    if (!chips.length) return;
    var curIdx = 0;
    for (var i = 0; i < chips.length; i++) {
      var chip = chips[i];
      if (chip.hasAttribute("data-read")) chip.removeAttribute("data-read");
      if (chip.classList.contains("is-cur")) curIdx = i;
    }
    var frame = $("tyHandFrame");
    if (frame) {
      var lab = $("pvHwRead");
      if (!lab) {
        lab = document.createElement("div");
        lab.id = "pvHwRead"; lab.className = "pv-hw-read-big"; lab.setAttribute("aria-live", "polite");
        frame.insertBefore(lab, frame.firstChild);
      }
      var cur = reads[curIdx] ? reads[curIdx].read : "";
      if (cur) {
        if (lab.textContent !== cur) lab.textContent = cur;
        lab.hidden = false;
      } else {
        if (lab.textContent) lab.textContent = "";
        lab.hidden = true;
      }
    }
  }

  window.__tyUniHw = { sync: sync };
})();
