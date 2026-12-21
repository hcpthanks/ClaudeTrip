/* W87 打字页选题弹层（T1 从 typing_page.js 拆出）：分批渲染、搜索、错题筛选。
   依赖 host：state / t / engine / startItem / readJSON / setHint / WRONG_KEY / PAGE。 */
(function (root) {
  "use strict";

  var host = null;

  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function TE() { return host.engine(); }

  function open() {
    var s = S();
    s.pickerOpen = true;
    if (!s.current) host.setHint("", "normal");
    $("tyPicker").hidden = false;
    $("tyPickBtn").setAttribute("aria-expanded", "true");
    renderFilter();
    renderList(true);
    $("tySearch").value = s.query;
    setTimeout(function () {
      try { if (document.activeElement === document.body) $("tySearch").focus(); } catch (e) {}
    }, 0);
  }

  function close() {
    S().pickerOpen = false;
    $("tyPicker").hidden = true;
    $("tyPickBtn").setAttribute("aria-expanded", "false");
  }

  function renderFilter() {
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-pressed",
        chips[i].getAttribute("data-f") === S().filter ? "true" : "false");
    }
  }

  function currentFiltered() {
    var s = S();
    var q = TE().normalize(s.query || "");
    var wrong = host.readJSON(host.WRONG_KEY, {})[s.lang] || {};
    return s.items.filter(function (it) {
      if (s.filter === "wrong" && !wrong[it.id]) return false;
      if (!q) return true;
      if (TE().normalize(it.display).indexOf(q) >= 0) return true;
      return !!(it.reading && it.reading.indexOf(q) >= 0);
    });
  }

  function listRow(it, i, wrong) {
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

  function renderList(reset) {
    var s = S();
    var box = $("tyList");
    if (reset) {
      box.textContent = "";
      s.rendered = 0;
      s.shown = currentFiltered();
      if (!s.shown.length) {
        var p = document.createElement("p");
        p.className = "ty-crumb";
        p.textContent = T("没有匹配的句子。", "該当する文がありません。");
        box.appendChild(p);
        return;
      }
    }
    var wrong = host.readJSON(host.WRONG_KEY, {})[s.lang] || {};
    var end = Math.min(s.rendered + host.PAGE, s.shown.length);
    for (var i = s.rendered; i < end; i++) box.appendChild(listRow(s.shown[i], i, wrong));
    s.rendered = end;
  }

  function refresh() {
    if (!S().pickerOpen) return;
    renderFilter();
    renderList(true);
  }

  function bind() {
    $("tyPickClose").addEventListener("click", close);
    $("tyMask").addEventListener("click", close);
    $("tySearch").addEventListener("input", function () {
      S().query = $("tySearch").value || "";
      renderList(true);
    });
    var chips = document.querySelectorAll("#tyFilter .ty-chip");
    for (var i = 0; i < chips.length; i++) {
      (function (chip) {
        chip.addEventListener("click", function () {
          S().filter = chip.getAttribute("data-f") === "wrong" ? "wrong" : "all";
          renderFilter();
          renderList(true);
        });
      })(chips[i]);
    }
    $("tyList").addEventListener("scroll", function () {
      var box = $("tyList");
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 40) renderList(false);
    });
  }

  root.TypingPicker = {
    mount: function (h) { host = h; bind(); },
    open: open,
    close: close,
    refresh: refresh,
    isOpen: function () { return !!(host && S().pickerOpen); }
  };
})(typeof window !== "undefined" ? window : globalThis);
