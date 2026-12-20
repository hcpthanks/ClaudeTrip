/* 打字页交互（W81 / S2 UI 重做）：读题 / 输入 / 判分 / 记录 / 错题本 / 选题弹层。
   DOM id 与存储键沿用 W80；判分函数在 typing-engine.js（window.TypingEngine）。 */
(function () {
  "use strict";
  var TE = window.TypingEngine;
  var UI = window.UI;
  var API = typeof window.TYPING_API === "string" ? window.TYPING_API : "";
  var WRONG_KEY = "jp-typing-wrong-v1", PENDING_KEY = "jp-typing-pending-v1";
  var THEME_KEY = "jp-theme-dark", PAGE = 50;
  var localish = location.protocol === "file:" || location.hostname === "127.0.0.1" || location.hostname === "localhost";
  if (localish) API = "http://127.0.0.1:8787";
  var S = {
    lang: "ja", items: [], byId: {}, meta: null, current: null, index: -1,
    feed: null, typed: "", startedAt: 0, done: false, composing: false, cont: true,
    loadToken: 0, pickerOpen: false, filter: "all", query: "", shown: [], rendered: 0,
    seen: {}, last: null
  };
  /* W83：常驻「问」入口在 typing_ask.js（单独文件，避免本文件超过 800 行），这里只暴露它需要的状态与工具 */
  window.__typingHost = { state: function () { return S; }, api: function () { return API; }, token: getToken, t: T };
  function refreshAsk() { if (window.TypingAsk && window.TypingAsk.refresh) window.TypingAsk.refresh(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return UI && UI.t ? UI.t(zh, ja) : zh; }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function isCoarse() { return !!(window.matchMedia && matchMedia("(pointer: coarse)").matches); }
  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function getToken() { try { return localStorage.getItem("jp-token") || ""; } catch (e) { return ""; } }
  function fmtClock(ms) {
    var sec = Math.max(0, Math.floor((ms || 0) / 1000));
    return Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2);
  }
  function setHint(text, tone) {
    var el = $("tyStatus");
    el.textContent = text || "";
    el.className = "ty-hint" + (tone === "warn" ? " is-warn" : "");
  }
  function defaultHint() {
    if (S.lang === "zh") return T("把这一句打完，点「提交」或按 Enter。", "この文を打ち終えたら「提出」か Enter。");
    return T("用英文键输入，切到输入法时这里会提示", "英字キーで入力。IME のときはここに表示します。");
  }
  function imeHint() { return T("请把输入法切到英文状态。", "IME を英字に切り替えてください。"); }
  function setTopStats(ms, acc, cpm) {
    $("tyClock").textContent = fmtClock(ms || 0);
    $("tyTopAcc").textContent = acc == null ? "—" : Math.round(acc) + "%";
    $("tyTopCpm").textContent = cpm == null ? "— CPM" : Math.round(cpm) + " CPM";
  }
  function updateTopLive() {
    var st = S.feed;
    $("tyTopAcc").textContent = (st && st.totalKeys) ? Math.round(st.correctKeys / st.totalKeys * 100) + "%" : "—";
  }
  /* ---------- 深浅主题：沿用阅读页的 jp-theme-dark；没存过就跟随系统 ---------- */
  function applySavedTheme() {
    var v = null;
    try { v = localStorage.getItem(THEME_KEY); } catch (e) {}
    document.body.classList.toggle("dark", v === "1");
    document.body.classList.toggle("ty-light", v === "0");
  }
  function isDarkNow() {
    if (document.body.classList.contains("dark")) return true;
    if (document.body.classList.contains("ty-light")) return false;
    return !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  }
  function toggleTheme() {
    var next = isDarkNow() ? "0" : "1";
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    document.body.classList.toggle("dark", next === "1");
    document.body.classList.toggle("ty-light", next === "0");
    $("tyTheme").setAttribute("aria-pressed", next === "1" ? "true" : "false");
  }
  /* ---------- 顶栏 / 题库 ---------- */
  function setActiveTab() {
    var tabs = document.querySelectorAll("#tyLang .ty-tab");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute("aria-pressed", tabs[i].getAttribute("data-lang") === S.lang ? "true" : "false");
    }
  }
  function renderMeta() {
    if (!S.meta) return;
    var total = S.items.length;
    if (S.current && S.index >= 0) {
      $("tyMeta").textContent = S.meta.title + " · " +
        T("第 " + (S.index + 1) + " / " + total + " 句", (S.index + 1) + " / " + total + " 文");
    } else {
      $("tyMeta").textContent = S.meta.title + " · " + T(total + " 句", total + " 文");
    }
    $("tyPickBook").textContent = S.meta.title + " · " + (S.meta.author || "") + " · " +
      T(total + " 句", total + " 文");
  }
  function showEmpty(text, withPick) {
    $("tyEmpty").hidden = false; $("tyEmptyText").textContent = text; $("tyEmptyPick").hidden = !withPick;
    $("tyPractice").hidden = true; $("tyResult").hidden = true;
  }
  function hideEmpty() { $("tyEmpty").hidden = true; }
  function loadLang(lang, opts) {
    opts = opts || {};
    S.lang = lang;
    S.current = null;
    S.index = -1;
    S.done = false;
    S.feed = null;
    S.typed = "";
    S.startedAt = 0;
    S.query = "";
    S.filter = "all";
    setActiveTab();
    closePicker();
    hideEmpty();
    $("tyPractice").hidden = true;
    $("tyResult").hidden = true;
    S.last = null;
    refreshAsk();
    $("tyMeta").textContent = T("正在翻题库……", "問題を読み込み中……");
    $("tyBar").style.width = "0%";
    setTopStats(0, null, null);
    setHint(T("正在翻题库……", "問題を読み込み中……"), "normal");
    var token = (S.loadToken = S.loadToken + 1);
    fetch("assets/typing/items_" + lang + ".json").then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.json();
    }).then(function (data) {
      if (token !== S.loadToken) return;
      onLoaded(data, opts);
    }).catch(function () {
      if (token !== S.loadToken) return;
      $("tyMeta").textContent = T("题库没加载出来，刷新一下再试。", "問題集を読み込めませんでした。更新してからもう一度。");
      setHint("", "normal");
      showEmpty(T("题库没加载出来，刷新一下再试。", "問題集を読み込めませんでした。更新してからもう一度。"), false);
    });
  }
  function onLoaded(data, opts) {
    S.meta = data;
    S.items = data.items || [];
    S.byId = {};
    S.items.forEach(function (it) { S.byId[it.id] = it; });
    renderMeta();
    renderWrong();
    if (opts.item) {
      if (S.byId[opts.item]) { startItem(S.byId[opts.item]); return; }
      unmatchedText();
      return;
    }
    if (opts.text) {
      if (startByText(opts.text)) return;
      unmatchedText();
      return;
    }
    openPicker();
  }
  function unmatchedText() {
    var msg = T("这句还没有打字题。点「选题」挑一句。", "この文にはまだ問題がありません。「選ぶ」から選んでください。");
    setHint(msg, "normal"); showEmpty(msg, true);
  }
  function startByText(text) {
    var raw = String(text || "");
    var hits = [];
    S.items.forEach(function (it) {
      if (!hits.length && TE.normalize(it.display) === TE.normalize(raw)) hits.push(it);
    });
    if (!hits.length) {
      var parts = raw.split(/[。！？!?]/).map(function (s) { return TE.normalize(s); })
        .filter(function (s) { return s.length >= 4; });
      parts.forEach(function (p) {
        S.items.forEach(function (it) {
          if (hits.indexOf(it) < 0 && TE.normalize(it.display) === p) hits.push(it);
        });
      });
    }
    if (!hits.length) return false;
    startItem(hits[0]);
    return true;
  }
  /* ---------- 选题弹层 ---------- */
  function openPicker() {
    S.pickerOpen = true; if (!S.current) setHint("", "normal");
    $("tyPicker").hidden = false;
    $("tyPickBtn").setAttribute("aria-expanded", "true");
    renderPickerFilter();
    renderList(true);
    $("tySearch").value = S.query;
    setTimeout(function () {
      try { if (document.activeElement === document.body) $("tySearch").focus(); } catch (e) {}
    }, 0);
  }
  function closePicker() {
    S.pickerOpen = false;
    $("tyPicker").hidden = true;
    $("tyPickBtn").setAttribute("aria-expanded", "false");
  }
  function renderPickerFilter() {
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-pressed", chips[i].getAttribute("data-f") === S.filter ? "true" : "false");
    }
  }
  function currentFiltered() {
    var q = TE.normalize(S.query || "");
    var wrong = readJSON(WRONG_KEY, {})[S.lang] || {};
    return S.items.filter(function (it) {
      if (S.filter === "wrong" && !wrong[it.id]) return false;
      if (!q) return true;
      if (TE.normalize(it.display).indexOf(q) >= 0) return true;
      return !!(it.reading && it.reading.indexOf(q) >= 0);
    });
  }
  function listRow(it, i, wrong) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ty-item";
    b.setAttribute("data-id", it.id);
    var txt = document.createElement("span");
    txt.className = "ty-item-t";
    txt.textContent = (i + 1) + ". " + it.display;
    var dot = document.createElement("span");
    dot.className = "ty-item-d" + (wrong[it.id] ? " is-wrong" : (S.seen[it.id] ? " is-seen" : ""));
    dot.title = wrong[it.id] ? T("错题", "間違い") : (S.seen[it.id] ? T("已练", "練習済み") : "");
    dot.setAttribute("aria-hidden", dot.title ? "false" : "true");
    b.appendChild(txt);
    b.appendChild(dot);
    b.addEventListener("click", function () { startItem(it); });
    return b;
  }
  function renderList(reset) {
    var box = $("tyList");
    if (reset) {
      box.textContent = "";
      S.rendered = 0;
      S.shown = currentFiltered();
      if (!S.shown.length) {
        var p = document.createElement("p");
        p.className = "ty-crumb";
        p.textContent = T("没有匹配的句子。", "該当する文がありません。");
        box.appendChild(p);
        return;
      }
    }
    var wrong = readJSON(WRONG_KEY, {})[S.lang] || {};
    var end = Math.min(S.rendered + PAGE, S.shown.length);
    for (var i = S.rendered; i < end; i++) box.appendChild(listRow(S.shown[i], i, wrong));
    S.rendered = end;
  }
  /* ---------- 练习舞台 ---------- */
  function startItem(it) {
    if (!it) return;
    closePicker();
    hideEmpty();
    S.current = it;
    S.index = S.items.indexOf(it);
    S.done = false;
    S.typed = "";
    S.startedAt = 0;
    S.feed = null;
    S.composing = false;
    S.last = null;
    refreshAsk();
    $("tyResult").hidden = true;
    $("tyPractice").hidden = false;
    $("tyPractice").classList.remove("is-wrong");
    $("tyTarget").setAttribute("lang", S.lang === "zh" ? "zh-CN" : "ja");
    $("tyTarget").textContent = it.display;
    fitTarget();
    $("tyBar").style.width = (S.index >= 0 ? Math.round((S.index + 1) / Math.max(1, S.items.length) * 100) : 0) + "%";
    renderMeta();
    setTopStats(0, null, null);
    setHint(defaultHint(), "normal");
    var input = $("tyInput");
    var units = $("tyUnits");
    var alias = $("tyAlias");
    input.value = "";
    if (S.lang === "ja") {
      S.feed = { unit: 0, typed: "", totalKeys: 0, correctKeys: 0, errors: 0, done: false };
      units.hidden = false;
      $("tySubmit").hidden = true;
      $("tyZhCount").hidden = true;
      input.rows = 1;
      var overlay = isCoarse();
      input.hidden = !overlay;
      input.classList.toggle("ty-overlay", overlay);
      renderUnits();
      focusStage();
    } else {
      units.hidden = true;
      units.textContent = "";
      alias.hidden = true;
      alias.textContent = "";
      input.hidden = false;
      input.classList.remove("ty-overlay");
      input.rows = 3;
      $("tySubmit").hidden = false;
      $("tyZhCount").hidden = false;
      updateZhCount("");
      focusStage();
    }
    syncUrl(it);
  }
  function fitTarget() {
    var el = $("tyTarget");
    el.classList.remove("is-long");
    var lh = parseFloat(getComputedStyle(el).lineHeight) || 40;
    if (el.clientHeight > lh * 2.5) el.classList.add("is-long");
  }
  function focusStage() {
    if (S.lang === "ja" && !isCoarse()) {
      try { $("tyPractice").focus({ preventScroll: true }); } catch (e) { $("tyPractice").focus(); }
    } else {
      try { $("tyInput").focus({ preventScroll: true }); } catch (e) { $("tyInput").focus(); }
    }
  }
  function syncUrl(it) {
    var q = "?lang=" + S.lang + (it ? "&item=" + encodeURIComponent(it.id) : "");
    try { history.replaceState(null, "", location.pathname + q); } catch (e) {}
  }
  /* ---------- 日语：单元条 / 读音行 / 别名提示 ---------- */
  function renderUnits() {
    var box = $("tyUnits");
    var st = S.feed;
    box.textContent = "";
    S.current.units.forEach(function (u, i) {
      var span = document.createElement("span");
      span.className = "ty-unit" + (i < st.unit ? " done" : (i === st.unit ? " cur" : ""));
      var kana = document.createElement("i");
      kana.textContent = u.kana;
      var rom = document.createElement("b");
      rom.textContent = u.alts[0] || "";
      span.appendChild(kana);
      span.appendChild(rom);
      box.appendChild(span);
    });
    renderReading();
    renderAlias();
    var cur = box.querySelector(".ty-unit.cur");
    if (cur && box.scrollWidth > box.clientWidth + 4) {
      var left = cur.offsetLeft - box.clientWidth / 2 + cur.clientWidth / 2;
      if (left > 0) box.scrollLeft = left;
    }
  }
  function renderReading() {
    var el = $("tyReading");
    if (S.lang !== "ja" || !S.current || !S.current.reading) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = "";
    var units = S.current.units, st = S.feed;
    var joined = units.map(function (u) { return u.kana; }).join("");
    if (joined !== S.current.reading) { el.textContent = S.current.reading; return; }
    units.forEach(function (u, i) {
      var sp = document.createElement("span");
      if (i < st.unit) sp.className = "is-done";
      else if (i === st.unit) sp.className = "is-cur";
      sp.textContent = u.kana;
      el.appendChild(sp);
    });
  }
  function renderAlias() {
    var el = $("tyAlias");
    var st = S.feed;
    if (S.lang !== "ja" || !S.current || !st || st.done || st.unit >= S.current.units.length) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    var u = S.current.units[st.unit];
    el.hidden = false;
    el.textContent = "";
    var b = document.createElement("b");
    b.textContent = u.alts[0] || "";
    el.appendChild(b);
    if (u.alts.length > 1) {
      var rest = document.createElement("span");
      rest.textContent = " · " + u.alts.slice(1).join(" · ");
      el.appendChild(rest);
    }
  }
  function flashWrong() {
    var card = $("tyPractice");
    card.classList.remove("is-wrong");
    void card.offsetWidth;
    card.classList.add("is-wrong");
    setTimeout(function () { card.classList.remove("is-wrong"); }, 200);
  }
  function press(ch) {
    if (!S.current || S.done || !S.feed) return;
    if (!S.startedAt) S.startedAt = now();
    S.typed += ch;
    var r = TE.feed(S.feed, S.current.units, ch);
    S.feed = r.state;
    if (!r.ok) {
      flashWrong();
      setHint(T("这一键不对，再看一眼假名。", "そのキーは違います。かなを見直してください。"), "warn");
    } else {
      setHint(defaultHint(), "normal");
    }
    renderUnits();
    updateTopLive();
    if (S.feed.done) finishJa();
  }
  function finishJa() {
    S.done = true;
    var st = S.feed;
    var ms = Math.max(1, now() - (S.startedAt || now()));
    var acc = st.totalKeys ? (st.correctKeys / st.totalKeys * 100) : 0;
    var res = {
      accuracy: round2(acc),
      matched: st.unit,
      errors: st.errors,
      cpm: Math.round(st.unit / Math.max(ms / 60000, 1e-6)),
      durationMs: ms,
      ops: null
    };
    showResult(res, S.typed);
  }
  /* ---------- 中文：逐字高亮 / 计数 / 提交 ---------- */
  function updateZhCount(text) {
    if (!S.current) return;
    var exp = TE.splitGraphemes(TE.normalize(S.current.display), "zh");
    var typed = TE.splitGraphemes(TE.normalize(text || ""), "zh");
    $("tyZhCount").textContent = T("已输入 " + typed.length + " / " + exp.length + " 字",
      "入力済み " + typed.length + " / " + exp.length + " 文字");
    renderZhTarget(text || "");
  }
  function renderZhTarget(text) {
    var el = $("tyTarget");
    if (!S.current) return;
    var loc = "zh";
    var expected = TE.splitGraphemes(TE.normalize(S.current.display), loc);
    var typed = TE.splitGraphemes(TE.normalize(text || ""), loc);
    var common = 0;
    while (common < typed.length && common < expected.length && typed[common] === expected[common]) common++;
    var cursor = Math.min(typed.length, expected.length);
    el.textContent = "";
    var gi = 0;
    TE.splitGraphemes(String(S.current.display), loc).forEach(function (ch) {
      var sp = document.createElement("span");
      if (!TE.normalize(ch)) {
        sp.className = "ty-ch is-punct";
        sp.textContent = ch;
      } else {
        var cls = "ty-ch";
        if (gi < common) cls += " is-done";
        else if (gi === cursor) cls += " is-cur";
        else if (gi < typed.length) cls += " is-bad";
        sp.className = cls;
        sp.textContent = ch;
        gi++;
      }
      el.appendChild(sp);
    });
  }
  function submitZh() {
    if (!S.current || S.done || S.lang !== "zh") return;
    var text = $("tyInput").value;
    if (!text.trim()) {
      setHint(T("先输入这句再提交", "文を入力してから提出してください"), "warn");
      return;
    }
    S.done = true;
    var ms = Math.max(1, now() - (S.startedAt || now()));
    var sc = TE.score(S.current.display, text, "zh");
    var res = {
      accuracy: sc.accuracy,
      matched: sc.matched,
      errors: sc.errors,
      cpm: Math.round(sc.matched / Math.max(ms / 60000, 1e-6)),
      durationMs: ms,
      ops: sc.ops
    };
    showResult(res, text);
  }
  /* ---------- 结果 ---------- */
  function isWrong(res) { return res.errors > 0 || res.accuracy < 90; }
  function showResult(res, typedText) {
    $("tyPractice").hidden = true;
    $("tyResult").hidden = false;
    $("tyAcc").textContent = Math.round(res.accuracy) + "%";
    $("tyTime").textContent = (res.durationMs / 1000).toFixed(1) + "s";
    $("tyCpm").textContent = String(res.cpm);
    $("tyErr").textContent = String(res.errors);
    if (res.ops) renderDiff(res.ops);
    else {
      $("tyDiff").textContent = T("错键 " + res.errors + " · 完成 " + res.matched + " 个单元",
        "誤キー " + res.errors + " · " + res.matched + " ユニット完了");
    }
    if (S.current && S.current.translation) {
      $("tyTr").hidden = false;
      $("tyTr").textContent = S.current.translation;
    } else {
      $("tyTr").hidden = true;
      $("tyTr").textContent = "";
    }
    var wrong = isWrong(res);
    $("tyResultFlag").textContent = wrong ? T("已记入错题本", "間違い帳に記録しました") : T("这句过了", "この文は合格");
    $("tyResultFlag").classList.toggle("is-ok", !wrong);
    setTopStats(res.durationMs, res.accuracy, res.cpm);
    setHint(T("Enter 下一句 · Esc 重做", "Enter で次の文 · Esc でもう一度"), "normal");
    S.last = { itemId: S.current ? S.current.id : "", typed: String(typedText || "").slice(0, 400),
      errors: res.errors, accuracy: Math.round(res.accuracy) };
    refreshAsk();
    record(S.current, res, typedText, wrong);
    try { (S.cont ? $("tyNext") : $("tyResult")).focus(); } catch (e) {}
  }
  function renderDiff(ops) {
    var box = $("tyDiff");
    box.textContent = "";
    ops.forEach(function (op) {
      var s = document.createElement("span");
      s.className = "ty-op ty-" + op.type;
      if (op.type === "match") s.textContent = op.e;
      else if (op.type === "replace") s.textContent = op.e + "→" + op.a;
      else if (op.type === "missing") s.textContent = op.e + "·漏";
      else s.textContent = op.a + "·多";
      box.appendChild(s);
    });
  }
  function goNext() {
    if (!S.items.length) return;
    var next = S.items[(S.index + 1) % S.items.length];
    startItem(next);
  }
  /* ---------- 记录 / 错题本 / 提交 ---------- */
  function record(item, res, typedText, wrong) {
    var store = readJSON(WRONG_KEY, {});
    if (!store[S.lang]) store[S.lang] = {};
    if (wrong) {
      var cur = store[S.lang][item.id] || { n: 0 };
      store[S.lang][item.id] = { n: (cur.n || 0) + 1, last: Date.now() };
    } else {
      delete store[S.lang][item.id];
    }
    writeJSON(WRONG_KEY, store);
    S.seen[item.id] = true;
    renderWrong();
    submitAttempt(item, res, typedText);
  }
  function renderWrong() {
    var store = readJSON(WRONG_KEY, {});
    var mine = store[S.lang] || {};
    var box = $("tyWrongList");
    box.textContent = "";
    var shown = 0;
    Object.keys(mine).forEach(function (id) {
      var it = S.byId[id];
      if (!it) return;
      shown++;
      var row = document.createElement("button");
      row.type = "button";
      row.className = "ty-item";
      row.textContent = it.display;
      row.addEventListener("click", function () { startItem(it); });
      box.appendChild(row);
    });
    $("tyWrong").hidden = shown === 0;
    $("tyWrongMeta").textContent = shown ? T(shown + " 句", shown + " 文") : "";
  }
  function startWrongPractice() {
    var mine = readJSON(WRONG_KEY, {})[S.lang] || {};
    var ids = Object.keys(mine);
    for (var i = 0; i < ids.length; i++) {
      if (S.byId[ids[i]]) { startItem(S.byId[ids[i]]); return; }
    }
  }
  function uuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function send(payload, tok) {
    return fetch(API + "/typing/attempts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + tok },
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    });
  }
  function queuePending(payload) {
    var list = readJSON(PENDING_KEY, []);
    list.push(payload);
    if (list.length > 200) list = list.slice(list.length - 200);
    writeJSON(PENDING_KEY, list);
  }
  function flushPending() {
    var tok = getToken();
    var list = readJSON(PENDING_KEY, []);
    if (!tok || !list.length) return;
    list.forEach(function (p) {
      send(p, tok).then(function () {
        var left = readJSON(PENDING_KEY, []).filter(function (x) { return x.idem_key !== p.idem_key; });
        writeJSON(PENDING_KEY, left);
      }).catch(function () {});
    });
  }
  function submitAttempt(item, res, typedText) {
    var tok = getToken();
    if (!tok) return;
    var payload = {
      item_id: item.id,
      sentence_id: item.sentence_id,
      skill: "write",
      lang: S.lang,
      mode: S.lang === "ja" ? "romaji" : "direct",
      input_text: String(typedText || "").slice(0, 2000),
      duration_ms: Math.max(1, Math.round(res.durationMs)),
      accuracy: res.accuracy,
      cpm: res.cpm,
      errors: res.errors,
      idem_key: uuid()
    };
    send(payload, tok).catch(function () { queuePending(payload); });
  }
  /* ---------- 键盘 ---------- */
  function typingTarget(el) {
    if (!el) return true;
    if (el === $("tyInput")) return S.lang === "ja";
    var tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return false;
    if (el.isContentEditable) return false;
    return true;
  }
  function onJaKey(e) {
    if (!S.current) return;
    if (e.isComposing || e.keyCode === 229) {
      if (!S.done && typingTarget(e.target)) setHint(imeHint(), "warn");
      return;
    }
    if (S.done) {
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && S.cont) {
        e.preventDefault();
        goNext();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Dead" || !e.key || e.key.length !== 1) return;
    if (!typingTarget(e.target)) return;
    e.preventDefault();
    press(e.key.toLowerCase());
  }
  function onZhDocKey(e) {
    if (e.target === $("tyInput") || e.key !== "Enter") return;
    if (S.done && S.current && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && S.cont) {
      e.preventDefault(); goNext();
    }
  }
  function onKeyDown(e) {
    if (e.key === "Escape" || e.key === "Esc") {
      if (e.isComposing || S.composing) return;
      if (window.TypingAsk && window.TypingAsk.handleKey && window.TypingAsk.handleKey(e)) return;
      if (S.pickerOpen) { e.preventDefault(); closePicker(); return; }
      if (S.current) { e.preventDefault(); startItem(S.current); return; }
    }
    if (window.TypingAsk && window.TypingAsk.isOpen && window.TypingAsk.isOpen()) return;
    if (S.pickerOpen) return;
    if (S.lang === "ja") onJaKey(e);
    else onZhDocKey(e);
  }
  function onCompStart(e) {
    if (S.lang !== "ja" || S.pickerOpen || !S.current || S.done) return;
    if (e.target === $("tySearch") || (e.target && e.target.id === "tyAskInput")) return;
    S.composing = true;
    setHint(imeHint(), "warn");
  }
  function onCompEnd() { S.composing = false; }
  /* ---------- 输入框事件 ---------- */
  function onInput() {
    var input = $("tyInput");
    if (!S.current || S.done) return;
    if (S.lang === "zh") {
      if (!S.startedAt) S.startedAt = now();
      updateZhCount(input.value);
      return;
    }
    if (S.composing) return;
    var v = input.value;
    input.value = "";
    if (!v) return;
    for (var i = 0; i < v.length; i++) {
      var ch = v.charAt(i);
      if (/[A-Za-z]/.test(ch)) press(ch.toLowerCase());
      else if (/[ぁ-んァ-ン一-龥]/.test(ch)) { setHint(imeHint(), "warn"); break; }
    }
  }
  function onInputKeyDown(e) {
    if (S.lang !== "zh" || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (isCoarse()) {
        setHint(T("点「提交」交这一句。", "「提出」を押して送信してください。"), "normal");
        return;
      }
      submitZh();
    }
  }
  function blockPaste(e) {
    e.preventDefault();
    setHint(T("这句要自己打", "この文は自分で打ってください"), "warn");
  }
  function tick() {
    if (!S.current || S.done || !S.startedAt) return;
    $("tyClock").textContent = fmtClock(now() - S.startedAt);
  }
  /* ---------- 绑定 ---------- */
  function bindTop() {
    var tabs = document.querySelectorAll("#tyLang .ty-tab");
    for (var i = 0; i < tabs.length; i++) {
      (function (tab) {
        tab.addEventListener("click", function () {
          var lang = tab.getAttribute("data-lang") === "zh" ? "zh" : "ja";
          try { history.replaceState(null, "", location.pathname + "?lang=" + lang); } catch (e) {}
          loadLang(lang, {});
        });
      })(tabs[i]);
    }
    $("tyPickBtn").addEventListener("click", openPicker);
    $("tyEmptyPick").addEventListener("click", openPicker);
    $("tyTheme").addEventListener("click", toggleTheme);
    $("tyCont").addEventListener("change", function () { S.cont = !!$("tyCont").checked; });
  }
  function bindPicker() {
    $("tyPickClose").addEventListener("click", closePicker);
    $("tyMask").addEventListener("click", closePicker);
    $("tySearch").addEventListener("input", function () {
      S.query = $("tySearch").value || "";
      renderList(true);
    });
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      (function (chip) {
        chip.addEventListener("click", function () {
          S.filter = chip.getAttribute("data-f") === "wrong" ? "wrong" : "all";
          renderPickerFilter();
          renderList(true);
        });
      })(chips[i]);
    }
    $("tyList").addEventListener("scroll", function () {
      var box = $("tyList");
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 40) renderList(false);
    });
  }
  function bindPractice() {
    var input = $("tyInput");
    input.addEventListener("input", onInput);
    input.addEventListener("keydown", onInputKeyDown);
    input.addEventListener("compositionstart", function () {
      S.composing = true;
      if (S.lang === "zh" && S.current && !S.done && !S.startedAt) S.startedAt = now();
      if (S.lang === "ja") setHint(imeHint(), "warn");
    });
    input.addEventListener("compositionend", function () {
      S.composing = false;
      if (S.lang === "ja" && S.current && !S.done) input.value = "";
    });
    input.addEventListener("paste", blockPaste);
    input.addEventListener("drop", blockPaste);
    input.addEventListener("dragover", function (e) { e.preventDefault(); });
    $("tyPractice").addEventListener("click", function (e) {
      var t = e.target;
      if (t && t.closest && t.closest("button,input,textarea,label,a")) return;
      if (S.lang === "ja" && !isCoarse()) {
        try { $("tyPractice").focus({ preventScroll: true }); } catch (err) {}
      } else {
        try { input.focus(); } catch (err) {}
      }
    });
    $("tySubmit").addEventListener("click", submitZh);
    $("tyRetry").addEventListener("click", function () { if (S.current) startItem(S.current); });
    $("tyNext").addEventListener("click", goNext);
    $("tyWrongPractice").addEventListener("click", startWrongPractice);
  }
  function init() {
    applySavedTheme();
    bindTop();
    bindPicker();
    bindPractice();
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    window.addEventListener("resize", fitTarget);
    if (UI && UI.onChange) {
      UI.onChange(function () {
        if (S.meta) renderMeta();
        if (S.current && !S.done) setHint(defaultHint(), "normal");
        renderWrong();
        if (S.pickerOpen) renderList(true);
      });
    }
    setInterval(tick, 500);
    var q = new URLSearchParams(location.search);
    flushPending();
    loadLang(q.get("lang") === "zh" ? "zh" : "ja", { text: q.get("text") || "", item: q.get("item") || "" });
  }
  init();
})();