/* W101 打字页统一来源选择器（替代 W87 选题弹层）：顶部来源 tab
   bank 题库 / mine 我的句子 / wrong 错题本 / review 错题复习 / set 本组。
   题库分批渲染 + 搜索；我的句子勾选后建练习组（JPCards.buildSet + saveSet）；
   错题本 / 错题复习列表由 TypingWrong / TypingReview 渲染。
   依赖 host：state / t / engine / startItem / startSet / setHint / PAGE。 */
(function (root) {
  "use strict";
  var host = null;
  var TABS = ["bank", "mine", "wrong", "review", "set"];
  var PANES = { bank: "tyPaneBank", mine: "tyPaneMine", wrong: "tyPaneWrong", review: "tyPaneReview", set: "tyPaneSet" };
  var mine = { sel: {}, remote: [], loaded: false, loading: false };

  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function TE() { return host.engine(); }
  function JC() { return root.JPCards; }
  function TS() { return root.TypingSet; }
  function norm(s) { return TE().normalize(String(s == null ? "" : s)); }

  /* ---------- 我的句子数据（本机 jp-cards-v1，登录时补拉 /cards 首屏） ---------- */
  function langOf(c) {
    var jc = JC();
    return jc && jc.cardLang ? jc.cardLang(c) : (c && c.lang === "zh" ? "zh" : "ja");
  }
  function mineCards() {
    var jc = JC(), s = S();
    if (!jc) return [];
    var local = jc.liveItems().filter(function (c) { return langOf(c) === s.lang; });
    var ids = {};
    local.forEach(function (c) { ids[c.id] = 1; });
    var remote = (mine.remote || []).filter(function (c) {
      return c && c.id && !c.deleted && !ids[c.id] && langOf(c) === s.lang;
    });
    var all = local.concat(remote);
    all.sort(function (a, b) { return (Number(b.added) || 0) - (Number(a.added) || 0); });
    return all;
  }
  function mineFiltered() {
    var raw = String(S().query || "").trim();
    if (!raw) return mineCards();
    var low = raw.toLowerCase(), nq = norm(raw);
    return mineCards().filter(function (c) {
      var hay = [c.text, c.zh, c.author, c.genre].join(" ").toLowerCase();
      if (hay.indexOf(low) >= 0) return true;
      return !!(nq && norm(c.text).indexOf(nq) >= 0);
    });
  }
  function fetchRemote() {
    var jc = JC(), tok = jc && jc.token ? jc.token() : "";
    if (!tok || mine.loading || mine.loaded) return;
    mine.loading = true;
    fetch(jc.apiBase() + "/cards?limit=50&offset=0", { headers: { Authorization: "Bearer " + tok } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        mine.loading = false; mine.loaded = true;
        if (d && d.ok && Array.isArray(d.items)) {
          mine.remote = d.items;
          if (S().pickerOpen && S().pickerTab === "mine") renderMine();
        }
      }).catch(function () { mine.loading = false; });
  }

  /* ---------- 题库 ---------- */
  function bankFiltered() {
    var s = S();
    var raw = String(s.query || "").trim();
    if (!raw) return s.items;
    var q = norm(raw);
    return s.items.filter(function (it) {
      if (norm(it.display).indexOf(q) >= 0) return true;
      return !!(it.reading && it.reading.indexOf(raw) >= 0);
    });
  }
  function bankRow(it, i, wrong) {
    var s = S();
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ty-item";
    b.setAttribute("data-id", it.id);
    var txt = document.createElement("span");
    txt.className = "ty-item-t";
    txt.textContent = (i + 1) + ". " + it.display;
    var dot = document.createElement("span");
    dot.className = "ty-item-d" + (wrong[it.id] ? " is-wrong" : (s.seen[it.id] ? " is-seen" : ""));
    dot.title = wrong[it.id] ? T("错题", "間違い") : (s.seen[it.id] ? T("已练", "練習済み") : "");
    dot.setAttribute("aria-hidden", dot.title ? "false" : "true");
    b.appendChild(txt);
    b.appendChild(dot);
    b.addEventListener("click", function () { host.startItem(it); });
    return b;
  }
  function renderBank(reset) {
    var s = S();
    var box = $("tyList");
    if (reset) {
      box.textContent = "";
      s.rendered = 0;
      s.shown = bankFiltered();
      if (!s.shown.length) {
        var p = document.createElement("p");
        p.className = "ty-crumb";
        p.textContent = T("没有匹配的句子。", "該当する文がありません。");
        box.appendChild(p);
        return;
      }
      box.scrollTop = 0;
    }
    var wrong = host.readJSON(host.WRONG_KEY, {})[s.lang] || {};
    var end = Math.min(s.rendered + host.PAGE, s.shown.length);
    for (var i = s.rendered; i < end; i++) box.appendChild(bankRow(s.shown[i], i, wrong));
    s.rendered = end;
  }

  /* ---------- 我的句子 ---------- */
  function mineMsg(text) {
    var el = $("tyMineMsg");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }
  function syncMineBar() {
    var all = mineCards();
    var n = 0;
    all.forEach(function (c) { if (mine.sel[c.id]) n++; });
    $("tyMineCount").textContent = T("已选 " + n + " / " + all.length + " 句", "選択 " + n + " / " + all.length + " 文");
    var btn = $("tyMineTyping");
    btn.disabled = n === 0;
    btn.textContent = T("练所选 (" + n + ")", "選んだ文を練習 (" + n + ")");
  }
  function mineRow(c) {
    var row = document.createElement("div");
    row.className = "ty-item ty-mine-item";
    row.setAttribute("data-id", c.id);
    var lab = document.createElement("label");
    lab.className = "ty-mine-check";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "ty-mine-cb";
    cb.checked = !!mine.sel[c.id];
    cb.setAttribute("aria-label", T("选择这句", "この文を選ぶ"));
    cb.addEventListener("change", function () {
      if (cb.checked) mine.sel[c.id] = 1; else delete mine.sel[c.id];
      mineMsg("");
      syncMineBar();
    });
    var t = document.createElement("span");
    t.className = "ty-item-t";
    t.textContent = c.text || "";
    lab.appendChild(cb);
    lab.appendChild(t);
    var bits = [];
    if (c.author) bits.push(c.author);
    if (c.genre) bits.push(c.genre);
    if (bits.length) lab.title = bits.join(" · ");
    var go = document.createElement("button");
    go.type = "button";
    go.className = "ty-btn ty-mine-go";
    go.textContent = T("练这句", "この文を練る");
    go.addEventListener("click", function () { startOne(c); });
    row.appendChild(lab);
    row.appendChild(go);
    return row;
  }
  function renderMine() {
    var box = $("tyMineList");
    box.textContent = "";
    var cards = mineFiltered();
    var total = mineCards().length;
    $("tyMineMeta").textContent = T("我的句子 · " + total + " 句", "マイ文庫 · " + total + " 文");
    if (!cards.length) {
      $("tyMineEmpty").hidden = total > 0;
      if (total > 0) {
        var p = document.createElement("p");
        p.className = "ty-crumb";
        p.textContent = T("没有匹配的句子。", "該当する文がありません。");
        box.appendChild(p);
      }
    } else {
      $("tyMineEmpty").hidden = true;
      cards.forEach(function (c) { box.appendChild(mineRow(c)); });
    }
    box.scrollTop = 0;
    syncMineBar();
    fetchRemote();
  }
  function startOne(card) {
    var ts = TS(), s = S();
    if (!ts) return;
    var it = ts.itemFor(s.lang, { text: card.text, cardId: card.id, ref: card.id, ruby: card.ruby });
    if (!it) {
      mineMsg(T("这句超过 300 字或为空，不能练。", "この文は 300 字を超えているか空なので練習できません。"));
      return;
    }
    s.queue = { kind: "mine", items: [it], pos: 0, results: {} };
    host.startItem(it, true);
  }
  function startSelected() {
    var jc = JC(), s = S();
    if (!jc) return;
    var cards = mineCards().filter(function (c) { return mine.sel[c.id]; });
    if (!cards.length) return;
    if (cards.length > 100) {
      mineMsg(T("一次最多练 100 句，少选一些。", "一度に練習できるのは 100 文までです。"));
      return;
    }
    var set = jc.buildSet(cards, { lang: s.lang, title: T("我的句子", "マイ文庫") });
    if (!set.items.length) {
      mineMsg(set.skipped.long
        ? T("选中的句子都超过 300 字，没有可练的。", "選んだ文はすべて 300 字を超えていて練習できません。")
        : T("没有可练的句子。", "練習できる文がありません。"));
      return;
    }
    if (!jc.saveSet(set)) {
      mineMsg(T("浏览器存储满了，没建成本组。", "ブラウザの保存領域がいっぱいで作れませんでした。"));
      return;
    }
    mine.sel = {};
    mineMsg("");
    if (host.startSet) host.startSet(set, 0);
    else if (TS()) TS().start(set, 0);
  }

  /* ---------- 本组 ---------- */
  function renderSet() {
    var ts = TS();
    var set = ts ? ts.load() : null;
    var chip = document.querySelector('#tyFilter .ty-chip[data-f="set"]');
    if (chip) chip.hidden = !set;
    var list = $("tySetList"), empty = $("tySetEmpty"), startBtn = $("tySetStart");
    list.textContent = "";
    if (!set || !set.items || !set.items.length) {
      empty.hidden = false;
      startBtn.hidden = true;
      $("tySetMeta").textContent = "";
      return;
    }
    empty.hidden = true;
    startBtn.hidden = false;
    $("tySetMeta").textContent = T("练习组 · " + set.items.length + " 句", "練習セット · " + set.items.length + " 文")
      + (set.title ? " · " + set.title : "");
    var q = norm(S().query || "");
    var raw = String(S().query || "").trim();
    var shown = 0;
    set.items.forEach(function (en, i) {
      if (raw && norm(en.text).indexOf(q) < 0) return;
      shown++;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ty-item ty-set-item";
      b.textContent = (i + 1) + ". " + en.text;
      b.addEventListener("click", function () {
        if (host.startSet) host.startSet(set, i);
        else if (TS()) TS().start(set, i);
      });
      list.appendChild(b);
    });
    if (!shown) {
      var p = document.createElement("p");
      p.className = "ty-crumb";
      p.textContent = T("没有匹配的句子。", "該当する文がありません。");
      list.appendChild(p);
    }
  }

  /* ---------- 来源切换 ---------- */
  function pickBook(tab) {
    var s = S();
    if (tab === "bank") {
      if (!s.meta) return "";
      var n = s.items.length;
      return s.meta.title + (s.meta.author ? " · " + s.meta.author : "") + " · " +
        T(n + " 句", n + " 文");
    }
    if (tab === "mine") return T("我的句子 · 勾选后一起练；改标签和导出去资料池", "マイ文庫 · 選んでまとめて練習。ラベルと書き出しは資料庫で");
    if (tab === "wrong") return T("错题本 · 打错的句子，按错次排", "間違い帳 · 間違えた文を回数順");
    if (tab === "review") return T("错题复习 · 按 1 · 3 · 7 天到期", "間違い復習 · 1・3・7 日で期限");
    var set = TS() ? TS().load() : null;
    return set ? T("练习组 · " + set.items.length + " 句", "練習セット · " + set.items.length + " 文") : "";
  }
  function renderTab(tab) {
    if (tab === "bank") return renderBank(true);
    if (tab === "mine") return renderMine();
    if (tab === "wrong") { if (root.TypingWrong) root.TypingWrong.render(); return; }
    if (tab === "review") { if (root.TypingReview) root.TypingReview.render(); return; }
    renderSet();
  }
  function showTab(tab) {
    var s = S();
    if (TABS.indexOf(tab) < 0) tab = "bank";
    if (tab === "set") {
      var ts = TS();
      if (!ts || !ts.load()) tab = "bank";
    }
    s.pickerTab = tab;
    var schip = document.querySelector('#tyFilter .ty-chip[data-f="set"]');
    if (schip) schip.hidden = !(TS() && TS().load() && TS().load().items.length);
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-pressed", chips[i].getAttribute("data-f") === tab ? "true" : "false");
    }
    Object.keys(PANES).forEach(function (k) { $(PANES[k]).hidden = k !== tab; });
    $("tyPickBook").textContent = pickBook(tab);
    renderTab(tab);
  }

  function open(tab) {
    var s = S();
    s.pickerOpen = true;
    mine.sel = {};
    mineMsg("");
    if (!s.current) host.setHint("", "normal");
    $("tyPicker").hidden = false;
    $("tyPickBtn").setAttribute("aria-expanded", "true");
    $("tySearch").value = s.query || "";
    showTab(tab || "bank");
    setTimeout(function () {
      try { if (document.activeElement === document.body) $("tySearch").focus(); } catch (e) {}
    }, 0);
  }
  function close() {
    if (!host) return;
    S().pickerOpen = false;
    $("tyPicker").hidden = true;
    $("tyPickBtn").setAttribute("aria-expanded", "false");
  }
  function refresh() {
    if (!host || !S().pickerOpen) return;
    $("tyPickBook").textContent = pickBook(S().pickerTab);
    renderTab(S().pickerTab);
  }

  function bind() {
    $("tyPickClose").addEventListener("click", close);
    $("tyMask").addEventListener("click", close);
    $("tySearch").addEventListener("input", function () {
      S().query = $("tySearch").value || "";
      renderTab(S().pickerTab);
    });
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      (function (chip) {
        chip.addEventListener("click", function () { showTab(chip.getAttribute("data-f")); });
      })(chips[i]);
    }
    $("tyList").addEventListener("scroll", function () {
      var box = $("tyList");
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 40) renderBank(false);
    });
    $("tyMinePickAll").addEventListener("click", function () {
      mineFiltered().forEach(function (c) { mine.sel[c.id] = 1; });
      mineMsg("");
      renderMine();
    });
    $("tyMineClear").addEventListener("click", function () {
      mine.sel = {};
      mineMsg("");
      renderMine();
    });
    $("tyMineTyping").addEventListener("click", startSelected);
    $("tySetStart").addEventListener("click", function () {
      var set = TS() ? TS().load() : null;
      if (!set) return;
      if (host.startSet) host.startSet(set, 0);
      else if (TS()) TS().start(set, 0);
    });
  }

  root.TypingPicker = {
    mount: function (h) { host = h; bind(); },
    open: open,
    openTab: function (tab) { open(tab); },
    close: close,
    refresh: refresh,
    isOpen: function () { return !!(host && S().pickerOpen); }
  };
})(typeof window !== "undefined" ? window : globalThis);
