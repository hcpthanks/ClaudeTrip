/* W83：打字页常驻「问」入口（POST /chat，登录后可用）。
   状态读 window.__typingHost（typing_page.js 暴露的 S / API / token / T）；
   气泡与 /chat 请求走共享的 chat.js（window.JPChat）。 */
(function () {
  "use strict";
  var H = window.__typingHost;
  var ASK = { open: false, turns: [], busy: false, lang: "" };
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return H && H.t ? H.t(zh, ja) : zh; }
  function S() { return H ? H.state() : { lang: "ja", current: null, last: null }; }

  function renderCtx() {
    var el = $("tyAskCtx");
    if (!el) return;
    var cur = S().current;
    el.textContent = cur ? T("当前句：" + cur.display, "今の文：" + cur.display)
      : T("还没选句，可以先问泛泛的问题。", "文はまだ選んでいません。");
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
  function refresh() {
    var lang = S().lang;
    if (lang !== ASK.lang) {
      ASK.lang = lang;
      ASK.turns = [];
      if ($("tyAskLog")) $("tyAskLog").textContent = "";
      if ($("tyAskHint")) $("tyAskHint").textContent = "";
    }
    renderCtx();
  }
  function openAsk() {
    ASK.open = true;
    renderCtx();
    renderChips();
    $("tyAskPanel").hidden = false;
    $("tyAsk").setAttribute("aria-expanded", "true");
    setTimeout(function () { try { $("tyAskInput").focus(); } catch (e) {} }, 30);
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
    var s = S();
    var ctx = { stage: "typing", lang: s.lang };
    if (!s.current) return ctx;
    ctx.sentence = s.current.display || "";
    if (s.current.reading) ctx.reading = s.current.reading;
    if (s.last && s.last.itemId === s.current.id) {
      ctx.typed = s.last.typed;
      ctx.errors = T("错 " + s.last.errors + " 处 · 准确率 " + s.last.accuracy + "%",
        "誤り " + s.last.errors + " か所・正確率 " + s.last.accuracy + "%");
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
    ASK.busy = true;
    $("tyAskSend").disabled = true;
    $("tyAskInput").value = "";
    $("tyAskHint").textContent = "";
    JPChat.addMessage($("tyAskLog"), "user", q);
    var pending = JPChat.addMessage($("tyAskLog"), "bot", T("思考中…", "考えています…"));
    JPChat.ask({ apiBase: H.api(), token: H.token(), question: q,
      history: ASK.turns.slice(-12), context: askContext() }).then(function (r) {
      ASK.busy = false;
      $("tyAskSend").disabled = false;
      pending.remove();
      if (!r.ok) {
        JPChat.addMessage($("tyAskLog"), "bot", T("回答失败：", "回答に失敗：") + r.error);
        return;
      }
      ASK.turns.push({ role: "user", content: q }, { role: "assistant", content: r.reply });
      JPChat.addMessage($("tyAskLog"), "bot", r.reply);
      if (typeof r.remaining === "number") {
        $("tyAskHint").textContent = T("今日还能问 " + r.remaining + " 次", "今日はあと " + r.remaining + " 回聞けます");
      }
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
    if (window.UI && UI.onChange) UI.onChange(function () { renderCtx(); });
    refresh();
  }
  bindAsk();
  window.TypingAsk = { refresh: refresh, isOpen: function () { return ASK.open; }, handleKey: handleKey };
})();
