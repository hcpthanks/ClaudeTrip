/* W80 打字页交互：读题 / 输入 / 判分 / 记录 / 错题本。
   判分函数在 typing-engine.js（window.TypingEngine），本文件只碰 DOM 与存储。 */
(function () {
  "use strict";

  var TE = window.TypingEngine;
  var API = typeof window.TYPING_API === "string" ? window.TYPING_API : "";
  var WRONG_KEY = "jp-typing-wrong-v1";
  var PENDING_KEY = "jp-typing-pending-v1";
  var localish = location.protocol === "file:" || location.hostname === "127.0.0.1" || location.hostname === "localhost";
  if (localish) API = "http://127.0.0.1:8787";

  var S = {
    lang: "ja", items: [], byId: {}, meta: null, current: null, index: -1,
    feed: null, typed: "", startedAt: 0, done: false
  };

  function $(id) { return document.getElementById(id); }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function round2(v) { return Math.round(v * 100) / 100; }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function setStatus(text) { $("tyStatus").textContent = text || ""; }

  function setActiveTab() {
    var tabs = document.querySelectorAll("#tyLang .ty-tab");
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute("data-lang") === S.lang;
      tabs[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function loadLang(lang, text) {
    S.lang = lang;
    S.current = null;
    S.done = false;
    setActiveTab();
    setStatus("");
    $("tyPractice").hidden = true;
    $("tyResult").hidden = true;
    $("tyList").textContent = "";
    $("tyMeta").textContent = "…";
    fetch("assets/typing/items_" + lang + ".json").then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.json();
    }).then(function (data) {
      S.meta = data;
      S.items = data.items || [];
      S.byId = {};
      S.items.forEach(function (it) { S.byId[it.id] = it; });
      $("tyMeta").textContent = data.title + " · " + data.author + " · " + S.items.length + " 句";
      renderList();
      renderWrong();
      if (text) startByText(text);
    }).catch(function () {
      $("tyMeta").textContent = "题库加载失败，请刷新重试";
    });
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
    if (hits.length) { startItem(hits[0]); return; }
    setStatus("这句还没有打字题（当前题库来自《" + ((S.meta && S.meta.title) || "") + "》）");
  }

  function renderList() {
    var box = $("tyList");
    box.textContent = "";
    S.items.forEach(function (it, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ty-item";
      b.textContent = (i + 1) + ". " + it.display;
      b.addEventListener("click", function () { startItem(it); });
      box.appendChild(b);
    });
  }

  function startItem(it) {
    S.current = it;
    S.index = S.items.indexOf(it);
    S.done = false;
    S.typed = "";
    S.startedAt = 0;
    S.feed = null;
    $("tyResult").hidden = true;
    $("tyPractice").hidden = false;
    $("tyTarget").textContent = it.display;
    $("tyReading").textContent = it.reading || "";
    $("tyReading").hidden = !it.reading;
    $("tyClock").textContent = "0.0s";
    setStatus("");
    var input = $("tyInput");
    var submit = $("tySubmit");
    var units = $("tyUnits");
    if (S.lang === "ja") {
      S.feed = { unit: 0, typed: "", totalKeys: 0, correctKeys: 0, errors: 0, done: false };
      units.hidden = false;
      input.hidden = true;
      submit.hidden = true;
      renderUnits();
    } else {
      units.hidden = true;
      units.textContent = "";
      input.hidden = false;
      submit.hidden = false;
      input.value = "";
      try { input.focus(); } catch (e) {}
    }
  }

  function renderUnits() {
    var box = $("tyUnits");
    var st = S.feed;
    box.textContent = "";
    S.current.units.forEach(function (u, i) {
      var span = document.createElement("span");
      var cls = "ty-unit";
      if (i < st.unit) cls += " done";
      else if (i === st.unit) cls += " cur";
      span.className = cls;
      var kana = document.createElement("i");
      kana.textContent = u.kana;
      var rom = document.createElement("b");
      rom.textContent = u.alts[0] || "";
      span.appendChild(kana);
      span.appendChild(rom);
      span.title = u.alts.join(" / ");
      box.appendChild(span);
    });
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
    if (!r.ok) flashWrong();
    renderUnits();
    if (S.feed.done) finishJa();
  }

  function onKeyDown(e) {
    if (S.lang !== "ja" || !S.current || S.done) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Dead" || !e.key || e.key.length !== 1) return;
    e.preventDefault();
    press(e.key.toLowerCase());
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
    showResult(res);
    record(S.current, res, S.typed);
  }

  function submitZh() {
    if (!S.current || S.done || S.lang !== "zh") return;
    var text = $("tyInput").value;
    if (!text.trim()) { setStatus("先输入这句再提交"); return; }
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
    showResult(res);
    record(S.current, res, text);
  }

  function showResult(res) {
    $("tyPractice").hidden = true;
    $("tyResult").hidden = false;
    $("tyAcc").textContent = Math.round(res.accuracy) + "%";
    $("tyTime").textContent = (res.durationMs / 1000).toFixed(1) + "s";
    $("tyCpm").textContent = String(res.cpm);
    $("tyErr").textContent = String(res.errors);
    if (res.ops) renderDiff(res.ops);
    else $("tyDiff").textContent = "错键 " + res.errors + " · 完成 " + res.matched + " 个单元";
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

  function record(item, res, typedText) {
    var wrong = res.errors > 0 || res.accuracy < 90;
    var store = readJSON(WRONG_KEY, {});
    if (!store[S.lang]) store[S.lang] = {};
    if (wrong) {
      var cur = store[S.lang][item.id] || { n: 0 };
      store[S.lang][item.id] = { n: (cur.n || 0) + 1, last: Date.now() };
    } else {
      delete store[S.lang][item.id];
    }
    writeJSON(WRONG_KEY, store);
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
    $("tyWrongMeta").textContent = shown ? (shown + " 句") : "";
  }

  function startWrongPractice() {
    var store = readJSON(WRONG_KEY, {});
    var mine = store[S.lang] || {};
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
    var tok = "";
    try { tok = localStorage.getItem("jp-token") || ""; } catch (e) {}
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
    var tok = "";
    try { tok = localStorage.getItem("jp-token") || ""; } catch (e) {}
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

  function tick() {
    if (!S.current || S.done || !S.startedAt) return;
    $("tyClock").textContent = ((now() - S.startedAt) / 1000).toFixed(1) + "s";
  }

  function armStart() {
    if (S.current && !S.done && !S.startedAt) S.startedAt = now();
  }

  function init() {
    var tabs = document.querySelectorAll("#tyLang .ty-tab");
    for (var i = 0; i < tabs.length; i++) {
      (function (tab) {
        tab.addEventListener("click", function () {
          var lang = tab.getAttribute("data-lang") === "zh" ? "zh" : "ja";
          loadLang(lang, "");
          try { history.replaceState(null, "", location.pathname + "?lang=" + lang); } catch (e) {}
        });
      })(tabs[i]);
    }
    $("tySubmit").addEventListener("click", submitZh);
    $("tyRetry").addEventListener("click", function () { if (S.current) startItem(S.current); });
    $("tyNext").addEventListener("click", function () {
      if (S.items.length) startItem(S.items[(S.index + 1) % S.items.length]);
    });
    $("tyWrongPractice").addEventListener("click", startWrongPractice);
    var input = $("tyInput");
    input.addEventListener("compositionstart", armStart);
    input.addEventListener("input", armStart);
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitZh(); }
    });
    document.addEventListener("keydown", onKeyDown);
    setInterval(tick, 500);
    var q = new URLSearchParams(location.search);
    flushPending();
    loadLang(q.get("lang") === "zh" ? "zh" : "ja", q.get("text") || "");
  }

  init();
})();
