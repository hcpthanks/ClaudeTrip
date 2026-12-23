/* 打字页交互（W81 / S2；W87 体验改造）：读题 / 输入 / 判分 / 记录 / 错题本 / 方式条。
   DOM id 与存储键沿用 W80；判分函数在 typing-engine.js（window.TypingEngine），
   选题弹层 typing_picker.js、屏幕键盘 typing_keyboard.js、かな整句 typing_kana.js、
   本机临时题 typing_adhoc.js。 */
(function () {
  "use strict";
  var TE = window.TypingEngine;
  var UI = window.UI;
  var KN = window.TypingKana;
  var KB = window.TypingKeyboard;
  var PK = window.TypingPicker;
  var AD = window.TypingAdhoc;
  var WH = window.TypingWhole;
  var MD = window.TypingModes;
  var RS = window.TypingResult;
  var WR = window.TypingWrong;
  var RV = window.TypingReview, HW = window.TypingHandwrite, TS = window.TypingSet;
  var HM = window.TypingWelcome;
  var SB = window.TypingSubmit;
  var VP = window.TypingViewport;
  var API = typeof window.TYPING_API === "string" ? window.TYPING_API : "";
  var WRONG_KEY = "jp-typing-wrong-v1";
  var THEME_KEY = "jp-theme-dark", HINT_KEY = "jp-typing-hint-v1", IM_KEY = "jp-typing-im";
  var PAGE = 50;
  var localish = location.protocol === "file:" || location.hostname === "127.0.0.1" || location.hostname === "localhost";
  if (localish) API = "http://127.0.0.1:8787";
  var S = {
    lang: "ja", items: [], byId: {}, meta: null, current: null, index: -1,
    feed: null, typed: "", startedAt: 0, done: false, composing: false, cont: true,
    loadToken: 0, pickerOpen: false, pickerTab: "bank", query: "", shown: [], rendered: 0, welcome: false,
    seen: {}, last: null,
    im: "romaji", whole: false, hint: { ja: true, zh: true }, combo: 0,
    queue: null, compEndedAt: -1e9, form: "type",
    quota: { loaded: false, used: 0, limit: 0, left: 0 },
    cloud: { loaded: false, wrong: {}, last: null }
  };
  /* W83：常驻「问」入口在 typing_ask.js（单独文件），这里暴露它需要的状态与工具 */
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
  function setQuota(q) {
    if (!q) return;
    S.quota = { loaded: true, used: Number(q.used) || 0, limit: Number(q.limit) || 0, left: Number(q.left) || 0 };
    var el = $("tyQuota"), sep = $("tyQuotaSep");
    if (el) {
      el.hidden = false;
      el.textContent = T("今日还可练 " + S.quota.left + " / " + S.quota.limit + " 句",
        "今日あと " + S.quota.left + " / " + S.quota.limit + " 文");
    }
    if (sep) sep.hidden = false;
  }
  function quotaExhausted() {
    var limit = S.quota.limit || 10;
    setQuota({ used: limit, limit: limit, left: 0 });
    setHint(T("今天的打字练习次数用完了，明天再来。", "今日の練習回数を使い切りました。また明日。"), "warn");
  }
  function fmtClock(ms) {
    var sec = Math.max(0, Math.floor((ms || 0) / 1000));
    return Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2);
  }
  function hintOn() { return S.hint[S.lang] !== false; }
  function setHint(text, tone) {
    var el = $("tyStatus");
    el.textContent = text || "";
    el.className = "ty-hint" + (tone === "warn" ? " is-warn" : "");
  }
  function defaultHint() {
    if (S.whole && S.lang === "ja") return T("用日语输入法打完这一句，上屏后按「提交」或 Enter。", "日本語 IME で打ち終えたら「提出」か Enter。");
    if (S.lang === "zh") return T("用中文输入法（拼音等）把整句打出来，再点「提交」或按 Enter。", "中国語 IME（ピンインなど）で文を打ち、「提出」か Enter。");
    return T("用英文键输入，切到输入法时这里会提示", "英字キーで入力。IME のときはここに表示します。");
  }
  function imeHint() { return T("请把输入法切到英文状态。", "IME を英字に切り替えてください。"); }
  function setTopStats(ms, acc, cpm) {
    $("tyClock").textContent = fmtClock(ms || 0);
    $("tyTopAcc").textContent = acc == null ? "—" : Math.round(acc) + "%";
    $("tyTopCpm").textContent = cpm == null ? "— CPM" : Math.round(cpm) + " CPM";
  }
  function setCombo(n) {
    var el = $("tyCombo"), sep = $("tyComboSep");
    if (!el) return;
    var show = !!n && S.lang === "ja" && !S.whole;
    el.hidden = !show;
    if (sep) sep.hidden = !show;
    el.textContent = show ? T("连击 " + n, "コンボ " + n) : "";
  }
  function updateTopLive() {
    var st = S.feed;
    $("tyTopAcc").textContent = (st && st.totalKeys) ? Math.round(st.correctKeys / st.totalKeys * 100) + "%" : "—";
  }
  /* ---------- 深浅主题：统一走全站 JPTheme（jp-theme-dark；没存过就跟随系统） ---------- */
  function applySavedTheme() {
    var dark = isDarkNow();
    document.body.classList.toggle("dark", dark);
    var btn = $("tyTheme");
    if (btn) btn.setAttribute("aria-pressed", dark ? "true" : "false");
  }
  function isDarkNow() {
    if (window.JPTheme) return window.JPTheme.isDark();
    var v = null;
    try { v = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (v === "1") return true;
    if (v === "0") return false;
    return !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  }
  function toggleTheme() {
    if (window.JPTheme) window.JPTheme.toggle();
    else {
      var next = isDarkNow() ? "0" : "1";
      try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
      document.documentElement.classList.toggle("theme-dark", next === "1");
      document.documentElement.classList.toggle("theme-light", next !== "1");
      document.body.classList.toggle("dark", next === "1");
    }
    applySavedTheme();
  }
  /* ---------- 顶栏 / 题库 ---------- */
  function setActiveTab() {
    var tabs = document.querySelectorAll("#tyLang .ty-tab");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute("aria-pressed", tabs[i].getAttribute("data-lang") === S.lang ? "true" : "false");
    }
  }
  function renderMeta() { if (HM) HM.meta(); }
  function updateWelcome() { if (HM) HM.update(); }
  function showWelcome() { if (HM) HM.show(); }
  function setWelcomeMode(on) {
    var page = document.querySelector(".ty-page");
    if (page) page.classList.toggle("is-welcome", !!on);
  }
  function showEmpty(text, withPick) {
    S.welcome = false;
    setWelcomeMode(false);
    $("tyWelcome").hidden = true;
    $("tySetSummary").hidden = true;
    $("tyEmpty").hidden = false; $("tyEmptyText").textContent = text; $("tyEmptyPick").hidden = !withPick;
    $("tyPractice").hidden = true; $("tyResult").hidden = true;
  }
  function hideEmpty() { $("tyEmpty").hidden = true; }
  function loadLang(lang, opts) {
    opts = opts || {};
    S.lang = lang;
    S.current = null; S.index = -1; S.done = false; S.feed = null; S.typed = "";
    S.startedAt = 0; S.query = ""; S.filter = "all"; S.queue = null; S.combo = 0; S.whole = false;
    S.composing = false; S.form = "type"; if (HW) HW.leave();
    setActiveTab();
    closePicker();
    hideEmpty();
    S.welcome = false;
    setWelcomeMode(false);
    if ($("tyWelcome")) $("tyWelcome").hidden = true;
    if ($("tySetSummary")) $("tySetSummary").hidden = true;
    $("tyPractice").hidden = true;
    $("tyResult").hidden = true;
    $("tyReading").hidden = true; $("tyReading").textContent = "";
    $("tyTarget").textContent = ""; $("tyTarget").classList.remove("is-long", "has-py");
    $("tyModes").hidden = true;
    S.last = null;
    if (WR) WR.resetCloud();
    refreshAsk();
    setCombo(0);
    if (KB) KB.update();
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
  function findRef(ref) {
    if (!ref) return null;
    for (var i = 0; i < S.items.length; i++) if (S.items[i].sentence_id === ref) return S.items[i];
    return null;
  }
  function onLoaded(data, opts) {
    S.meta = data;
    S.items = data.items || [];
    S.byId = {};
    S.items.forEach(function (it) { S.byId[it.id] = it; });
    renderMeta();
    WR.render();
    if (RV) RV.render();
    WR.refreshProgress();
    if (opts.item) {
      if (S.byId[opts.item]) { startItem(S.byId[opts.item]); return; }
      if (!opts.text && !opts.ref) { unmatchedText(); return; }
    }
    if (opts.ref) {
      var hit = findRef(opts.ref);
      if (hit && (!opts.text || TE.normalize(hit.display) === TE.normalize(opts.text))) { startItem(hit); return; }
    }
    if (opts.text) {
      if (startByText(opts.text)) return;
      if (AD) {
        var ad = AD.make(S.lang, opts.text, opts.src, opts.ref);
        if (ad) { startItem(ad); return; }
      }
      unmatchedText();
      return;
    }
    if (opts.ref) { unmatchedText(); return; }
    if (opts.setRun && TS) { TS.start(opts.setRun.set, opts.setRun.pos || 0); return; }
    if (opts.set) {
      var st = TS ? TS.load() : null;
      if (st && st.id === opts.set && st.items && st.items.length) {
        var sl = st.lang === "zh" ? "zh" : "ja";
        if (sl !== S.lang) { loadLang(sl, { setRun: { set: st, pos: Number(opts.i) || 0 } }); return; }
        TS.start(st, Number(opts.i) || 0);
        return;
      }
      var msg = T("这组练习不在这台设备上。回我的句子重新选一次。",
        "この練習セットはこの端末にありません。マイ文庫で選び直してください。");
      setHint(msg, "warn");
      showEmpty(msg, true);
      return;
    }
    if (opts.openBank) { openPickerTab("bank"); return; }
    showWelcome();
  }
  function unmatchedText() {
    var msg = T("这句还没有打字题。点「选练习」挑一句。", "この文にはまだ問題がありません。「練習を選ぶ」から選んでください。");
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
  function openPicker() { PK.open("bank"); }
  function openPickerTab(tab) { PK.open(tab || "bank"); }
  function closePicker() { PK.close(); }
  function startSet(set, pos) {
    if (!set || !set.items || !set.items.length) return;
    var lang = set.lang === "zh" ? "zh" : "ja";
    if (S.lang !== lang || !S.meta || !S.items.length) {
      loadLang(lang, { setRun: { set: set, pos: Number(pos) || 0 } });
      return;
    }
    if (TS) TS.start(set, Number(pos) || 0);
  }
  function renderModes() { MD.render(); }
  /* ---------- 练习舞台 ---------- */
  function startItem(it, fromQueue) {
    if (!it) return;
    if (fromQueue !== true) S.queue = null;
    closePicker();
    hideEmpty();
    S.welcome = false;
    setWelcomeMode(false);
    if ($("tyWelcome")) $("tyWelcome").hidden = true;
    if ($("tySetSummary")) $("tySetSummary").hidden = true;
    if (it.lang) S.lang = it.lang;
    S.current = it;
    S.index = S.items.indexOf(it);
    S.done = false; S.typed = ""; S.startedAt = 0; S.feed = null; S.composing = false;
    S.last = null; S.combo = 0; S.compEndedAt = -1e9;
    S.wh = { errors: 0, badKey: "", badAt: -1 };
    S.whole = S.lang === "zh" || !!it.adhoc || (S.lang === "ja" && S.im === "kana");
    refreshAsk();
    $("tyResult").hidden = true;
    $("tyPractice").hidden = false;
    $("tyPractice").classList.remove("is-wrong");
    $("tyTarget").setAttribute("lang", S.lang === "zh" ? "zh-CN" : "ja");
    $("tyTarget").classList.remove("is-long", "has-py");
    $("tyTarget").textContent = it.display;
    var q = S.queue, pct = 0;
    if (q && q.items && q.items.length) pct = Math.round(((q.pos || 0) + 1) / q.items.length * 100);
    else if (S.index >= 0) pct = Math.round((S.index + 1) / Math.max(1, S.items.length) * 100);
    $("tyBar").style.width = pct + "%";
    renderMeta();
    setTopStats(0, null, null);
    setCombo(0);
    setHint(defaultHint(), "normal");
    var input = $("tyInput");
    var units = $("tyUnits");
    var alias = $("tyAlias");
    input.value = "";
    input.setAttribute("enterkeyhint", "done");
    if (!S.whole) {
      S.feed = { unit: 0, typed: "", totalKeys: 0, correctKeys: 0, errors: 0, done: false };
      units.hidden = false;
      $("tySubmit").hidden = true;
      $("tyZhCount").hidden = true;
      input.rows = 1;
      var overlay = isCoarse();
      input.hidden = !overlay;
      input.classList.toggle("ty-overlay", overlay);
      input.setAttribute("inputmode", "latin");
      renderUnits();
    } else {
      units.hidden = true; units.textContent = "";
      alias.hidden = true; alias.textContent = "";
      input.hidden = false; input.classList.remove("ty-overlay");
      input.rows = 3;
      input.setAttribute("inputmode", "text");
      $("tySubmit").hidden = false;
      $("tyZhCount").hidden = false;
      if (S.lang === "zh") { $("tyReading").hidden = true; $("tyReading").textContent = ""; }
      WH.updateCount("");
    }
    var hand = S.form === "hand";
    if (hand && HW) HW.enter(it); else if (HW) HW.leave();
    renderModes();
    if (VP) VP.refresh();
    if (KB) KB.update();
    if (hand) { try { document.activeElement && document.activeElement.blur(); } catch (e) {} }
    else { fitTarget(); focusStage(); }
    syncUrl(it);
  }
  function fitTarget() {
    var el = $("tyTarget");
    el.classList.remove("is-long");
    var lh = parseFloat(getComputedStyle(el).lineHeight) || 40;
    if (el.clientHeight > lh * 2.5) el.classList.add("is-long");
  }
  function focusStage() {
    if (S.lang === "ja" && !S.whole && !isCoarse()) {
      try { $("tyPractice").focus({ preventScroll: true }); } catch (e) { $("tyPractice").focus(); }
    } else {
      try { $("tyInput").focus({ preventScroll: true }); } catch (e) { $("tyInput").focus(); }
    }
  }
  function syncUrl(it) {
    var q = "?lang=" + S.lang;
    var qu = S.queue;
    if (qu && qu.kind === "set" && qu.setId) {
      q += "&src=sentencebook&set=" + encodeURIComponent(qu.setId) + "&i=" + (qu.pos || 0);
      try { history.replaceState(null, "", location.pathname + q); } catch (e) {}
      return;
    }
    if (it && it.adhoc) {
      q += "&text=" + encodeURIComponent(it.display.slice(0, 300));
      if (it.src && it.src !== "adhoc") q += "&src=" + encodeURIComponent(it.src);
    } else if (it) {
      q += "&item=" + encodeURIComponent(it.id);
    }
    if (S.lang === "ja" && !it) q += "&im=" + S.im;
    if (S.lang === "ja" && it && S.im === "kana") q += "&im=kana";
    try { history.replaceState(null, "", location.pathname + q); } catch (e) {}
  }
  /* ---------- 日语：单元条 / 读音行 / 别名提示 ---------- */
  function remainKeys(unit, typed) {
    var min = 999;
    (unit.alts || []).forEach(function (a) {
      if (a.indexOf(typed) === 0) min = Math.min(min, a.length - typed.length);
    });
    return min === 999 ? 0 : min;
  }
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
    WH.renderReading("");
    renderAlias();
    if (KB) KB.update();
    var cur = box.querySelector(".ty-unit.cur");
    if (cur && box.scrollWidth > box.clientWidth + 4) {
      var left = cur.offsetLeft - box.clientWidth / 2 + cur.clientWidth / 2;
      if (left > 0) box.scrollLeft = left;
    }
  }
  function renderAlias() {
    var el = $("tyAlias");
    var st = S.feed;
    if (S.lang !== "ja" || S.whole || !S.current || !st || st.done || st.unit >= S.current.units.length) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    var u = S.current.units[st.unit];
    el.hidden = false;
    el.textContent = "";
    var lbl = document.createElement("span");
    lbl.textContent = T("当前单元 ", "現在 ");
    var b = document.createElement("b");
    b.textContent = u.kana + " " + (u.alts[0] || "");
    el.appendChild(lbl);
    el.appendChild(b);
    var next = KN ? KN.nextKeys(S.current.units, st) : [];
    if (next.length) {
      var rest = document.createElement("span");
      rest.textContent = " · " + T("还要打 " + remainKeys(u, st.typed) + " 键", "あと " + remainKeys(u, st.typed) + " キー") + "：";
      el.appendChild(rest);
      var nb = document.createElement("b");
      nb.textContent = next.join(" / ");
      el.appendChild(nb);
    }
    if (u.alts.length > 1) {
      var alt = document.createElement("span");
      alt.textContent = " · " + T("可接受写法 ", "表記 ") + u.alts.join(" / ");
      el.appendChild(alt);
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
    if (!S.current || S.done || !S.feed || S.form === "hand") return;
    if (!S.startedAt) S.startedAt = now();
    S.typed += ch;
    var r = TE.feed(S.feed, S.current.units, ch);
    S.feed = r.state;
    if (!r.ok) {
      S.combo = 0;
      setCombo(0);
      flashWrong();
      setHint(T("这一键不对，再看一眼假名。", "そのキーは違います。かなを見直してください。"), "warn");
    } else {
      S.combo = (S.combo || 0) + 1;
      setCombo(S.combo);
      setHint(defaultHint(), "normal");
    }
    renderUnits();
    updateTopLive();
    if (S.feed.done) finishJa();
  }
  function finishJa() {
    S.done = true;
    var st = S.feed;
    var ms = Math.max(1, Math.round(now() - (S.startedAt || now())));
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
  function showResult(res, typedText) { RS.show(res, typedText); }
  function goNext() {
    var q = S.queue;
    if (q && q.items && q.items.length) {
      if (q.kind === "set") {
        if ((q.pos || 0) + 1 >= q.items.length) {
          if (TS) TS.showSummary();
          return;
        }
        q.pos = (q.pos || 0) + 1;
        startItem(q.items[q.pos], true);
        return;
      }
      if (q.kind === "mine" && q.items.length === 1) { openPickerTab("mine"); return; }
      q.pos = ((q.pos || 0) + 1) % q.items.length;
      startItem(q.items[q.pos], true);
      return;
    }
    if (S.current && S.current.adhoc) { openPicker(); return; }
    if (!S.items.length) return;
    if (S.index < 0) { openPicker(); return; }
    var next = S.items[(S.index + 1) % S.items.length];
    startItem(next);
  }
  function skipCurrent() {
    if (S.current && S.queue && S.queue.kind === "set" && TS) TS.recordSkip(S.current);
    goNext();
  }
  /* ---------- 提交成绩（typing_submit.js） ---------- */
  function submitAttempt(item, res, typedText) { if (SB) SB.submit(item, res, typedText); }
  function flushPending() { if (SB) SB.flush(); }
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
    if (!S.current || S.form === "hand") return;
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
  function onWholeDocKey(e) {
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
      if (S.current) { e.preventDefault(); startItem(S.current, !!S.queue); return; }
    }
    if (window.TypingAsk && window.TypingAsk.isOpen && window.TypingAsk.isOpen()) return;
    if (S.pickerOpen) return;
    if (S.form === "hand") return;
    if (S.lang === "ja" && !S.whole) onJaKey(e);
    else onWholeDocKey(e);
  }
  function onCompStart(e) {
    if (S.pickerOpen || !S.current || S.done || S.form === "hand") return;
    if (e.target === $("tySearch") || (e.target && e.target.id === "tyAskInput")) return;
    if (S.lang === "ja" && !S.whole) {
      S.composing = true;
      setHint(imeHint(), "warn");
    } else if (S.whole) {
      S.composing = true;
    }
  }
  function onCompEnd() { S.composing = false; S.compEndedAt = now(); }
  /* ---------- 输入框事件 ---------- */
  function onInput(e) {
    var input = $("tyInput");
    if (!S.current || S.done || S.form === "hand") return;
    if (S.whole) {
      /* T3：组字期间不计分、不计数、不高亮；只认上屏文本 */
      if (S.composing || (e && e.isComposing)) return;
      if (!S.startedAt && input.value) S.startedAt = now();
      WH.updateCount(input.value);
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
    if (!S.whole || S.form === "hand" || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (now() - S.compEndedAt < 120) return;
      if (isCoarse()) {
        setHint(T("点「提交」交这一句。", "「提出」を押して送信してください。"), "normal");
        return;
      }
      WH.submit();
    }
  }
  function blockPaste(e) {
    e.preventDefault();
    setHint(T("这句要自己打", "この文は自分で打ってください"), "warn");
  }
  function blockMenu(e) {
    if (S.whole) e.preventDefault();
  }
  function blockEdit(e) {
    var t = e && e.inputType;
    if (t === "insertFromPaste" || t === "insertFromDrop" || t === "insertReplacementText") blockPaste(e);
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
          var wasWelcome = !!S.welcome;
          try { history.replaceState(null, "", location.pathname + "?lang=" + lang); } catch (e) {}
          loadLang(lang, wasWelcome ? {} : { openBank: true });
        });
      })(tabs[i]);
    }
    $("tyPickBtn").addEventListener("click", openPicker);
    $("tyEmptyPick").addEventListener("click", openPicker);
    if ($("tyOpenWrong")) $("tyOpenWrong").addEventListener("click", function () { openPickerTab("wrong"); });
    var cards = document.querySelectorAll("#tyWelcome .ty-src-card");
    for (var k = 0; k < cards.length; k++) {
      (function (card) {
        card.addEventListener("click", function () {
          var src = card.getAttribute("data-src");
          if (src === "review") {
            var due = RV ? RV.entries(S.lang).length : 0;
            openPickerTab(due > 0 ? "review" : "wrong");
          } else {
            openPickerTab(src);
          }
        });
      })(cards[k]);
    }
    $("tyTheme").addEventListener("click", toggleTheme);
    $("tyCont").addEventListener("change", function () { S.cont = !!$("tyCont").checked; });
  }
  function setIm(im) {
    if (im === S.im && S.form !== "hand") return;
    S.im = im;
    S.form = "type";
    try { localStorage.setItem(IM_KEY, im); } catch (e) {}
    if (S.current && !S.current.adhoc) startItem(S.current, !!S.queue);
    else renderModes();
  }
  function toggleHint() {
    S.hint[S.lang] = !hintOn();
    writeJSON(HINT_KEY, S.hint);
    var val = $("tyInput").value || "";
    if (S.whole) WH.updateCount(val);
    else if (S.current) renderUnits();
  }
  function toggleKbd() {
    if (KB) KB.toggleShow();
    if (S.current && !S.whole) renderUnits();
  }
  function setForm(f) {
    S.form = f === "hand" ? "hand" : "type";
    if (S.current) startItem(S.current, !!S.queue);
    else renderModes();
  }
  function bindPractice() {
    var input = $("tyInput");
    input.addEventListener("input", onInput);
    input.addEventListener("keydown", onInputKeyDown);
    input.addEventListener("compositionstart", function () {
      S.composing = true;
      if (S.whole && S.current && !S.done && !S.startedAt) S.startedAt = now();
      if (S.lang === "ja" && !S.whole) setHint(imeHint(), "warn");
    });
    input.addEventListener("compositionend", function () {
      S.composing = false;
      S.compEndedAt = now();
      if (S.lang === "ja" && !S.whole) {
        if (S.current && !S.done) input.value = "";
        return;
      }
      if (S.whole && S.current && !S.done) {
        if (!S.startedAt && input.value) S.startedAt = now();
        WH.updateCount(input.value);
      }
    });
    input.addEventListener("blur", function () { S.composing = false; });
    input.addEventListener("paste", blockPaste);
    input.addEventListener("drop", blockPaste);
    input.addEventListener("contextmenu", blockMenu);
    input.addEventListener("beforeinput", blockEdit);
    input.addEventListener("dragover", function (e) { e.preventDefault(); });
    $("tyPractice").addEventListener("click", function (e) {
      var t = e.target;
      if (t && t.closest && t.closest("button,input,textarea,label,a,canvas")) return;
      if (S.lang === "ja" && !S.whole && !isCoarse()) {
        try { $("tyPractice").focus({ preventScroll: true }); } catch (err) {}
      } else {
        try { input.focus(); } catch (err) {}
      }
    });
    $("tySubmit").addEventListener("click", function () { WH.submit(); });
    $("tyRetry").addEventListener("click", function () { if (S.current) startItem(S.current, !!S.queue); });
    $("tyNext").addEventListener("click", goNext);
    $("tySkip").addEventListener("click", skipCurrent);
    $("tyWrongOnly").addEventListener("click", function () { WR.startPractice(); });
    $("tyWrongPractice").addEventListener("click", function () { WR.startPractice(); });
  }
  function onUiChange() {
    if (S.meta) renderMeta();
    if (S.current) {
      renderModes();
      if (!S.done && S.form !== "hand") setHint(defaultHint(), "normal");
      if (S.form !== "hand") {
        if (S.whole) WH.updateCount($("tyInput").value || "");
        else if (!S.done) renderUnits();
      }
    }
    WR.render();
    if (RV) RV.render();
    setCombo(S.combo);
    if (S.quota.loaded) setQuota(S.quota);
    updateWelcome();
    if (PK && PK.refresh) PK.refresh();
    if (KB) KB.update();
  }
  function init() {
    applySavedTheme();
    document.addEventListener("jp-theme-change", applySavedTheme);
    S.hint = readJSON(HINT_KEY, { ja: true, zh: true });
    if (!S.hint || typeof S.hint !== "object") S.hint = { ja: true, zh: true };
    try { if (localStorage.getItem(IM_KEY) === "kana") S.im = "kana"; } catch (e) {}
    var q = new URLSearchParams(location.search);
    if (q.get("im") === "kana") S.im = "kana";
    var host = {
      state: function () { return S; }, t: T, engine: TE, kana: KN,
      api: function () { return API; }, token: getToken,
      readJSON: readJSON, writeJSON: writeJSON, key: WRONG_KEY, adhoc: AD,
      hintOn: hintOn, fitTarget: fitTarget, setHint: setHint, setTopStats: setTopStats, flashWrong: flashWrong,
      defaultHint: defaultHint,
      now: now, refreshAsk: refreshAsk, startItem: startItem, submitAttempt: submitAttempt, goNext: goNext,
      openPickerTab: openPickerTab, startSet: startSet, updateWelcome: updateWelcome,
      wrongCount: function () { return WR.entries(S.lang).length; },
      record: function (item, res, text, wrong) { WR.record(item, res, text, wrong); },
      showResult: function (res, text) { RS.show(res, text); }
    };
    RS.mount(host);
    WR.mount(Object.assign({}, host, {
      api: function () { return API; }, token: getToken
    }));
    if (SB) SB.mount({ state: function () { return S; }, api: function () { return API; }, token: getToken, t: T,
      readJSON: readJSON, writeJSON: writeJSON, setQuota: setQuota, quotaExhausted: quotaExhausted });
    if (RV) RV.mount(host); if (HW) HW.mount(host);
    if (TS) TS.mount(Object.assign({}, host, { refreshAsk: refreshAsk, setHint: setHint }));
    WH.mount(host);
    MD.mount({
      state: function () { return S; }, t: T, kb: KB,
      setIm: setIm, toggleHint: toggleHint, toggleKbd: toggleKbd, setForm: setForm
    });
    PK.mount({
      state: function () { return S; }, t: T, engine: function () { return TE; },
      startItem: startItem, readJSON: readJSON, setHint: setHint, WRONG_KEY: WRONG_KEY, PAGE: PAGE,
      startSet: startSet
    });
    if (KB) KB.mount({ state: function () { return S; }, t: T });
    if (HM) HM.mount({
      state: function () { return S; }, t: T, setTopStats: setTopStats, setHint: setHint,
      refreshAsk: refreshAsk,
      pickerRefresh: function () { if (PK && PK.isOpen && PK.isOpen() && PK.refresh) PK.refresh(); }
    });
    bindTop();
    bindPractice();
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    window.addEventListener("resize", fitTarget);
    if (VP) VP.mount(host);
    if (UI && UI.onChange) UI.onChange(onUiChange);
    setInterval(tick, 500);
    if (SB && SB.loadQuota) SB.loadQuota(API, getToken(), setQuota);
    loadLang(q.get("lang") === "zh" ? "zh" : "ja", {
      text: q.get("text") || "", item: q.get("item") || "",
      ref: q.get("ref") || "", src: q.get("src") || "",
      set: q.get("set") || "", i: q.get("i") || ""
    });
    flushPending();
  }
  init();
})();
