/* W94/W95 打字页手写临摹（中文 / 日语）：逐字大格 + 句子进度条 + 淡字描红 + 自写笔迹 + 自评对照。
   一次只显示当前 1 个大田字格；上方进度条列出整句每个字，可点字切换 / 上一字 / 下一字。
   不引入外部笔顺数据，不自动判分，不写成绩与错题。
   依赖 host：state / t / engine / goNext / setHint。 */
(function (root) {
  "use strict";
  var host = null, chars = [], strokes = [], idx = 0, ghostOn = true, drawing = null, ro = null;
  var HAND_SKIP = /[\s\p{P}\p{S}\u2460-\u24ff]/u;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function dpr() { return Math.min(3, window.devicePixelRatio || 1); }
  function canvasEl() { return $("tyHandCanvas"); }
  function strokeColor() {
    var el = $("tyHand");
    return el ? getComputedStyle(el).color : "#333";
  }
  function ctxOf() {
    var c = canvasEl();
    return c ? c.getContext("2d") : null;
  }
  function hasInk(i) { return !!(strokes[i] && strokes[i].length); }
  function anyInk() {
    for (var i = 0; i < strokes.length; i++) if (hasInk(i)) return true;
    return false;
  }
  function writtenCount() {
    var n = 0;
    for (var i = 0; i < strokes.length; i++) if (hasInk(i)) n++;
    return n;
  }

  /* ---------- 画布 ---------- */
  function drawStroke(ctx, stroke, w, h) {
    if (!stroke.length) return;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * w, stroke[0].y * h);
    for (var i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x * w, stroke[i].y * h);
    if (stroke.length === 1) ctx.lineTo(stroke[0].x * w + 0.1, stroke[0].y * h + 0.1);
    ctx.stroke();
  }
  function redraw() {
    var c = canvasEl(), ctx = ctxOf();
    if (!c || !ctx) return;
    var w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = strokeColor();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, w * 0.035);
    (strokes[idx] || []).forEach(function (st) { drawStroke(ctx, st, w, h); });
  }
  function layout() {
    var c = canvasEl();
    if (!c) return;
    var r = c.getBoundingClientRect();
    var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (!r.width || !r.height) return;
    var ratio = dpr();
    if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) {
      c.width = Math.round(w * ratio);
      c.height = Math.round(h * ratio);
    }
    var ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    redraw();
  }
  function normPos(e, rect) {
    var x = (e.clientX - rect.left) / rect.width;
    var y = (e.clientY - rect.top) / rect.height;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }
  function onDown(e) {
    var c = canvasEl();
    if (!c || !strokes[idx]) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    var rect = c.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    try { c.setPointerCapture(e.pointerId); } catch (err) {}
    var first = !hasInk(idx);
    var st = [normPos(e, rect)];
    strokes[idx].push(st);
    drawing = { pointerId: e.pointerId, stroke: st };
    if (first) renderProgress();
    redraw();
  }
  function onMove(e) {
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    e.preventDefault();
    var c = canvasEl();
    if (!c) return;
    drawing.stroke.push(normPos(e, c.getBoundingClientRect()));
    redraw();
  }
  function onUp(e) {
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    drawing = null;
    var c = canvasEl();
    if (c) { try { c.releasePointerCapture(e.pointerId); } catch (err) {} }
  }

  /* ---------- 进度条 / 导航 ---------- */
  function chipLabel(ch, i) {
    var done = hasInk(i);
    if (done) return T("第 " + (i + 1) + " 个字：" + ch + "（已写）", (i + 1) + " 文字目：" + ch + "（記入済み）");
    return T("第 " + (i + 1) + " 个字：" + ch, (i + 1) + " 文字目：" + ch);
  }
  function renderProgress() {
    var box = $("tyHandProgress");
    if (!box) return;
    box.textContent = "";
    chars.forEach(function (ch, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ty-hand-chip" + (i === idx ? " is-cur" : "") + (hasInk(i) ? " has-ink" : "");
      b.textContent = ch;
      b.setAttribute("aria-label", chipLabel(ch, i));
      if (i === idx) b.setAttribute("aria-current", "true");
      b.addEventListener("click", function () { go(i); });
      box.appendChild(b);
    });
    var count = $("tyHandCount");
    if (count) {
      count.textContent = T("第 " + (idx + 1) + " / " + chars.length + " 字 · 已写 " + writtenCount() + " 字",
        (idx + 1) + " / " + chars.length + " 文字目 · 記入 " + writtenCount() + " 文字");
    }
    var prev = $("tyHandPrev"), next = $("tyHandNext");
    if (prev) prev.disabled = idx <= 0;
    if (next) next.disabled = idx >= chars.length - 1;
  }
  function updateGhost() {
    var ghost = $("tyHandGhost"), c = canvasEl();
    if (ghost) ghost.textContent = chars[idx] || "";
    if (c) c.setAttribute("aria-label", chipLabel(chars[idx] || "", idx));
  }
  function go(i) {
    if (i < 0 || i >= chars.length || i === idx) return;
    idx = i;
    drawing = null;
    resetActions();
    updateGhost();
    layout();
    renderProgress();
    var board = $("tyHandBoard");
    if (board) { try { board.scrollIntoView({ block: "nearest" }); } catch (e) {} }
  }

  /* ---------- 进入 / 动作 ---------- */
  function resetActions() {
    var evalBox = $("tyHandEval"), self = $("tyHandSelf");
    if (evalBox) evalBox.hidden = true;
    if (self) self.hidden = true;
    ["tyHandDone", "tyHandClear", "tyHandClearAll"].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = false;
    });
  }
  function build(item) {
    var te = host.engine;
    var cfg = item.grading_config;
    var lang = S().lang === "zh" ? "zh" : "ja";
    chars = te.splitGraphemes(String(item.display || ""), lang).filter(function (ch) {
      return !!te.normalize(ch, cfg) && !HAND_SKIP.test(ch);
    });
    idx = 0;
    drawing = null;
    strokes = chars.map(function () { return []; });
    updateGhost();
    renderProgress();
    layout();
  }
  function enter(item) {
    var hand = $("tyHand");
    if (!hand || !item) return;
    resetActions();
    hand.hidden = false;
    var res = $("tyResult");
    if (res) res.hidden = true;
    var stage = $("tyPractice");
    if (stage) stage.classList.add("is-hand");
    build(item);
    hand.classList.toggle("is-noghost", !ghostOn);
    host.setHint(T("照着淡字在田字格里写一遍，写完点「写完了」。", "薄い字をなぞってマスに書き終えたら「書き終わった」を押してください。"), "normal");
    setTimeout(function () {
      var board = $("tyHandBoard");
      if (board) { try { board.scrollIntoView({ block: "nearest" }); } catch (e) {} }
      layout();
    }, 30);
  }
  function leave() {
    var hand = $("tyHand");
    if (hand) hand.hidden = true;
    var stage = $("tyPractice");
    if (stage) stage.classList.remove("is-hand");
    drawing = null;
    chars = [];
    strokes = [];
  }
  function showEval() {
    if (!anyInk()) {
      host.setHint(T("先在田字格里写几笔，再对照原字。", "まずマスに書いてからお手本と見比べてください。"), "warn");
      return;
    }
    ["tyHandDone", "tyHandClear", "tyHandClearAll"].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
    var self = $("tyHandSelf"), box = $("tyHandEval");
    if (self) {
      self.hidden = false;
      self.textContent = T("对照原字：写得像吗？", "お手本と見比べて、似ていますか？");
    }
    if (box) {
      box.hidden = false;
      try { box.scrollIntoView({ block: "nearest" }); } catch (e) {}
    }
  }
  function clearCurrent() {
    if (!strokes[idx]) return;
    strokes[idx] = [];
    drawing = null;
    redraw();
    renderProgress();
    host.setHint(T("已清空这一格，可以重写。", "このマスを消しました。もう一度書けます。"), "normal");
  }
  function clearAll() {
    strokes.forEach(function (_, i) { strokes[i] = []; });
    drawing = null;
    layout();
    renderProgress();
  }
  function again() {
    resetActions();
    idx = 0;
    clearAll();
    updateGhost();
    host.setHint(T("已清空，可以再写一遍。", "消しました。もう一度書けます。"), "normal");
  }
  function likeNext() {
    resetActions();
    host.goNext();
  }

  /* ---------- 绑定 ---------- */
  function bindButtons() {
    $("tyHandDone").addEventListener("click", showEval);
    $("tyHandClear").addEventListener("click", clearCurrent);
    $("tyHandClearAll").addEventListener("click", clearAll);
    $("tyHandPrev").addEventListener("click", function () { go(idx - 1); });
    $("tyHandNext").addEventListener("click", function () { go(idx + 1); });
    $("tyHandAgain").addEventListener("click", again);
    $("tyHandLike").addEventListener("click", likeNext);
    var gt = $("tyHandGhostToggle");
    if (gt) gt.addEventListener("click", function () {
      ghostOn = !ghostOn;
      var hand = $("tyHand");
      if (hand) hand.classList.toggle("is-noghost", !ghostOn);
      gt.setAttribute("aria-pressed", ghostOn ? "true" : "false");
      gt.textContent = ghostOn ? T("淡字提示 开", "薄い字表示 オン") : T("淡字提示 关", "薄い字表示 オフ");
    });
  }
  function bindCanvas() {
    var c = canvasEl();
    if (!c) return;
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointercancel", onUp);
    window.addEventListener("resize", function () {
      var hand = $("tyHand");
      if (hand && !hand.hidden) layout();
    });
    if (root.ResizeObserver) {
      ro = new ResizeObserver(function () {
        var hand = $("tyHand");
        if (hand && !hand.hidden) layout();
      });
      var board = $("tyHandBoard");
      if (board) ro.observe(board);
    }
  }
  function mount(h) {
    host = h;
    bindButtons();
    bindCanvas();
  }
  root.TypingHandwrite = { mount: mount, enter: enter, leave: leave };
})(typeof window !== "undefined" ? window : globalThis);
