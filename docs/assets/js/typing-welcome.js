/* W101 打字页欢迎页（无参数进入）与顶栏进度文案：四张来源卡计数、队列 meta、
   「看本组结果 →」按钮文案。从 typing_page.js 拆出（控在 800 行内）。
   依赖 host：state / t / setTopStats / setHint / refreshAsk / pickerRefresh。 */
(function (root) {
  "use strict";
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function queueLabel(q) {
    if (q.kind === "set") return T("练习组", "練習セット");
    if (q.kind === "wrong") return T("错题本", "間違い帳");
    if (q.kind === "review") return T("今日复习", "今日の復習");
    if (q.kind === "mine") return T("我的句子", "マイ文庫");
    return "";
  }
  function setNextLabel(q, pos) {
    var el = $("tyNext");
    if (!el) return;
    var last = !!(q && q.kind === "set" && pos + 1 >= q.items.length);
    var zh = last ? "看本组结果 →" : "下一句 →";
    var ja = last ? "セットの結果へ →" : "次の文 →";
    el.setAttribute("data-zh", zh);
    el.setAttribute("data-ja", ja);
    el.textContent = T(zh, ja);
  }
  function setCount(id, n) {
    var el = $(id);
    if (el) el.textContent = T(n + " 句", n + " 文");
  }
  function update() {
    if (!$("tyWelcome")) return;
    var s = S(), nMine = 0;
    try {
      if (root.JPCards) {
        nMine = root.JPCards.liveItems().filter(function (c) {
          return root.JPCards.cardLang(c) === s.lang;
        }).length;
      }
    } catch (e) {}
    setCount("tySrcBankN", s.items.length);
    setCount("tySrcMineN", nMine);
    setCount("tySrcWrongN", root.TypingWrong ? root.TypingWrong.entries(s.lang).length : 0);
    setCount("tySrcReviewN", root.TypingReview ? root.TypingReview.entries(s.lang).length : 0);
  }
  function setWelcomeMode(on) {
    var page = document.querySelector(".ty-page");
    if (page) page.classList.toggle("is-welcome", !!on);
  }
  function show() {
    var s = S();
    s.welcome = true;
    s.current = null; s.index = -1; s.done = false; s.feed = null; s.queue = null; s.last = null;
    setWelcomeMode(true);
    $("tyWelcome").hidden = false;
    $("tyEmpty").hidden = true;
    $("tyPractice").hidden = true;
    $("tyResult").hidden = true;
    if ($("tySetSummary")) $("tySetSummary").hidden = true;
    $("tyMeta").textContent = T("练习台 · 选一处开始", "練習台 · どこから始めるか");
    $("tyBar").style.width = "0%";
    host.setTopStats(0, null, null);
    host.setHint("", "normal");
    setNextLabel(null, 0);
    update();
    if (host.refreshAsk) host.refreshAsk();
    if (host.pickerRefresh) host.pickerRefresh();
  }
  function meta() {
    var s = S(), q = s.queue;
    if (q && q.items && q.items.length) {
      var pos = Math.max(0, Math.min(q.pos || 0, q.items.length - 1));
      $("tyMeta").textContent = queueLabel(q) + " · " +
        T("第 " + (pos + 1) + " / " + q.items.length + " 句", (pos + 1) + " / " + q.items.length + " 文");
      setNextLabel(q, pos);
      return;
    }
    setNextLabel(null, 0);
    if (!s.meta && !(s.current && s.current.adhoc)) return;
    var total = s.items.length;
    if (s.current && s.current.adhoc) {
      var d = s.current.display;
      $("tyMeta").textContent = T("临时练这句 · 只记本机", "臨時の文 · この端末だけ") + " · " +
        d.slice(0, 24) + (d.length > 24 ? "…" : "");
    } else if (s.current && s.index >= 0) {
      $("tyMeta").textContent = s.meta.title + " · " +
        T("第 " + (s.index + 1) + " / " + total + " 句", (s.index + 1) + " / " + total + " 文");
    } else {
      $("tyMeta").textContent = s.meta.title + " · " + T(total + " 句", total + " 文");
    }
  }
  root.TypingWelcome = {
    mount: function (h) { host = h; },
    show: show,
    update: update,
    meta: meta
  };
})(typeof window !== "undefined" ? window : globalThis);
