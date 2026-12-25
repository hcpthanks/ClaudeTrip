/* W94 打字页移动端软键盘可视区（从 typing_page.js 的 trackViewport 拆出并扩展）：
   记录 --ty-kb / --ty-vv-top / --ty-vv-h，切换 body.ty-kb-open；
   键盘打开时句子 #tySentence 固定在可视区顶部、输入栏贴键盘上方，互不遮挡。
   依赖 host：state()（S.current / S.done / S.lang / S.form / S.whole）。 */
(function (root) {
  "use strict";
  var host = null, open = false, raf = 0, baseH = 0;
  function $(id) { return document.getElementById(id); }
  function S() { return host && host.state ? host.state() : {}; }
  function vv() { return window.visualViewport || null; }
  function activeInput() {
    var ae = document.activeElement;
    if (!ae) return null;
    return (ae.id === "tyInput" || ae.id === "pvWholeInput") ? ae : null;
  }
  function active() {
    var s = S();
    if (!s.current || s.done) return false;
    if (s.form === "hand") return false;
    var p = $("tyPractice"), r = $("tyResult"), r2 = $("pvWholeResult");
    if ((p && p.hidden) || (r && !r.hidden) || (r2 && !r2.hidden)) return false;
    return !!activeInput();
  }
  function setRows(opened) {
    var input = $("tyInput");
    if (!input || !S().whole) return;
    input.rows = opened ? 2 : 3;
  }
  function scrollSentence() {
    raf = 0;
    if (!open) return;
    var box = $("tySentence");
    if (!box) return;
    var cur = box.querySelector(".ty-ch.is-cur, .ty-reading .is-cur, .pv-whole-ch.is-cur, .pv-whole-unit.is-cur");
    if (!cur) return;
    var br = box.getBoundingClientRect(), cr = cur.getBoundingClientRect();
    if (cr.top < br.top || cr.bottom > br.bottom) {
      box.scrollTop += (cr.top + cr.bottom) / 2 - (br.top + br.bottom) / 2;
    }
  }
  function scheduleScroll() {
    if (raf) return;
    if (window.requestAnimationFrame) raf = requestAnimationFrame(scrollSentence);
    else scrollSentence();
  }
  function apply() {
    var v = vv();
    var ih = window.innerHeight || 0;
    var h = v ? v.height : ih;
    var top = v ? v.offsetTop : 0;
    var kb = v ? Math.max(0, Math.round(ih - h - top)) : 0;
    if (!baseH) baseH = h;
    var shrink = baseH - h;
    if (!active() && h > baseH) baseH = h;
    var de = document.documentElement.style;
    de.setProperty("--ty-kb", kb + "px");
    de.setProperty("--ty-vv-top", Math.round(top) + "px");
    de.setProperty("--ty-vv-h", Math.round(h) + "px");
    /* 只有触屏设备才把可视区缩小当作软键盘：桌面窗口 / 首页 iframe 高度变化不算 */
    var coarse = false;
    try {
      coarse = !!(window.matchMedia && (window.matchMedia('(pointer: coarse)').matches ||
        (navigator && navigator.maxTouchPoints > 0 && window.matchMedia('(hover: none)').matches)));
    } catch (e) { coarse = false; }
    var nowOpen = active() && coarse && (kb > 80 || shrink > 80);
    if (nowOpen === open) { if (open) scheduleScroll(); return; }
    open = nowOpen;
    document.body.classList.toggle("ty-kb-open", open);
    setRows(open);
    if (open) {
      scheduleScroll();
      setTimeout(scheduleScroll, 60);
      setTimeout(scheduleScroll, 260);
    }
  }
  function refresh() { apply(); }
  function bindEvents() {
    var v = vv();
    if (v) {
      v.addEventListener("resize", apply);
      v.addEventListener("scroll", apply);
    }
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", function () {
      baseH = 0;
      setTimeout(apply, 150);
    });
    var input = $("tyInput");
    if (input) {
      ["focus", "blur", "click"].forEach(function (ev) {
        input.addEventListener(ev, function () { setTimeout(apply, 80); setTimeout(apply, 280); });
      });
      ["input", "compositionend", "keydown"].forEach(function (ev) {
        input.addEventListener(ev, function () { if (open) scheduleScroll(); });
      });
    }
    document.addEventListener("click", function () { if (open) scheduleScroll(); });
    document.addEventListener("focusin", function (ev) {
      var t = ev.target;
      if (!t || t.id !== "pvWholeInput") return;
      setTimeout(apply, 80); setTimeout(apply, 280);
    }, true);
    document.addEventListener("focusout", function (ev) {
      var t = ev.target;
      if (!t || t.id !== "pvWholeInput") return;
      setTimeout(apply, 80);
    }, true);
    document.addEventListener("input", function (ev) {
      if (open && ev.target && ev.target.id === "pvWholeInput") scheduleScroll();
    }, true);
  }
  function mount(h) {
    host = h;
    bindEvents();
    apply();
  }
  function compactInput() {
    try {
      return !!(window.matchMedia && (window.matchMedia('(pointer: coarse)').matches ||
        window.matchMedia('(max-width: 720px)').matches));
    } catch (e) { return false; }
  }
  function growWh(ta) {
    if (!ta || ta.hidden) return;
    if (!compactInput()) { ta.style.height = ''; return; }
    ta.style.height = 'auto';
    ta.style.height = Math.max(44, Math.min(104, ta.scrollHeight || 44)) + 'px';
  }
  root.TypingViewport = { mount: mount, refresh: refresh, compactInput: compactInput, growWh: growWh };
})(typeof window !== "undefined" ? window : globalThis);
