/* 练习台统一输入（W106）：日语 / 中文只有「打字 / 手写临摹」两档；同一个输入框收罗马音 + 假名 / 拼音 + 汉字。
   手写临摹沿用原生 #tyHand；首页嵌入（?embed=home）由 typing-unified-home.js 接管。 */
(function () {
  "use strict";
  var page = document.querySelector(".ty-page");
  if (!page) return;
  page.classList.add("ty-simple");
  var EMBED = new URLSearchParams(location.search).get("embed") === "home" ||
    document.documentElement.classList.contains("pv-embed-early");
  if (EMBED) { page.classList.add("ty-embed-home"); document.body.classList.add("ty-embed-home"); }

  var $ = function (id) { return document.getElementById(id); };
  var TV = window.TypingViewport || {};
  var LS_IDX = "jp-typing-uni-idx";
  var MODE_KEY = "jp-typing-uni-mode-";
  var HOME_KEY = "jp-home-typing-v1", HOME_LIMIT = 3;
  var UIObj = window.UI || null;
  function T(zh, ja) { return UIObj && UIObj.t ? UIObj.t(zh, ja) : zh; }
  function uiLang() {
    try { return UIObj && UIObj.lang && UIObj.lang() === "ja" ? "ja" : "zh"; } catch (e) { return "zh"; }
  }
  function hostState() { return window.__typingHost ? window.__typingHost.state() : null; }
  function curItem() { var S = hostState(); return S && S.current ? S.current : null; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function isCoarse() { return !!(window.matchMedia && matchMedia("(pointer: coarse)").matches); }
  function nativeClick(sel) {
    var el = document.querySelector(sel);
    if (el) { try { el.click(); } catch (e) { } }
  }
  /* ---------- 方式（按语言） ---------- */
  var MODES = {
    ja: [
      { id: "type", zh: "打字", ja: "入力", tipZh: "同一个输入框：英文输入法敲罗马音（か→ka），日语输入法敲假名（か）；句子下面同时显示假名和罗马音", tipJa: "同じ入力欄：英字 IME でローマ字（か→ka）、日本語 IME でかな（か）" },
      { id: "hand", zh: "手写临摹", ja: "書き写し", tipZh: "照着大字写；只在田字格大字上方显示假名", tipJa: "大きな字をなぞる。読みは大きな字の上だけに表示" }
    ],
    zh: [
      { id: "type", zh: "打字", ja: "入力", tipZh: "同一个输入框：英文输入法敲拼音（朝→zhao），中文输入法打汉字（朝）；句子下面显示拼音", tipJa: "同じ入力欄：英字 IME でピンイン（朝→zhao）、中国語 IME で漢字（朝）" },
      { id: "hand", zh: "手写临摹", ja: "書き写し", tipZh: "照着大字写；只在田字格大字上方显示拼音", tipJa: "大きな字をなぞる。読みは大きな字の上だけに表示" }
    ]
  };
  var LEGACY_MODE = { romaji: "type", kana: "type", pinyin: "type" };
  function getMode(lg) {
    var d = "type", v = null;
    try { v = localStorage.getItem(MODE_KEY + lg); } catch (e) { }
    if (LEGACY_MODE[v]) v = LEGACY_MODE[v];
    return MODES[lg].some(function (m) { return m.id === v; }) ? v : d;
  }
  function storeMode(lg, m) { try { localStorage.setItem(MODE_KEY + lg, m); } catch (e) { } }
  function idxKey(lg) { return LS_IDX + (lg === "zh" ? "-zh" : ""); }
  function savedIdxFor(lg) { try { var v = parseInt(localStorage.getItem(idxKey(lg)), 10); return isFinite(v) && v >= 0 ? v : 0; } catch (e) { return 0; } }
  function storeIdxFor(lg, n) { try { localStorage.setItem(LS_IDX, String(n)); localStorage.setItem(idxKey(lg), String(n)); } catch (e) { } }
  function refreshLabels() {
    var jp = uiLang() === "ja";
    var nodes = document.querySelectorAll(".pv-ty-home,.pv-ty-login,.pv-modes .pv-mbtn,.pv-ty-embed .pv-mini");
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], z = n.getAttribute("data-zh"), j = n.getAttribute("data-ja");
      if (z != null) n.textContent = jp ? (j || z) : z;
    }
    var rt = $("tyRetry");
    if (rt) {
      if (rt.getAttribute("data-zh") !== "再写一次") { rt.setAttribute("data-zh", "再写一次"); rt.setAttribute("data-ja", "もう一度"); }
      rt.textContent = jp ? "もう一度" : "再写一次";
    }
    var sk = $("tySkip");
    if (sk) {
      if (sk.getAttribute("data-zh") !== "换一句") { sk.setAttribute("data-zh", "换一句"); sk.setAttribute("data-ja", "別の文"); }
      sk.textContent = jp ? "別の文" : "换一句";
    }
    if (WH.on) {
      var ta = $("pvWholeInput");
      if (ta) ta.setAttribute("placeholder", whPlaceholder());
      renderWh();
    }
  }
  /* ---------- 统一提示行（输入框正下方，四档共用同一元素 / 同一句式） ---------- */
  function ensureHintLine() {
    var bar = $("tyInputBar");
    if (!bar) return null;
    var line = $("pvTypingHint");
    if (line) return line;
    line = document.createElement("div");
    line.id = "pvTypingHint"; line.className = "pv-hint-line"; line.setAttribute("aria-live", "polite"); line.hidden = true;
    var wrap = $("tyInputWrap");
    if (wrap && wrap.parentNode === bar) bar.insertBefore(line, wrap.nextSibling);
    else bar.insertBefore(line, bar.firstChild);
    return line;
  }
  function setHintLine(text, bad) {
    var line = ensureHintLine();
    if (!line) return;
    if (!text) { line.hidden = true; line.textContent = ""; line.classList.remove("is-bad"); return; }
    line.hidden = false;
    if (line.textContent !== text) line.textContent = text;
    line.classList.toggle("is-bad", !!bad);
  }
  function errMsg(expected, note, actual) {
    var zh = "这里要打「" + expected + "」" + (note ? "（" + note + "）" : "") + "，不是「" + actual + "」";
    var ja = "ここは「" + expected + "」" + (note ? "（" + note + "）" : "") + "、「" + actual + "」ではない";
    return T(zh, ja);
  }
  /* ---------- 方式条 #pvModes ---------- */
  function ensureModeBar() {
    var bar = $("pvModes");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "pvModes"; bar.className = "pv-modes"; bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "方式");
    var sent = $("tySentence");
    if (sent && sent.parentNode) sent.parentNode.insertBefore(bar, sent);
    return bar;
  }
  function renderModes(lg) {
    var bar = ensureModeBar();
    if (!bar) return;
    if (bar.getAttribute("data-lang") !== lg) {
      bar.setAttribute("data-lang", lg);
      bar.innerHTML = "";
      var jp = uiLang() === "ja";
      MODES[lg].forEach(function (m) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "pv-mbtn"; b.setAttribute("data-pvm", m.id);
        b.setAttribute("data-zh", m.zh); b.setAttribute("data-ja", m.ja);
        b.setAttribute("aria-pressed", "false");
        b.textContent = jp ? m.ja : m.zh;
        b.addEventListener("click", function (ev) { ev.stopPropagation(); setPvMode(lg, m.id); });
        bar.appendChild(b);
      });
      if (EMBED && window.__tyUniHome) window.__tyUniHome.addControls(bar);
    }
    updateModesOn(lg);
  }
  function updateModesOn(lg) {
    var bar = $("pvModes");
    if (!bar) return;
    var cur = getMode(lg), jp = uiLang() === "ja";
    var defs = MODES[lg] || [];
    Array.prototype.forEach.call(bar.querySelectorAll(".pv-mbtn"), function (b) {
      var on = b.getAttribute("data-pvm") === cur;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      var id = b.getAttribute("data-pvm"), def = null;
      for (var q = 0; q < defs.length; q++) if (defs[q].id === id) { def = defs[q]; break; }
      if (def) b.title = jp ? (def.tipJa || "") : (def.tipZh || "");
    });
  }
  /* ---------- 应用某一档 ---------- */
  var activeMode = null;
  function softReset() {
    var S = hostState();
    if (!S) return;
    if (S.form === "hand") nativeClick('#tyFormSeg [data-form="type"]');
    else { nativeClick('#tyFormSeg [data-form="hand"]'); nativeClick('#tyFormSeg [data-form="type"]'); }
  }
  function setPvMode(lg, m) {
    var S = hostState();
    if (!S || S.lang !== lg) return;
    storeMode(lg, m);
    if (activeMode === m) { renderModes(lg); return; }
    activeMode = m;
    setHintLine("", false);
    if (m === "hand") {
      deactivateWhole();
      if (S.form !== "hand") nativeClick('#tyFormSeg [data-form="hand"]');
    } else {
      /* 日语：打字 = 统一输入框（英文输入法罗马音 / 日语输入法假名）；
         中文：拼音 / 打字仍走各自的统一逐字校验 */
      deactivateWhole();
      softReset();
      activateWhole("uni");
    }
    renderModes(lg);
    syncUi();
    syncRomajiLine(hostState(), curItem() || null);
  }
  function onItem(S, lg, key) {
    lastKey = key;
    var it = S.current || curItem();
    var want = getMode(lg);
    activeMode = want;
    setHintLine("", false);
    renderModes(lg);
    if (want === "hand") {
      deactivateWhole();
      if (S.form !== "hand") nativeClick('#tyFormSeg [data-form="hand"]');
    } else {
      deactivateWhole();
      if (S.form === "hand") nativeClick('#tyFormSeg [data-form="type"]');
      if (!it) return;
      activateWhole("uni");
    }
    updateModesOn(lg);
  }
  /* ---------- 自动进舞台：默认两本书，按语言取一本 ---------- */
  var NO_AUTO = (function () {
    var q = new URLSearchParams(location.search);
    return !!(q.get("item") || q.get("text") || q.get("ref") || q.get("set"));
  })();
  var auto = { busy: false, t: 0, step: 0 };
  function ensureStarted(S) {
    if (!EMBED || NO_AUTO) return;
    var hlg = S.lang === "zh" ? "zh" : "ja";
    var H = window.__tyUniHome;
    if (H) {
      if (H.isGateOn()) {
        if (H.exhausted(hlg)) { H.show(hlg); return; }
        H.hide();
      } else if (!S.current && H.exhausted(hlg)) {
        H.show(hlg); return;
      }
    }
    var now = Date.now();
    var pk = $("tyPicker");
    var pickerOpen = !!(pk && !pk.hidden);
    if (auto.busy) {
      if (now - auto.t < 320) return;
      auto.t = now;
      auto.step++;
      if (pickerOpen) {
        var rows = document.querySelectorAll("#tyList .ty-item");
        if (rows.length) {
          var lg = S.lang === "zh" ? "zh" : "ja";
          var idx = Math.min(savedIdxFor(lg), rows.length - 1);
          rows[idx].click();
          storeIdxFor(lg, idx);
        }
      }
      var stillOpen = $("tyPicker") && !$("tyPicker").hidden;
      if ((!stillOpen && S.current) || auto.step > 12) auto.busy = false;
      return;
    }
    if (pickerOpen) { auto.busy = true; auto.t = 0; auto.step = 0; return; }
    if (!S.current) {
      var pkBtn = $("tyPickBtn");
      if (pkBtn) { auto.busy = true; auto.t = now; auto.step = 0; pkBtn.click(); }
    }
  }
  /* ---------- 统一逐字校验输入（拼音 / 假名 / 中文打字） ---------- */
  var WH = {
    on: false, mode: "", composing: false, typed: "", errors: 0, done: false,
    err: null, entries: [], units: [], target: "", jp: null, lang: "ja", startedAt: 0, recorded: false
  };
  var PUNCT_RE = /[\s\p{P}\p{S}\u2460-\u24ff]/u;
  function whGraphemes(it, lg) {
    var te = window.TypingEngine;
    var text = String(it.display || "");
    if (te && te.splitGraphemes) { try { return te.splitGraphemes(text, lg); } catch (e) { } }
    return Array.prototype.slice.call(text);
  }
  function buildWh(it, mode) {
    var S0 = hostState();
    var lg = (it.lang === "zh" || (S0 && S0.lang === "zh")) ? "zh" : "ja";
    WH.lang = lg;
    var gs = whGraphemes(it, lg);
    var entries = [], units = [], off = 0;
    function addUnit(text, ch, note, spanLen) {
      var len = spanLen == null ? text.length : spanLen;
      var u = { text: text, ch: ch, note: note || "", start: off, end: off + len };
      units.push(u); off = u.end; return units.length - 1;
    }
    if (lg === "zh") {
      /* 中文统一输入：单元 = 一个汉字，lineText = 拼音音节；英文输入法打拼音、中文输入法打汉字 */
      var pyz = it.pinyin || [];
      for (var iz = 0; iz < gs.length; iz++) {
        var pz = String(pyz[iz] || "").toLowerCase().replace(/[^a-z]/g, "");
        var ez = { ch: gs[iz], u: -1 };
        if (!PUNCT_RE.test(gs[iz]) && !(pz === "" && /^[A-Za-z]$/.test(gs[iz]))) {
          var idxz = addUnit(gs[iz], gs[iz], gs[iz], (pz || gs[iz]).length);
          units[idxz].alts = pz ? [pz] : [];
          units[idxz].lineText = pz || gs[iz];
          ez.u = idxz;
        }
        entries.push(ez);
      }
    } else {
      /* char_units 存的是 units 下标范围（[u0,u1)），不是 reading 字符下标。
         先把每个 unit 的 kana 拼成目标串，再按字素把 unit 范围换算成 kana 字符区间。 */
      var rd = String(it.reading || ""), cu = it.char_units || [];
      var srcUnits = (it.units && it.units.length) ? it.units : null;
      var uOff = [0];
      if (srcUnits) {
        for (var n = 0; n < srcUnits.length; n++) uOff.push(uOff[n] + String(srcUnits[n].kana || "").length);
        for (var n2 = 0; n2 < srcUnits.length; n2++) {
          addUnit(String(srcUnits[n2].kana || ""), "", "");
          units[units.length - 1].alts = (srcUnits[n2].alts || []).slice();
          units[units.length - 1].lineText = units[units.length - 1].text;
        }
      } else {
        for (var n3 = 0; n3 < rd.length; n3++) { uOff.push(n3 + 1); addUnit(rd.charAt(n3), "", ""); }
      }
      var joined = units.map(function (u) { return u.text; }).join("");
      if (joined !== rd && rd) {
        /* 极端兜底：units 拼出来和 reading 不一致时，按 reading 字符逐个当单元 */
        units.length = 0; off = 0; uOff = [0];
        for (var n4 = 0; n4 < rd.length; n4++) { uOff.push(n4 + 1); addUnit(rd.charAt(n4), "", ""); units[units.length - 1].lineText = units[units.length - 1].text; }
      }
      if (!srcUnits && !rd) { /* 临时题（我的书）无读音数据：按原句字素上屏输入 */
        for (var j0 = 0; j0 < gs.length; j0++) {
          var e0 = { ch: gs[j0], u: -1, rs: 0, re: 0 };
          if (!PUNCT_RE.test(gs[j0])) { var iu = addUnit(gs[j0], gs[j0], ""); units[iu].alts = []; units[iu].lineText = gs[j0]; e0.u = iu; }
          entries.push(e0);
        }
      } else for (var j = 0; j < gs.length; j++) {
        var seg = cu[j];
        var e2 = { ch: gs[j], u: -1, rs: 0, re: 0 };
        if (seg && seg[1] > seg[0]) {
          var a = Math.min(seg[0], uOff.length - 1), b = Math.min(seg[1], uOff.length - 1);
          if (uOff[b] > uOff[a]) { e2.rs = uOff[a]; e2.re = uOff[b]; }
        }
        entries.push(e2);
      }
      /* 拗音（きゃ 等）占两个显示字素、共用同一个 unit：把 unit 的 kana 拆给两个字素
         （き→き / ょ→ょ），行高亮与临摹读音都不会重复显示「きょ」。 */
      var grpMap = {};
      entries.forEach(function (en) {
        if (en.re > en.rs) { var gk = en.rs + ":" + en.re; (grpMap[gk] = grpMap[gk] || []).push(en); }
      });
      Object.keys(grpMap).forEach(function (gk) {
        var arr = grpMap[gk], s0 = arr[0].rs, e0 = arr[0].re;
        if (arr.length < 2) return;
        var n = Math.max(1, e0 - s0);
        arr.forEach(function (en, k2) { en.rs = s0 + Math.floor(k2 * n / arr.length); en.re = s0 + Math.floor((k2 + 1) * n / arr.length); });
      });
    }
    WH.entries = entries;
    WH.units = units;
    WH.target = units.map(function (u) { return u.text; }).join("");
    WH.mode = mode;
    WH.typed = "";
    WH.errors = 0;
    WH.done = false;
    WH.err = null;
    WH.composing = false;
    WH.jp = null;
  }
  function entrySpan(e) {
    if (!e) return null;
    if (e.u >= 0) {
      var u = WH.units[e.u];
      return u ? { s: u.start, e: u.end } : null;
    }
    if (e.re > e.rs) return { s: e.rs, e: e.re };
    return null;
  }
  function whPlaceholder() {
    if (WH.lang === "zh") return T("在这里输入拼音或汉字…", "ピンインまたは漢字で入力…");
    return T("在这里输入罗马音或假名…", "ローマ字またはかなで入力…");
  }
  function jpNeutral() {
    if (WH.lang === "zh") return T("英文输入法打拼音（朝→zhao），中文输入法打汉字（朝）；打错会退回。",
      "英字 IME でピンイン（朝→zhao）、中国語 IME で漢字（朝）。間違えた字は戻ります。");
    return T("英文输入法打罗马音（か→ka），日语输入法打假名（か）；打错会退回。",
      "英字 IME でローマ字（か→ka）、日本語 IME でかな（か）。間違えた字は戻ります。");
  }
  /* ---------- 日语统一输入（jp）：同一个输入框，英文输入法打罗马音 / 日语输入法打假名 ---------- */
  function jpNorm(raw) {
    var s = String(raw == null ? "" : raw);
    try { if (s.normalize) s = s.normalize("NFKC"); } catch (e) { }
    s = s.toLowerCase();
    /* 片假名当平假名收（全角 / 半角都归一） */
    s = s.replace(/[\u30a1-\u30f6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
    /* 标点、空白忽略：用日语 / 中文输入法整句打时带出的「、。」「，。」不记错 */
    return s.replace(/[\s\p{P}\p{S}\u2460-\u24ff]/gu, "");
  }
  function replayJp(text) {
    var units = WH.units, u = 0, kana = "", romaji = "";
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (u >= units.length) return { ok: false, badAt: i, actual: ch, expected: "", note: "", kind: "extra", u: u, kana: kana, romaji: romaji };
      var unit = units[u];
      if (/^[a-z]$/.test(ch)) {
        if (kana) {
          var ea = (unit.alts && unit.alts[0]) || unit.text;
          return { ok: false, badAt: i, actual: ch, expected: ea, note: unit.text, kind: "romaji", u: u, kana: kana, romaji: romaji };
        }
        var next = romaji + ch, alts = unit.alts || [], match = false, done = false;
        for (var a = 0; a < alts.length; a++) {
          var al = String(alts[a]);
          if (al.indexOf(next) === 0) { match = true; if (al === next) done = true; }
        }
        if (!match) {
          var exp = (alts[0] && String(alts[0])) || unit.text;
          return { ok: false, badAt: i, actual: ch, expected: exp, note: unit.text, kind: "romaji", u: u, kana: kana, romaji: romaji };
        }
        if (done) { u++; romaji = ""; } else { romaji = next; }
      } else {
        if (romaji) {
          var exp2 = (unit.alts && unit.alts[0]) || unit.text;
          return { ok: false, badAt: i, actual: ch, expected: exp2, note: unit.text, kind: "romaji", u: u, kana: kana, romaji: romaji };
        }
        var kn = kana + ch;
        if (unit.text.indexOf(kn) !== 0) {
          var expk = unit.text.charAt(kana.length) || unit.text;
          return { ok: false, badAt: i, actual: ch, expected: expk, note: "", kind: "kana", u: u, kana: kana, romaji: romaji };
        }
        if (unit.text === kn) { u++; kana = ""; } else { kana = kn; }
      }
    }
    return { ok: true, u: u, kana: kana, romaji: romaji, badAt: -1 };
  }
  function jpKanaPos(st) {
    if (!st) return 0;
    var last = WH.units.length ? WH.units[WH.units.length - 1].end : 0;
    if (st.u >= WH.units.length) return last;
    var u = WH.units[st.u];
    if (!u) return last;
    if (WH.lang === "zh") return u.start + (st.romaji ? st.romaji.length : 0);
    return u.start + (st.kana ? st.kana.length : 0);
  }
  function onJpInput() {
    if (!WH.on || (WH.mode !== "jp" && WH.mode !== "uni") || WH.done || WH.composing) return;
    var ta = $("pvWholeInput"); if (!ta) return;
    var raw = jpNorm(ta.value);
    if (ta.value !== raw) {
      ta.value = raw;
      try { ta.setSelectionRange(raw.length, raw.length); } catch (e) { }
    }
    var r = replayJp(raw);
    if (!r.ok) {
      var acc = raw.slice(0, r.badAt);
      if (r.badAt >= WH.typed.length) WH.errors++;
      WH.err = { m: r.badAt, actual: r.actual || "?", expected: r.expected || "", note: r.note || "", kind: r.kind, u: r.u };
      WH.typed = acc;
      WH.jp = replayJp(acc);
      ta.value = acc; ta.classList.add("is-bad");
      try { ta.setSelectionRange(acc.length, acc.length); } catch (e) { }
      renderWh();
      return;
    }
    if (WH.err && raw === WH.typed) { WH.jp = r; renderWh(); return; }
    WH.err = null;
    WH.typed = raw;
    WH.jp = r;
    ta.classList.remove("is-bad");
    if (ta.value !== raw) {
      ta.value = raw;
      try { ta.setSelectionRange(raw.length, raw.length); } catch (e) { }
    }
    renderWh();
    if (WH.units.length && r.u >= WH.units.length) finishWh();
  }
  function renderJp() {
    if (!WH.on) return;
    var st = WH.jp || replayJp(WH.typed || "");
    WH.jp = st;
    var matched = jpKanaPos(st), err = WH.err, target = WH.target;
    var curU = -1;
    for (var k = 0; k < WH.units.length; k++) {
      var u = WH.units[k];
      if (matched >= u.start && matched < u.end) { curU = k; break; }
    }
    var totalLen = WH.units.length ? WH.units[WH.units.length - 1].end : 0;
    if (matched >= totalLen && WH.units.length) curU = WH.units.length - 1;
    var chs = document.querySelectorAll("#tyTarget .pv-whole-ch");
    Array.prototype.forEach.call(chs, function (el) {
      var idx = parseInt(el.getAttribute("data-i"), 10), e = WH.entries[idx];
      el.classList.remove("is-done", "is-cur", "is-bad");
      var sp = entrySpan(e);
      if (sp) {
        if (sp.e <= matched) el.classList.add("is-done");
        else if (matched >= sp.s && matched < sp.e) el.classList.add("is-cur");
        if (err && err.u != null && WH.units[err.u] && sp.s < WH.units[err.u].end && sp.e > WH.units[err.u].start) el.classList.add("is-bad");
      }
    });
    var line = $("pvWholeLine");
    if (line) {
      if (!WH.units.length) line.hidden = true;
      else {
        line.hidden = false;
        Array.prototype.forEach.call(line.children, function (el, k2) {
          var u2 = WH.units[k2]; if (!u2) return;
          el.classList.remove("is-done", "is-cur", "is-bad");
          if (u2.end <= matched) el.classList.add("is-done");
          else if (k2 === curU) el.classList.add("is-cur");
          if (err && err.u === k2) el.classList.add("is-bad");
        });
      }
    }
    var ta = $("pvWholeInput"); if (ta) ta.classList.toggle("is-bad", !!err);
    if (err) {
      setHintLine(errMsg(err.expected, err.note, err.actual), true);
    } else if (!WH.typed) {
      setHintLine(jpNeutral(), false);
    } else {
      setHintLine("", false);
    }
    syncRomajiLine(hostState(), curItem());
  }
  function ensureWhUI() {
    var sent = $("tySentence");
    if (sent && !$("pvWholeLine")) {
      var line = document.createElement("div");
      line.id = "pvWholeLine"; line.className = "pv-whole-line"; line.setAttribute("aria-hidden", "true");
      var rd = $("tyReading");
      if (rd && rd.parentNode === sent) sent.insertBefore(line, rd.nextSibling);
      else sent.appendChild(line);
    }
    var wrap = $("tyInputWrap");
    if (wrap && !$("pvWholeInput")) {
      var ta = document.createElement("textarea");
      ta.id = "pvWholeInput"; ta.className = "ty-input pv-whole-input"; ta.rows = TV.compactInput && TV.compactInput() ? 1 : 2;
      ta.setAttribute("autocomplete", "off"); ta.setAttribute("autocorrect", "off");
      ta.setAttribute("autocapitalize", "off"); ta.setAttribute("spellcheck", "false");
      ta.setAttribute("enterkeyhint", "done");
      ta.hidden = true;
      wrap.appendChild(ta);
      bindWhInput(ta);
      TV.growWh && TV.growWh(ta);
    }
    ensureHintLine();
    var work = $("tyPractice");
    if (work && !$("pvWholeResult")) {
      var res = document.createElement("section");
      res.id = "pvWholeResult"; res.className = "ty-result pv-whole-result";
      res.setAttribute("role", "status"); res.setAttribute("aria-live", "polite");
      res.hidden = true;
      if (work.parentNode) work.parentNode.insertBefore(res, work.nextSibling);
    }
    var pr = $("pvWholeResult");
    if (pr && !pr.__bound) {
      pr.__bound = true;
      pr.addEventListener("click", function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest("[data-act]") : null;
        if (!b) return;
        var act = b.getAttribute("data-act");
        if (act === "next") { if (window.__typingHost && window.__typingHost.goNext) window.__typingHost.goNext(); else { var sk = $("tySkip"); if (sk) sk.click(); } }
        else if (act === "again") { resetWh(); }
      });
    }
  }
  function bindWhInput(ta) {
    if (ta.__bound) return;
    ta.__bound = true;
    ta.addEventListener("compositionstart", function () { WH.composing = true; });
    ta.addEventListener("compositionend", function () { WH.composing = false; onWhInput(); TV.growWh && TV.growWh(ta); });
    ta.addEventListener("input", function (ev) {
      if (ev && ev.isComposing) return;
      if (WH.composing) return;
      TV.growWh && TV.growWh(ta);
      onWhInput();
    });
    ta.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") ev.preventDefault();
      ev.stopPropagation();
    });
    ta.addEventListener("keyup", function (ev) { ev.stopPropagation(); });
  }
  function onWhInput() { onJpInput(); }
  function renderWh() { if (WH.on) renderJp(); }
  function finishWh() {
    WH.done = true;
    WH.err = null;
    var it0 = curItem();
    if (EMBED && window.__tyUniHome) window.__tyUniHome.mark(WH.lang, it0);
    page.classList.add("pv-whole-done");
    setHintLine("", false);
    ensureWhUI();
    if (!EMBED && !WH.recorded && it0 && window.__typingHost && window.__typingHost.record) {
      WH.recorded = true;
      var raw = WH.typed || "", ms = Math.max(1, Date.now() - (WH.startedAt || Date.now()));
      var total = Math.max(1, WH.units.length ? WH.units[WH.units.length - 1].end : 1);
      var acc = Math.max(0, Math.min(100, (1 - WH.errors / total) * 100));
      var res0 = { accuracy: Math.round(acc * 100) / 100, matched: WH.units.length, errors: WH.errors,
        cpm: Math.round(WH.units.length / Math.max(ms / 60000, 1e-6)), durationMs: ms, strictErrors: WH.errors, ops: null };
      var opts = WH.lang === "zh" ? { mode: "direct", input: it0.display || WH.target, strictErrors: WH.errors }
        : /[\u3040-\u30ff]/.test(raw) ? { mode: "kana", input: /[a-z]/.test(raw) ? WH.target : raw }
        : { mode: "romaji", input: raw };
      try { window.__typingHost.record(it0, res0, opts.input, WH.errors > 0, opts); } catch (e) { }
    }
    var res = $("pvWholeResult");
    if (!res) return;
    var it = it0;
    var ok = WH.errors === 0;
    var flag = ok ? T("对了", "できました") : T("有错 · 打错 " + WH.errors + " 次", "誤り · " + WH.errors + " 回");
    res.innerHTML = '<p class="ty-result-flag' + (ok ? ' is-ok' : '') + '">' + esc(flag) + '</p>' +
      '<p class="pv-whole-sent">' + esc(it ? (it.display || "") : "") + '</p>' +
      '<div class="ty-actions"><button type="button" class="ty-btn ty-btn-primary" data-act="next">' + esc(T("下一句 →", "次の文 →")) + '</button>' +
      '<button type="button" class="ty-btn" data-act="again">' + esc(T("再写一次", "もう一度")) + '</button></div>';
    res.hidden = false;
    var l1 = $("pvWholeLine"); if (l1) l1.hidden = true;
    var l2 = $("pvRomajiLine"); if (l2) l2.hidden = true;
    var ta = $("pvWholeInput");
    if (ta) { try { ta.blur(); } catch (e) { } }
  }
  function resetWh() {
    if (!WH.on) return;
    WH.done = false; WH.errors = 0; WH.typed = ""; WH.err = null; WH.composing = false; WH.jp = null;
    WH.startedAt = Date.now(); WH.recorded = false;
    page.classList.remove("pv-whole-done");
    var res = $("pvWholeResult"); if (res) res.hidden = true;
    var ta = $("pvWholeInput");
    if (ta) { ta.value = ""; ta.classList.remove("is-bad"); TV.growWh && TV.growWh(ta); }
    renderWh();
    if (ta && !isCoarse()) { try { ta.focus(); } catch (e) { } }
  }
  function wrapTarget() {
    var tg = $("tyTarget");
    if (!tg) return;
    tg.innerHTML = WH.entries.map(function (e, i) {
      return '<span class="pv-whole-ch" data-i="' + i + '">' + esc(e.ch) + '</span>';
    }).join("");
  }
  function activateWhole(mode) {
    var it = curItem();
    if (!it) return;
    WH.on = true;
    buildWh(it, mode);
    WH.startedAt = Date.now(); WH.recorded = false;
    ensureWhUI();
    page.classList.add("pv-whole-on", "pv-whole-" + mode);
    page.classList.remove("pv-whole-done");
    var res = $("pvWholeResult"); if (res) res.hidden = true;
    wrapTarget();
    var line = $("pvWholeLine");
    if (line) {
      line.innerHTML = "";
      WH.units.forEach(function (u) {
        var sp = document.createElement("span");
        sp.className = "pv-whole-unit"; sp.textContent = u.lineText || u.text;
        line.appendChild(sp);
      });
      line.hidden = !WH.units.length;
    }
    var rd = $("tyReading"); if (rd) rd.hidden = true;
    var ta = $("pvWholeInput");
    if (ta) {
      ta.hidden = false; ta.value = ""; ta.classList.remove("is-bad");
      ta.setAttribute("placeholder", whPlaceholder());
      ta.setAttribute("inputmode", "text");
      ta.setAttribute("aria-label", WH.lang === "zh" ? T("中文输入", "中国語入力") : T("日语输入", "日本語入力"));
      TV.growWh && TV.growWh(ta);
    }
    renderWh();
    if (ta && !isCoarse()) { try { ta.focus(); } catch (e) { } }
  }
  function deactivateWhole() {
    var cls = ["pv-whole-on", "pv-whole-done", "pv-whole-pinyin", "pv-whole-kana", "pv-whole-type", "pv-whole-jp", "pv-whole-uni"];
    if (!WH.on) {
      page.classList.remove.apply(page.classList, cls);
      var rl0 = $("pvRomajiLine"); if (rl0) rl0.hidden = true;
      return;
    }
    WH.on = false; WH.done = false; WH.err = null; WH.jp = null;
    page.classList.remove.apply(page.classList, cls);
    var ta = $("pvWholeInput");
    if (ta) { ta.hidden = true; ta.value = ""; ta.classList.remove("is-bad"); ta.style.height = ""; }
    var line = $("pvWholeLine"); if (line) { line.hidden = true; line.innerHTML = ""; }
    var res = $("pvWholeResult"); if (res) res.hidden = true;
    var rd = $("tyReading"); if (rd) rd.hidden = false;
    var rl = $("pvRomajiLine"); if (rl) rl.hidden = true;
    setHintLine("", false);
  }
  /* ---------- 罗马音行：罗马音档题面（句子下面），按 unit 显示主罗马音 ---------- */
  function ensureRomajiLine() {
    var sent = $("tySentence");
    if (!sent) return null;
    var line = $("pvRomajiLine");
    if (!line) {
      line = document.createElement("div");
      line.id = "pvRomajiLine"; line.className = "pv-romaji-line"; line.setAttribute("aria-hidden", "true");
      line.hidden = true;
    }
    var wl = $("pvWholeLine");
    if (wl && wl.parentNode === sent) {
      if (wl.nextSibling !== line) sent.insertBefore(line, wl.nextSibling);
    } else {
      var rd = $("tyReading");
      if (rd && rd.parentNode === sent) { if (rd.nextSibling !== line) sent.insertBefore(line, rd.nextSibling); }
      else if (line.parentNode !== sent) sent.appendChild(line);
    }
    return line;
  }
  function syncRomajiLine(S, it) {
    var line = ensureRomajiLine();
    if (!line) return;
    var res = $("tyResult"), resU = $("pvWholeResult");
    var resultShown = (res && !res.hidden) || (resU && !resU.hidden);
    /* 日语打字档：句子下面同时有假名行与罗马音行 */
    var show = !!(it && S && S.lang === "ja" && activeMode === "type" && S.form !== "hand" && !resultShown);
    var units = it && it.units ? it.units : [];
    if (!show || !units.length) { line.hidden = true; return; }
    var key = String(it.id || it.display || "") + "|" + units.length;
    if (line.__key !== key) {
      line.__key = key;
      line.innerHTML = "";
      units.forEach(function (u) {
        var sp = document.createElement("span");
        sp.className = "pv-romaji-unit";
        var alts = u.alts || [];
        sp.textContent = alts.length ? String(alts[0]) : String(u.kana || "");
        line.appendChild(sp);
      });
    }
    line.hidden = false;
    var cur = 0;
    if (WH.on && WH.jp) cur = WH.jp.u;
    else if (S.feed && typeof S.feed.unit === "number" && S.feed.unit >= 0) cur = S.feed.unit;
    Array.prototype.forEach.call(line.children, function (el, i) {
      el.classList.toggle("is-done", i < cur);
      el.classList.toggle("is-cur", i === cur);
      el.classList.toggle("is-bad", !!(WH.on && WH.err && WH.err.u === i));
    });
  }

  function resultErrorCount() {
    var el = $("tyErr");
    if (!el) return 0;
    var n = parseInt(String(el.textContent || "").replace(/[^\d]/g, ""), 10);
    return isFinite(n) ? n : 0;
  }
  function syncUi() {
    var res = $("tyResult");
    if (res) {
      var flag = $("tyResultFlag");
      if (!res.hidden) {
        if (flag && flag.getAttribute("data-pv") !== "1") {
          var ok = flag.classList.contains("is-ok") && resultErrorCount() === 0;
          var errn = resultErrorCount();
          flag.textContent = ok ? T("对了", "できました") : T("有错 · 打错 " + errn + " 次", "誤り · " + errn + " 回");
          flag.setAttribute("data-pv", "1");
        }
      } else if (flag && flag.getAttribute("data-pv")) {
        flag.removeAttribute("data-pv");
      }
    }
    if (WH.on) {
      var tg = $("tyTarget");
      if (tg && !tg.querySelector(".pv-whole-ch") && WH.entries.length) {
        wrapTarget();
        renderWh();
      }
    }
  }

  window.addEventListener("resize", function () { TV.growWh && TV.growWh($("pvWholeInput")); });
  /* 控制器模式下，聚焦始终留在自己的输入框（避免按键落到原生罗马音引擎） */
  document.addEventListener("click", function (ev) {
    if (!WH.on || WH.done) return;
    var ta = $("pvWholeInput");
    if (!ta || ta.hidden) return;
    var t = ev.target;
    if (!t || t === ta) return;
    if (t.closest && t.closest("button, a, input, textarea, select, [data-act], #pvModes, #pvWholeResult")) return;
    if (t.closest && (t.closest("#tyPractice") || t.closest("#tySentence") || t.closest("#tyInputBar"))) {
      ev.stopPropagation(); ev.preventDefault();
      try { ta.focus(); } catch (e) { }
    }
  }, true);
  document.addEventListener("keydown", function (ev) {
    if (!WH.on || WH.done) return;
    var ta = $("pvWholeInput");
    if (!ta || ta.hidden) return;
    if (ev.target === ta) return;
    if (ev.target && ev.target.closest && ev.target.closest("button, a, input, textarea, select, [contenteditable]")) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key.length !== 1 && ev.key !== "Backspace") return;
    ev.preventDefault();
    try { ta.focus(); } catch (e) { }
  }, true);
  /* ---------- 主循环 ---------- */
  var lastUILang = null, lastKey = null, lastIdxStore = "";
  function tick() {
    var S = hostState();
    if (!S) return;
    ensureStarted(S);
    var lg = S.lang === "zh" ? "zh" : "ja";
    if (uiLang() !== lastUILang) {
      lastUILang = uiLang();
      refreshLabels();
      renderModes(lg);
    }
    var it = S.current;
    var key = it ? ((it.id || it.display) + "|" + lg) : "";
    if (key && key !== lastKey) onItem(S, lg, key);
    if (EMBED && it && S.index >= 0 && S.items && S.items[S.index] === it) {
      var ik = lg + ":" + S.index;
      if (ik !== lastIdxStore) { lastIdxStore = ik; storeIdxFor(lg, S.index); }
    }
    syncUi();
    if (window.__tyUniHw) window.__tyUniHw.sync(S, it);
    syncRomajiLine(S, it);
    if (EMBED && window.__tyUniHome) window.__tyUniHome.syncLang();
  }

  ensureModeBar();
  if (EMBED && window.__tyUniHome) window.__tyUniHome.init();
  if (UIObj && UIObj.onChange) {
    try {
      UIObj.onChange(function () {
        lastUILang = null;
        refreshLabels();
        var S = hostState();
        if (S) renderModes(S.lang === "zh" ? "zh" : "ja");
      });
    } catch (e) { }
  }
  setInterval(tick, 160);
  tick();
})();
