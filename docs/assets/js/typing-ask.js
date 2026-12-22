/* W83 / W96：打字页常驻「问」入口（POST /chat，登录后可用）。
   状态读 window.__typingHost（typing_page.js 暴露的 S / API / token / T）；
   气泡与 /chat 请求走共享的 chat.js（window.JPChat）。
   W96：抽屉跟随当前句与资料进度（书名、第 N / 共 M 句、前后句、读音 / 拼音），
   换句自动清空旧对话并丢弃在途旧回复；打开时读 /ai-quota 显示剩余次数。 */
(function () {
  "use strict";
  var H = window.__typingHost;
  var ASK = { open: false, turns: [], busy: false, lang: "", key: "", seq: 0, left: null };
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return H && H.t ? H.t(zh, ja) : zh; }
  function S() { return H ? H.state() : { lang: "ja", current: null, last: null }; }

  function itemKey() {
    var cur = S().current;
    return cur ? String(cur.id || cur.sentence_id || cur.display || "") : "";
  }
  function queueLabel(q) {
    if (q.kind === "set") return T("练习组", "練習セット");
    if (q.kind === "wrong") return T("错题本", "間違い帳");
    if (q.kind === "review") return T("今日复习", "今日の復習");
    if (q.kind === "mine") return T("我的句子", "マイ文庫");
    return "";
  }
  function material() {
    var s = S(), cur = s.current;
    if (!cur) return null;
    var q = s.queue;
    if (q && q.items && q.items.length) {
      var pos = Math.max(0, Math.min(q.pos || 0, q.items.length - 1));
      return {
        book: queueLabel(q),
        progress: T("第 " + (pos + 1) + " / " + q.items.length + " 句", (pos + 1) + " / " + q.items.length + " 文")
      };
    }
    if (cur.adhoc) {
      return { book: T("临时练这句（只记本机）", "臨時の文（この端末だけ）"), progress: "" };
    }
    var meta = s.meta || {};
    var book = String(meta.title || "").trim();
    var author = String(meta.author || "").trim();
    if (book && author) book += "（" + author + "）";
    var total = s.items.length || Number(meta.count) || 0;
    var progress = "";
    if (s.index >= 0 && total) {
      progress = T("第 " + (s.index + 1) + " / " + total + " 句",
        (s.index + 1) + " / " + total + " 文");
    }
    return { book: book, progress: progress };
  }
  function readingOf(cur) {
    if (!cur) return "";
    if (cur.reading) return String(cur.reading);
    if (Array.isArray(cur.pinyin)) {
      return cur.pinyin.filter(function (x) { return !!x; }).join(" ");
    }
    return "";
  }
  function renderCtx() {
    var el = $("tyAskCtx"), metaEl = $("tyAskMeta");
    if (!el) return;
    var cur = S().current;
    if (!cur) {
      if (metaEl) { metaEl.hidden = true; metaEl.textContent = ""; metaEl.title = ""; }
      el.textContent = T("还没选句，可以先问泛泛的问题。", "文はまだ選んでいません。");
      el.title = "";
      return;
    }
    var m = material() || {};
    if (metaEl) {
      var bits = [];
      if (m.book) bits.push(m.book);
      if (m.progress) bits.push(m.progress);
      metaEl.textContent = bits.join(" · ");
      metaEl.hidden = !bits.length;
      metaEl.title = metaEl.textContent;
    }
    el.textContent = T("当前句：" + cur.display, "今の文：" + cur.display);
    el.title = el.textContent;
  }
  function renderChips() {
    var box = $("tyAskChips");
    if (!box) return;
    box.textContent = "";
    [T("这句什么意思", "この文はどういう意味？"),
     T("讲解一下语法", "文法を説明して"),
     T("给个例句", "例文を作って")].forEach(function (label) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "jpchat-chip";
      b.textContent = label;
      b.addEventListener("click", function () { askSend(label); });
      box.appendChild(b);
    });
  }
  function isFull() { return ASK.left !== null && ASK.left <= 0; }
  function syncSend() {
    var dis = ASK.busy || isFull();
    var send = $("tyAskSend"), input = $("tyAskInput");
    if (send) send.disabled = dis;
    if (input) input.disabled = isFull();
  }
  function renderHint() {
    var el = $("tyAskHint");
    if (!el) return;
    if (!H || !H.token()) { el.textContent = ""; return; }
    if (ASK.left === null) return;
    if (ASK.left <= 0) {
      el.textContent = T("今天的提问次数用完了，明天再来", "今日の質問回数を使い切りました。また明日。");
    } else {
      el.textContent = T("今日还能问 " + ASK.left + " 次", "今日はあと " + ASK.left + " 回聞けます");
    }
  }
  function loadQuota() {
    if (!H || !H.token()) return;
    fetch(H.api() + "/ai-quota", { headers: { Authorization: "Bearer " + H.token() } })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) {
        if (!d || !d.ok || !d.chat) return;
        var limit = Number(d.chat.limit) || 5;
        var used = Number(d.chat.used) || 0;
        ASK.left = Math.max(0, limit - used);
        renderHint();
        syncSend();
      })
      .catch(function () {});
  }
  function resetTurns() {
    ASK.seq++;
    ASK.busy = false;
    ASK.turns = [];
    if ($("tyAskLog")) $("tyAskLog").textContent = "";
    if ($("tyAskHint")) $("tyAskHint").textContent = "";
    syncSend();
  }
  function refresh() {
    var s = S();
    var key = itemKey();
    if (s.lang !== ASK.lang || key !== ASK.key) {
      ASK.lang = s.lang;
      ASK.key = key;
      resetTurns();
    }
    renderCtx();
    renderHint();
    syncSend();
    if (ASK.open) renderChips();
  }
  function openAsk() {
    ASK.open = true;
    renderCtx();
    renderChips();
    renderHint();
    syncSend();
    loadQuota();
    $("tyAskPanel").hidden = false;
    $("tyAsk").setAttribute("aria-expanded", "true");
    setTimeout(function () {
      try { if (!isFull()) $("tyAskInput").focus(); } catch (e) {}
    }, 30);
  }
  function closeAsk() {
    ASK.open = false;
    $("tyAskPanel").hidden = true;
    $("tyAsk").setAttribute("aria-expanded", "false");
  }
  function handleKey(e) {
    if (!ASK.open || (e.key !== "Escape" && e.key !== "Esc")) return false;
    e.preventDefault();
    closeAsk();
    return true;
  }
  function askContext() {
    var s = S(), cur = s.current;
    var ctx = { stage: "typing", lang: s.lang };
    if (!cur) return ctx;
    ctx.sentence = cur.display || "";
    var m = material() || {};
    if (m.book) ctx.book = m.book;
    if (m.progress) ctx.progress = m.progress;
    var read = readingOf(cur);
    if (read) ctx.reading = read;
    var qu = s.queue;
    if (qu && qu.items && qu.items.length) {
      var qp = Math.max(0, Math.min(qu.pos || 0, qu.items.length - 1));
      var qprev = qu.items[qp - 1], qnext = qu.items[qp + 1];
      if (qprev) ctx.before = qprev.display || "";
      if (qnext) ctx.after = qnext.display || "";
    } else if (!cur.adhoc && s.index >= 0 && s.items) {
      var prev = s.items[s.index - 1], next = s.items[s.index + 1];
      if (prev) ctx.before = prev.display || "";
      if (next) ctx.after = next.display || "";
    }
    if (s.last && s.last.itemId === cur.id) {
      ctx.typed = s.last.typed;
      ctx.errors = T("错 " + s.last.errors + " 处 · 准确率 " + s.last.accuracy + "%",
        "誤り " + s.last.errors + " か所・正確率 " + s.last.accuracy + "%");
    } else if (!s.done) {
      var inputEl = $("tyInput");
      var live = String(s.typed || (inputEl ? inputEl.value : "") || "").trim();
      if (live) ctx.typed = live.slice(0, 400);
    }
    return ctx;
  }
  function askSend(text) {
    var q = String(text == null ? ($("tyAskInput").value || "") : text).trim();
    if (!q || ASK.busy || typeof JPChat === "undefined" || !H) return;
    if (!H.token()) {
      $("tyAskHint").textContent = "";
      var tip = document.createElement("a");
      tip.href = "/login.html";
      tip.textContent = T("登录后才能提问", "ログインすると質問できます");
      $("tyAskHint").appendChild(tip);
      return;
    }
    if (isFull()) { renderHint(); return; }
    ASK.busy = true;
    syncSend();
    $("tyAskInput").value = "";
    $("tyAskHint").textContent = "";
    JPChat.addMessage($("tyAskLog"), "user", q);
    var pending = JPChat.addMessage($("tyAskLog"), "bot", T("思考中…", "考えています…"));
    var my = ASK.seq;
    JPChat.ask({ apiBase: H.api(), token: H.token(), question: q,
      history: ASK.turns.slice(-12), context: askContext() }).then(function (r) {
      if (my !== ASK.seq) return;
      ASK.busy = false;
      pending.remove();
      if (!r.ok) {
        if (r.status === 429) ASK.left = 0;
        JPChat.addMessage($("tyAskLog"), "bot", T("回答失败：", "回答に失敗：") + r.error);
        renderHint();
        syncSend();
        return;
      }
      ASK.turns.push({ role: "user", content: q }, { role: "assistant", content: r.reply });
      JPChat.addMessage($("tyAskLog"), "bot", r.reply);
      if (typeof r.remaining === "number") ASK.left = Math.max(0, r.remaining);
      else if (ASK.left !== null) ASK.left = Math.max(0, ASK.left - 1);
      renderHint();
      syncSend();
      try { $("tyAskInput").focus(); } catch (e) {}
    });
  }
  function bindAsk() {
    if (!$("tyAsk")) return;
    $("tyAsk").addEventListener("click", function () { if (ASK.open) closeAsk(); else openAsk(); });
    $("tyAskClose").addEventListener("click", closeAsk);
    $("tyAskMask").addEventListener("click", closeAsk);
    $("tyAskSend").addEventListener("click", function () { askSend(); });
    $("tyAskInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); askSend(); }
    });
    if (window.UI && UI.onChange) UI.onChange(function () { refresh(); });
    refresh();
  }
  bindAsk();
  window.TypingAsk = { refresh: refresh, isOpen: function () { return ASK.open; }, handleKey: handleKey };
})();
