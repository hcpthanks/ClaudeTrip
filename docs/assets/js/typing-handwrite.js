/* W92 打字页中文手写临摹（T15）：逐字田字格 + 淡字描红 + 自己的笔迹 + 自评对照。
   不引入外部笔顺数据（外部字形 / 笔顺数据许可待核实），按方案退化版：无笔顺的描红；
   不自动判分，写完由用户对照原字选「像，下一句」或「再写一次」。
   依赖 host：state / t / engine / goNext / setHint。 */
(function (root) {
  "use strict";
  var host = null, grid = null, cells = [], ghostOn = true;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function dpr() { return Math.min(3, window.devicePixelRatio || 1); }
  function strokeColor() {
    var el = $("tyHand");
    return el ? getComputedStyle(el).color : "#333";
  }
  function redraw(cell) {
    if (!cell.ctx) return;
    var r = cell.canvas.getBoundingClientRect();
    cell.ctx.clearRect(0, 0, r.width, r.height);
    cell.ctx.strokeStyle = strokeColor();
    cell.strokes.forEach(function (pts) {
      if (!pts.length) return;
      cell.ctx.beginPath();
      cell.ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) cell.ctx.lineTo(pts[i].x, pts[i].y);
      if (pts.length === 1) cell.ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
      cell.ctx.stroke();
    });
  }
  function layout() {
    var ratio = dpr();
    cells.forEach(function (cell) {
      var r = cell.canvas.getBoundingClientRect();
      var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      cell.canvas.width = Math.round(w * ratio);
      cell.canvas.height = Math.round(h * ratio);
      cell.ctx = cell.canvas.getContext("2d");
      if (!cell.ctx) return;
      cell.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      cell.ctx.lineCap = "round";
      cell.ctx.lineJoin = "round";
      cell.ctx.lineWidth = Math.max(2.2, w * 0.055);
      redraw(cell);
    });
  }
  function bindCanvas(cell) {
    var c = cell.canvas;
    function pos(e) {
      var r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    c.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
      cell.drawing = [pos(e)];
      cell.strokes.push(cell.drawing);
      cell.el.setAttribute("data-ink", "1");
      redraw(cell);
    });
    c.addEventListener("pointermove", function (e) {
      if (!cell.drawing) return;
      e.preventDefault();
      cell.drawing.push(pos(e));
      redraw(cell);
    });
    function end(e) {
      if (!cell.drawing) return;
      cell.drawing = null;
      try { c.releasePointerCapture(e.pointerId); } catch (err) {}
    }
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener("pointerleave", function (e) { if (cell.drawing && e.pointerType !== "mouse") end(e); });
  }
  function build(item) {
    grid.textContent = "";
    cells = [];
    var te = host.engine;
    var cfg = item.grading_config;
    var chars = te.splitGraphemes(String(item.display || ""), "zh").filter(function (ch) {
      return !!te.normalize(ch, cfg);
    });
    chars.forEach(function (ch, idx) {
      var cellEl = document.createElement("div");
      cellEl.className = "ty-hand-cell";
      var frame = document.createElement("div");
      frame.className = "ty-hand-frame";
      var ghost = document.createElement("span");
      ghost.className = "ty-hand-ghost";
      ghost.textContent = ch;
      var canvas = document.createElement("canvas");
      canvas.className = "ty-hand-canvas";
      canvas.setAttribute("data-idx", String(idx));
      canvas.setAttribute("aria-label", T("第 " + (idx + 1) + " 个字：" + ch, (idx + 1) + " 文字目：" + ch));
      frame.appendChild(ghost);
      frame.appendChild(canvas);
      cellEl.appendChild(frame);
      grid.appendChild(cellEl);
      var cell = { ch: ch, el: cellEl, canvas: canvas, ctx: null, strokes: [], drawing: null };
      bindCanvas(cell);
      cells.push(cell);
    });
    grid.classList.toggle("is-noghost", !ghostOn);
    layout();
  }
  function hasInk() {
    return cells.some(function (c) { return c.strokes.length > 0; });
  }
  function clearAll() {
    cells.forEach(function (c) {
      c.strokes = [];
      c.drawing = null;
      c.el.removeAttribute("data-ink");
    });
    layout();
  }
  function resetActions() {
    $("tyHandEval").hidden = true;
    $("tyHandSelf").hidden = true;
    $("tyHandDone").hidden = false;
    $("tyHandClear").hidden = false;
  }
  function enter(item) {
    var hand = $("tyHand");
    if (!hand || !item || !grid) return;
    resetActions();
    hand.hidden = false;
    $("tyResult").hidden = true;
    var stage = $("tyPractice");
    if (stage) stage.classList.add("is-hand");
    build(item);
    host.setHint(T("照着淡字写一遍，写完点「写完了」。", "薄い字をなぞって書き終えたら「書き終わった」を押してください。"), "normal");
  }
  function leave() {
    var hand = $("tyHand");
    if (hand) hand.hidden = true;
    var stage = $("tyPractice");
    if (stage) stage.classList.remove("is-hand");
    cells = [];
  }
  function showEval() {
    if (!hasInk()) {
      host.setHint(T("先在田字格里写几笔，再对照原字。", "まずマスに書いてからお手本と見比べてください。"), "warn");
      return;
    }
    $("tyHandDone").hidden = true;
    $("tyHandClear").hidden = true;
    $("tyHandSelf").hidden = false;
    $("tyHandSelf").textContent = T("对照原字：写得像吗？", "お手本と見比べて、似ていますか？");
    $("tyHandEval").hidden = false;
  }
  function again() {
    resetActions();
    clearAll();
    host.setHint(T("已清空，可以再写一遍。", "消しました。もう一度書けます。"), "normal");
  }
  function likeNext() {
    resetActions();
    host.goNext();
  }
  function mount(h) {
    host = h;
    grid = $("tyHandGrid");
    $("tyHandDone").addEventListener("click", showEval);
    $("tyHandClear").addEventListener("click", again);
    $("tyHandAgain").addEventListener("click", again);
    $("tyHandLike").addEventListener("click", likeNext);
    var gt = $("tyHandGhostToggle");
    if (gt) gt.addEventListener("click", function () {
      ghostOn = !ghostOn;
      grid.classList.toggle("is-noghost", !ghostOn);
      gt.setAttribute("aria-pressed", ghostOn ? "true" : "false");
      gt.textContent = ghostOn ? T("淡字提示 开", "薄い字表示 オン") : T("淡字提示 关", "薄い字表示 オフ");
    });
    window.addEventListener("resize", function () {
      var hand = $("tyHand");
      if (hand && !hand.hidden) layout();
    });
  }
  root.TypingHandwrite = {
    mount: mount,
    enter: enter,
    leave: leave
  };
})(typeof window !== "undefined" ? window : globalThis);
