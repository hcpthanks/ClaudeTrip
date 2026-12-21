/* W87 打字页屏幕键盘（T7）：QWERTY 指法分区、下一键高亮、收起 / 盲打开关。
   状态从 host.state() 读；由 typing.js 在 init 里 mount，并在练习状态变化时 update。 */
(function (root) {
  "use strict";

  var ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm-'"];
  var FINGER = {
    q: 1, a: 1, z: 1, w: 2, s: 2, x: 2, e: 3, d: 3, c: 3,
    r: 4, f: 4, v: 4, t: 4, g: 4, b: 4, y: 5, h: 5, n: 5,
    u: 5, j: 5, m: 5, i: 6, k: 6, o: 7, l: 7, p: 8, "-": 8, "'": 8
  };
  var FINGERS = {
    zh: ["左小指", "左无名指", "左中指", "左食指", "右食指", "右中指", "右无名指", "右小指"],
    ja: ["左手小指", "左手薬指", "左手中指", "左手人差し指", "右手人差し指", "右手中指", "右手薬指", "右手小指"]
  };
  var KEY = "jp-typing-kbd-v1";
  var host = null;
  var pref = { show: true, fold: false };

  function T(zh, ja) { return host && host.t ? host.t(zh, ja) : zh; }
  function $(id) { return document.getElementById(id); }
  function isCoarse() { return !!(root.matchMedia && root.matchMedia("(pointer: coarse)").matches); }

  function load() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "null");
      if (v && typeof v === "object") {
        pref.show = v.show !== false;
        pref.fold = !!v.fold;
      }
    } catch (e) {}
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) {}
  }

  function build() {
    var box = $("tyKeyboard");
    if (!box) return;
    box.textContent = "";
    var head = document.createElement("div");
    head.className = "ty-kbd-head";
    var info = document.createElement("span");
    info.id = "tyKbdNext";
    info.className = "ty-kbd-next";
    var fold = document.createElement("button");
    fold.type = "button";
    fold.id = "tyKbdFold";
    fold.className = "ty-kbd-act";
    fold.addEventListener("click", function () { pref.fold = !pref.fold; save(); update(); });
    head.appendChild(info);
    head.appendChild(fold);
    var body = document.createElement("div");
    body.className = "ty-kbd-body";
    body.setAttribute("aria-hidden", "true");
    ROWS.forEach(function (row, ri) {
      var r = document.createElement("div");
      r.className = "ty-kbd-row ty-kbd-r" + (ri + 1);
      for (var i = 0; i < row.length; i++) {
        var k = row.charAt(i);
        var s = document.createElement("span");
        s.className = "ty-key ty-f" + (FINGER[k] || 8);
        s.setAttribute("data-k", k);
        s.textContent = k;
        r.appendChild(s);
      }
      body.appendChild(r);
    });
    box.appendChild(head);
    box.appendChild(body);
  }

  function update() {
    var box = $("tyKeyboard");
    if (!box || !host) return;
    var S = host.state();
    var live = S.lang === "ja" && !S.whole && !!(S.feed && S.current && !S.done) && !isCoarse();
    if (!live || !pref.show) { box.hidden = true; return; }
    box.hidden = false;
    box.classList.toggle("is-fold", pref.fold);
    var fold = $("tyKbdFold");
    if (fold) fold.textContent = pref.fold ? T("展开", "開く") : T("收起", "閉じる");
    var K = root.TypingKana;
    var next = K ? K.nextKeys(S.current.units, S.feed) : [];
    var done = K ? K.doneKeys(S.current.units, S.feed) : [];
    var keys = box.querySelectorAll(".ty-key");
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i].getAttribute("data-k");
      keys[i].classList.toggle("is-next", next.indexOf(k) >= 0);
      keys[i].classList.toggle("is-done", done.indexOf(k) >= 0 && next.indexOf(k) < 0);
    }
    var info = $("tyKbdNext");
    if (!info) return;
    info.textContent = "";
    if (!next.length) { info.textContent = T("下一键 —", "次のキー —"); return; }
    var b = document.createElement("b");
    b.textContent = next.join(" / ");
    var f = FINGER[next[0]] || 8;
    info.appendChild(document.createTextNode(T("下一键 ", "次のキー ")));
    info.appendChild(b);
    info.appendChild(document.createTextNode(" · " + T(FINGERS.zh[f - 1], FINGERS.ja[f - 1])));
  }

  function toggleShow() {
    pref.show = !pref.show;
    save();
    update();
    return pref.show;
  }

  function mount(h) {
    host = h;
    load();
    build();
    update();
  }

  root.TypingKeyboard = {
    mount: mount,
    update: update,
    toggleShow: toggleShow,
    isOn: function () { return pref.show; }
  };
})(typeof window !== "undefined" ? window : globalThis);
