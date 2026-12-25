/* W87 打字页结果区：准确率 / 用时 / CPM / 错处、同句上次对比、读音与 diff、播报（T5）。
   依赖 host：state / t / record / wrongCount / setTopStats / setHint。 */
(function (root) {
  "use strict";
  var host = null;
  var LAST_KEY = "jp-typing-last-v1";
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }

  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function isWrong(res) { return res.errors > 0 || res.accuracy < 90; }
  function lastOf(item) {
    if (!item) return null;
    return (readJSON(LAST_KEY, {})[S().lang] || {})[item.id] || null;
  }
  function saveLast(item, res) {
    if (!item) return;
    var store = readJSON(LAST_KEY, {});
    if (!store[S().lang]) store[S().lang] = {};
    store[S().lang][item.id] = { acc: Math.round(res.accuracy), cpm: res.cpm, at: Date.now() };
    writeJSON(LAST_KEY, store);
  }

  function renderDiff(res) {
    var box = $("tyDiff");
    box.textContent = "";
    if (res.target) {
      var info = document.createElement("span");
      info.className = "ty-opinfo";
      info.textContent = res.target === "reading" ? T("按假名读音比对：", "読みと照合：") : T("按原文比对：", "原文と照合：");
      box.appendChild(info);
    }
    res.ops.forEach(function (op) {
      var s = document.createElement("span");
      s.className = "ty-op ty-" + op.type;
      if (op.type === "match") s.textContent = op.e;
      else if (op.type === "replace") s.textContent = op.e + "→" + op.a;
      else if (op.type === "missing") s.textContent = op.e + "·漏";
      else s.textContent = op.a + "·多";
      box.appendChild(s);
    });
  }

  function show(res, typedText) {
    var s = S();
    $("tyPractice").hidden = true;
    $("tyResult").hidden = false;
    $("tyAcc").textContent = Math.round(res.accuracy) + "%";
    $("tyTime").textContent = (res.durationMs / 1000).toFixed(1) + "s";
    $("tyCpm").textContent = String(res.cpm);
    $("tyErr").textContent = String(res.errors);
    if (res.ops) renderDiff(res);
    else {
      $("tyDiff").textContent = T("错键 " + res.errors + " · 完成 " + res.matched + " 个单元",
        "誤キー " + res.errors + " · " + res.matched + " ユニット完了");
    }
    if (s.current && s.current.translation) {
      $("tyTr").hidden = false;
      $("tyTr").textContent = s.current.translation;
    } else {
      $("tyTr").hidden = true;
      $("tyTr").textContent = "";
    }
    var rr = $("tyResReading");
    if (rr) {
      if (s.lang === "ja" && s.current && s.current.reading) {
        rr.hidden = false; rr.textContent = s.current.reading;
      } else { rr.hidden = true; rr.textContent = ""; }
    }
    var wrong = isWrong(res);
    var note = $("tyResultNote");
    if (note) {
      note.hidden = !wrong;
      if (wrong) $("tyResultNoteText").textContent =
        T("错了 " + res.errors + " 处，已记入错题。", "誤り " + res.errors + " か所、間違いに記録しました。");
    }
    var flag = $("tyResultFlag");
    flag.textContent = wrong ? T("已记入错题", "間違いに記録しました") : T("这句过了", "この文は合格");
    flag.classList.toggle("is-ok", !wrong);
    var prev = lastOf(s.current);
    if (prev && typeof prev.acc === "number") {
      var nowAcc = Math.round(res.accuracy);
      var d = nowAcc - prev.acc;
      var sp = document.createElement("span");
      sp.className = "ty-delta";
      sp.textContent = " " + T("上次 " + prev.acc + "% → 这次 " + nowAcc + "%（" + (d >= 0 ? "+" : "") + d + "）",
        "前回 " + prev.acc + "% → 今回 " + nowAcc + "%（" + (d >= 0 ? "+" : "") + d + "）");
      flag.appendChild(sp);
    }
    host.setTopStats(res.durationMs, res.accuracy, res.cpm);
    host.setHint(T("Enter 下一句 · Esc 重做", "Enter で次の文 · Esc でもう一度"), "normal");
    s.last = { itemId: s.current ? s.current.id : "", typed: String(typedText || "").slice(0, 400),
      errors: res.errors, accuracy: Math.round(res.accuracy) };
    saveLast(s.current, res);
    host.record(s.current, res, typedText, wrong);
    if (s.queue && s.queue.kind === "set" && root.TypingSet) root.TypingSet.record(s.current, wrong);
    var wc = host.wrongCount();
    $("tyWrongOnly").hidden = !wc;
    $("tyWrongOnly").textContent = T("练错题 (" + wc + ")", "間違いを練習 (" + wc + ")");
    try { (s.cont ? $("tyNext") : $("tyResult")).focus(); } catch (e) {}
  }

  root.TypingResult = { mount: function (h) { host = h; }, show: show };
})(window);
