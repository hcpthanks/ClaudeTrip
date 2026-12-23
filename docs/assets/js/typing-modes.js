/* W87 打字页方式条（T8）：日语静态 ローマ字/かな/書き写し，中文与日语临时题 入力/書き写し；
   读音提示 / 拼音显示 / 键盘提示开关。依赖 host：state / t / kb / setIm / toggleHint /
   toggleKbd / setForm。 */
(function (root) {
  "use strict";
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function hintOn() { return S().hint[S().lang] !== false; }

  function hintLabel() {
    var on = hintOn();
    if (S().lang === "zh") return T("拼音显示 " + (on ? "开" : "关"), "ピンイン表示 " + (on ? "オン" : "オフ"));
    return T("读音提示 " + (on ? "开" : "关"), "読み表示 " + (on ? "オン" : "オフ"));
  }

  function render() {
    var bar = $("tyModes");
    var s = S();
    if (!s.current) { bar.hidden = true; return; }
    bar.hidden = false;
    var ja = s.lang === "ja";
    var adhoc = !!s.current.adhoc;
    var wholeJa = ja && (adhoc || s.im === "kana");
    var form = s.form === "hand" ? "hand" : "type";
    var jaStatic = ja && !adhoc;
    $("tyImSeg").hidden = !(jaStatic && form !== "hand");
    $("tyFormSeg").hidden = false;
    var imBtns = document.querySelectorAll("#tyImSeg [data-im]");
    for (var i = 0; i < imBtns.length; i++) {
      var pressed = form !== "hand" && imBtns[i].getAttribute("data-im") === s.im;
      imBtns[i].setAttribute("aria-pressed", pressed ? "true" : "false");
    }
    var formBtns = document.querySelectorAll(".ty-modes .ty-seg [data-form]");
    for (var j = 0; j < formBtns.length; j++) {
      formBtns[j].setAttribute("aria-pressed", formBtns[j].getAttribute("data-form") === form ? "true" : "false");
    }
    var tip = $("tyModesTip");
    var tipText = "";
    if (form === "hand") {
      tipText = T("照着淡字写一遍；写完自己对照原字", "薄い字をなぞって書き、最後に自分で照合");
    } else if (adhoc) {
      tipText = ja ? T("上屏输入 · 临时题只记本机", "確定入力 · 臨時問題はこの端末だけ")
        : T("临时题只记本机，不记入账号成绩", "臨時問題はこの端末だけ・アカウント成績に残しません");
    } else if (wholeJa) {
      tipText = T("组字中不判分；上屏后与读音或原文比对", "変換中は判定せず、確定後に読み・原文と照合");
    }
    tip.hidden = !tipText;
    tip.textContent = tipText;
    var ht = $("tyHintToggle");
    ht.hidden = (adhoc && ja) || (s.lang === "zh" && !(s.current.pinyin && s.current.pinyin.length))
      || form === "hand";
    ht.textContent = hintLabel();
    ht.setAttribute("aria-pressed", hintOn() ? "true" : "false");
    var kt = $("tyKbdToggle");
    var kbOn = !!(host.kb && host.kb.isOn());
    kt.hidden = !(ja && !wholeJa && form !== "hand");
    kt.textContent = T("键盘提示 " + (kbOn ? "开" : "关"), "キーボード " + (kbOn ? "オン" : "オフ"));
    kt.setAttribute("aria-pressed", kbOn ? "true" : "false");
  }

  function bind() {
    var imBtns = document.querySelectorAll("#tyImSeg [data-im]");
    for (var i = 0; i < imBtns.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          host.setIm(btn.getAttribute("data-im") === "kana" ? "kana" : "romaji");
        });
      })(imBtns[i]);
    }
    var formBtns = document.querySelectorAll(".ty-modes .ty-seg [data-form]");
    for (var j = 0; j < formBtns.length; j++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          host.setForm(btn.getAttribute("data-form"));
        });
      })(formBtns[j]);
    }
    $("tyHintToggle").addEventListener("click", function () { host.toggleHint(); render(); });
    $("tyKbdToggle").addEventListener("click", function () { host.toggleKbd(); render(); });
  }

  root.TypingModes = {
    mount: function (h) { host = h; bind(); render(); },
    render: render
  };
})(window);
