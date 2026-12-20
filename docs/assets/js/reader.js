const FONT_PRESETS = [[19, '标准', '標準'], [22, '大', '大'], [25, '超大', '特大']];
function nearestPreset(v) {
  return FONT_PRESETS.reduce((a, p) => Math.abs(p[0] - v) < Math.abs(a - v) ? p[0] : a, FONT_PRESETS[0][0]);
}
let fs = nearestPreset(parseFloat(JP_LS.getItem('jp-fs')) || 19);
const BOOK_ID = document.body.dataset.book || 'default';
const JP_RM = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const JP_BEHAVIOR = JP_RM ? 'auto' : 'smooth';
function jpTop() { scrollTo({ top: 0, behavior: JP_BEHAVIOR }); }
(function () {
  window.JP_FULL = document.documentElement.classList.contains('jp-full');
})();
const SCROLL_KEY = 'jp-scroll:' + BOOK_ID;
const THEME_KEY = 'jp-theme-dark';
// 只取正文块：设置面板、提示条、解析面板里的说明文字不能进朗读队列 / 位置锚点
function bookBlocks() {
  return Array.from(document.querySelectorAll('h2, p')).filter(el =>
    !el.closest('.toolbar') && !el.closest('.jp-btip') && !el.closest('.jp-btip-mask')
    && !el.closest('.ai-panel') && !el.closest('.provenance'));
}
// 「点正文」的边界：按钮、齿轮、播放条、弹窗一律不算点句子。
// 齿轮在 .toolbar 外面，只判断 .toolbar 会把「打开设置」误当成「点句子」。
const UI_CLICK_SEL = 'button, a, select, input, textarea, label, option,'
  + ' .toolbar, .tool-gear, .read-cluster, .jp-player, .gate, .ai-panel,'
  + ' .tts-repeat-badge, .read-progress, .trial-chip, .book-back, .ui-switch, .skip-link,'
  + ' .range-chip, .range-action, .range-toast';
function isUiTarget(el) {
  return !!(el && el.closest && el.closest(UI_CLICK_SEL));
}
// 整本书改字号要重排全部段落（~1.5s），所以点击立即回显，连点合并成一次重排
let fontTimer = null;
let toastTimer = null;
function applyFont() {
  document.documentElement.style.setProperty('--fs', fs + 'px');
}
function markFontBtns() {
  FONT_PRESETS.forEach(([px], i) => {
    const b = document.getElementById('fsBtn' + i);
    if (b) {
      const on = px === fs;
      b.classList.toggle('fs-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  });
}
function setFont(px) {
  fs = px;
  JP_LS.setItem('jp-fs', String(fs));
  const preset = FONT_PRESETS.find(p => p[0] === px) || [0, '自定义', 'カスタム'];
  const toast = document.getElementById('fsToast');
  if (toast) {
    toast.textContent = UI.t(preset[1] + '字号', preset[2] + '文字サイズ') + ' · ' + px + 'px';
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 1100);
  }
  markFontBtns();
  clearTimeout(fontTimer);
  fontTimer = setTimeout(applyFont, 150);
}
// 注音叫什么，按页面语言决定：日文是假名，中文是拼音；标签语言跟 uiLang
const RUBY_ZH = document.documentElement.getAttribute('data-reader-lang') === 'zh' ? '拼音' : '假名';
const RUBY_JA = document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'ピンイン' : 'ふりがな';
function rubyMode() {
  const h = document.documentElement;
  if (h.classList.contains('no-ruby') || document.body.classList.contains('no-ruby')) return 'off';
  return h.classList.contains('ruby-chapter') ? 'chapter' : 'on';
}
function syncRubyUI() {
  const mode = rubyMode();
  const off = mode === 'off';
  const btn = document.getElementById('rubyBtn');
  if (btn) {
    const label = off
      ? UI.t('显示' + RUBY_ZH, RUBY_JA + 'を表示')
      : UI.t('隐藏' + RUBY_ZH, RUBY_JA + 'を隠す');
    btn.classList.toggle('on', !off);
    btn.setAttribute('aria-pressed', String(!off));
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }
  const sel = document.getElementById('rubyMode');
  if (sel) sel.value = mode;
}
/* 仅本章：按视口所在章给块打 rb-cur；读屏 / 滚动都会重建一次 */
let rubyChTimer = null;
function markRubyChapter() {
  if (rubyMode() !== 'chapter') return;
  const blocks = (document.querySelector('main') || document.body).querySelectorAll('[data-chap]');
  if (!blocks.length) return;
  const top = (window.scrollY || 0) + 60;
  let cur = blocks[0].getAttribute('data-chap');
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].getBoundingClientRect().top + (window.scrollY || 0) <= top) {
      cur = blocks[i].getAttribute('data-chap');
    } else break;
  }
  for (let i = 0; i < blocks.length; i++) {
    blocks[i].classList.toggle('rb-cur', blocks[i].getAttribute('data-chap') === cur);
  }
}
window.addEventListener('scroll', () => {
  if (rubyMode() !== 'chapter') return;
  clearTimeout(rubyChTimer);
  rubyChTimer = setTimeout(markRubyChapter, 150);
}, { passive: true });
function setRuby(mode) {
  if (document.documentElement.classList.contains('jp-limited')) return;
  const m = mode === 'chapter' ? 'chapter' : (mode === 'off' ? 'off' : 'on');
  const off = m === 'off';
  document.documentElement.classList.toggle('no-ruby', off);
  document.body.classList.toggle('no-ruby', off);
  document.documentElement.classList.toggle('ruby-chapter', m === 'chapter');
  document.body.classList.toggle('ruby-chapter', m === 'chapter');
  try { JP_LS.setItem('jp-ruby', m); } catch (e) {}
  // 中文的拼音 / 日文上传书的假名都是运行时生成的，跟着开关一起装 / 卸
  const rt = window.RUBY_RUNTIME || window.PINYIN;
  if (rt) { try { rt.setEnabled(!off); } catch (e) {} }
  if (m === 'chapter') markRubyChapter();
  syncRubyUI();
}
function toggleRuby() {
  const off = document.documentElement.classList.contains('no-ruby') || document.body.classList.contains('no-ruby');
  setRuby(off ? 'on' : 'off');
}
function toggleTheme() {
  const dark = document.body.classList.toggle('dark');
  const btn = document.getElementById('themeBtn');
  if (btn) btn.setAttribute('aria-pressed', String(dark));
  return dark;
}
(function () {
  const ANCHOR_KEY = 'jp-anchor:' + BOOK_ID;
  const ANCHOR_ID_KEY = 'jp-anchor-id:' + BOOK_ID;
  const CHAPTER_KEY = 'jp-chapter:' + BOOK_ID;
  let HASH_TARGET = ''; try { HASH_TARGET = location.hash ? decodeURIComponent(location.hash.slice(1)) : ''; } catch (e) { HASH_TARGET = ''; }
  let hashShown = false;
  const blocks = () => bookBlocks();
  function topBlock() {           // 二分找到视口顶部所在段落（rect 自上而下有序）
    const ps = blocks();
    let lo = 0, hi = ps.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ps[mid].getBoundingClientRect().bottom > 0) { found = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    return found;
  }
  function chapterAt(index) {     // 第几章（按 h2 计数，正文前为 0）
    if (index < 0) return 0;
    const ps = blocks();
    let n = 0;
    for (let k = 0; k <= index && k < ps.length; k++) if (ps[k].tagName === 'H2') n++;
    return n;
  }
  function savePos() {
    try {
      JP_LS.setItem(SCROLL_KEY, scrollY);
      const max = document.documentElement.scrollHeight - innerHeight;
      JP_LS.setItem('jp-progress:' + BOOK_ID, String(max > 0 ? Math.min(1, scrollY / max) : 0));
      JP_LS.setItem('jp-last:' + BOOK_ID, String(Date.now()));
      const i = topBlock();
      if (i >= 0) {
        const el = blocks()[i];
        JP_LS.setItem(ANCHOR_KEY, i + ':' + Math.round(el.getBoundingClientRect().top));
        JP_LS.setItem(ANCHOR_ID_KEY, (el.id || '') + ':' + Math.round(el.getBoundingClientRect().top));
        JP_LS.setItem(CHAPTER_KEY, String(chapterAt(i)));
      }
    } catch (e) { /* 隐私模式等写入失败时忽略 */ }
  }
  let t = null;
  let restored = false;
  addEventListener('scroll', () => {
    if (!restored) return;               // 恢复完成前不记录，避免把错误位置写成锚点
    clearTimeout(t);
    t = setTimeout(savePos, 300);
  });
  addEventListener('pagehide', savePos);
  // 位置记忆优先按段落锚点恢复：文档很大时懒排版会让像素偏移越来越不准
  function atTop(el, off) {
    el.scrollIntoView({ block: 'start', behavior: 'instant' }); if (off) scrollBy(0, -off);
  }
  function showHash(el) {
    if (hashShown) return;
    hashShown = true;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.classList.add('hash-hl'); setTimeout(() => el.classList.remove('hash-hl'), 2600);
  }
  let restoring = false;
  function restorePos() {
    const L = window.JP_BOOK_LOADER;
    // 带句子深链（#b12）时以链接为准，不再恢复上次位置
    if (HASH_TARGET) {
      const target = document.getElementById(HASH_TARGET);
      if (target) {
        showHash(target);
        restored = true;
        return;
      }
      /* 深链落在还没加载的章：先加载到那一章再跳 */
      const m = /^b(\d+)$/.exec(HASH_TARGET);
      if (m && L && L.loadUntil && L.chapterOf && !restoring) {
        const ch = L.chapterOf(+m[1]);
        if (ch > 0) {
          restoring = true;
          L.loadUntil(ch).then(function () {
            restoring = false;
            const t = document.getElementById(HASH_TARGET);
            if (t) showHash(t);
            restored = true;
          });
          return;
        }
      }
    }
    /* 新格式：段落 id 稳定，跨分批加载也能找回 */
    const saved = (JP_LS.getItem(ANCHOR_ID_KEY) || '').split(':');
    const savedId = saved[0] || '';
    const savedOff = parseInt(saved[1], 10) || 0;
    const el = savedId ? document.getElementById(savedId) : null;
    if (el) {
      atTop(el, savedOff);
      restored = true;
      return;
    }
    const ch = parseInt(JP_LS.getItem(CHAPTER_KEY), 10);
    if (savedId && L && L.loadUntil && ch > 0 && !restoring) {
      restoring = true;
      L.loadUntil(ch).then(function () {
        restoring = false;
        const e2 = document.getElementById(savedId);
        if (e2) atTop(e2, savedOff);
        restored = true;
      });
      return;
    }
    /* 旧格式：按段落序号 / 像素兜底 */
    const parts = (JP_LS.getItem(ANCHOR_KEY) || '').split(':');
    const i = parseInt(parts[0], 10);
    const off = parseInt(parts[1], 10);
    const ps = blocks();
    const oldEl = i >= 0 && i < ps.length ? ps[i] : null;
    const y = JP_LS.getItem(SCROLL_KEY) || JP_LS.getItem('jp-book-scroll');
    if (oldEl) {
      atTop(oldEl, off);
    } else if (y) {
      scrollTo(0, +y);
    }
    restored = true;
  }
  setTimeout(restorePos, 80);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => setTimeout(restorePos, 80));
  }
  const darkSaved = JP_LS.getItem(THEME_KEY) !== null
    ? JP_LS.getItem(THEME_KEY)
    : JP_LS.getItem('jp-book-scroll-dark');
  if (darkSaved === '1') document.body.classList.add('dark');
  const orig = toggleTheme;
  toggleTheme = function () {
    orig();
    JP_LS.setItem(THEME_KEY, document.body.classList.contains('dark') ? '1' : '0');
  };
})();
(function () {
  const gear = document.getElementById('toolGear');
  const sheet = document.querySelector('.toolbar');
  const panel = document.getElementById('ttsPanel');
  if (!gear || !sheet) return;
  function closeSheet() {
    const was = document.body.classList.contains('tools-open');
    document.body.classList.remove('tools-open');
    if (panel) panel.classList.remove('open');
    /* 别在理解 / 精读还开着时把它们的停靠也解掉 */
    if (was && typeof window.__undockCluster === 'function') window.__undockCluster();
  }
  window.closeToolSheet = closeSheet;

  /* 桌面端可拖动：拖标题栏移动，双击标题栏复位；位置记在 jp-sheet-pos */
  const POS_KEY = 'jp-sheet-pos';
  const isNarrow = () => window.matchMedia('(max-width: 719px)').matches;
  function place(x, y) {
    const r = sheet.getBoundingClientRect();
    const w = r.width || Math.min(620, innerWidth - 32);
    const h = r.height || 200;
    const maxX = Math.max(8, innerWidth - w - 8);
    const maxY = Math.max(8, innerHeight - Math.min(h, 120) - 8);
    const px = Math.max(8, Math.min(x, maxX));
    const py = Math.max(8, Math.min(y, maxY));
    sheet.style.left = px + 'px';
    sheet.style.top = py + 'px';
    sheet.style.right = 'auto';
    sheet.style.bottom = 'auto';
    sheet.classList.add('dragged');
    return { x: px, y: py };
  }
  function restorePos() {
    if (isNarrow()) return;
    try {
      const p = JSON.parse(JP_LS.getItem(POS_KEY) || 'null');
      if (p && typeof p.x === 'number') place(p.x, p.y);
    } catch (e) { }
  }
  function resetPos() {
    try { JP_LS.removeItem(POS_KEY); } catch (e) { }
    sheet.style.left = sheet.style.top = sheet.style.right = sheet.style.bottom = '';
    sheet.classList.remove('dragged');
  }
  const head = sheet.querySelector('.tool-sheet-head');
  if (head) {
    head.addEventListener('dblclick', resetPos);
    head.addEventListener('pointerdown', ev => {
      if (isNarrow() || ev.button !== 0) return;
      if (ev.target.closest('.tool-sheet-x, .tool-conn')) return;
      const r = sheet.getBoundingClientRect();
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      const move = e => place(e.clientX - dx, e.clientY - dy);
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        const r2 = sheet.getBoundingClientRect();
        try { JP_LS.setItem(POS_KEY, JSON.stringify({ x: r2.left, y: r2.top })); } catch (e) { }
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
      ev.preventDefault();
    });
  }
  addEventListener('resize', () => {
    if (!sheet.classList.contains('dragged') || !document.body.classList.contains('tools-open')) return;
    const r = sheet.getBoundingClientRect();
    place(r.left, r.top);
  });

  /* 朗读控制台：桌面从任意空白处拖，触屏从顶部把手拖，双击空白处复位；
     位置记在 jp-cluster-pos。桌面从按钮上按下也算起点，但移动超过 6px 才真的拖。 */
  const cluster = document.getElementById('readCluster');
  const CPOS = 'jp-cluster-pos';
  let clusterMoved = false;
  const clusterNarrow = () => window.matchMedia('(pointer: coarse), (max-width: 820px)').matches;
  /* 面板打开时把控制台停到面板左侧；用户拖过的位置先记着，面板关掉再放回去。
     拖过的位置如果正好被右栏面板盖住，停靠优先——否则控制台会整个消失。 */
  let autoDocked = false, dockedPanel = null;
  function dockCluster(panel) {
    if (!cluster || !panel) return;
    if (clusterNarrow()) return;
    const r = panel.getBoundingClientRect();
    if (!r.width) return;
    /* 设置抽屉离右边还有 16px，多让这一截；右栏面板贴边，留 12px 就够 */
    const pad = panel.classList.contains('toolbar') ? 28 : 12;
    /* 面板是右侧滑入的，过渡期间 left 还在屏幕外；用宽度算最终位置。
       控制台的 right 有过渡，量 rect 前先关掉，否则齿轮会按旧位置摆。 */
    const prev = cluster.style.transition;
    cluster.style.transition = 'none';
    cluster.classList.remove('dragged');
    cluster.style.left = cluster.style.top = cluster.style.bottom = '';
    cluster.style.right = Math.round(r.width + pad) + 'px';
    autoDocked = true;
    dockedPanel = panel;
    placeGear();
    requestAnimationFrame(() => { cluster.style.transition = prev; });
  }
  function undockCluster() {
    if (!cluster) return;
    /* 不只认 autoDocked：面板关闭时如果内联 right 还在，也要清掉，
       否则偶发情况下控制台会停在停靠位置不回原位。 */
    const right = cluster.style.right;
    if (!autoDocked && (!right || right === 'auto')) return;
    autoDocked = false;
    dockedPanel = null;
    const prev = cluster.style.transition;
    cluster.style.transition = 'none';
    cluster.style.left = cluster.style.top = cluster.style.right = cluster.style.bottom = '';
    /* 用户拖过就放回他拖到的位置，没拖过回 CSS 默认的右下角 */
    let p = null;
    try { p = JSON.parse(JP_LS.getItem(CPOS) || 'null'); } catch (e) { p = null; }
    if (p && typeof p.x === 'number') placeCluster(p.x, p.y);
    else { cluster.classList.remove('dragged'); placeGear(); }
    requestAnimationFrame(() => { cluster.style.transition = prev; });
  }
  window.__dockCluster = dockCluster;
  window.__undockCluster = undockCluster;

  /* 窄屏：设置 / 理解 / 选段 / 精读占住底部时控制台不消失，自动浮到右上角；
     用户仍可自己拖走，关掉后回到原来的位置。桌面靠停靠解决，不走这里。 */
  let narrowFloated = false, floatPrev = '', floatMoved = false;
  function narrowBusy() {
    const b = document.body.classList;
    return b.contains('tools-open') || b.contains('ai-open') || b.contains('wb-open')
      || b.contains('song-open');
  }
  const BANNER_KEY = 'jp-cluster-banner';
  const DOCK_SIDE_KEY = 'jp-cluster-dock-side';
  if (document.body && JP_LS.getItem(BANNER_KEY) === '0') document.body.classList.add('jp-banner-off');
  const playingBanner = () => document.body.classList.contains('jp-playing')
    && !document.body.classList.contains('jp-banner-off');
  function toggleBodyClass(name, on) {
    if (document.body.classList.contains(name) !== on) document.body.classList.toggle(name, on);
  }
  function desiredDockSide() {
    let side = 'right';
    try { side = JP_LS.getItem(DOCK_SIDE_KEY) || 'right'; } catch (e) { }
    if (side !== 'left' && side !== 'right') side = 'right';
    /* 面板在右侧 / 底部时把条幅移到左边，避免被面板压住 */
    return narrowBusy() ? 'left' : side;
  }
  function syncPlayingDock() {
    if (!cluster || !document.body) return;
    const on = playingBanner();
    const side = on ? desiredDockSide() : '';
    toggleBodyClass('jp-dock-left', side === 'left');
    toggleBodyClass('jp-dock-right', side === 'right');
    let reserve = false;
    if (on) {
      const bodyRect = document.body.getBoundingClientRect();
      const fs = parseFloat(getComputedStyle(document.body).fontSize) || 19;
      const basePad = fs * 1.3;
      const stripW = 72;
      reserve = side === 'right'
        ? bodyRect.right - basePad > innerWidth - stripW
        : bodyRect.left + basePad < stripW;
    }
    toggleBodyClass('jp-playing-reserve', reserve);
  }
  window.__syncPlayingDock = syncPlayingDock;
  function syncNarrowFloat() {
    if (!cluster) return;
    if (playingBanner()) return;
    const want = clusterNarrow() && !autoDocked && narrowBusy();
    if (want === narrowFloated) return;
    narrowFloated = want;
    const prev = cluster.style.transition;
    cluster.style.transition = 'none';
    if (want) {
      floatPrev = cluster.getAttribute('style') || '';
      floatMoved = false;
      cluster.style.left = 'auto';
      cluster.style.right = '10px';
      cluster.style.top = 'calc(env(safe-area-inset-top, 0px) + 8px)';
      cluster.style.bottom = 'auto';
      cluster.style.zIndex = '70';
    } else if (floatMoved) {
      cluster.style.zIndex = '';
    } else if (floatPrev) {
      cluster.setAttribute('style', floatPrev);
    } else {
      cluster.removeAttribute('style');
    }
    if (!want) floatPrev = '';
    requestAnimationFrame(() => { cluster.style.transition = prev; });
  }
  window.__syncNarrowFloat = syncNarrowFloat;
  function syncBodyModes() { syncNarrowFloat(); syncPlayingDock(); }
  if (document.body) {
    new MutationObserver(syncBodyModes)
      .observe(document.body, { attributes: true, attributeFilter: ['class'] });
    syncPlayingDock();
  }

  function placeCluster(x, y) {
    const r = cluster.getBoundingClientRect();
    const w = r.width || 200, h = r.height || 160;
    const px = Math.max(8, Math.min(x, innerWidth - w - 8));
    // 把手伸出控制台顶部 18px，别让它被拖到屏幕外
    const py = Math.max(24, Math.min(y, innerHeight - h - 8));
    cluster.style.left = px + 'px';
    cluster.style.top = py + 'px';
    cluster.style.right = 'auto';
    cluster.style.bottom = 'auto';
    cluster.classList.add('dragged');
    placeGear();
    return { x: px, y: py };
  }
  function resetCluster() {
    try { JP_LS.removeItem(CPOS); } catch (e) { }
    autoDocked = false;
    dockedPanel = null;
    cluster.style.left = cluster.style.top = cluster.style.right = cluster.style.bottom = '';
    cluster.classList.remove('dragged');
    placeGear();
    /* 浮在右上角时复位：交回默认位置，再按当前状态重新浮 */
    if (narrowFloated) { narrowFloated = false; syncNarrowFloat(); }
  }
  /* 小齿轮跟着控制台走：控制台拖到哪，齿轮就贴在它旁边；复位时交还给 CSS 默认位置 */
  function placeGear() {
    const g = document.querySelector('.tool-gear');
    if (!g || !cluster) return;
    if (!cluster.classList.contains('dragged') && !autoDocked) {
      g.style.left = g.style.top = g.style.right = g.style.bottom = '';
      return;
    }
    const r = cluster.getBoundingClientRect();
    const gw = g.offsetWidth || 40, gh = g.offsetHeight || 40;
    // 默认贴右上；控制台拖到顶部时改贴左侧；左也没位置就放下面，避免压住按钮
    let gl, gt;
    if (r.top >= gh + 20) { gl = r.right - gw - 10; gt = r.top - gh - 12; }
    else if (r.left >= gw + 18) { gl = r.left - gw - 10; gt = r.top; }
    else { gl = r.right - gw - 10; gt = r.bottom + 12; }
    g.style.left = Math.max(8, Math.min(gl, innerWidth - gw - 8)) + 'px';
    g.style.top = Math.max(8, Math.min(gt, innerHeight - gh - 8)) + 'px';
    g.style.right = 'auto';
    g.style.bottom = 'auto';
  }
  if (cluster) {
    try {
      const p = JSON.parse(JP_LS.getItem(CPOS) || 'null');
      if (p && typeof p.x === 'number') placeCluster(p.x, p.y);
    } catch (e) { }
    /* 选区还在时点控制台（尤其「精读」）不要让浏览器把选区收掉 */
    cluster.addEventListener('mousedown', ev => {
      if (!(ev.target.closest && ev.target.closest('button'))) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) ev.preventDefault();
    });
    cluster.addEventListener('pointerdown', ev => {
      if (playingBanner()) return;
      const coarse = clusterNarrow();
      // 触屏只能从顶部把手拖：从按钮区按下照常点击，也不会被当成翻页手势
      if (coarse && !(ev.target.closest && ev.target.closest('.rc-grip'))) return;
      if (!coarse && ev.button !== 0) return;
      if (ev.target.closest && ev.target.closest('select')) return;
      if (coarse) ev.preventDefault();
      const r = cluster.getBoundingClientRect();
      const sx = ev.clientX, sy = ev.clientY;
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      clusterMoved = false;
      const move = e => {
        if (!clusterMoved && Math.abs(e.clientX - sx) < 6 && Math.abs(e.clientY - sy) < 6) return;
        clusterMoved = true;
        autoDocked = false;
        if (narrowFloated) floatMoved = true;
        placeCluster(e.clientX - dx, e.clientY - dy);
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (clusterMoved) {
          const r2 = cluster.getBoundingClientRect();
          try { JP_LS.setItem(CPOS, JSON.stringify({ x: r2.left, y: r2.top })); } catch (e) { }
        }
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    /* 拖完浏览器还会补一次 click：吞掉它，别让按钮被误触 */
    cluster.addEventListener('click', ev => {
      if (!clusterMoved) return;
      clusterMoved = false;
      ev.stopPropagation();
      ev.preventDefault();
    }, true);
    cluster.addEventListener('dblclick', ev => {
      if (ev.target.closest('button, select') || playingBanner()) return;
      resetCluster();
    });
    addEventListener('resize', () => {
      syncPlayingDock();
      /* 从桌面缩到窄屏：先解除停靠，交给右上角浮层 */
      if (clusterNarrow() && autoDocked) undockCluster();
      syncNarrowFloat();
      if (playingBanner()) return;
      if (autoDocked) { dockCluster(dockedPanel); return; }
      if (narrowFloated) { syncNarrowFloat(); return; }
      if (!cluster.classList.contains('dragged')) return;
      const r = cluster.getBoundingClientRect();
      placeCluster(r.left, r.top);
    });
  }

  gear.addEventListener('click', ev => {
    ev.stopPropagation();
    /* 三图层互斥：设置打开前关掉理解与精读，避免面板叠在一起 */
    if (typeof EXPLAIN !== 'undefined' && EXPLAIN.close) EXPLAIN.close();
    if (typeof window.__wbClose === 'function') window.__wbClose();
    restorePos();
    document.body.classList.add('tools-open');
    if (panel) panel.classList.add('open');
    /* 桌面：控制台停到抽屉左侧，不跟抽屉拖动走 */
    if (typeof window.__dockCluster === 'function') window.__dockCluster(sheet);
  });
  const x = sheet.querySelector('.tool-sheet-x');
  if (x) x.addEventListener('click', closeSheet);
  const connBtn = document.getElementById('aiConnBtn');
  if (connBtn) {
    const connMode = document.getElementById('aiConnMode');
    function syncConnMode() {
      if (!connMode) return;
      let mode = 'server';
      try { mode = JP_LS.getItem('jp-ai-mode') || 'server'; } catch (e) { }
      connMode.textContent = mode === 'byok' ? '我自己接模型' : '本站服务';
    }
    syncConnMode();
    addEventListener('pageshow', syncConnMode);
    addEventListener('storage', syncConnMode);
  }
  document.addEventListener('click', ev => {
    if (!document.body.classList.contains('tools-open')) return;
    if (ev.target.closest && (ev.target.closest('.toolbar') || ev.target.closest('.tool-gear'))) return;
    // 延后关闭：让「点句子设起点 / 终点」先执行
    setTimeout(closeSheet, 0);
  });
})();
/* ---------- 阅读进度线 ---------- */
(function () {
  const bar = document.getElementById('readProgress');
  if (!bar) return;
  let queued = false;
  function update() {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(update); } }
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  update();
})();
(function () {
  const btn = document.getElementById('themeBtn');
  if (btn) btn.setAttribute('aria-pressed', String(document.body.classList.contains('dark')));
})();
(function () {
  if (!window.JP_FULL) {
    try { if (JP_LS.getItem('jp-ruby') === null) document.documentElement.classList.add('no-ruby'); } catch (e) {}
  }
  const sel = document.getElementById('rubyMode');
  if (sel) sel.addEventListener('change', () => setRuby(sel.value));
  syncRubyUI();
  markRubyChapter();
  if (window.UI) UI.onChange(syncRubyUI);
  // 中文拼音 / 日文上传书假名：按当前开关状态装载（没有运行时注音的页面直接跳过）
  const rt = window.RUBY_RUNTIME || window.PINYIN;
  if (rt) {
    try { rt.setEnabled(!document.documentElement.classList.contains('no-ruby')); } catch (e) {}
  }
})();
markFontBtns();
/* W80：选中条「打」——把选中的句子带到打字页（按 display 文本匹配） */
(function () {
  var btn = document.getElementById('rcType');
  if (!btn) return;
  btn.addEventListener('click', function () {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    var frag = sel.getRangeAt(0).cloneContents();
    var rts = frag.querySelectorAll('rt, rp');
    for (var i = 0; i < rts.length; i++) rts[i].parentNode.removeChild(rts[i]);
    var text = (frag.textContent || '').replace(/\s+/g, '');
    if (!text) return;
    var lang = document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja';
    location.href = '/typing.html?lang=' + lang + '&text=' + encodeURIComponent(text);
  });
})();

/* ---------- 播放器内核（W28）----------
   与内容无关的播放引擎：状态、索引、策略、范围、事件。
   W29 全屏播放器（kind:'book'）与 W30 精听工作台（kind:'segment'）共用。
   Phase 1：执行者仍是 TTS_SCRIPT（队列推进 / 语音后端），这里持有状态并对外提供
   transport；TTS 用 bind(adapter) 接上动作，用 _status / _touch 回写结果。
*/
const JPPlayer = (() => {
  const handlers = Object.create(null);
  let adapter = {};
  const st = {
    kind: 'book',
    source: '',
    sentences: [],
    idx: 0,
    status: 'idle',                 // idle | playing | paused | gap
    range: { start: null, end: null },
    policy: { repeat: 1, mode: 'sentence', gapMs: 0, rate: 1 }
  };

  function on(name, fn) {
    if (typeof fn !== 'function') return function () { };
    (handlers[name] || (handlers[name] = [])).push(fn);
    return function () { off(name, fn); };
  }
  function off(name, fn) {
    const list = handlers[name];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  function emit(name, detail) {
    const list = handlers[name];
    if (!list || !list.length) return;
    list.slice().forEach(function (fn) {
      try { fn(detail || {}, snapshot()); } catch (e) { }
    });
  }
  function policyCopy() {
    return {
      repeat: st.policy.repeat, mode: st.policy.mode,
      gapMs: st.policy.gapMs, rate: st.policy.rate
    };
  }
  function snapshot() {
    const cur = st.sentences[st.idx];
    return {
      kind: st.kind,
      source: st.source,
      count: st.sentences.length,
      idx: st.idx,
      status: st.status,
      range: { start: st.range.start, end: st.range.end },
      policy: policyCopy(),
      current: cur && typeof cur.text === 'string' ? cur.text : null
    };
  }
  function call(name, arg) {
    const fn = adapter[name];
    if (typeof fn === 'function') fn(arg);
  }

  /* 内容描述：kind 只影响 UI 与持久化，不进入播放逻辑 */
  function load(opts) {
    opts = opts || {};
    st.kind = opts.kind === 'segment' ? 'segment' : 'book';
    st.source = opts.source == null ? '' : String(opts.source);
    if (Array.isArray(opts.sentences)) st.sentences = opts.sentences.slice();
    if (opts.policy) setPolicy(opts.policy);
    const n = st.sentences.length;
    const at = opts.at == null ? st.idx : opts.at | 0;
    st.idx = n ? Math.max(0, Math.min(n - 1, at)) : 0;
    if (opts.start != null) st.range.start = opts.start | 0;
    if (opts.end != null) st.range.end = opts.end | 0;
    emit('load', { kind: st.kind, source: st.source });
  }
  function setPolicy(patch) {
    if (!patch) return;
    const next = policyCopy();
    if (patch.repeat != null) {
      next.repeat = patch.repeat === Infinity ? Infinity : (Number(patch.repeat) || 1);
    }
    if (patch.mode) next.mode = (patch.mode === 'passage' || patch.mode === 'recall') ? patch.mode : 'sentence';
    if (patch.gapMs != null) next.gapMs = Math.max(0, Number(patch.gapMs) || 0);
    if (patch.rate != null) next.rate = Math.max(0.5, Number(patch.rate) || 1);
    const changed = next.repeat !== st.policy.repeat || next.mode !== st.policy.mode
      || next.gapMs !== st.policy.gapMs || next.rate !== st.policy.rate;
    if (!changed) return;
    st.policy = next;
    emit('policy', policyCopy());
  }
  function setRange(start, end) {
    st.range.start = start == null ? null : start | 0;
    st.range.end = end == null ? null : end | 0;
    emit('range', { start: st.range.start, end: st.range.end });
  }

  /* transport：由适配器落实（Phase 1 是 TTS，Phase 2 搬进内核） */
  function play() { call('play'); }
  function pause() { call('pause'); }
  function stop() { call('stop'); }
  function prev() { call('prev'); }
  function next() { call('next'); }
  function seek(i) { call('seek', i | 0); }

  /* 内部同步：Phase 1 由 TTS 回写；Phase 2 内核自己推进后删除 */
  function bind(a) { adapter = a || {}; }
  function _status(s) {
    if (s === st.status) return;
    st.status = s;
    emit('statechange', { status: s });
  }
  function _touch(sentences, idx, range, policy) {
    if (Array.isArray(sentences)) st.sentences = sentences;
    if (idx != null && idx !== st.idx) {
      st.idx = idx;
      emit('sentence', { idx: idx, text: st.sentences[idx] ? st.sentences[idx].text : null });
    }
    if (range) {
      const s = range.start == null ? null : range.start | 0;
      const e = range.end == null ? null : range.end | 0;
      if (s !== st.range.start || e !== st.range.end) {
        st.range.start = s; st.range.end = e;
        emit('range', { start: s, end: e });
      }
    }
    if (policy) setPolicy(policy);
  }

  return {
    on, off, load, setPolicy, setRange,
    play, pause, stop, prev, next, seek, snapshot,
    bind, _status, _touch,
    status() { return st.status; }
  };
})();
window.JPPlayer = JPPlayer;
if (/[?&]debug=1(?=&|$)/.test(location.search)) {
  window.__player = {
    snap: function () { return JPPlayer.snapshot(); },
    load: JPPlayer.load,
    setPolicy: JPPlayer.setPolicy,
    play: JPPlayer.play,
    pause: JPPlayer.pause,
    stop: JPPlayer.stop,
    prev: JPPlayer.prev,
    next: JPPlayer.next,
    seek: JPPlayer.seek
  };
}

/* ---------- 朗读（Web Speech API，建议用 Edge 打开以获得日语自然音色） ---------- */
const TTS = (() => {
  if (!('speechSynthesis' in window)) {
    return {
      playPause() { }, stop() { }, prev() { }, next() { },
      replay() { }, clearRange() { }, setPick() { }, togglePanel() { }
    };
  }
  const synth = speechSynthesis;
  // W28：播放状态由内核（PLAYER_SCRIPT）持有；内核不在时退回本地状态，行为不变
  const P = window.JPPlayer || (function () {
    let s = 'idle';
    const noop = function () { };
    return {
      status() { return s; }, _status(v) { s = v; }, _touch: noop, bind: noop,
      load: noop, setPolicy: noop, setRange: noop, play: noop, pause: noop,
      stop: noop, prev: noop, next: noop, seek: noop, on: function () { return noop; }
    };
  })();
  function getState() { return P.status(); }
  function setState(s) { P._status(s); }
  // W28 Phase 1：把队列 / 索引 / 范围 / 策略回写给内核，让它能对外提供快照与事件。
  function policyState() {
    return { repeat: repeatCount(), mode: repeatMode(), gapMs: gapMs(), rate: parseFloat(rateEl.value) || 1 };
  }
  function mirror() {
    if (!P._touch) return;
    P._touch(queue, idx, { start: startIdx, end: endIdx }, policyState());
  }
  // 朗读语言只取书籍语言（data-reader-lang），绝不读 uiLang / <html lang>
  const TTS_LANG = document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja';
  const TTS_SFX = TTS_LANG === 'zh' ? '-zh' : '-ja';
  const VOICE_KEY = 'jp-tts-voice' + (TTS_LANG === 'zh' ? '-zh' : '');
  const SRC_KEY = 'jp-tts-source' + TTS_SFX;
  const AI_VOICE_KEY = 'jp-tts-voice-ai' + TTS_SFX;
  // 旧版全书共用 jp-tts-source / jp-tts-voice-ai，
  // 第一次打开按当前书籍语言迁到新键，再删掉旧键。
  (function migrateTtsPrefs() {
    try {
      const oldSrc = localStorage.getItem('jp-tts-source');
      if (oldSrc != null) {
        if (localStorage.getItem(SRC_KEY) == null) localStorage.setItem(SRC_KEY, oldSrc);
        localStorage.removeItem('jp-tts-source');
      }
      const oldAi = localStorage.getItem('jp-tts-voice-ai');
      if (oldAi != null) {
        if (localStorage.getItem(AI_VOICE_KEY) == null) localStorage.setItem(AI_VOICE_KEY, oldAi);
        localStorage.removeItem('jp-tts-voice-ai');
      }
    } catch (e) { }
  })();
  // 线上 AI 音色：短 id 由 Worker 映射；列表由 /tts/voices 下发（W26）。
  // 这里只是拿不到接口时的兜底，字段与接口一致：labelZh / labelJa / sample / supported
  const AI_VOICES = {
    ja: [
      { id: 'huan', labelZh: '龙安欢 · 女声', labelJa: '龍安歓・女性' },
      { id: 'lingxin', labelZh: '龙安灵心 · 女声', labelJa: '龍安霊心・女性' },
      { id: 'fengyue', labelZh: '龙安风悦 · 女声', labelJa: '龍安風悦・女性' },
      { id: 'nanchuan', labelZh: '许南川 · 男声', labelJa: '許南川・男性' },
      { id: 'nagi', labelZh: '凪 · 男声', labelJa: '凪・男性' }
    ],
    zh: [
      { id: 'huan', labelZh: '龙安欢 · 女声', labelJa: '龍安歓・女性' },
      { id: 'lingxin', labelZh: '龙安灵心 · 女声', labelJa: '龍安霊心・女性' },
      { id: 'fengyue', labelZh: '龙安风悦 · 女声', labelJa: '龍安風悦・女性' },
      { id: 'nanchuan', labelZh: '许南川 · 男声', labelJa: '許南川・男性' }
    ]
  };
  // 接口返回后按语言分组；没拿到之前 aiList() 用上面的兜底
  let aiVoices = null;
  let aiVoicesTried = false;
  function aiList() {
    if (aiVoices && aiVoices[TTS_LANG]) return aiVoices[TTS_LANG];
    return (AI_VOICES[TTS_LANG] || []).map(v => ({
      id: v.id,
      labelZh: v.labelZh,
      labelJa: v.labelJa,
      sample: 'tts-samples/' + TTS_LANG + '-' + v.id + '.mp3',
      supported: true
    }));
  }
  function aiName(v) { return UI.t(v.labelZh, v.labelJa); }
  function loadAiVoices() {
    if (aiVoicesTried || !window.JP_API) return;
    aiVoicesTried = true;
    const CACHE_KEY = 'jp-voices:' + TTS_LANG;
    function apply(d) {
      if (!d || !Array.isArray(d.voices) || !d.voices.length) return;
      const byLang = {};
      for (const v of d.voices) {
        const langs = v.langs || [v.lang || TTS_LANG];
        for (const l of langs) {
          (byLang[l] = byLang[l] || []).push({
            id: v.id,
            labelZh: v.labelZh || v.id,
            labelJa: v.labelJa || v.labelZh || v.id,
            sample: (v.samples && v.samples[l]) || ('tts-samples/' + l + '-' + v.id + '.mp3'),
            supported: v.supported !== false
          });
        }
      }
      if (byLang[TTS_LANG] && byLang[TTS_LANG].length) {
        aiVoices = byLang;
        loadVoices();
      }
    }
    /* 十分钟内复用上次的音色清单，别每次进页面都等一个请求 */
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && o.at && Date.now() - o.at < 600000 && Array.isArray(o.voices)) {
          apply({ ok: true, voices: o.voices });
          return;
        }
      }
    } catch (e) {}
    fetch(String(window.JP_API).replace(/\/+$/, '') + '/tts/voices?lang=' + TTS_LANG)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) return;
        apply(d);
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), voices: d.voices })); } catch (e) {}
      })
      .catch(function () { });
  }
  const AI_PREFIX = 'ai:';
  const auditionAudio = new Audio();
  let browserVoiceURI = '';
  // AI 音色运行态：失败一次就整场回落到浏览器语音，不打断阅读
  let aiFailed = false;
  let aiAudio = null;
  let aiAudioUrl = '';
  let aiRemain = null;
  const aiCache = new Map();
  try {
    const ent = JSON.parse(JP_LS.getItem('jp-ent') || 'null');
    if (ent && typeof ent.ttsMinutes === 'number') aiRemain = ent.ttsMinutes;
  } catch (e) { }
  const rcPlay = document.getElementById('rcPlay');
  const voiceSel = document.getElementById('ttsVoice');
  const auditionBtn = document.getElementById('ttsAudition');
  const voiceNote = document.getElementById('ttsVoiceNote');
  const rateEl = document.getElementById('ttsRate');
  const repeatSel = document.getElementById('ttsRepeat');
  const modeSel = document.getElementById('ttsMode');
  const startInfo = document.getElementById('ttsStartInfo');
  const endInfo = document.getElementById('ttsEndInfo');
  const panel = document.getElementById('ttsPanel');
  const repeatBadge = document.getElementById('ttsRepeatBadge');
  const gapSel = document.getElementById('ttsGap');
  const breakSel = document.getElementById('ttsBreak');
  const TRACK_KEY = 'jp-track:' + BOOK_ID;
  const Q_OPEN = '「『（(“';
  const Q_CLOSE = '」』）)”';
  const STOP = '。！？!?';
  const MAX_QUOTE_UNIT = 80;   // 引号内句子短于此长度时整段视为一句
  const CHUNK_SECONDS = 10;    // 单个语音片段的目标时长
  const CHAR_PER_SEC = 6;      // 1 倍速下日文大致语速（字/秒）

  let queue = [];
  let idx = 0;
  let hlIdx = -1;      // 已高亮的句子下标，-1 表示无
  // 播放状态由 P（播放器内核）持有：'idle' | 'playing' | 'paused' | 'gap'
  let gen = 0;         // 每次重新发声自增，用于丢弃 cancel 后迟到的回调
  let repDone = 0;     // 当前句已读完的遍数
  let loopDone = 0;    // 整段循环已完成的遍数
  let curChunks = [];  // 当前句切出的语音片段
  let curChunk = 0;    // 当前片段下标
  let pickMode = null; // 'start' | 'end'：等待用户点句子设置范围
  let liveUtt = null;  // 持有当前 utterance 引用，Android Chrome 里被回收会静音
  let startIdx = null; // 朗读起点（含）
  let endIdx = null;   // 朗读终点（含），null 表示读到书末
  let lineStart = 0;   // 本句开始发声的时间戳，跟读留白按实际朗读时长算
  let gapTimer = null; // 句间停顿定时器
  let gapEndAt = 0;    // 停顿结束时间戳
  let gapRemain = 0;   // 暂停时剩余停顿毫秒
  let gapCb = null;    // 停顿结束后要执行的步骤
  let gapTick = null;  // 停顿倒计时刷新
  let trackLoaded = false; // 已读过持久化的选段，之后才允许写回
  let pickConsumed = 0;    // 刚因设范围消费掉的点击，避免随后又被当成「从这句开始读」
  let wraps = [];
  let rubyHls = [];
  let loadingMore = false;     // 大书分批加载时，等待下一批进入队列
  let pendingResumeTarget = null; // 加载期间被暂停，继续时从这里接着读
  let rangeEndTarget = null;   // 段末提示里「清除并继续」要跳到的句子
  let rangeToastTimer = null;

  /* 选段范围 chip：始终在正文外面，受限态也显示，点一下清除 */
  const rangeChip = document.createElement('button');
  rangeChip.type = 'button';
  rangeChip.className = 'range-chip';
  rangeChip.hidden = true;
  rangeChip.innerHTML = '<span class="range-chip-label"></span><span class="range-chip-x" aria-hidden="true">×</span>';
  document.body.appendChild(rangeChip);
  const rangeChipLabel = rangeChip.querySelector('.range-chip-label');

  /* 选中文字后的操作条：点了才设朗读范围，普通拖选不改范围 */
  const rangeAction = document.createElement('div');
  rangeAction.className = 'range-action';
  const rangeActionBtn = document.createElement('button');
  rangeActionBtn.type = 'button';
  rangeAction.appendChild(rangeActionBtn);
  document.body.appendChild(rangeAction);

  /* 段末 / 清除提示：独立于工具栏，受限态也可见 */
  const rangeToast = document.createElement('div');
  rangeToast.className = 'range-toast';
  rangeToast.hidden = true;
  const rangeToastLabel = document.createElement('span');
  const rangeToastGo = document.createElement('button');
  rangeToastGo.type = 'button';
  rangeToastGo.className = 'range-toast-go';
  const rangeToastX = document.createElement('button');
  rangeToastX.type = 'button';
  rangeToastX.className = 'range-toast-x';
  rangeToastX.textContent = '×';
  rangeToast.appendChild(rangeToastLabel);
  rangeToast.appendChild(rangeToastGo);
  rangeToast.appendChild(rangeToastX);
  document.body.appendChild(rangeToast);
  rangeActionBtn.textContent = UI.t('设为朗读范围', '朗読範囲にする');
  rangeToastX.setAttribute('aria-label', UI.t('关闭', '閉じる'));

  function inRt(node) {
    for (let p = node.parentNode; p; p = p.parentNode) {
      if (p.nodeName === 'RT' || p.nodeName === 'RP') return true;
    }
    return false;
  }
  /* 译文等辅助层带 data-no-tts，永远不进入句子队列、选区与朗读。
     这里是唯一的取文本入口，W5 的对照译文靠它挡住。 */
  function inNoTts(node) {
    for (let p = node.parentNode; p; p = p.parentNode) {
      if (p.nodeType === 1 && p.hasAttribute && p.hasAttribute('data-no-tts')) return true;
    }
    return false;
  }
  function textNodesOf(el) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (inRt(n) || inNoTts(n)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
    return out;
  }

  function sentenceRanges(text) {
    const out = [];
    const stack = [];
    let last = 0;
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (Q_OPEN.includes(c)) { stack.push(i); i++; continue; }
      if (Q_CLOSE.includes(c)) {
        if (stack.length) stack.pop();
        if (!stack.length) {
          let j = i + 1;
          while (j < n && Q_CLOSE.includes(text[j])) j++;
          if (j >= n || Q_OPEN.includes(text[j])) { out.push([last, j]); last = j; i = j; continue; }
        }
        i++; continue;
      }
      if (STOP.includes(c)) {
        if (stack.length && i - stack[stack.length - 1] < MAX_QUOTE_UNIT) { i++; continue; }
        let j = i + 1;
        while (j < n && STOP.includes(text[j])) j++;
        if (!stack.length) while (j < n && Q_CLOSE.includes(text[j])) j++;
        out.push([last, j]); last = j; i = j; continue;
      }
      i++;
    }
    if (last < n) out.push([last, n]);
    return out;
  }

  function buildQueue() {
    /* 整本切句很贵（几千句）；内容分批追加时由 refreshQueue() 清空后重建 */
    if (queue.length) return;
    queue = [];
    let g = 0;
    bookBlocks().forEach(el => {
      const text = textNodesOf(el).map(n => n.nodeValue).join('');
      for (const [s, e] of sentenceRanges(text)) {
        const raw = text.slice(s, e);
        const t = raw.trim();
        if (!t) continue;
        const lead = raw.length - raw.trimStart().length;
        const start = s + lead;
        queue.push({
          el, start, end: start + t.length, text: t,
          gStart: g + start, gEnd: g + start + t.length
        });
      }
      g += text.length;
    });
    mirror();
  }

  // 第一次按播放时，从当前屏幕位置开始读，而不是回到书首
  function indexAtViewport() {
    if (!queue.length) buildQueue();
    if (!queue.length) return 0;
    const ps = bookBlocks();
    let block = null;
    for (const el of ps) {
      if (el.getBoundingClientRect().bottom > 0) { block = el; break; }
    }
    if (!block) return 0;
    for (let i = 0; i < queue.length; i++) if (queue[i].el === block) return i;
    return 0;
  }

  function clearHL() {
    for (const s of wraps) {
      const parent = s.parentNode;
      if (!parent) continue;
      while (s.firstChild) parent.insertBefore(s.firstChild, s);
      parent.removeChild(s);
      parent.normalize();
    }
    for (const r of rubyHls) r.classList.remove('tts-hl');
    wraps = [];
    rubyHls = [];
  }

  function highlight(item) {
    clearHL();
    const nodes = textNodesOf(item.el);
    let pos = 0;
    for (const node of nodes) {
      const len = node.nodeValue.length;
      const nodeStart = pos;
      pos += len;
      const s = Math.max(item.start, nodeStart) - nodeStart;
      const e = Math.min(item.end, pos) - nodeStart;
      if (s >= e) continue;
      if (node.parentNode.nodeName === 'RUBY') {
        node.parentNode.classList.add('tts-hl');
        rubyHls.push(node.parentNode);
        continue;
      }
      let target = node;
      if (e < len) target.splitText(e);
      if (s > 0) target = target.splitText(s);
      const span = document.createElement('span');
      span.className = 'tts-hl';
      target.parentNode.insertBefore(span, target);
      span.appendChild(target);
      wraps.push(span);
    }
    const first = wraps[0] || rubyHls[0];
    if (first) {
      const r = first.getBoundingClientRect();
      if (r.top < 80 || r.bottom > innerHeight - 100) {
        first.scrollIntoView({ block: 'center', behavior: (typeof JP_BEHAVIOR === 'undefined' ? 'smooth' : JP_BEHAVIOR) });
      }
    }
    mirror();
  }

  function currentVoice() {
    const val = voiceSel.value || '';
    const uri = val.indexOf(AI_PREFIX) === 0 ? browserVoiceURI : val;
    return synth.getVoices().find(v => v.voiceURI === uri) || null;
  }

  function repeatCount() {
    const n = parseInt(repeatSel.value, 10);
    if (n === -1) return Infinity;
    return n > 0 ? n : 1;
  }

  function repeatMode() {
    const v = modeSel.value;
    return v === 'passage' || v === 'recall' ? v : 'sentence';
  }

  function gapMs() {
    const n = parseInt(gapSel.value, 10);
    return (n > 0 ? n : 0) * 1000;
  }

  // 跟读留白：留出与刚刚这一句实际朗读差不多的时间，至少 1.5 秒
  function recallMs() {
    const d = Date.now() - lineStart;
    return Math.max(1500, Math.min(15000, d));
  }

  function cancelGap() {
    if (gapTimer) clearTimeout(gapTimer);
    gapTimer = null;
    gapCb = null;
    gapRemain = 0;
    if (gapTick) { clearInterval(gapTick); gapTick = null; }
  }

  function startGap(ms, cb) {
    cancelGap();
    if (!(ms > 0)) { cb(); return; }
    setState('gap');
    gapCb = cb;
    gapRemain = ms;
    gapEndAt = Date.now() + ms;
    const g = gen;
    gapTimer = setTimeout(() => {
      gapTimer = null;
      if (getState() !== 'gap' || g !== gen) return;
      setState('playing');
      const f = gapCb;
      gapCb = null;
      gapRemain = 0;
      updateBtn();
        if (f) f();
    }, ms);
    if (!gapTick) {
      gapTick = setInterval(() => {
        if (getState() !== 'gap') { clearInterval(gapTick); gapTick = null; return; }
          }, 250);
    }
    updateBtn();
  }

  function finish() {
    cancelGap();
    pendingResumeTarget = null;
    setState('idle');
    gen++;
    idx = startIdx == null ? 0 : startIdx;
    repDone = 0;
    loopDone = 0;
    hlIdx = -1;
    clearHL();
    updateBtn();
    updateRepeatBadge();
    mirror();
  }

  function chunkLen() {
    const rate = parseFloat(rateEl.value) || 1;
    return Math.max(24, Math.min(120, Math.round(CHUNK_SECONDS * CHAR_PER_SEC * rate)));
  }

  function chunkText(text, maxLen) {
    const out = [];
    const breaks = '、，,；;：:';
    let s = 0;
    while (s < text.length) {
      let e = Math.min(text.length, s + maxLen);
      if (e < text.length) {
        const seg = text.slice(s, e);
        let cut = -1;
        for (let k = seg.length - 1; k > maxLen * 0.4; k--) {
          if (breaks.includes(seg[k])) { cut = k; break; }
        }
        if (cut > 0) e = s + cut + 1;
      }
      out.push(text.slice(s, e));
      s = e;
    }
    return out;
  }

  function speak(i) {
    // 读到选段终点：不静默结束，给出「清除范围并继续」的出口
    if (endIdx != null && i > endIdx) { showRangeEnd(i); return; }
    if (i >= queue.length) {
      if (tryLoadMore(i)) return;
      finish();
      return;
    }
    idx = i;
    if (hlIdx !== i) { highlight(queue[i]); hlIdx = i; }
    curChunks = chunkText(queue[i].text, chunkLen());
    curChunk = 0;
    lineStart = Date.now();
    updateRepeatBadge();
    speakChunk();
    if (aiActive()) {
      /* 预取后两句：句间不用等合成；命中缓存不扣余额 */
      for (let step = 1; step <= 2; step++) {
        const nextIdx = i + step;
        if (nextIdx >= queue.length) break;
        if (endIdx != null && nextIdx > endIdx) break;
        chunkText(queue[nextIdx].text, chunkLen()).forEach(function (t) { aiFetch(t); });
      }
    }
  }

  function aiActive() {    if (aiFailed || !window.JP_API || !hasToken()) return false;
    if ((voiceSel.value || '').indexOf(AI_PREFIX) !== 0) return false;
    if (aiRemain != null && aiRemain <= 0) return false;
    return true;
  }

  function aiFetch(text) {
    const voice = (voiceSel.value || '').slice(AI_PREFIX.length);
    const breakOn = breakSel.value !== 'off';
    const key = TTS_LANG + '|' + voice + '|' + (breakOn ? 'b1' : 'b0') + '|' + text;
    if (aiCache.has(key)) return aiCache.get(key);
    const base = String(window.JP_API || '').replace(/\/+$/, '');
    const token = JP_LS.getItem('jp-token') || '';
    const p = fetch(base + '/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ text: text, voice: voice, lang: TTS_LANG, break: breakOn })
    }).then(function (r) {
      if (r.status === 402) {
        const err = new Error('quota');
        err.quota = true;
        throw err;
      }
      if (!r.ok) throw new Error('tts ' + r.status);
      const left = r.headers.get('X-TTS-Remaining-Minutes');
      if (left != null) { aiRemain = left; syncVoiceNote(); }
      return r.blob();
    });
    aiCache.set(key, p);
    if (aiCache.size > 24) aiCache.delete(aiCache.keys().next().value);
    p.catch(function () { aiCache.delete(key); });
    return p;
  }

  function cleanupAiAudio() {
    document.body.classList.remove('tts-preparing');
    if (aiAudio) { try { aiAudio.pause(); } catch (e) { } aiAudio = null; }
    if (aiAudioUrl) { try { URL.revokeObjectURL(aiAudioUrl); } catch (e) { } aiAudioUrl = ''; }
  }

  function browserSpeak(text, g, onend, onerror) {
    const u = new SpeechSynthesisUtterance(text);
    const v = currentVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = TTS_LANG === 'zh' ? 'zh-CN' : 'ja-JP'; }
    u.rate = parseFloat(rateEl.value) || 1;
    liveUtt = u;
    u.onend = () => { if (g === gen) onend(); };
    u.onerror = ev => { if (g === gen) onerror(ev); };
    synth.speak(u);
  }

  function aiSpeak(text, g, onend, onerror) {
    document.body.classList.add('tts-preparing');
    aiFetch(text).then(function (blob) {
      if (g !== gen || (getState() !== 'playing' && getState() !== 'paused')) return;
      cleanupAiAudio();
      aiAudioUrl = URL.createObjectURL(blob);
      const a = new Audio(aiAudioUrl);
      a.playbackRate = parseFloat(rateEl.value) || 1;
      aiAudio = a;
      let stallTimer = 0;
      const aiDrop = function () {
        if (aiAudio !== a) return;
        clearTimeout(stallTimer);
        cleanupAiAudio();
        aiFailed = true;
        syncVoiceNote();
        voiceNote.textContent = UI.t('AI 音色中断，已切回浏览器语音。', 'AI音声が途切れたため、ブラウザ音声に戻します。');
        voiceNote.classList.add('warn');
        if (g === gen) browserSpeak(text, g, onend, onerror);
      };
      a.onended = function () { clearTimeout(stallTimer); cleanupAiAudio(); if (g === gen) onend(); };
      a.onerror = aiDrop;
      /* 下载到一半卡住时 audio 不会触发 error，只会停在 buffering；8 秒不动就回退。 */
      a.onstalled = a.onwaiting = function () {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(function () { if (g === gen && aiAudio === a) aiDrop(); }, 8000);
      };
      a.onplaying = function () { clearTimeout(stallTimer); };
      if (getState() !== 'playing') return;
      const pr = a.play();
      if (pr && pr.catch) pr.catch(function () {
        cleanupAiAudio(); aiFailed = true; syncVoiceNote();
        if (g === gen) browserSpeak(text, g, onend, onerror);
      });
    }).catch(function (err) {
      document.body.classList.remove('tts-preparing');
      if (g !== gen) return;
      if (err && err.quota) {
        aiFailed = true;
        aiRemain = 0;
        syncVoiceNote();
        voiceNote.textContent = UI.t('AI 音色用完了，已切回浏览器语音。', 'AI音色を使い切りました。ブラウザ音声に戻します。');
        voiceNote.classList.add('warn');
      } else if (err && /tts 401/.test(String(err.message))) {
        aiFailed = true;
        syncVoiceNote();
        voiceNote.textContent = UI.t('登录已过期，已切回浏览器语音。', 'ログインの期限が切れました。ブラウザ音声に戻します。');
      } else {
        aiFailed = true;
        syncVoiceNote();
      }
      browserSpeak(text, g, onend, onerror);
    });
  }

  function pauseSpeaking() {
    if (aiAudio) { try { aiAudio.pause(); } catch (e) { } }
    else synth.pause();
  }

  function resumeSpeaking() {
    if (aiAudio) {
      const p = aiAudio.play();
      if (p && p.catch) p.catch(function () { });
    } else synth.resume();
  }

  /* Chrome / Edge 会在长段朗读中途自己暂停或静默停住（speechSynthesis 的已知行为）。
     播放态下周期性 pause/resume 保活；用户主动暂停时状态是 paused，不会被打断。 */
  setInterval(function () {
    if (aiAudio || getState() !== 'playing') return;
    try {
      if (synth.paused) { synth.resume(); return; }
      if (synth.speaking) { synth.pause(); synth.resume(); }
    } catch (e) { }
  }, 9000);

  function stopSpeaking() {
    cleanupAiAudio();
    try { synth.cancel(); } catch (e) { }
  }

  function isSpeakingNow() {
    return aiAudio ? !aiAudio.paused : (synth.speaking || synth.pending);
  }

  function speakChunk() {
    if (curChunk === 0) { lineStart = Date.now(); }
    const text = curChunks[curChunk];
    const g = ++gen;
    const onend = () => {
      if (getState() !== 'playing' || g !== gen) return;
      if (curChunk + 1 < curChunks.length) { curChunk++; speakChunk(); return; }
      const next = () => {
        if (repeatMode() === 'passage') {
          const last = endIdx == null ? queue.length - 1 : endIdx;
          if (idx < last) { speak(idx + 1); return; }
          loopDone++;
          if (loopDone < repeatCount()) { speak(startIdx == null ? 0 : startIdx); return; }
          loopDone = 0;
          finish();
          return;
        }
        repDone++;
        if (repDone < repeatCount()) {
          curChunk = 0;
          updateRepeatBadge();
          speakChunk();
        } else { repDone = 0; speak(idx + 1); }
      };
      const wait = repeatMode() === 'recall' ? recallMs() : gapMs();
      if (wait > 0) startGap(wait, next); else next();
    };
    const onerror = ev => {
      if (g !== gen || getState() !== 'playing') return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') return;
      if (ev.error === 'synthesis-failed' || ev.error === 'language-unavailable'
        || ev.error === 'voice-unavailable' || ev.error === 'not-allowed') {
        stop();
        if (typeof BROWSER_TIP !== 'undefined') BROWSER_TIP.warnNoVoice(null, true);
        return;
      }
      repDone = 0;
      speak(idx + 1);
    };
    if (aiActive()) aiSpeak(text, g, onend, onerror);
    else browserSpeak(text, g, onend, onerror);
  }

  function updateBtn() {
    const playing = getState() === 'playing' || getState() === 'gap';
    document.body.classList.toggle('jp-playing', playing);
    if (rcPlay) {
      const label = playing ? UI.t('暂停朗读', '朗読を一時停止')
        : (getState() === 'paused' ? UI.t('继续朗读', '朗読を再開') : UI.t('开始朗读', '朗読を始める'));
      rcPlay.setAttribute('aria-label', label);
      rcPlay.setAttribute('title', label);
      rcPlay.setAttribute('aria-pressed', String(playing));
    }
  }

  function updateRepeatBadge() {
    if (!repeatBadge) return;
    if (getState() === 'idle' || !queue.length) {
      repeatBadge.classList.remove('on');
      return;
    }
    const n = repeatCount();
    const passage = repeatMode() === 'passage';
    const pos = (idx + 1) + '/' + queue.length;
    const parts = [UI.t('第 ' + pos + ' 句', '第' + pos + '文')];
    if (n > 1) {
      const k = (passage ? loopDone : repDone) + 1;
      const total = n === Infinity ? '∞' : String(n);
      parts.push(UI.t((passage ? '全段 ' : '本句 ') + k + '/' + total + ' 遍',
        (passage ? '段落 ' : 'この文 ') + k + '/' + total + '回'));
    }
    const rate = parseFloat(rateEl.value) || 1;
    parts.push(rate.toFixed(1) + '×');
    repeatBadge.textContent = parts.join(' · ');
    repeatBadge.classList.add('on');
  }

  function startFrom(i) {
    if (!queue.length) buildQueue();
    if (!queue.length) return;
    cancelGap();
    pendingResumeTarget = null;
    idx = Math.max(0, Math.min(i, queue.length - 1));
    if (endIdx != null && idx > endIdx) idx = startIdx == null ? 0 : startIdx;
    repDone = 0;
    loopDone = 0;
    const wasIdle = getState() === 'idle';
    setState('playing');
    // 空闲时没有待读内容，cancel 紧跟 speak 在 Android Chrome 里会吞掉第一句
    if (!wasIdle || isSpeakingNow()) stopSpeaking();
    gen++;
    const g = gen;
    setTimeout(() => { if (getState() === 'playing' && g === gen) speak(idx); }, 60);
    updateBtn();
  }

  /* 浏览器把语音列表异步交给页面；点播放时先等一小会儿，避免误报没有日语语音 */
  function waitJaVoice(timeout) {
    return new Promise(resolve => {
      if (typeof speechSynthesis === 'undefined') { resolve(false); return; }
      if (typeof BROWSER_TIP !== 'undefined' && BROWSER_TIP.hasJaVoice()) { resolve(true); return; }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        try { speechSynthesis.removeEventListener('voiceschanged', finish); } catch (e) {}
        resolve(typeof BROWSER_TIP === 'undefined' || BROWSER_TIP.hasJaVoice());
      };
      try { speechSynthesis.addEventListener('voiceschanged', finish); } catch (e) {}
      setTimeout(finish, timeout);
    });
  }
  function playPause() {
    if (getState() === 'playing') {
      pauseSpeaking();
      setState('paused');
    } else if (getState() === 'gap') {
      gapRemain = Math.max(0, gapEndAt - Date.now());
      if (gapTimer) clearTimeout(gapTimer);
      gapTimer = null;
      if (gapTick) { clearInterval(gapTick); gapTick = null; }
      setState('paused');
    } else if (getState() === 'paused') {
      if (pendingResumeTarget != null) {
        const t = pendingResumeTarget;
        pendingResumeTarget = null;
        startFrom(t);
        return;
      }
      if (gapRemain > 0 && gapCb) {
        const cb = gapCb;
        gapCb = null;
        startGap(gapRemain, cb);
        return;
      }
      setState('playing');
      resumeSpeaking();
    } else {
      if (hlIdx < 0 && startIdx == null) idx = indexAtViewport();
      /* 浏览器语音是异步装载的：先等一会儿 voiceschanged，别一上来就弹「没有日语语音」 */
      if (aiActive() || typeof BROWSER_TIP === 'undefined' || BROWSER_TIP.hasJaVoice()) {
        startFrom(idx);
      } else {
        waitJaVoice(800).then(ok => {
          if (ok) startFrom(idx);
          else if (typeof BROWSER_TIP !== 'undefined') BROWSER_TIP.warnNoVoice(() => startFrom(idx));
        });
      }
      return;
    }
    updateBtn();
    updateRepeatBadge();
  }

  function stop() {
    cancelGap();
    pendingResumeTarget = null;
    setState('idle');
    gen++;
    repDone = 0;
    loopDone = 0;
    stopSpeaking();
    clearHL();
    hlIdx = -1;
    updateBtn();
    updateRepeatBadge();
  }

  function jump(delta) {
    if (!queue.length) buildQueue();
    if (!queue.length) return;
    let i = idx + delta;
    if (i < 0) i = 0;
    if (startIdx != null && i < startIdx) {
      flash(UI.t('已在选段起点', '選択範囲の先頭です'));
      return;
    }
    if (endIdx != null && i > endIdx) {
      showRangeEnd(i);
      return;
    }
    if (i >= queue.length) i = queue.length - 1;
    repDone = 0;
    if (getState() === 'idle') { idx = i; highlight(queue[i]); hlIdx = i; }
    else startFrom(i);
  }

  function replay() { startFrom(idx); }

  function snippet(i) {
    const t = queue[i].text;
    const body = t.length > 14 ? t.slice(0, 14) + '…' : t;
    return body.startsWith('「') ? body : '「' + body + '」';
  }

  function markRange() {
    document.querySelectorAll('.tts-start-mark, .tts-end-mark').forEach(el => {
      el.classList.remove('tts-start-mark', 'tts-end-mark');
    });
    if (startIdx != null) queue[startIdx].el.classList.add('tts-start-mark');
    if (endIdx != null) queue[endIdx].el.classList.add('tts-end-mark');
  }

  function updateRangeInfo() {
    startInfo.textContent = startIdx == null ? UI.t('未设置', '未設定') : snippet(startIdx);
    endInfo.textContent = endIdx == null ? UI.t('书末', '巻末') : snippet(endIdx);
    if (queue.length) markRange();
    syncRangeChip();
    saveTrack();
    mirror();
    try { window.dispatchEvent(new Event('jp-range-changed')); } catch (e) { }
  }

  function saveTrack() {
    if (!trackLoaded) return;
    try {
      if (startIdx == null && endIdx == null) JP_LS.removeItem(TRACK_KEY);
      else JP_LS.setItem(TRACK_KEY, JSON.stringify({ s: startIdx, e: endIdx }));
    } catch (e) { }
  }

  function restoreTrack() {
    if (startIdx != null || endIdx != null) { trackLoaded = true; return; }
    let t = null;
    try { t = JSON.parse(JP_LS.getItem(TRACK_KEY) || 'null'); } catch (e) { t = null; }
    if (!t) { trackLoaded = true; return; }
    if (!queue.length) buildQueue();
    if (!queue.length) { trackLoaded = true; return; }
    const clamp = v => Math.max(0, Math.min(queue.length - 1, v));
    if (typeof t.s === 'number') startIdx = clamp(t.s);
    if (typeof t.e === 'number') endIdx = clamp(t.e);
    if (startIdx == null && endIdx == null) { trackLoaded = true; return; }
    if (endIdx != null && startIdx != null && endIdx < startIdx) endIdx = startIdx;
    idx = startIdx == null ? 0 : startIdx;
    trackLoaded = true;
    updateRangeInfo();
  }

  function clearRange() {
    if (getState() !== 'idle') stop();
    startIdx = null;
    endIdx = null;
    updateRangeInfo();
    // 清完范围通常是要重新选，面板保持打开
  }

  function syncRangeChip() {
    const has = startIdx != null || endIdx != null;
    rangeChip.hidden = !has;
    if (!has) return;
    if (!queue.length) buildQueue();
    const s = startIdx == null ? 0 : startIdx;
    const e = endIdx == null ? Math.max(s, queue.length - 1) : endIdx;
    const n = Math.max(1, e - s + 1);
    rangeChipLabel.textContent = UI.t('已选 ' + n + ' 句', '選択 ' + n + ' 文');
    rangeChip.title = UI.t('点击清除朗读范围', 'クリックで朗読範囲を消す');
  }

  function hideRangeAction() {
    rangeAction.classList.remove('on', 'below');
    rangeAction.style.left = '';
    rangeAction.style.top = '';
  }

  function showRangeAction() {
    // 日文书阅读页不再有选中浮条或「设为范围」浮层（2026-12-11），直接不浮
    if (window.__JP_SELBAR) { hideRangeAction(); return; }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { hideRangeAction(); return; }
    const r = sel.getRangeAt(0);
    if (!String(sel.toString() || '').trim()) { hideRangeAction(); return; }
    const anchor = r.commonAncestorContainer;
    const el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    if (isUiTarget(el)) { hideRangeAction(); return; }
    // 跨段选区常常很长：取视口内的一段来定位，别用整块外接矩形
    let rect = null;
    const rects = Array.from(r.getClientRects()).filter(x => x.width > 0 || x.height > 0);
    for (const x of rects) {
      if (x.bottom > 70 && x.top < innerHeight - 12) { rect = x; break; }
    }
    if (!rect) rect = r.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hideRangeAction(); return; }
    const below = rect.top < 80 && rect.bottom < innerHeight - 70;
    const left = Math.max(80, Math.min(innerWidth - 80, rect.left + rect.width / 2));
    const top = below
      ? Math.min(innerHeight - 62, rect.bottom + 8)
      : Math.max(64, rect.top - 8);
    rangeAction.style.left = left + 'px';
    rangeAction.style.top = top + 'px';
    rangeAction.classList.toggle('below', below);
    rangeAction.classList.add('on');
  }

  function hideRangeToast() {
    rangeToast.hidden = true;
    rangeEndTarget = null;
    rangeToastGo.onclick = null;
    clearTimeout(rangeToastTimer);
    rangeToastTimer = null;
  }

  function showRangeToast(label, actionLabel, fn, ms) {
    rangeToastLabel.textContent = label;
    rangeToastGo.hidden = !actionLabel;
    rangeToastGo.textContent = actionLabel || '';
    rangeToastGo.onclick = fn || null;
    rangeToast.hidden = false;
    clearTimeout(rangeToastTimer);
    rangeToastTimer = setTimeout(hideRangeToast, ms || 12000);
  }

  function renderRangeEnd() {
    if (rangeToast.hidden) return;
    rangeToastLabel.textContent = UI.t('已到选段终点', '選択範囲の終わりです');
    rangeToastGo.textContent = UI.t('清除范围并继续', '範囲を消して続ける');
  }

  /* 读到选段终点：停下来，给一个「清除范围并继续」的出口。
     限时态也显示，避免范围卡死无法清除。 */
  function showRangeEnd(target) {
    finish();
    rangeEndTarget = target;
    rangeToastGo.hidden = false;
    rangeToast.hidden = false;
    renderRangeEnd();
    rangeToastGo.onclick = function () {
      const t = rangeEndTarget;
      hideRangeToast();
      clearRange();
      if (t != null && t >= 0 && t < queue.length) startFrom(t);
      else finish();
    };
    clearTimeout(rangeToastTimer);
    rangeToastTimer = setTimeout(hideRangeToast, 12000);
  }

  /* 上传的大书按批渲染：队列读到底但后面还有章节，先加载再继续 */
  function tryLoadMore(target) {
    const L = window.JP_BOOK_LOADER;
    if (!L || typeof L.hasMore !== 'function' || !L.hasMore()) return false;
    if (loadingMore) return true;
    loadingMore = true;
    const g = gen;
    Promise.resolve(L.loadMore()).then(function () {
      loadingMore = false;
      if (g !== gen) return;
      /* 内容追加后必须整本重切：buildQueue() 有「已有队列就返回」的快路径 */
      queue = [];
      buildQueue();
      if (getState() === 'paused') {
        pendingResumeTarget = target;
        idx = Math.min(target, Math.max(0, queue.length - 1));
        updateRepeatBadge();
        return;
      }
      if (getState() !== 'playing') return;
      if (target < queue.length) speak(target);
      else if (window.JP_BOOK_LOADER && window.JP_BOOK_LOADER.hasMore()) tryLoadMore(target);
      else finish();
    }, function () {
      loadingMore = false;
      if (g === gen) finish();
    });
    return true;
  }

  rangeChip.addEventListener('click', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    clearRange();
    showRangeToast(UI.t('已清除朗读范围', '朗読範囲を消しました'), '', null, 1800);
  });
  rangeToastX.addEventListener('click', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    hideRangeToast();
  });
  // 点操作条时不要抢走选区
  rangeAction.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
  rangeActionBtn.addEventListener('click', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    const n = applySelectionRange();
    hideRangeAction();
    if (n) showRangeToast(UI.t('已选 ' + n + ' 句 · 按 ▶ 开始', '選択 ' + n + ' 文・▶ で開始'), '', null, 2200);
  });
  document.addEventListener('mousedown', function (ev) {
    if (!rangeAction.contains(ev.target)) hideRangeAction();
  }, true);
  window.addEventListener('scroll', hideRangeAction, { passive: true });

  let flashTimer = null;
  function flash(msg) {
    const toast = document.getElementById('fsToast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => toast.classList.remove('on'), 1800);
  }

  function setPick(mode) {
    pickMode = mode === 'end' ? 'end' : 'start';
    if (window.closeToolSheet) window.closeToolSheet();
    else panel.classList.remove('open');
    flash(pickMode === 'end' ? UI.t('点正文中的句子 = 终点', '本文の文をクリック＝終点') : UI.t('点正文中的句子 = 起点', '本文の文をクリック＝始点'));
  }

  function pointRange(x, y) {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (!p) return null;
      const r = document.createRange();
      r.setStart(p.offsetNode, p.offset);
      r.collapse(true);
      return r;
    }
    return null;
  }

  function queueIndexAtRange(range) {
    if (!range) return -1;
    let node = range.startContainer;
    let off = range.startOffset;
    if (node.nodeType === 3 && inRt(node)) {
      let p = node.parentNode;
      while (p && p.nodeName !== 'RUBY') p = p.parentNode;
      const base = p && textNodesOf(p)[0];
      if (base) { node = base; off = 0; }
    }
    const el = node.nodeType === 1 ? node : node.parentElement;
    const block = el && el.closest ? el.closest('p, h2') : null;
    if (!block) return -1;
    const nodes = textNodesOf(block);
    let pos = 0;
    if (node.nodeType === 3 && nodes.indexOf(node) !== -1) {
      for (const t of nodes) {
        if (t === node) break;
        pos += t.nodeValue.length;
      }
      pos += off;
    }
    const items = [];
    for (let i = 0; i < queue.length; i++) if (queue[i].el === block) items.push(i);
    if (!items.length) return -1;
    for (const i of items) if (pos >= queue[i].start && pos < queue[i].end) return i;
    for (const i of items) if (queue[i].start >= pos) return i;
    return items[items.length - 1];
  }

  function blockText(el) {
    return textNodesOf(el).map(n => n.nodeValue).join('').replace(/\s+/g, ' ').trim();
  }

  function sentenceAtPoint(x, y) {
    const i = queueIndexAtRange(pointRange(x, y));
    return i >= 0 ? queue[i] : null;
  }

  function explainTarget(x, y) {
    if (!queue.length) buildQueue();
    if (!queue.length) return null;
    let item = null;
    if (x != null && y != null) item = sentenceAtPoint(x, y);
    if (!item && hlIdx >= 0) item = queue[hlIdx];
    if (!item) return null;
    const blocks = Array.from(bookBlocks());
    const bi = blocks.indexOf(item.el);
    return {
      sentence: item.text,
      before: bi > 0 ? blockText(blocks[bi - 1]) : '',
      after: bi >= 0 && bi + 1 < blocks.length ? blockText(blocks[bi + 1]) : '',
      block: item.el && item.el.id ? item.el.id : ''
    };
  }

  function globalTextOffset(node, off) {
    let total = 0;
    const blocks = bookBlocks();
    for (const block of blocks) {
      for (const t of textNodesOf(block)) {
        if (t === node) return total + off;
        total += t.nodeValue.length;
      }
    }
    return -1;
  }

  function boundaryGlobal(node, off) {
    if (node.nodeType === 3 && inRt(node)) {
      let p = node.parentNode;
      while (p && p.nodeName !== 'RUBY') p = p.parentNode;
      const base = p && textNodesOf(p)[0];
      if (base) { node = base; off = 0; }
    }
    if (node.nodeType !== 3) {
      const block = node.closest ? node.closest('p, h2') : null;
      if (!block) return -1;
      const nodes = textNodesOf(block);
      if (!nodes.length) return -1;
      return globalTextOffset(nodes[Math.min(off, nodes.length - 1)], 0);
    }
    return globalTextOffset(node, off);
  }

  function applySelectionRange() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const r = sel.getRangeAt(0);
    let gs = boundaryGlobal(r.startContainer, r.startOffset);
    let ge = boundaryGlobal(r.endContainer, r.endOffset);
    if (gs < 0 || ge < 0) return false;
    if (ge < gs) { const t = gs; gs = ge; ge = t; }
    let s = -1;
    for (let i = 0; i < queue.length; i++) { if (queue[i].gEnd > gs) { s = i; break; } }
    if (s < 0) return false;
    let e = s;
    for (let i = queue.length - 1; i >= s; i--) { if (queue[i].gStart < ge) { e = i; break; } }
    startIdx = s;
    endIdx = e;
    idx = s;
    pickConsumed = Date.now();
    if (getState() !== 'idle') stop();   // 拖选即改范围，先停再改
    updateRangeInfo();
    return e - s + 1;
  }

  function onDocMouseUp(ev) {
    if (ev.shiftKey) return;
    // 双击查词的第二次 mouseup 会把选区展开成整词，不能当成拖选
    if (ev.detail > 1) { hideRangeAction(); return; }
    if (isUiTarget(ev.target)) return;
    // 只显示「设为朗读范围」按钮；普通拖选不再直接改范围
    setTimeout(showRangeAction, 0);
  }

  let downX = 0;
  let downY = 0;
  document.addEventListener('mousedown', ev => { downX = ev.clientX; downY = ev.clientY; });

  function onDocClick(ev) {
    if (isUiTarget(ev.target)) return;
    if (Math.abs(ev.clientX - downX) > 5 || Math.abs(ev.clientY - downY) > 5) return; // 拖动选字，不改范围
    if (!queue.length) buildQueue();
    if (!queue.length) return;
    let i = queueIndexAtRange(pointRange(ev.clientX, ev.clientY));
    if (i < 0) return;
    if (pickMode) {
      if (pickMode === 'end') {
        if (startIdx != null && i < startIdx) i = startIdx;
        endIdx = i;
      } else {
        startIdx = i;
        if (endIdx != null && endIdx < startIdx) endIdx = null;
        // 设范围只设范围，不顺手开始播放
        if (getState() === 'idle') { idx = i; highlight(queue[i]); hlIdx = i; }
      }
      pickMode = null;
      pickConsumed = Date.now();
      // 范围变了，声音不能还停在旧范围里
      if (getState() !== 'idle') stop();
      updateRangeInfo();
      return;
    }
    if (ev.shiftKey) {
      if (startIdx != null && i < startIdx) i = startIdx;
      endIdx = i;
      pickConsumed = Date.now();
      if (getState() !== 'idle') stop();
      updateRangeInfo();
    }
    // 普通单击：不改范围。单击起读由正文 click 处理器即时处理，没有 320ms 延迟。
  }

  function assetBase() {
    const s = document.querySelector('script[src*="assets/js/reader"]');
    const src = s ? (s.getAttribute('src') || '') : '';
    const i = src.indexOf('assets/');
    return i >= 0 ? src.slice(0, i) + 'assets/' : 'assets/';
  }

  function hasToken() {
    try { return !!JP_LS.getItem('jp-token'); } catch (e) { return false; }
  }

  function refreshWallet() {
    if (!hasToken() || !window.JP_API) return;
    const token = JP_LS.getItem('jp-token') || '';
    fetch(String(window.JP_API).replace(/\/+$/, '') + '/tts/wallet', {
      headers: { Authorization: 'Bearer ' + token }
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d && typeof d.minutes === 'number') {
        aiRemain = d.minutes;
        syncVoiceNote();
      }
    }).catch(function () { });
  }

  function syncVoiceNote() {
    const val = voiceSel.value || '';
    const isAi = val.indexOf(AI_PREFIX) === 0;
    auditionBtn.hidden = !isAi;
    if (!isAi) {
      voiceNote.textContent = UI.t('设备自带语音，全部功能可用。', '端末の音声で全機能が使えます。');
      voiceNote.classList.remove('warn');
      return;
    }
    voiceNote.classList.add('warn');
    const cur = aiList().find(x => x.id === val.slice(AI_PREFIX.length));
    if (cur && !cur.supported) {
      voiceNote.textContent = UI.t('当前朗读模型暂不支持这个音色。', '現在の読み上げモデルはこの音色に対応していません。');
      return;
    }
    if (aiFailed) {
      voiceNote.textContent = UI.t('AI 音色暂时不可用，已切回浏览器语音。', 'AI音色は一時的に使えません。ブラウザ音声に戻しました。');
    } else if (!hasToken()) {
      voiceNote.textContent = UI.t('AI 音色需要先登记。', 'AI音色は登録が必要です。');
    } else if (aiRemain != null && aiRemain > 0) {
      voiceNote.textContent = UI.t('AI 音色 · 剩余 ' + aiRemain + ' 分钟', 'AI音色・残り' + aiRemain + '分');
    } else if (aiRemain === 0) {
      voiceNote.textContent = UI.t('AI 音色还没有开通。', 'AI音色はまだ開通していません。');
    } else {
      voiceNote.textContent = UI.t('AI 音色：按剩余时长计费，从下一句开始生效。', 'AI音色は残り時間で課金、次の文から有効です。');
    }
  }

  function loadVoices() {
    const list = synth.getVoices().filter(v => new RegExp('^' + TTS_LANG, 'i').test(v.lang));
    voiceSel.innerHTML = '';
    const browserGroup = document.createElement('optgroup');
    browserGroup.label = UI.t('浏览器语音', 'ブラウザ音声');
    if (list.length) {
      for (const v of list) {
        const o = document.createElement('option');
        o.value = v.voiceURI;
        o.textContent = v.name + (v.localService ? '' : UI.t(' · 在线', '・オンライン'));
        browserGroup.appendChild(o);
      }
    } else {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = TTS_LANG === 'zh'
        ? UI.t('没有中文语音', '中国語の音声がありません')
        : UI.t('没有日语语音', '日本語の音声がありません');
      browserGroup.appendChild(o);
    }
    voiceSel.appendChild(browserGroup);
    const aiGroup = document.createElement('optgroup');
    aiGroup.label = UI.t('AI 音色 · 更自然', 'AI音色・より自然');
    for (const v of aiList()) {
      const o = document.createElement('option');
      o.value = AI_PREFIX + v.id;
      o.textContent = aiName(v) + (v.supported ? '' : UI.t('（当前模型不支持）', '（現在のモデル非対応）'));
      if (!v.supported) o.disabled = true;
      aiGroup.appendChild(o);
    }
    voiceSel.appendChild(aiGroup);
    const saved = localStorage.getItem(VOICE_KEY);
    const pref = TTS_LANG === 'zh' ? /xiaoxiao|yunxi|natural|online/i : /nanami|natural|online/i;
    const chosen = list.find(v => v.voiceURI === saved)
      || list.find(v => pref.test(v.name))
      || list[0];
    browserVoiceURI = chosen ? chosen.voiceURI : '';
    const savedAi = localStorage.getItem(AI_VOICE_KEY);
    const aiOk = aiList().some(v => v.id === savedAi && v.supported);
    if (localStorage.getItem(SRC_KEY) === 'ai' && aiOk) {
      voiceSel.value = AI_PREFIX + savedAi;
    } else if (chosen) {
      voiceSel.value = chosen.voiceURI;
    } else if (aiOk) {
      voiceSel.value = AI_PREFIX + savedAi;
    }
    syncVoiceNote();
  }

  /* 语速在朗读控制台上，7 档下拉；旧版滑杆存的值（如 0.8）取最近一档 */
  {
    const RATES = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2'];
    const v = parseFloat(JP_LS.getItem('jp-tts-rate') || '1') || 1;
    let best = RATES[0];
    RATES.forEach(o => { if (Math.abs(parseFloat(o) - v) < Math.abs(parseFloat(best) - v)) best = o; });
    rateEl.value = best;
  }
  rateEl.addEventListener('change', () => {
    JP_LS.setItem('jp-tts-rate', rateEl.value);
    updateRepeatBadge();
  });
  repeatSel.value = JP_LS.getItem('jp-tts-repeat') || '1';
  if (!repeatSel.value) repeatSel.value = '1';
  repeatSel.addEventListener('change', () => {
    JP_LS.setItem('jp-tts-repeat', repeatSel.value);
    updateRepeatBadge();
  });
  modeSel.value = JP_LS.getItem('jp-tts-mode') || 'sentence';
  if (!['sentence', 'passage', 'recall'].includes(modeSel.value)) modeSel.value = 'sentence';
  modeSel.addEventListener('change', () => {
    JP_LS.setItem('jp-tts-mode', modeSel.value);
    loopDone = 0;
    updateRepeatBadge();
  });
  gapSel.value = JP_LS.getItem('jp-tts-gap') || '0';
  if (!Array.prototype.some.call(gapSel.options, o => o.value === gapSel.value)) gapSel.value = '0';
  gapSel.addEventListener('change', () => {
    JP_LS.setItem('jp-tts-gap', gapSel.value);
    updateRepeatBadge();
  });
  breakSel.value = JP_LS.getItem('jp-tts-break') || 'on';
  if (breakSel.value !== 'off') breakSel.value = 'on';
  breakSel.addEventListener('change', () => {
    JP_LS.setItem('jp-tts-break', breakSel.value);
  });
  voiceSel.addEventListener('change', () => {
    const val = voiceSel.value || '';
    if (val.indexOf(AI_PREFIX) === 0) {
      localStorage.setItem(SRC_KEY, 'ai');
      localStorage.setItem(AI_VOICE_KEY, val.slice(AI_PREFIX.length));
      refreshWallet();
    } else {
      localStorage.setItem(SRC_KEY, 'browser');
      localStorage.setItem(VOICE_KEY, val);
      browserVoiceURI = val;
    }
    syncVoiceNote();
  });
  auditionBtn.addEventListener('click', () => {
    const val = voiceSel.value || '';
    if (val.indexOf(AI_PREFIX) !== 0) return;
    const id = val.slice(AI_PREFIX.length).toLowerCase();
    const v = aiList().find(x => x.id === id);
    auditionAudio.pause();
    auditionAudio.src = assetBase() + ((v && v.sample) || ('tts-samples/' + TTS_LANG + '-' + id + '.mp3'));
    auditionAudio.play().catch(() => {});
  });
  document.addEventListener('click', onDocClick);
  /* 单击正文：立刻从这一句开始朗读，空闲时也起读。双击同义，第二下从同一句重来。
     拖动选字（位移 >5px）、已有非空选区、点 UI 都不算。 */
  document.addEventListener('click', ev => {
    if (isUiTarget(ev.target)) return;
    // 面板开着时点正文只关面板，不顺手起读
    if (document.body.classList.contains('tools-open')) return;
    if (Math.abs(ev.clientX - downX) > 5 || Math.abs(ev.clientY - downY) > 5) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return;
    jumpToPoint(ev.clientX, ev.clientY);
  }, true);
  document.addEventListener('mouseup', onDocMouseUp);
  synth.onvoiceschanged = loadVoices;
  loadVoices();
  refreshWallet();
  setTimeout(loadVoices, 500);
  updateRangeInfo();
  updateBtn();
  setTimeout(restoreTrack, 600);
  // W26：音色列表由 Worker 下发；AUTH_SCRIPT 在本脚本之后才设 window.JP_API
  // 放到空闲时再取，别和首屏抢网络
  const voicesIdle = window.requestIdleCallback || (function (fn) { return setTimeout(fn, 1500); });
  const loadVoicesLazy = function () { voicesIdle(loadAiVoices); };
  if (window.JP_API) loadVoicesLazy();
  else document.addEventListener('DOMContentLoaded', loadVoicesLazy);
  // 切界面语言只重画文字与音色组标签，不动朗读状态、不改 TTS_LANG
  if (window.UI) UI.onChange(function () {
    loadVoices();
    updateRangeInfo();
    updateRepeatBadge();
    updateBtn();
    syncVoiceNote();
    rangeActionBtn.textContent = UI.t('设为朗读范围', '朗読範囲にする');
    rangeToastX.setAttribute('aria-label', UI.t('关闭', '閉じる'));
    renderRangeEnd();
  });

  function rangeInfo() {
    return { set: startIdx != null || endIdx != null, from: startIdx, to: endIdx };
  }

  function rangeText() {
    if (!queue.length) buildQueue();
    if (!queue.length) return '';
    const s = startIdx == null ? 0 : startIdx;
    const e = endIdx == null ? queue.length - 1 : endIdx;
    if (e - s + 1 < 2) return '';
    return queue.slice(s, e + 1).map(x => x.text).join('');
  }

  /* 编曲用：选段的句子、字数与假名数（按 <rt> 读，比字数更接近唱出来的长度） */
  const KANA_RE = /[぀-ヿー]/;
  const KANJI_RE = /[㐀-鿿々]/;
  const PUNCT_RE = /[\s、。！？!?…‥・「」『』（）()【】〈〉《》,.;:：；\-—―~～"']/g;

  function countChars(text) {
    return (text || '').replace(PUNCT_RE, '').length;
  }

  function moraeOf(item) {
    const nodes = textNodesOf(item.el);
    let pos = 0, n = 0;
    for (const node of nodes) {
      const len = node.nodeValue.length, ns = pos;
      pos += len;
      const s = Math.max(item.start, ns) - ns;
      const e = Math.min(item.end, pos) - ns;
      if (s >= e) continue;
      const parent = node.parentNode;
      if (parent && parent.nodeName === 'RUBY') {
        const rt = parent.querySelector('rt');
        const reading = rt ? rt.textContent.replace(/[\s・]/g, '') : '';
        if (reading) { n += reading.length; continue; }
      }
      const part = node.nodeValue.slice(s, e);
      for (const ch of part) {
        if (KANA_RE.test(ch)) n += 1;
        else if (KANJI_RE.test(ch)) n += 1.6;
        else if (/[A-Za-z]/.test(ch)) n += 0.6;
      }
    }
    return Math.round(n);
  }

  function rangeDetail() {
    if (!queue.length) buildQueue();
    if (!queue.length) return null;
    const s = startIdx == null ? 0 : startIdx;
    const e = endIdx == null ? queue.length - 1 : endIdx;
    if (e < s) return null;
    const items = queue.slice(s, e + 1);
    return {
      set: startIdx != null || endIdx != null,
      from: s,
      to: e,
      count: items.length,
      texts: items.map(x => x.text),
      morae: items.reduce((n, x) => n + moraeOf(x), 0),
      chars: items.reduce((n, x) => n + countChars(x.text), 0)
    };
  }

  /* 单击正文：只移动播放位置，不改选段；选段外的句子不接管播放。
     中日两页共用这一个入口（以前只在查词脚本里接线，中文页因此没有单击起读）。 */
  function jumpToPoint(x, y) {
    if (Date.now() - pickConsumed < 500) return false;
    if (panel.classList.contains('open') || pickMode) return false;
    const hasRange = startIdx != null || endIdx != null;
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const i = queueIndexAtRange(pointRange(x, y));
    if (i < 0) return false;
    if (hasRange) {
      const s = startIdx == null ? 0 : startIdx;
      const e = endIdx == null ? queue.length - 1 : endIdx;
      if (i < s || i > e) return false;  // 范围外单击静默忽略
    }
    idx = i;
    startFrom(i);
    return true;
  }

  /* W28：transport 交给内核调度，执行仍在这里完成（Phase 2 再搬进内核） */
  P.bind({
    play() { if (getState() !== 'playing' && getState() !== 'gap') playPause(); },
    pause() { if (getState() === 'playing' || getState() === 'gap') playPause(); },
    stop: stop,
    prev() { jump(-1); },
    next() { jump(1); },
    seek(i) { startFrom(i); }
  });
  P.load({ kind: 'book', source: document.body.getAttribute('data-book') || location.pathname });

  /* W36 精读工作台：把正文段落映射成句子队列切片，只读，不改播放状态 */
  function blockRangeOf(a, b) {
    buildQueue();
    const blocks = bookBlocks();
    const n = blocks.length;
    if (!n || !queue.length) return null;
    let ai = Math.max(0, Math.min(n - 1, a | 0));
    let bi = Math.max(0, Math.min(n - 1, b | 0));
    if (bi < ai) { const t = ai; ai = bi; bi = t; }
    const pos = new Map();
    blocks.forEach((el, i) => pos.set(el, i));
    let s = -1, e = -1;
    for (let i = 0; i < queue.length; i++) {
      const k = pos.get(queue[i].el);
      if (k == null || k < ai || k > bi) continue;
      if (s < 0) s = i;
      e = i;
    }
    if (s < 0) return null;
    const items = [];
    for (let i = s; i <= e; i++) {
      items.push({ i, text: queue[i].text, el: queue[i].el, start: queue[i].start, end: queue[i].end });
    }
    return { start: s, end: e, items };
  }
  function setCursor(i) {
    if (!queue.length) buildQueue();
    if (!queue.length) return;
    idx = Math.max(0, Math.min(queue.length - 1, i | 0));
    highlight(queue[idx]);
    hlIdx = idx;
  }
  /* 设成朗读范围；不动播放，返回切片供工作台渲染 */
  function setBlockRange(a, b) {
    const r = blockRangeOf(a, b);
    if (!r) return null;
    startIdx = r.start;
    endIdx = r.end;
    updateRangeInfo();
    return r;
  }

  return {
    playPause,
    stop,
    rangeText,
    rangeDetail,
    rangeInfo,
    prev() { jump(-1); },
    next() { jump(1); },
    replay,
    clearRange,
    setPick,
    isPicking() { return !!pickMode; },
    jumpToPoint,
    /* 选中浮动条「设为范围」用：把当前选区落成朗读范围 */
    applySelection: applySelectionRange,
    /* W36：精读工作台只读接口 */
    blockRange: blockRangeOf,
    setBlockRange,
    setCursor,
    /* 正文后追加了新内容（分批加载的书）时重建句子队列，已读位置不变 */
    refreshQueue() { queue = []; if (getState() !== 'idle') buildQueue(); },
    getTarget: explainTarget,
    /* W84：当前朗读 / 光标句（助手交接用） */
    currentItem() {
      if (!queue.length) buildQueue();
      const q = queue[idx];
      return q ? { text: q.text, el: q.el, start: q.start, end: q.end } : null;
    },
    togglePanel() { panel.classList.toggle('open'); },
    /* 自动化测试用：把光标移到指定句（不播放） */
    debugGoTo(i) {
      if (!queue.length) buildQueue();
      if (!queue.length) return;
      idx = Math.max(0, Math.min(queue.length - 1, i | 0));
      highlight(queue[idx]);
      hlIdx = idx;
    },
    /* 只读快照，供 ?debug=1 下的自动化测试断言「句子总数不变」 */
    debugSnapshot() {
      buildQueue();
      return {
        lang: TTS_LANG,
        count: queue.length,
        sentences: queue.map(q => q.text),
        blocks: bookBlocks().map(el => ({ id: el.id, text: el.textContent })),
        state: getState(),
        idx: idx,
        range: { start: startIdx, end: endIdx },
        current: queue[idx] ? queue[idx].text : null
      };
    }
  };
})();

if (/[?&]debug=1(?=&|$)/.test(location.search)) {
  window.__readerTest = {
    snap: function () { return TTS.debugSnapshot(); },
    count: function () { return TTS.debugSnapshot().count; },
    lang: function () { return document.documentElement.lang; },
    ttsLang: function () { return TTS.debugSnapshot().lang; },
    goTo: function (i) { if (TTS.debugGoTo) TTS.debugGoTo(i); }
  };
}

/* ---------- 编曲工作台（W15a 骨架：歌词工作台 / 风格预设 / 提交前检查） ---------- */
const SONG = (() => {
  const panel = document.getElementById('songPanel');
  if (!panel) return { open() { }, close() { } };

  const BOOK = document.body.dataset.book || location.pathname;
  const HIST_KEY = 'jp-songs:' + BOOK;
  const DRAFT_KEY = 'jp-song-draft:' + BOOK;
  const LOCAL_API = 'http://127.0.0.1:8011';
  const JP_BUDGET = 16;
  const ZH_BUDGET = 12;
  const MIN_CHARS = 8;
  const TIER = 300;   // 固定上限：300 字约 3 分钟，在 Suno 单曲上限（约 8 分钟）内
  const MAX_SENTENCES = 8;

  const STYLES = [
    { id: 'folk', zh: '和风民谣', ja: '和風', tag: 'Japanese folk, acoustic guitar, warm, gentle storytelling' },
    { id: 'piano', zh: '钢琴叙事', ja: 'ピアノ', tag: 'piano ballad, slow, intimate, emotional' },
    { id: 'citypop', zh: '城市流行', ja: 'シティポップ', tag: 'city pop, 80s groove, bright synths' },
    { id: 'electro', zh: '电子', ja: 'エレクトロ', tag: 'electronic pop, synthwave, steady beat' },
    { id: 'rock', zh: '摇滚', ja: 'ロック', tag: 'j-rock, electric guitar, driving drums' },
    { id: 'healing', zh: '治愈', ja: '癒し', tag: 'ambient, soft piano, calm, breathy' }
  ];

  const $ = id => document.getElementById(id);
  const source = $('songSource'), meta = $('songMeta'), status = $('songStatus');
  const lyricBox = $('songLyrics'), countEl = $('songCount'), lineHint = $('songLineHint');
  const styleBox = $('songStyles'), freeInput = $('songStyleFree'), voiceBox = $('songVoice');
  const durEl = $('songDur'), checkEl = $('songCheck');
  const submitBtn = $('songSubmit'), submitNote = $('songSubmitNote');
  const histBox = $('songHist'), histBlock = $('songHistBlock');
  const langEl = $('songLang'), lyricsBlock = $('songLyricsBlock');
  const audio = $('songAudio'), resultBox = $('songResult');
  const singStatus = $('singStatus');
  const tierNote = $('songTierNote');
  const aiOut = $('songAiOut'), aiText = $('songAiText'), aiApply = $('songAiApply'), aiNote = $('songAiNote');
  let aiTask = '', aiStyle = null, aiBusy = false;
  const pPlay = $('jpPlayerPlay'), pFill = $('jpPlayerFill');
  const pText = $('jpPlayerText'), pPrev = $('jpPlayerPrev'), pNext = $('jpPlayerNext');
  const pStop = $('jpPlayerStop'), pExit = $('jpPlayerExit');
  let curTimings = [];   // 当前成品每一行的起始秒数

  const state = {
    mode: 'origin', style: 'folk', vocal: 'female', lang: '', tier: TIER,
    detail: null, dirty: false, busy: false, rangeSig: '', note: ''
  };
  let timer = null;

  /* ---------- 基础 ---------- */
  function esc(t) {
    return String(t).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  }
  /* 界面双语：中文 / 日文，写在一行里，两边都看得懂 */
  function L(zh, ja) { return window.UI ? UI.t(zh, ja) : (ja ? zh + ' / ' + ja : zh); }
  function localFile() { return location.protocol === 'file:'; }
  function token() { try { return JP_LS.getItem('jp-token') || ''; } catch (e) { return ''; } }
  function ent() {
    try { return JSON.parse(JP_LS.getItem('jp-ent') || 'null'); } catch (e) { return null; }
  }
  function gateState() {
    if (localFile()) return { ok: true, local: true };
    if (!token()) return { ok: false, msg: L('编曲需要先登记。', '編曲には登録が必要です。') };
    const s = ent();
    if (!(s && s.features && s.features.sing)) {
      return { ok: false, msg: L('编曲还没有开通。', '編曲はまだ開通していません。') };
    }
    const until = Number(s.singUntil || 0);
    const credits = Number(s.singCredits || 0);
    const msg = until > Date.now()
      ? L('编曲已开通 · 有效至 ' + fmtDay(until), '編曲有効・' + fmtDay(until) + 'まで')
      : credits > 0
        ? L('编曲已开通 · 还剩 ' + credits + ' 首', '編曲OK・残り' + credits + '首')
        : L('编曲已开通。', '編曲は開通しています。');
    return { ok: true, credits: credits, until: until, msg: msg };
  }
  function fmtDay(ms) {
    const d = new Date(ms);
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function updateEntSing(j) {
    try {
      const s = JSON.parse(JP_LS.getItem('jp-ent') || 'null');
      if (!s) return;
      let changed = false;
      if (typeof j.singCredits === 'number') { s.singCredits = j.singCredits; changed = true; }
      if (typeof j.singUntil === 'number') { s.singUntil = j.singUntil; changed = true; }
      if (!changed) return;
      s.features = s.features || {};
      s.features.sing = (Number(s.singCredits) || 0) > 0 || (Number(s.singUntil) || 0) > Date.now();
      JP_LS.setItem('jp-ent', JSON.stringify(s));
    } catch (e) { }
    updateMeter();
  }
  function setNote(t) { state.note = t || ''; submitNote.textContent = state.note; }
  function relTime(ms) {
    const d = Date.now() - ms;
    if (d < 60000) return L('刚刚', 'たった今');
    if (d < 3600000) return L(Math.floor(d / 60000) + ' 分钟前', Math.floor(d / 60000) + '分前');
    if (d < 86400000) return L(Math.floor(d / 3600000) + ' 小时前', Math.floor(d / 3600000) + '時間前');
    return L(Math.floor(d / 86400000) + ' 天前', Math.floor(d / 86400000) + '日前');
  }

  /* ---------- 文字与断行 ---------- */
  const KANA = /[぀-ヿー]/;
  const HAN = /[㐀-鿿々]/;

  function cleanText(t) {
    return (t || '')
      .replace(/[「」『』"'“”‘’（）()【】〈〉《》]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function langOf(t) {
    const plain = (t || '').replace(/\s/g, '');
    const total = plain.length || 1;
    const kana = (plain.match(/[぀-ヿ]/g) || []).length;
    const han = (plain.match(/[㐀-鿿]/g) || []).length;
    if (kana / total >= 0.05) return 'ja';
    if (han / total >= 0.2) return 'zh';
    return '';
  }

  function unitsOf(t, lang) {
    let n = 0;
    for (const ch of (t || '')) {
      if (KANA.test(ch)) n += 1;
      else if (HAN.test(ch)) n += lang === 'zh' ? 1 : 1.7;
      else if (/[A-Za-z]/.test(ch)) n += 0.6;
    }
    return n;
  }

  function lyricText(t) {
    return (t || '').split('\n')
      .filter(l => !/^\s*\[[^\]]+\]\s*$/.test(l))
      .join(' ')
      .trim();
  }

  function charCount(t) {
    return lyricText(t).replace(/[\s、。！？!?…‥・：；,.;:「」『』（）()]/g, '').length;
  }

  function estimateDuration(t, lang) {
    const u = unitsOf(lyricText(t), lang || 'ja');
    const sec = Math.round(u / (lang === 'zh' ? 3.2 : 2.8) + 25);
    return Math.max(20, Math.min(240, sec));
  }

  function splitLyrics(texts, lang) {
    const budget = lang === 'zh' ? ZH_BUDGET : JP_BUDGET;
    const chunks = [];
    texts.forEach(t => {
      cleanText(t).split(/[、。！？!?…‥・：；,.;:]/).forEach(p => {
        const s = p.trim();
        if (s) chunks.push(s);
      });
    });
    const lines = [];
    let cur = '';
    const push = () => { if (cur) { lines.push(cur); cur = ''; } };
    chunks.forEach(chunk => {
      let rest = chunk;
      while (rest) {
        const avail = budget - unitsOf(cur, lang);
        if (unitsOf(rest, lang) <= avail) { cur += rest; break; }
        let take = '';
        for (const ch of rest) {
          if (unitsOf(take + ch, lang) > Math.max(1, avail)) break;
          take += ch;
        }
        if (!take) { push(); continue; }
        cur += take;
        rest = rest.slice(take.length);
        push();
      }
    });
    push();
    return lines;
  }

  function withSections(lines) {
    if (!lines.length) return '';
    if (lines.length >= 6) {
      const cut = Math.ceil(lines.length * 2 / 3);
      return ['[Verse]'].concat(lines.slice(0, cut), ['[Chorus]'], lines.slice(cut)).join('\n');
    }
    return ['[Verse]'].concat(lines).join('\n');
  }

  /* ---------- 面板渲染 ---------- */
  function syncModes() {
    panel.querySelectorAll('#songModes button').forEach(b => {
      b.classList.toggle('on', b.dataset.mode === state.mode);
    });
  }
  function syncStyles() {
    styleBox.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.style === state.style);
    });
  }
  function syncVoice() {
    voiceBox.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.vocal === state.vocal);
    });
  }
  function fullStyle() {
    const base = STYLES.find(s => s.id === state.style) || STYLES[0];
    const voice = state.mode === 'bgm' ? 'instrumental, no vocals' : (state.vocal === 'male' ? 'male vocal' : 'female vocal');
    const free = freeInput.value.trim();
    return [base.tag, voice, free].filter(Boolean).join(', ');
  }

  function check(d, chars, body) {
    const max = TIER;
    if (!d || !d.set) return { ok: false, msg: L('先在正文里拖选 2–8 句。', '本文で2–8文を選んでください。') };
    if (d.count < 2) return { ok: false, msg: L('至少选两句。', '2文以上選んでください。') };
    if (d.count > MAX_SENTENCES) {
      return { ok: false, msg: L('一次最多八句，删掉一些。', '一度に8文までです。減らしてください。') };
    }
    if (state.mode === 'bgm') {
      if (d.chars < MIN_CHARS) return { ok: false, msg: L('再选长一点，至少八个字。', '8字以上選んでください。') };
      if (d.chars > max) {
        return { ok: false, msg: L('超过 ' + max + ' 字了：删掉一些。',
          max + '字を超えました。減らしてください。') };
      }
      return { ok: true, msg: L('纯音乐按选段的语气配曲。', '純音楽は選んだ文の雰囲気で作曲します。') };
    }
    if (!state.lang) {
      return { ok: false, msg: L('这段文字识别不出日文或中文。', '日本語か中国語を判別できませんでした。') };
    }
    if (chars < MIN_CHARS) return { ok: false, msg: L('再选长一点，至少八个字。', '8字以上選んでください。') };
    if (chars > max) {
      return { ok: false, msg: L('超过 ' + max + ' 字了：删掉一些。',
        max + '字を超えました。減らしてください。') };
    }
    const dur = estimateDuration(body, state.lang);
    return { ok: true, msg: L('可以提交 · 约 ' + dur + ' 秒', '送信できます・約' + dur + '秒') };
  }

  function updateMeter() {
    const d = state.detail;
    const bgm = state.mode === 'bgm';
    lyricsBlock.hidden = bgm;
    const body = bgm ? (d ? d.texts.join('') : '') : lyricBox.value;
    const chars = bgm ? (d ? d.chars : 0) : charCount(body);
    const dur = estimateDuration(body, state.lang || 'ja');

    countEl.textContent = chars ? chars + ' / ' + TIER + ' 字' : '';
    durEl.textContent = chars ? L('约 ' + dur + ' 秒', '約' + dur + '秒') : '';
    const lines = (lyricBox.value || '').split('\n').filter(l => l.trim() && !/^\s*\[/.test(l));
    const longest = Math.max(0, ...lines.map(l => unitsOf(l, state.lang)));
    if (bgm) {
      lineHint.textContent = '';
      lineHint.classList.remove('warn');
    } else {
      const unit = state.lang === 'zh' ? '字' : '音';
      lineHint.textContent = lines.length
        ? L(lines.length + ' 行 · 最长 ' + Math.round(longest) + ' ' + unit,
            lines.length + '行・最長 ' + Math.round(longest) + unit)
        : '';
      lineHint.classList.toggle('warn', longest > (state.lang === 'zh' ? ZH_BUDGET : JP_BUDGET) * 1.4);
    }

    const c = check(d, chars, body);
    checkEl.textContent = c.msg;
    checkEl.classList.toggle('warn', !c.ok);

    tierNote.textContent = L('最长约 3 分钟', '最長 約3分');
    status.textContent = d && d.set
      ? L(d.count + ' 句 · ' + d.chars + ' 字', d.count + '文・' + d.chars + '字')
      : L('选段 2–8 句，8–' + TIER + ' 字', '2–8文・8–' + TIER + '字');

    const g = gateState();
    submitBtn.disabled = state.busy || !c.ok || !g.ok;
    if (!state.note) {
      submitNote.textContent = g.ok
        ? (g.msg || (g.local ? L('本机试听，按原文断行', 'ローカル試聴・原文どおり改行')
                             : L('提交后放进「我的消息」', '送信後「マイメッセージ」に入ります')))
        : g.msg;
    }
  }

  function refresh(regen) {
    const d = (typeof TTS !== 'undefined' && TTS.rangeDetail) ? TTS.rangeDetail() : null;
    state.detail = d;
    if (!d || !d.set) {
      source.textContent = L('还没有选段。在正文里拖选 2–8 句，或点「设起点 / 设终点」。',
        'まだ範囲がありません。本文で2–8文をドラッグするか、「始点 / 終点」で選んでください。');
      meta.textContent = '—';
      langEl.textContent = '';
      state.lang = '';
      state.note = '';
      if (regen) { lyricBox.value = ''; state.dirty = false; }
      updateMeter();
      return;
    }

    const text = d.texts.join('');
    source.textContent = cleanText(text);
    meta.textContent = L(d.count + ' 句 · ' + d.chars + ' 字', d.count + '文・' + d.chars + '字');

    const lang = langOf(text);
    state.lang = lang;
    langEl.textContent = lang === 'ja' ? L('日文', '日本語') : lang === 'zh' ? L('中文', '中国語') : L('语言不明', '言語不明');

    const sig = d.from + '-' + d.to;
    if (regen || (!state.dirty && state.rangeSig !== sig)) {
      state.rangeSig = sig;
      lyricBox.value = withSections(splitLyrics(d.texts, state.lang || 'ja'));
      state.dirty = false;
      state.note = '';
    } else if (state.rangeSig !== sig) {
      state.note = '';
      setNote(L('选段变了，点「重新断行」更新歌词。', '範囲が変わりました。「改行し直す」で歌詞を更新してください。'));
    }
    updateMeter();
  }

  /* ---------- 历史 ---------- */
  function loadHist() {
    try { return JSON.parse(JP_LS.getItem(HIST_KEY) || '[]') || []; } catch (e) { return []; }
  }
  function saveHist(arr) {
    try { JP_LS.setItem(HIST_KEY, JSON.stringify(arr.slice(0, 8))); } catch (e) { }
  }
  function addHist(p, hash, id, statusText, extra) {
    const arr = loadHist().filter(x => x.hash !== hash);
    arr.unshift(Object.assign({
      hash: hash, id: id || '', at: Date.now(), mode: p.mode, style: state.style,
      vocal: p.vocal, tier: TIER, status: statusText || 'pending',
      lyrics: p.lyrics || '',
      first: lyricText(p.lyrics || p.text || '').replace(/\s+/g, ' ').slice(0, 42)
    }, extra || {}));
    saveHist(arr);
    renderHistory();
  }
  function renderHistory() {
    const arr = loadHist();
    histBlock.hidden = !arr.length;
    histBox.innerHTML = '';
    arr.slice(0, 5).forEach(x => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span>' + esc(x.first || L('（纯音乐）', '（音楽のみ）')) + '</span><small>' +
        relTime(x.at) + ' · ' + (x.status === 'done' ? L('已完成', '完成') : L('排队中', '待機中')) + '</small>';
      b.addEventListener('click', () => {
        state.mode = x.mode || 'origin';
        state.style = x.style || 'folk';
        state.vocal = x.vocal || 'female';
        syncModes(); syncStyles(); syncVoice();
        if (x.lyrics) { lyricBox.value = x.lyrics; state.dirty = true; }
        if (x.tracks && x.tracks.length) {
          renderResult({ tracks: x.tracks, lyrics: x.lyrics || '', timings: x.timings || [] });
        } else if (x.audio) {
          curTimings = [];
          audio.src = x.audio;
          resultBox.innerHTML = (x.lines || []).map(l => '<p class="song-result-line">' + esc(l) + '</p>').join('');
        }
        setNote(L('已载入这一段的设置。', 'この段落の設定を読み込みました。'));
        updateMeter();
      });
      histBox.appendChild(b);
    });
  }

  /* ---------- 提交 ---------- */
  async function hashOf(s) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
      return [...new Uint8Array(buf)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
      return (h >>> 0).toString(16);
    }
  }

  async function submit() {
    if (state.busy) return;
    const g = gateState();
    if (!g.ok) { setNote(g.msg); return; }
    const d = state.detail;
    const bgm = state.mode === 'bgm';
    const body = bgm ? (d ? d.texts.join('') : '') : lyricBox.value;
    const chars = bgm ? (d ? d.chars : 0) : charCount(body);
    const c = check(d, chars, body);
    if (!c.ok) { checkEl.textContent = c.msg; checkEl.classList.add('warn'); return; }

    const payload = {
      book: BOOK,
      para: d.from + '-' + d.to,
      text: bgm ? d.texts.join('') : lyricText(lyricBox.value),
      sentences: d.count,
      lyrics: bgm ? '' : lyricBox.value,
      mode: state.mode,
      style: fullStyle(),
      vocal: state.vocal,
      instrumental: bgm,
      lang: state.lang,
      tier: TIER
    };
    const hash = await hashOf([
      payload.book, payload.para, payload.text, payload.lyrics,
      payload.style, payload.vocal, payload.mode, payload.tier
    ].join('|'));
    payload.hash = hash;

    const dup = loadHist().find(x => x.hash === hash);
    if (dup) {
      if (dup.tracks && dup.tracks.length) {
        renderResult({ tracks: dup.tracks, lyrics: dup.lyrics || '', timings: dup.timings || [] });
        setNote(L('这一段做过了，直接放上次的成品。', 'この段落は作成済みです。前回の作品を再生します。'));
      } else {
        setNote(L('这一段做过了，成品在「我的消息」。', 'この段落は作成済みです。作品は「マイメッセージ」にあります。'));
      }
      return;
    }

    state.busy = true;
    updateMeter();
    setNote(L('提交中…', '送信中…'));
    if (g.local) { await submitLocal(payload, hash); return; }
    let handedOff = false;
    try {
      const res = await fetch((window.JP_API || '') + '/song-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token()
        },
        body: JSON.stringify(payload)
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) { setNote(L('登录已过期，重新登记一下。', 'ログインの期限が切れました。再登録してください。')); return; }
      if (res.status === 404) { setNote(L('编曲服务还没接通。', '編曲サービスはまだ接続されていません。')); return; }
      if (!res.ok || !j.ok) { setNote(j.error || L('提交失败，稍后再试。', '送信に失敗しました。後でもう一度お試しください。')); return; }
      if (j.job) {
        handedOff = true;
        updateEntSing(j);
        addHist(payload, hash, j.job, 'pending');
        const left = (typeof j.singCredits === 'number')
          ? L(' · 还剩 ' + j.singCredits + ' 首', '・残り' + j.singCredits + '首') : '';
        setNote((j.dup ? L('这一段做过了，取上次的成品…', 'この段落は作成済みです。前回の作品を取得します…')
                       : L('已记下，正在编…', '受け付けました。編曲中…')) + left);
        pollJob(j.job, payload, hash);
        return;
      }
      updateEntSing(j);
      const left = (typeof j.singCredits === 'number')
        ? L(' · 还剩 ' + j.singCredits + ' 首', '・残り' + j.singCredits + '首') : '';
      setNote(L('已记下。成品会放进「我的消息」。', '受け付けました。作品は「マイメッセージ」に入ります。') + left);
      addHist(payload, hash, j.id, 'pending');
    } catch (e) {
      setNote(L('网络不通，稍后再试。', 'ネットワークに接続できません。後でもう一度。'));
    } finally {
      if (!handedOff) {
        state.busy = false;
        const keep = state.note;
        updateMeter();
        setNote(keep);
      }
    }
  }

  /* ---------- 线上任务轮询 / 结果页 ---------- */
  function pollJob(id, p, hash) {
    if (!id) return;
    fetch((window.JP_API || '') + '/song-status?id=' + encodeURIComponent(id), {
      headers: { 'Authorization': 'Bearer ' + token() }
    }).then(r => r.json().then(j => ({ status: r.status, data: j })))
      .then(res => {
        const j = res.data || {};
        if (res.status === 401) { setNote(L('登录已过期，重新登记一下。', 'ログインの期限が切れました。再登録してください。')); return done(); }
        if (!j.ok) { setNote(j.error || L('查不到这个任务。', 'このタスクが見つかりません。')); return done(); }
        if (j.status === 'done') {
          renderResult(j);
          addHist(p, hash, id, 'done', { tracks: j.tracks, lyrics: j.lyrics, timings: j.timings });
          setNote(L('做好了，选一首听听。', 'できました。1曲選んで聴いてください。'));
          return done();
        }
        if (j.status === 'failed') { setNote(j.error || L('这次没做成。', '今回は作成できませんでした。')); return done(); }
        setNote(L('编曲中 · ' + (j.progress || 0) + '%', '編曲中・' + (j.progress || 0) + '%'));
        timer = setTimeout(() => pollJob(id, p, hash), 3000);
      })
      .catch(() => { setNote(L('网络不通，稍后再试。', 'ネットワークに接続できません。後でもう一度。')); done(); });

    function done() {
      state.busy = false;
      const keep = state.note;
      updateMeter();
      setNote(keep);
    }
  }

  function renderResult(d) {
    const tracks = d.tracks || [];
    const timings = d.timings || [];
    if (!tracks.length) { resultBox.innerHTML = ''; audio.pause(); audio.removeAttribute('src'); curTimings = []; playerSync(); return; }
    const mediaUrl = u => (u && u.indexOf('/song-audio/') === 0) ? ((window.JP_MEDIA || window.JP_API || '') + u) : u;
    const lines = (d.lyrics || '').split('\n').filter(l => l.trim() && !/^\s*\[/.test(l));
    resultBox.innerHTML =
      (d.demo ? '<p class="song-hint">' + L('样片 · 不是你的选段', 'サンプル・あなたの選んだ文ではありません') + '</p>' : '') +
      '<div class="song-tracks">' + tracks.map((t, i) =>
        '<button type="button" class="song-track' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' +
        '<b>' + String.fromCharCode(65 + i) + '</b><small>' +
        (t.duration ? Math.round(t.duration) + ' 秒' : L('成品', '作品')) + '</small></button>'
      ).join('') + '</div>' +
      (!tracks[0].cover ? '' : '<img class="song-cover" alt="" src="' + esc(mediaUrl(tracks[0].cover)) + '">') +
      '<div class="song-lines">' + lines.map(l => '<p class="song-result-line">' + esc(l) + '</p>').join('') + '</div>';

    const lineEls = resultBox.querySelectorAll('.song-result-line');
    const btns = resultBox.querySelectorAll('.song-track');
    const cover = resultBox.querySelector('.song-cover');

    function bind(i) {
      const t = tracks[i] || tracks[0];
      curTimings = timings || [];
      audio.preload = 'metadata';
      audio.src = mediaUrl(t.url);
      if (cover && t.cover) cover.src = mediaUrl(t.cover);
      const start = timings.length ? Math.max(0, Number(timings[0][0]) - 0.5) : 0;
      audio.onloadedmetadata = () => {
        if (start > 0.5 && audio.duration > start) audio.currentTime = start;
        playerSync();
        audio.onloadedmetadata = null;
      };
      audio.onplay = audio.ontimeupdate = () => {
        lineEls.forEach((el, n) => {
          const at = timings[n] ? Number(timings[n][0]) : -1;
          const next = timings[n + 1] ? Number(timings[n + 1][0]) : Infinity;
          el.classList.toggle('on', at >= 0 && audio.currentTime >= at && audio.currentTime < next);
        });
        playerSync();
      };
      audio.onended = () => { lineEls.forEach(el => el.classList.remove('on')); playerSync(); };
    }
    btns.forEach((btn, i) => btn.addEventListener('click', () => {
      btns.forEach(x => x.classList.remove('on'));
      btn.classList.add('on');
      bind(i);
      audio.play().catch(() => { });
    }));
    bind(0);
    playerSync();
    const scroller = panel.querySelector('.song-body');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  async function submitLocal(p, hash) {
    const map = { folk: 'folk', healing: 'folk', piano: 'piano', citypop: 'citypop', electro: 'citypop', rock: 'citypop' };
    try {
      const res = await fetch(LOCAL_API + '/sing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: p.text, style: map[state.style] || 'folk' })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.job) {
        setNote(j.error || L('本机服务没有接上。', 'ローカルサービスに接続できません。'));
        state.busy = false;
        updateMeter();
        return;
      }
      addHist(p, hash, j.job, 'pending');
      setNote(L('已提交 · 排队生成…', '送信しました・生成待ち…'));
      pollLocal(j.job, p, hash);
    } catch (e) {
      setNote(L('连不上本机编曲服务（127.0.0.1:8011）。', 'ローカルの編曲サービス（127.0.0.1:8011）に接続できません。'));
      state.busy = false;
      updateMeter();
    }
  }

  function pollLocal(id, p, hash) {
    fetch(LOCAL_API + '/job/' + id).then(r => r.json()).then(j => {
      if (j.status === 'done') {
        audio.src = LOCAL_API + j.audio;
        audio.hidden = false;
        const timed = j.timed || [];
        const lines = j.lines || [];
        resultBox.innerHTML = timed.length
          ? timed.map(x => '<p class="song-result-line" data-t="' + x[0] + '">' + esc(x[1]) + '</p>').join('')
          : lines.map(l => '<p class="song-result-line">' + esc(l) + '</p>').join('');
        audio.onplay = audio.ontimeupdate = () => {
          const ps = resultBox.querySelectorAll('p[data-t]');
          let cur = -1;
          ps.forEach((el, i) => { if (parseFloat(el.dataset.t) <= audio.currentTime + 0.15) cur = i; });
          ps.forEach((el, i) => el.classList.toggle('on', i === cur));
        };
        audio.onended = () => resultBox.querySelectorAll('.on').forEach(el => el.classList.remove('on'));
        setNote(L('完成 · ' + lines.length + ' 行 · 约 ' + Math.round(j.duration || 0) + ' 秒',
          '完成・' + lines.length + '行・約' + Math.round(j.duration || 0) + '秒'));
        addHist(p, hash, id, 'done', { audio: LOCAL_API + j.audio, lines: lines });
        state.busy = false;
        updateMeter();
        setNote(L('完成 · ' + lines.length + ' 行 · 约 ' + Math.round(j.duration || 0) + ' 秒',
          '完成・' + lines.length + '行・約' + Math.round(j.duration || 0) + '秒'));
        return;
      }
      if (j.status === 'failed') {
        setNote(L('生成失败：', '生成に失敗：') + (j.error || L('未知', '不明')));
        state.busy = false;
        updateMeter();
        return;
      }
      setNote((j.stage || L('生成中', '生成中')) + '…');
      timer = setTimeout(() => pollLocal(id, p, hash), 4000);
    }).catch(() => {
      setNote(L('本机服务断开了。', 'ローカルサービスが切断されました。'));
      state.busy = false;
      updateMeter();
    });
  }

  /* ---------- 播放条（停在编曲工作台底部，只管成品歌曲） ---------- */
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function lineIndexAt(t) {
    let i = -1;
    curTimings.forEach((x, n) => { if (Number(x[0]) <= t + 0.05) i = n; });
    return i;
  }
  function playerSync() {
    const has = !!audio.getAttribute('src');
    const dur = audio.duration || 0;
    const playing = has && !audio.paused && !audio.ended;
    pPlay.classList.toggle('is-playing', playing);
    pPlay.setAttribute('aria-pressed', String(playing));
    pFill.style.width = (has && dur ? Math.min(100, audio.currentTime / dur * 100) : 0) + '%';
    const total = curTimings.length;
    const line = has ? lineIndexAt(audio.currentTime) : -1;
    pPrev.disabled = pNext.disabled = !has || total < 2;
    if (!has) pText.textContent = L('还没有编曲', 'まだ編曲がありません');
    else if (total) pText.textContent = L('第 ' + (line + 1) + '/' + total + ' 行 · ' + fmtTime(audio.currentTime),
      '第' + (line + 1) + '/' + total + '行・' + fmtTime(audio.currentTime));
    else pText.textContent = fmtTime(audio.currentTime) + (dur ? ' / ' + fmtTime(dur) : '');
  }
  function seekLine(dir) {
    if (!audio.getAttribute('src') || !curTimings.length) return;
    const at = lineIndexAt(audio.currentTime);
    const n = dir < 0
      ? (at > 0 ? at - 1 : 0)
      : Math.min(curTimings.length - 1, Math.max(0, at) + 1);
    audio.currentTime = Math.max(0, Number(curTimings[n][0]) - 0.2);
    if (audio.paused) audio.play().catch(() => { });
    playerSync();
  }
  let toastTimer = null;
  function togglePlay() {
    if (!audio.getAttribute('src')) {
      const tip = L('先选段编曲', '先に範囲を選んで編曲してください');
      setNote(tip);
      const toast = document.getElementById('fsToast');
      if (toast) {
        toast.textContent = tip;
        toast.classList.add('on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('on'), 1600);
      }
      return;
    }
    if (audio.paused) audio.play().catch(() => { });
    else audio.pause();
    playerSync();
  }
  function stopPlay() {
    audio.pause();
    audio.currentTime = 0;
    playerSync();
  }
  audio.addEventListener('timeupdate', playerSync);
  audio.addEventListener('play', playerSync);
  audio.addEventListener('pause', playerSync);
  audio.addEventListener('ended', playerSync);
  audio.addEventListener('loadedmetadata', playerSync);
  pPlay.addEventListener('click', togglePlay);
  pPrev.addEventListener('click', () => seekLine(-1));
  pNext.addEventListener('click', () => seekLine(1));
  pStop.addEventListener('click', stopPlay);
  pExit.addEventListener('click', () => close());

  /* ---------- AI 助手（W16-1，纯文本，不花 Suno 积分） ---------- */
  function assistGate() {
    if (localFile()) return { ok: true, local: true };
    if (!token()) {
      return { ok: false, msg: L('AI 助手需要先登记。', 'AIアシスタントは登録が必要です。') };
    }
    return { ok: true };
  }

  function assistPayload(task) {
    const d = state.detail;
    return {
      task: task,
      text: d ? d.texts.join('') : '',
      lyrics: lyricBox.value,
      lang: state.lang,
      tier: TIER
    };
  }

  async function assistRemote(payload) {
    const res = await fetch((window.JP_API || '') + '/song-assist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() },
      body: JSON.stringify(payload)
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error(L('登录已过期，重新登记一下。', 'ログインの期限が切れました。再登録してください。'));
    if (res.status === 429) throw new Error(L('今天的 AI 助手次数用完了。', '今日のAIアシスタント回数が終わりました。'));
    if (!res.ok || !j.ok) throw new Error(j.error || L('AI 助手暂时不可用。', 'AIアシスタントは一時的に使えません。'));
    return j;
  }

  function assistLocalPrompts(task, payload) {
    if (task === 'style') {
      return {
        system: '你是编曲助手。只输出 JSON：{"styles":["folk"|"piano"|"citypop"|"electro"|"rock"|"healing"],'
          + '"vocal":"female"|"male","why":"中文40字内","tip":"中文40字内"}',
        user: '选段文字：\n' + payload.text
      };
    }
    if (task === 'lyrics') {
      return {
        system: '把原文改写成可唱的歌词，保持原文语言。日文每行约16音以内，中文每行约12字以内；'
          + '用 [Verse] 和 [Chorus] 分段；只输出歌词，不要解释。',
        user: '原文：\n' + payload.text + '\n目标篇幅：约 ' + payload.tier + ' 字'
      };
    }
    return {
      system: '给歌词排主歌/副歌/桥段，中文回答，术语带日文（Aメロ/サビ），120字内；不要重写歌词。',
      user: '歌词：\n' + payload.lyrics
    };
  }

  async function assistLocal(payload) {
    const base = (JP_LS.getItem('jp-ai-base') || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const model = JP_LS.getItem('jp-ai-model') || 'qwen2.5:7b-instruct';
    const key = JP_LS.getItem('jp-ai-key') || '';
    const p = assistLocalPrompts(payload.task, payload);
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['Authorization'] = 'Bearer ' + key;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    let j = null;
    try {
      const res = await fetch(base + '/v1/chat/completions', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          model: model,
          temperature: 0.7,
          max_tokens: 600,
          messages: [
            { role: 'system', content: p.system },
            { role: 'user', content: p.user }
          ]
        }),
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(L('本机 AI 没有响应。', 'ローカルAIが応答しません。'));
      j = await res.json();
    } finally {
      clearTimeout(timer);
    }
    const reply = j && j.choices && j.choices[0] && j.choices[0].message
      ? String(j.choices[0].message.content || '').trim() : '';
    if (!reply) throw new Error(L('AI 没有返回内容。', 'AIが内容を返しませんでした。'));
    const out = { ok: true, task: payload.task, reply: reply };
    if (payload.task === 'style') out.style = parseStyleReply(reply);
    return out;
  }

  function parseStyleReply(reply) {
    const s = String(reply || '').replace(/```json|```/g, '').trim();
    const i = s.indexOf('{');
    const j = s.lastIndexOf('}');
    if (i < 0 || j <= i) return null;
    try {
      const o = JSON.parse(s.slice(i, j + 1));
      const ids = (Array.isArray(o.styles) ? o.styles : [])
        .map(x => String(x)).filter(x => STYLES.some(st => st.id === x));
      if (!ids.length) return null;
      return {
        styles: ids.slice(0, 2),
        vocal: o.vocal === 'male' ? 'male' : 'female',
        why: String(o.why || '').slice(0, 120),
        tip: String(o.tip || '').slice(0, 120)
      };
    } catch (e) {
      return null;
    }
  }

  function aiShow(task, j) {
    aiTask = task;
    aiStyle = task === 'style' ? (j.style || parseStyleReply(j.reply)) : null;
    let text = String(j.reply || '');
    if (aiStyle) {
      const first = STYLES.find(s => s.id === aiStyle.styles[0]);
      text = (first ? first.label : aiStyle.styles[0]) + (aiStyle.why ? '\n' + aiStyle.why : '') +
        (aiStyle.tip ? '\n' + aiStyle.tip : '');
    }
    aiText.textContent = text;
    aiApply.hidden = !(task === 'style' || task === 'lyrics');
    aiApply.textContent = task === 'style' ? L('用这个曲风', 'この曲調を使う') : L('用这版歌词', 'この歌詞を使う');
    aiNote.textContent = (typeof j.remaining === 'number')
      ? L('今天还剩 ' + j.remaining + ' 次', '本日あと' + j.remaining + '回') : '';
    aiOut.hidden = false;
  }

  async function aiRun(task) {
    if (aiBusy) return;
    const g = assistGate();
    if (!g.ok) { setNote(g.msg); return; }
    const d = state.detail;
    if (task !== 'structure' && !(d && d.set)) {
      setNote(L('先选段。', '先に範囲を選んでください。'));
      return;
    }
    if (task === 'structure' && !lyricBox.value.trim()) {
      setNote(L('先有歌词。', '先に歌詞が必要です。'));
      return;
    }
    aiBusy = true;
    aiOut.hidden = false;
    aiApply.hidden = true;
    aiText.textContent = L('等一下…', '少々お待ちください…');
    aiNote.textContent = '';
    try {
      const payload = assistPayload(task);
      const j = g.local ? await assistLocal(payload) : await assistRemote(payload);
      aiShow(task, j);
    } catch (e) {
      aiOut.hidden = true;
      setNote(e && e.message ? e.message : L('AI 助手暂时不可用。', 'AIアシスタントは一時的に使えません。'));
    } finally {
      aiBusy = false;
    }
  }

  aiApply.addEventListener('click', () => {
    if (aiTask === 'style' && aiStyle) {
      state.style = aiStyle.styles[0];
      state.vocal = aiStyle.vocal || 'female';
      syncStyles(); syncVoice();
      updateMeter();
      saveDraft();
      setNote(L('已换成 AI 推荐的曲风。', 'AIのおすすめの曲調に変えました。'));
    } else if (aiTask === 'lyrics') {
      const text = aiText.textContent.replace(/```[a-z]*/gi, '').trim();
      if (text) {
        lyricBox.value = text;
        state.dirty = true;
        updateMeter();
        saveDraft();
        setNote(L('已换成 AI 版歌词。', 'AIの歌詞に差し替えました。'));
      }
    }
    aiOut.hidden = true;
  });
  $('songAiStyle').addEventListener('click', () => aiRun('style'));
  $('songAiLyrics').addEventListener('click', () => aiRun('lyrics'));
  $('songAiStructure').addEventListener('click', () => aiRun('structure'));
  $('songAiClose').addEventListener('click', () => { aiOut.hidden = true; });

  /* ---------- 开关 ---------- */
  function open() {
    if (typeof EXPLAIN !== 'undefined' && EXPLAIN.close) { try { EXPLAIN.close(); } catch (e) { } }
    if (window.closeToolSheet) window.closeToolSheet();
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('song-open');
    playerSync();

    const draft = (() => {
      try { return JSON.parse(JP_LS.getItem(DRAFT_KEY) || 'null'); } catch (e) { return null; }
    })();
    const d = (typeof TTS !== 'undefined' && TTS.rangeDetail) ? TTS.rangeDetail() : null;
    const sig = d && d.set ? d.from + '-' + d.to : '';

    if (draft && sig && draft.rangeSig === sig) {
      state.mode = draft.mode || 'origin';
      state.style = draft.style || 'folk';
      state.vocal = draft.vocal || 'female';
      state.rangeSig = sig;
      lyricBox.value = draft.lyrics || '';
      freeInput.value = draft.free || '';
      state.dirty = !!draft.lyrics;
      syncModes(); syncStyles(); syncVoice();
      refresh(false);
    } else {
      state.dirty = false;
      refresh(true);
    }
    renderHistory();
  }

  function close() {
    audio.pause();
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('song-open');
    playerSync();
    saveDraft();
  }

  function saveDraft() {
    try {
      JP_LS.setItem(DRAFT_KEY, JSON.stringify({
        mode: state.mode, style: state.style, vocal: state.vocal, tier: TIER,
        lyrics: lyricBox.value, free: freeInput.value, rangeSig: state.rangeSig
      }));
    } catch (e) { }
  }

  function insertTag(tag) {
    const v = lyricBox.value.replace(/\s+$/, '');
    lyricBox.value = (v ? v + '\n' : '') + tag + '\n';
    state.dirty = true;
    updateMeter();
    saveDraft();
    lyricBox.focus();
  }

  /* ---------- 事件 ---------- */
  STYLES.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = L(s.zh, s.ja);
    b.setAttribute('data-zh', s.zh);
    b.setAttribute('data-ja', s.ja);
    b.dataset.style = s.id;
    b.addEventListener('click', () => {
      state.style = s.id;
      syncStyles();
      updateMeter();
      saveDraft();
    });
    styleBox.appendChild(b);
  });

  panel.querySelectorAll('#songModes button').forEach(b => {
    b.addEventListener('click', () => {
      const was = state.mode;
      state.mode = b.dataset.mode;
      syncModes();
      if (state.mode !== 'bgm' && was === 'bgm' && !lyricBox.value.trim()) {
        state.dirty = false;
        refresh(true);
      } else {
        updateMeter();
      }
      saveDraft();
    });
  });

  voiceBox.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      state.vocal = b.dataset.vocal;
      if (state.mode === 'bgm') state.mode = 'origin';
      syncModes(); syncVoice();
      updateMeter();
      saveDraft();
    });
  });

  lyricBox.addEventListener('input', () => {
    state.dirty = true;
    updateMeter();
    saveDraft();
  });
  freeInput.addEventListener('input', () => { updateMeter(); saveDraft(); });

  $('songBreak').addEventListener('click', () => {
    state.dirty = false;
    refresh(true);
    setNote(L('按短语重新断行了。', 'フレーズで改行し直しました。'));
  });
  $('songVerse').addEventListener('click', () => insertTag('[Verse]'));
  $('songChorus').addEventListener('click', () => insertTag('[Chorus]'));
  submitBtn.addEventListener('click', submit);
  $('songClose').addEventListener('click', close);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && panel.classList.contains('open')) close();
  });

  const sbtn = document.getElementById('singBtn');
  if (sbtn) sbtn.addEventListener('click', open);

  function syncSingStatus() {
    if (!singStatus) return;
    const d = (typeof TTS !== 'undefined' && TTS.rangeDetail) ? TTS.rangeDetail() : null;
    singStatus.textContent = d && d.set
      ? L('选段 ' + d.count + ' 句 · ' + d.chars + ' 字，可以打开工作台。', d.count + '文・' + d.chars + '字。ワークベンチを開けます。')
      : L('选段 2–8 句、8–300 字。先在正文里拖选，或点「设起点 / 设终点」。',
          '2–8文・8–300字。本文をドラッグするか、「始点 / 終点」で選んでください。');
  }
  window.addEventListener('jp-range-changed', () => {
    syncSingStatus();
    if (panel.classList.contains('open')) refresh(false);
  });
  // 切界面语言只重画文字；选段、歌词草稿、播放状态都不动
  if (window.UI) UI.onChange(function () {
    syncSingStatus();
    if (!panel.classList.contains('open')) return;
    refresh(false);
    renderHistory();
    playerSync();
  });

  syncModes(); syncStyles(); syncVoice();
  syncSingStatus();
  window.SONG = { open: open, close: close };
  return window.SONG;
})();

/* ---------- 句子解析：选中或点击句子，调用本机 Ollama 讲解意思和语法 ---------- */
const EXPLAIN = (() => {
  const SYS_ZH = `你是精读老师，学生是中文母语的学习者。
请只根据给出的原文讲解，不要编造句子里没有的语法或生词。不确定的地方直接说不确定。
只讲解 <<<要讲解的句子>>> 这一段。<<<前一句>>> 和 <<<后一句>>> 只是用来理解上下文：
不要翻译它们，不要解释它们，不要把它们的词写进【生词】，也不要让它们出现在【句意】【语法】【语气与语境】里。
如果 <<<要讲解的句子>>> 不是一个完整句（结尾是逗号、助词 / 语气词或没有句末标点），就只讲它本身，不要和后一句拼成一句。
输出用中文，纯文本，不要使用 Markdown 符号（不要 #、**、-）。按下面四段输出：

【句意】
先给自然的意译，再用「」给一份贴近原文语序的直译。原文本身就是中文时，只调语序、保留原字。

【语法】
逐条列出句中的语法点、句型和关键虚词。每条一行，格式：「引用原文片段」 —— 接续方式；在这句话里起什么作用。引用的片段必须能在原句里逐字出现；词典形、原形等改写形式放进〈〉，不要放进「」。
只列真正影响理解的，通常 2~6 条。

【语气与语境】
说话人的态度、省略了什么、有什么潜台词。

讲解正文用中文；只有「」里的原句保留原文。

【生词】
只列这段原文里实际出现的、影响理解的词。格式：词（读音）词性 —— 释义。原文是日语时读音写平假名，原文是中文时写拼音。没有就写「无」。`;

  const SYS_JA = `あなたは精読の先生で、学習者は日本語母語話者です。
与えられた原文だけをもとに解説し、文にない文法や語彙を作らないでください。不確かなところは不確かだと書いてください。
<<<解説する文>>> の部分だけを解説します。<<<前の文>>> と <<<次の文>>> は文脈を理解するためだけのものです：翻訳しない、解説しない、【新出単語】に書かない、【意味】【文法】【語気と文脈】にも出さないでください。
<<<解説する文>>> が文の途中（読点・助詞・文末記号なしで終わる）なら、その文だけを扱い、次の文とつなげないでください。
出力は日本語、プレーンテキストで、Markdown 記号（#、**、-）は使わない。次の四段で出力：

【意味】
まず自然な日本語の言い換え、次に「」で原文の語順に沿った直訳。

【文法】
文中の文法・文型・重要な虚詞を一つずつ挙げる。各行は「原文の逐字引用」 —— 接続と、この文での働き。引用は原文にそのまま存在する文字列でなければならない。辞書形・原形・口語形などの言い換えは〈〉に入れ、「」には入れない。
理解に必要なものだけ、通常 2~6 条。

【語気と文脈】
話し手の態度、省略されているもの、含意。

解説本文は日本語で書き、「」の中の原文だけは原文のまま残す。

【新出単語】
この原文に実際に出てくる、理解に必要な語だけ。形式：語（読み）品詞 —— 意味。原文が日本語なら読みはひらがな、中国語ならピンイン。なければ「なし」。`;

  const PROMPT_VERSION = 5;
  /* 讲解语言按素材方向：日文书 → 中文讲解，中文书 → 日文讲解；不看界面语言。
     阅读页目前只给日文书开讲解（中文书 #rcExplain 隐藏），所以恒为中文。 */
  function explainLang() {
    return document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'ja' : 'zh';
  }
  /* 讲解体裁规则：对应 Worker quality.js 的 EXPLAIN_GENRE_RULES / explainGenreRule，不是翻译用的 genreRule。 */
  const GENRES = ['speech', 'song', 'news', 'book', 'unit'];
  const EXPLAIN_GENRE_RULES = {
    'book|ja|zh': '本句来自文学书籍：优先讲影响理解的助词、助动词和文语残留（如「である」「ぬ」「けり」）。',
    'book|ja|ja': '本句は文学作品の原文：理解に効く助詞・助動詞・文語の名残（「である」「ぬ」「けり」など）を優先して扱う。',
    'book|zh|zh': '本句来自中文文学作品：优先讲「的、了、在、把、被、过、吧」这类影响理解的虚词和句式。',
    'book|zh|ja': '本句は中国語の文学作品：理解に効く「的・了・在・把・被・過・吧」などの虚詞と構文を優先して扱う。',
    'news|ja|zh': '本句来自新闻：先讲清专有名词、数字和事实关系。',
    'news|ja|ja': '本句はニュース：固有名詞・数字・事実関係を正確に。',
    'news|zh|zh': '本句来自中文新闻：先讲清专有名词、数字和事实关系。',
    'news|zh|ja': '本句は中国語のニュース：固有名詞・数字・事実関係を正確に。',
    'unit|ja|zh': '本句是学习单元例句：围绕本单元的目标句型讲解。',
    'unit|ja|ja': '本句は学習ユニットの例文：このユニットの目標文法を中心に説明する。',
    'unit|zh|zh': '本句是学习单元例句：围绕本单元的目标句型讲解。',
    'unit|zh|ja': '本句は学習ユニットの例文：このユニットの目標文法を中心に説明する。',
    'song|ja|zh': '本句来自歌词：讲清省略、倒装和歌词特有的说法。',
    'song|ja|ja': '本句は歌詞：省略や倒置、歌詞特有の言い回しを説明する。',
    'song|zh|zh': '本句来自歌词：讲清省略、倒装和歌词特有的说法。',
    'song|zh|ja': '本句は歌詞：省略や倒置、歌詞特有の言い回しを説明する。'
  };
  function normalizeGenre(value) {
    const g = String(value || '').trim().toLowerCase();
    return GENRES.indexOf(g) >= 0 ? g : 'speech';
  }
  function explainGenreRule(genre, fromZh, explainZh) {
    const key = normalizeGenre(genre) + '|' + (fromZh ? 'zh' : 'ja') + '|' + (explainZh ? 'zh' : 'ja');
    return EXPLAIN_GENRE_RULES[key] || '';
  }

  function sysPrompt() {
    const base = explainLang() === 'ja' ? SYS_JA : SYS_ZH;
    const fromZh = document.documentElement.getAttribute('data-reader-lang') === 'zh';
    const rule = explainGenreRule('book', fromZh, explainLang() === 'zh');
    return rule ? base + '\n\n' + rule : base;
  }

  const CACHE_KEY = 'jp-explain-cache';
  const CACHE_MAX = 120;
  const TOPIC_MAX = 260;

  const KEY_PRESETS = ['deepseek', 'kimi', 'qwen', 'silicon', 'openai'];

  let ui = null;
  let qState = null;
  let current = null;
  let lastClick = null;
  let lastSel = null;
  let busy = false;
  let ctrl = null;
  let gen = 0;
  let lastResult = '';

  const base = () => (JP_LS.getItem('jp-ai-base') || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = () => JP_LS.getItem('jp-ai-model') || 'qwen2.5:7b-instruct';
  const apiKey = () => JP_LS.getItem('jp-ai-key') || '';
  const presetId = () => JP_LS.getItem('jp-ai-preset') || 'ollama';
  // server = 本站 Worker 代调（默认）；byok = 用户自己的模型 / Key（进阶）
  const modeKey = 'jp-ai-mode';
  const useServer = () => (JP_LS.getItem(modeKey) || 'server') !== 'byok';
  const apiBase = () => String(window.JP_API || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');
  const token = () => JP_LS.getItem('jp-token') || '';
  const needsKey = () => !useServer() && KEY_PRESETS.indexOf(presetId()) >= 0 && !apiKey();
  function chatEndpoint(v) {
    let u = String(v || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(u)) return u;
    return u.replace(/\/v1$/i, '') + '/v1/chat/completions';
  }

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function cacheGet(k) {
    try {
      const all = JSON.parse(JP_LS.getItem(CACHE_KEY) || '{}');
      const hit = all[k];
      return hit && hit.v ? hit.v : null;
    } catch (e) { return null; }
  }
  function cachePut(k, v) {
    try {
      const all = JSON.parse(JP_LS.getItem(CACHE_KEY) || '{}');
      all[k] = { t: Date.now(), v: v };
      const keys = Object.keys(all);
      if (keys.length > CACHE_MAX) {
        keys.sort((a, b) => (all[a].t || 0) - (all[b].t || 0));
        keys.slice(0, keys.length - CACHE_MAX).forEach(x => delete all[x]);
      }
      JP_LS.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (e) { /* 存不下就放弃缓存，不影响解析 */ }
  }

  function inRt(node) {
    for (let p = node.parentNode; p; p = p.parentNode) {
      if (p.nodeName === 'RT' || p.nodeName === 'RP') return true;
    }
    return false;
  }
  function blockText(el) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n => inRt(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.nodeValue);
    return out.join('').replace(/\s+/g, ' ').trim();
  }
  function blockOf(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return el && el.closest ? el.closest('p, h2') : null;
  }
  function selectionInput() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const box = document.createElement('div');
    box.appendChild(r.cloneContents());
    box.querySelectorAll('rt, rp').forEach(n => n.remove());
    const sentence = (box.textContent || '').replace(/\s+/g, ' ').trim();
    if (sentence.length < 2) return null;
    const block = blockOf(r.startContainer) || blockOf(r.endContainer);
    if (!block) return null;
    const blocks = Array.from(bookBlocks());
    const i = blocks.indexOf(block);
    return {
      sentence: sentence,
      before: i > 0 ? blockText(blocks[i - 1]) : '',
      after: i >= 0 && i + 1 < blocks.length ? blockText(blocks[i + 1]) : '',
      block: block.id || ''
    };
  }
  function resolveTarget() {
    const sel = selectionInput() || lastSel;
    if (sel) return sel;
    if (lastClick) {
      const t = TTS.getTarget(lastClick.x, lastClick.y);
      if (t) return t;
    }
    return TTS.getTarget();
  }

  function clip(s, n, fromEnd) {
    s = (s || '').trim();
    if (!s || s.length <= n) return s;
    return fromEnd ? '…' + s.slice(-n) : s.slice(0, n) + '…';
  }
  function buildPrompt(t) {
    const before = clip(t.before, TOPIC_MAX, true);
    const after = clip(t.after, TOPIC_MAX, false);
    const fragment = !/[。！？!?」』]$/.test((t.sentence || '').trim());
    if (explainLang() === 'ja') {
      return '<<<前の文>>>\n' + (before || '（なし）') +
        '\n\n<<<解説する文>>>\n' + t.sentence +
        '\n\n<<<次の文>>>\n' + (after || '（なし）') +
        (fragment ? '\n\n（注意：<<<解説する文>>> は文の途中です。この文だけを説明し、次の文と合わせないでください。）' : '');
    }
    return '<<<前一句>>>\n' + (before || '（无）') +
      '\n\n<<<要讲解的句子>>>\n' + t.sentence +
      '\n\n<<<后一句>>>\n' + (after || '（无）') +
      (fragment ? '\n\n（注意：<<<要讲解的句子>>> 是半句，只讲这一句本身，不要和后一句合并。）' : '');
  }

  function makeUI() {
    const panel = document.createElement('aside');
    panel.className = 'ai-panel';
    panel.id = 'aiPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '句子解析');
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML = `
      <div class="ai-head">
        <div class="study-tabs" role="tablist" aria-label="学习面板">
          <button type="button" data-study-tab="explain" aria-pressed="true">${UI.t('理解', '理解')}</button>
          <button type="button" data-study-tab="wb" aria-pressed="false">${UI.t('精读', '精読')}</button>
        </div>
        <span class="ai-status" id="aiStatus"></span>
        <span class="ai-quota" id="aiQuota"></span>
        <button class="ai-x" type="button" id="aiClose" title="关闭（Esc）">✕</button>
      </div>
      <div class="ai-target" id="aiTarget"></div>
      <div class="ai-body" id="aiBody"></div>
      <div class="ai-handoff ask-handoff" id="aiHandoff">
        <div class="ask-head">
          <h3>${UI.t('还有没听懂的？', 'まだわからない？')}</h3>
          <span class="ask-sub">${UI.t('双语助手 · 每天 20 问 · 登录后可用', 'バイリンガルアシスタント・一日20問・ログイン後')}</span>
        </div>
        <p class="ask-lead" id="askLead">${UI.t('把这一句和上面的讲解一起带过去，接着问语法、语气、例句或译法。', 'この文と上の解説を一緒に持っていって、文法やニュアンス、例文、訳し方を続けて聞けます。')}</p>
        <div class="ask-acts-row">
          <a class="ask-go" id="askGo" href="/assistant.html">${UI.t('问这一句 →', 'この文を聞く →')}</a>
          <a class="ask-alt" id="askPara" href="/assistant.html">${UI.t('问整段', '段落ごと聞く')}</a>
        </div>
        <p class="ask-note">${UI.t('助手只看到你带过去的内容，不检索整本书；回答一次给出整段。', 'アシスタントが見るのは持っていった内容だけ。本全体は検索しません。回答は一度にまとめて返ります。')}</p>
      </div>
      <div class="ai-foot">
        <button type="button" id="aiType" title="用这句练打字">${UI.t('练这句', 'この文を打つ')}</button>
        <button type="button" id="aiCopyQ" title="复制这段话，贴到任意 AI 网页" hidden>${UI.t('复制给外部 AI', '外部 AI にコピー')}</button>
        <button type="button" id="aiStop" style="display:none">停止</button>
        <button type="button" id="aiRetry" hidden>重试</button>
      </div>`;
    document.body.appendChild(panel);

    ui = {
      panel: panel,
      status: panel.querySelector('#aiStatus'),
      quota: panel.querySelector('#aiQuota'),
      target: panel.querySelector('#aiTarget'),
      body: panel.querySelector('#aiBody'),
      stopBtn: panel.querySelector('#aiStop'),
      retryBtn: panel.querySelector('#aiRetry'),
      copyQBtn: panel.querySelector('#aiCopyQ')
    };

    panel.querySelector('#aiClose').addEventListener('click', closePanel);
    panel.querySelector('#aiRetry').addEventListener('click', rerun);
    panel.querySelector('#aiCopyQ').addEventListener('click', copyQuestion);
    panel.querySelector('#aiType').addEventListener('click', () => goType());
    panel.querySelector('#askGo').addEventListener('click', ev => {
      ev.preventDefault();
      if (window.__readerAssist) window.__readerAssist.go('auto');
    });
    panel.querySelector('#askPara').addEventListener('click', ev => {
      ev.preventDefault();
      if (window.__readerAssist) window.__readerAssist.go('para');
    });
    ui.stopBtn.addEventListener('click', stop);
    const wbTab = panel.querySelector('[data-study-tab="wb"]');
    if (wbTab) {
      if (!JP_LS.getItem('jp-token')) wbTab.hidden = true;
      wbTab.addEventListener('click', () => { if (window.__studyTab) window.__studyTab('wb'); });
    }
  }

  function setStatus(s) { if (ui) ui.status.textContent = s; }
  /* 今日剩余次数：只显示，额度判定在服务端 */
  function paintQuota() {
    paintCopyQ();
    if (!ui || !ui.quota) return;
    if (!qState) { ui.quota.textContent = ''; return; }
    ui.quota.textContent = '讲解 ' + qState.explain.used + '/' + qState.explain.limit +
      ' · 翻译 ' + qState.translate.used + '/' + qState.translate.limit;
  }
  async function loadQuota() {
    if (!useServer() || !token()) { qState = null; paintQuota(); return; }
    try {
      const r = await fetch(apiBase() + '/ai-quota', { headers: { Authorization: 'Bearer ' + token() } });
      const d = await r.json().catch(() => ({}));
      if (d && d.ok && d.explain && d.translate) { qState = d; paintQuota(); }
    } catch (e) { }
  }

  /* ---------- W84：讲解脚注只留失败重试与复制给外部 AI；追问迁到助手独立页 ---------- */
  function readerTypingLang() {
    return document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja';
  }
  function goType(text) {
    const t = String(text == null ? (current && current.sentence) : text).replace(/\s+/g, ' ').trim();
    if (!t) return;
    location.href = '/typing.html?lang=' + readerTypingLang() + '&text=' + encodeURIComponent(t.slice(0, 300));
  }
  function setRetry(on) {
    if (ui && ui.retryBtn) ui.retryBtn.hidden = !on;
  }
  function paintCopyQ() {
    if (!ui || !ui.copyQBtn) return;
    ui.copyQBtn.hidden = !(!useServer() || !token());
  }
  function setBusy(on) {
    busy = on;
    if (!ui) return;
    ui.stopBtn.style.display = on ? '' : 'none';
    ui.body.classList.toggle('streaming', on);
  }

  function stop() {
    gen++;
    if (ctrl) { try { ctrl.abort(); } catch (e) { } ctrl = null; }
    if (busy) setBusy(false);
  }

  function rerun() {
    const sel = selectionInput() || lastSel;
    if (sel) {
      current = sel;
      ui.target.textContent = sel.sentence;
    }
    run(true);
  }

  async function run(force) {
    if (!current) return;
    lastResult = '';
    setRetry(false);
    paintCopyQ();
    if (needsKey()) {
      ui.body.textContent = '这个服务商要 API Key：打开阅读设置里的「连接设置」填写，再点「重试」。\n\n不想配 Key，就点「复制给外部 AI」，贴到任意 AI 网页。';
      setStatus('缺少 API Key');
      setRetry(true);
      return;
    }
    const t = current;
    const cacheKey = useServer()
      ? hash('server\u0000v' + PROMPT_VERSION + '\u0000' + explainLang() + '\u0000' + t.sentence + '\u0000' + t.before + '\u0000' + t.after)
      : hash(PROMPT_VERSION + '\u0000' + base() + '\u0000' + model() + '\u0000' + explainLang() + '\u0000' + t.sentence + '\u0000' + t.before + '\u0000' + t.after);
    if (!force) {
      const hit = cacheGet(cacheKey);
      if (hit) {
        ui.body.textContent = hit;
        lastResult = hit;
        setRetry(false);
        setStatus('缓存结果');
        return;
      }
    }

    if (useServer()) {
      if (!token()) {
        ui.body.textContent = '本站服务需要先登录。点页面右上角登录，把 ⚙ 里切成「我自己接模型」，或者点「复制给外部 AI」。';
        setStatus('需要登录');
        paintCopyQ();
        return;
      }
      stop();
      const mine = ++gen;
      ctrl = new AbortController();
      setBusy(true);
      ui.body.textContent = '';
      setStatus('正在解析…');
      try {
        const res = await fetch(apiBase() + '/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
          body: JSON.stringify({ text: t.sentence, before: t.before, after: t.after, kind: 'sentence', genre: 'book', explainLang: explainLang() }),
          signal: ctrl.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (res.status === 401) throw new Error('登录已过期，请重新登录');
          if (res.status === 429) throw new Error(data.error || '今天的次数用完了，明天再来');
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        if (mine !== gen) return;
        ui.body.textContent = data.reply;
        lastResult = data.reply || '';
        if (!data.degraded) cachePut(cacheKey, data.reply);
        if (!data.cached && qState) { qState.explain.used++; paintQuota(); }
        setRetry(!!data.degraded);
        setStatus(data.degraded ? '降级结果 · 可点「重试」' : (data.cached ? '缓存结果' : '解析完成 · 今天还剩 ' + data.remaining + ' 次'));
      } catch (e) {
        if (e && e.name === 'AbortError') { setStatus('已停止'); return; }
        lastResult = '';
        setRetry(true);
        ui.body.textContent = '解析失败：' + (e && e.message ? e.message : e);
        setStatus('失败');
      } finally {
        if (mine === gen) setBusy(false);
      }
      return;
    }

    stop();
    const my = ++gen;
    ctrl = new AbortController();
    setBusy(true);
    ui.body.textContent = '';
    setStatus('连接模型…');
    let out = '';
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey()) headers['Authorization'] = 'Bearer ' + apiKey();
      const res = await fetch(chatEndpoint(base()), {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          model: model(),
          stream: true,
          temperature: 0.2,
          messages: [
            { role: 'system', content: sysPrompt() },
            { role: 'user', content: buildPrompt(t) }
          ]
        }),
        signal: ctrl.signal
      });
      if (!res.ok) {
        const msg = (await res.text()).slice(0, 300);
        throw new Error('HTTP ' + res.status + ' ' + msg);
      }
      setStatus('解析中…');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const step = await reader.read();
        if (step.done) break;
        buf += dec.decode(step.value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            const d = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
            if (d) {
              out += d;
              ui.body.textContent = out;
              ui.body.scrollTop = ui.body.scrollHeight;
            }
          } catch (e) { /* 半行，等下一块 */ }
        }
      }
      if (my !== gen) return;
      if (out.trim()) {
        cachePut(cacheKey, out);
        lastResult = out;
        setRetry(false);
        setStatus('完成');
      } else {
        setRetry(true);
        setStatus('模型没有返回内容，检查模型名是否正确');
      }
    } catch (e) {
      if (my !== gen) return;
      if (e.name === 'AbortError') { setStatus('已停止'); return; }
      lastResult = '';
      setRetry(true);
      const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(base());
      ui.body.textContent = local
        ? '解析失败：' + e.message + '\n\n检查清单：\n' +
          '1. Ollama 是否在运行（托盘有羊驼图标，或终端执行 ollama list）\n' +
          '2. 模型是否已下载：ollama list 里要有 ' + model() + '\n' +
          '3. 是否允许网页访问：启动 Ollama 前设置 OLLAMA_ORIGINS=*\n' +
          '4. 地址是否正确：' + base()
        : '解析失败：' + e.message + '\n\n检查清单：\n' +
          '1. API Key 是否正确（到阅读设置里的「连接设置」重新填写；401/403 多半是这个）\n' +
          '2. 浏览器直连是否被服务商拦截（CORS）：DeepSeek、通义等常见，需要 Worker 反代，或改用「复制给外部 AI」\n' +
          '3. 地址和模型名是否正确：' + base() + ' / ' + model() + '\n' +
          '4. 账户余额是否足够';
      setStatus('出错了');
    } finally {
      if (my === gen) setBusy(false);
    }
  }

  function copyQuestion() {
    if (!current) { setStatus('先选一句，再复制。'); return; }
    copyTextContent(sysPrompt() + '\n\n' + buildPrompt(current), '已复制。贴到任意 AI 网页。');
  }
  function copyTextContent(txt, okMsg) {
    const done = () => setStatus(okMsg);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(() => fallbackCopy(txt, done));
    } else {
      fallbackCopy(txt, done);
    }
  }
  function fallbackCopy(txt, done) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { setStatus('复制失败'); }
    ta.remove();
  }

  function openPanel(target) {
    if (!ui) makeUI();
    if (typeof window.closeToolSheet === 'function') window.closeToolSheet();
    if (document.body.classList.contains('wb-open') && typeof window.__wbClose === 'function') {
      window.__wbClose();
    }
    ui.panel.classList.add('open');
    ui.panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ai-open', 'explain-open');
    /* 桌面：控制台停到理解面板左侧 */
    if (typeof window.__dockCluster === 'function') window.__dockCluster(ui.panel);
    const t = target || resolveTarget();
    if (!t) {
      current = null;
      lastResult = '';
      ui.target.textContent = '';
      ui.body.textContent = '点一下句子，再点「解」。或者先选中文字。';
      setStatus('');
      setRetry(false);
      if (window.__readerAssist) window.__readerAssist.updateHandoff();
      return;
    }
    current = t;
    lastResult = '';
    ui.target.textContent = t.sentence;
    if (window.__readerAssist) window.__readerAssist.updateHandoff();
    run(false);
    loadQuota();
  }
  function closePanel() {
    stop();
    document.body.classList.remove('ai-open', 'explain-open');
    if (typeof window.__undockCluster === 'function') window.__undockCluster();
    if (ui) {
      ui.panel.classList.remove('open');
      ui.panel.setAttribute('aria-hidden', 'true');
    }
  }

  document.addEventListener('mouseup', ev => {
    const t = ev.target;
    if (!t || !t.closest) return;
    // 只有点在正文块上才记录；点工具按钮 / 面板不能覆盖上一次的句子位置
    if (t.closest('.toolbar, .ai-panel, .read-cluster, .book-back, .ui-switch, .skip-link, .read-progress')) return;
    if (!t.closest('p, h2')) return;
    lastClick = { x: ev.clientX, y: ev.clientY };
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) lastSel = null;
  });
  document.addEventListener('selectionchange', () => {
    const sel = selectionInput();
    if (sel) lastSel = sel;
    if (window.__readerAssist && ui && ui.panel.classList.contains('open')) window.__readerAssist.updateHandoff();
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || !ui || !ui.panel.classList.contains('open')) return;
    closePanel();
  });

  return {
    toggle() {
      if (!ui) makeUI();
      if (!ui.panel.classList.contains('open')) { openPanel(); return; }
      const t = resolveTarget();
      if (!t) {
        setStatus('先选一句。');
        return;
      }
      current = t;
      ui.target.textContent = t.sentence;
      run(false);
    },
    open: openPanel,
    /* W36：工作台按句讲解，直接给目标，不依赖页面选区 */
    openWith(t) {
      if (typeof t === 'string') t = { sentence: t, before: '', after: '', block: '' };
      if (t && t.sentence) openPanel(t);
    },
    /* W84：助手交接读当前面板状态与选区 */
    info() {
      return {
        open: !!(ui && ui.panel.classList.contains('open')),
        sentence: (current && current.sentence) || '',
        block: (current && current.block) || '',
        explanation: lastResult || ''
      };
    },
    selection() {
      const s = selectionInput();
      return s ? { text: s.sentence, before: s.before, after: s.after, block: s.block || '' } : null;
    },
    close: closePanel
  };
})();

/* 2026-12-11：阅读页不再有选中浮动条。
   __JP_SELBAR 仍要置位：TTS 的 showRangeAction() 见到它就不再单独浮「设为朗读范围」。 */
window.__JP_SELBAR = true;

/* ---------- 精读工作台（W36）----------
   阅读页选段 → 句子队列切片 → 播放 / 循环 / 译 / 解。
   只读 TTS 的 blockRange / setBlockRange / setCursor，不改朗读内核。
*/
const WB = (() => {
  const BOOK = document.body.getAttribute('data-book') || location.pathname;
  const KEY = 'jp-wb:' + BOOK;
  const TR_KEY = 'jp-wb-tr';
  const TR_MAX = 2000;
  const LANG = document.documentElement.getAttribute('data-reader-lang') || 'ja';
  const MAX_BLOCKS = 20;

  let panel = null, listEl = null, statusEl = null, rangeEl = null;
  let playBtn = null, transBtn = null;
  let items = [], trOn = false, busy = false, lastA = 0, lastB = 0;
  /* 进精读前用户的三档选择；退出时恢复（不写 jp-read-mode） */
  let modeBeforeWb = '';
  /* 当前标了 .wb-in-range 的段落，退出时只清这一小段，不遍历整本书 */
  let markedBlocks = [];

  const T = (zh, ja) => document.documentElement.getAttribute('data-ui-lang') === 'ja' ? ja : zh;
  const setStatus = t => { if (statusEl) statusEl.textContent = t || ''; };
  const apiBase = () => String(window.JP_API || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');

  function closestBlock(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const b = el && el.closest ? el.closest('p, h2') : null;
    if (!b || !b.closest) return null;
    if (b.closest('.ai-panel, .wb-panel, .toolbar, .jp-btip')) return null;
    return b;
  }

  function selectionBlocks() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const all = bookBlocks();
    const a0 = closestBlock(sel.getRangeAt(0).startContainer);
    const b0 = closestBlock(sel.getRangeAt(0).endContainer) || a0;
    if (!a0) return null;
    let a = all.indexOf(a0), b = all.indexOf(b0);
    if (a < 0) return null;
    if (b < a) { const t = a; a = b; b = t; }
    return { a: a, b: Math.min(b, a + MAX_BLOCKS - 1) };
  }

  function loadState() {
    try { return JSON.parse(JP_LS.getItem(KEY) || '{}'); } catch (e) { return {}; }
  }
  function saveState() {
    try { JP_LS.setItem(KEY, JSON.stringify({ a: lastA, b: lastB, tr: trOn })); } catch (e) { }
  }

  /* ---- 译文本机缓存 ---- */
  /* 缓存键只带这一句命中的术语：改一个译名，只失效含这个词的句子 */
  function termsTag(text) {
    const s = getTerms();
    if (!s) return '';
    const hit = [];
    for (const line of s.split('\n')) {
      if (!line) continue;
      const k = line.indexOf('=') >= 0 ? line.split('=')[0] : line.split('|')[0];
      if (k && text.indexOf(k) >= 0) hit.push(line);
    }
    return hit.join('\n');
  }
  const trKey = t => fnv('tr|' + termsTag(t) + '|' + t);

  function fnv(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function trAll() { try { return JSON.parse(JP_LS.getItem(TR_KEY) || '{}'); } catch (e) { return {}; } }
  function trGet(k) { const v = trAll()[k]; return v && v.v ? v.v : ''; }
  function trPut(k, v) {
    try {
      const all = trAll();
      all[k] = { t: Date.now(), v: String(v) };
      const ks = Object.keys(all);
      if (ks.length > TR_MAX) {
        ks.sort((x, y) => (all[x].t || 0) - (all[y].t || 0));
        ks.slice(0, ks.length - TR_MAX).forEach(x => delete all[x]);
      }
      JP_LS.setItem(TR_KEY, JSON.stringify(all));
    } catch (e) { }
  }

  function splitLong(text) {
    if (text.length <= 1000) return [text];
    const out = [];
    let rest = text;
    while (rest.length > 1000) {
      let cut = -1;
      for (let i = 1000; i >= 600; i--) {
        if ('。！？!?、，'.indexOf(rest[i]) >= 0) { cut = i + 1; break; }
      }
      if (cut < 0) cut = 1000;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) out.push(rest);
    return out;
  }

  function applyTr() {
    document.body.classList.toggle('wb-tr-on', trOn);
    if (transBtn) transBtn.setAttribute('aria-pressed', String(trOn));
    items.forEach(it => {
      const row = listEl.querySelector('.wb-item[data-i="' + it.i + '"] .wb-zh');
      const v = trGet(trKey(it.text));
      if (row && v) row.textContent = v;
    });
  }

  function paint() {
    const P = window.JPPlayer;
    const snap = P && P.snapshot ? P.snapshot() : null;
    const gi = snap ? snap.idx : -1;
    if (playBtn) {
      const on = !!(snap && snap.status === 'playing');
      playBtn.setAttribute('data-playing', on ? '1' : '0');
      playBtn.setAttribute('aria-label', on ? T('暂停', '一時停止') : T('播放', '再生'));
      playBtn.setAttribute('title', on ? T('暂停', '一時停止') : T('播放', '再生'));
    }
    if (!listEl) return;
    listEl.querySelectorAll('.wb-item').forEach(el => {
      const on = Number(el.dataset.i) === gi;
      el.classList.toggle('is-cur', on);
      if (on && panel && panel.classList.contains('open') && el.scrollIntoView) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  /* 公共书的假名在构建期就写进了段落，工作台按句子的字符区间把那段 ruby 取出来；
     运行期注音的书（我的书）段落里没有 ruby，返回空串，交给注音引擎补。 */
  function offsetPoint(root, offset) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement && n.parentElement.closest('rt'))
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    let pos = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const len = n.nodeValue.length;
      if (offset <= pos + len) return { n, o: offset - pos };
      pos += len;
    }
    return null;
  }
  function rubyHtml(it) {
    if (LANG !== 'ja' || !it.el || typeof it.start !== 'number') return '';
    if (!it.el.querySelector('rt')) return '';
    try {
      const a = offsetPoint(it.el, it.start);
      const b = offsetPoint(it.el, it.end);
      if (!a || !b) return '';
      const r = document.createRange();
      r.setStart(a.n, a.o);
      r.setEnd(b.n, b.o);
      const box = document.createElement('div');
      box.appendChild(r.cloneContents());
      return box.innerHTML;
    } catch (e) { return ''; }
  }

  function render() {
    listEl.innerHTML = '';
    items.forEach((it, li) => {
      const row = document.createElement('li');
      row.className = 'wb-item';
      row.dataset.i = String(it.i);
      const text = document.createElement('span');
      text.className = 'wb-text';
      const ruby = rubyHtml(it);
      if (ruby) text.innerHTML = ruby; else text.textContent = it.text;
      row.appendChild(text);
      const zh = document.createElement('div');
      zh.className = 'wb-zh';
      zh.setAttribute('data-no-tts', '');
      const cached = trGet(trKey(it.text));
      if (cached) zh.textContent = cached;
      row.appendChild(zh);
      if (LANG === 'ja') {
        const ask = document.createElement('button');
        ask.type = 'button';
        ask.className = 'wb-ask';
        ask.textContent = '解';
        ask.setAttribute('aria-label', T('讲解这一句', 'この文を解説'));
        ask.dataset.li = String(li);
        row.appendChild(ask);
        const typeBtn = document.createElement('button');
        typeBtn.type = 'button';
        typeBtn.className = 'wb-ask wb-type';
        typeBtn.textContent = '打';
        typeBtn.setAttribute('aria-label', T('用这句练打字', 'この文でタイピング'));
        typeBtn.dataset.li = String(li);
        row.appendChild(typeBtn);
      }
      listEl.appendChild(row);
    });
    paint();
    /* 重新渲染出的是新节点，注音引擎的观测要补一遍。 */
    if (window.RUBY_RUNTIME && RUBY_RUNTIME.isOn() && RUBY_RUNTIME.refresh) RUBY_RUNTIME.refresh();
  }

  function askItem(li) {
    const it = items[li];
    if (!it || LANG !== 'ja') return;
    if (typeof EXPLAIN === 'undefined' || !EXPLAIN.openWith) return;
    EXPLAIN.openWith({
      sentence: it.text,
      before: li > 0 ? items[li - 1].text : '',
      after: li + 1 < items.length ? items[li + 1].text : '',
      block: ''
    });
  }

  function post(path, body) {
    return fetch(apiBase() + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (JP_LS.getItem('jp-token') || '')
      },
      body: JSON.stringify(body)
    }).then(r => r.json().catch(() => ({}))).then(d => d || {}).catch(() => ({ ok: false }));
  }

  /* ---- 译名约定（W41）：和正文译文共用 jp-terms:<书名>，抽一次就够 ---- */
  const TERMS_KEY = 'jp-terms:' + BOOK;
  let termsMem = '';
  function getTerms() {
    if (termsMem) return termsMem;
    /* 本机改过的译名优先于构建期术语表（jp-terms:<书名>），没有再读 window.JP_TERMS */
    try { termsMem = JP_LS.getItem(TERMS_KEY) || ''; } catch (e) { termsMem = ''; }
    if (!termsMem && window.JP_TERMS) termsMem = String(window.JP_TERMS);
    return termsMem;
  }
  /* 采样随书长放大：≤6000 字整篇送，长篇按八分之一给预算、封顶 12000 字；
     候选词按全书分成若干段各挑一个，按分数排序（与 translate_public.py 一致） */
  function samplePlan(n) {
    const text = n <= 6000 ? n : Math.min(12000, Math.max(4000, Math.floor(n / 8)));
    const windows = Math.max(1, Math.min(24, Math.round(text / 300)));
    const size = Math.max(200, Math.floor(text / windows));
    const rows = Math.max(12, Math.min(60, Math.round(text / 250)));
    return { windows: windows, size: size, rows: rows };
  }
  function glossarySample(texts) {
    const all = texts.join('\n');
    const plan = samplePlan(all.length);
    const spans = [];
    if (all.length <= plan.size || plan.windows <= 1) spans.push([0, all.length]);
    else {
      const step = (all.length - plan.size) / (plan.windows - 1);
      for (let i = 0; i < plan.windows; i++) {
        const a = Math.floor(step * i);
        spans.push([a, a + plan.size]);
      }
    }
    const out = ['【正文摘录】' + '\n' + spans.map(s => all.slice(s[0], s[1])).join('\n')];
    const found = {};
    [[3, /[一-龥]{2,8}(?=さん|君|ちゃん|氏|先生|様|殿)/g],
     [2, /[一-龥]{2,8}(?=市|町|村|県|駅|山|川|寺|神社|公園|海岸)/g],
     [1, /[ァ-ヶー]{2,10}/g]].forEach(function (p) {
      let m;
      while ((m = p[1].exec(all))) {
        const w = m[0];
        if (/^(.)\1+$/.test(w)) continue;
        const c = found[w];
        if (c) { c.n++; c.first = Math.min(c.first, m.index); c.w = Math.max(c.w, p[0]); }
        else found[w] = { first: m.index, n: 1, w: p[0] };
      }
    });
    const names = Object.keys(found);
    const score = c => c.w * 2 + Math.min(c.n, 30) / 3;
    const keep = names.filter(function (w) {
      const c = found[w];
      if (!(c.w === 3 && c.n >= 2) && !(c.w === 2 && c.n >= 2) && !(c.w === 1 && c.n >= 3)) return false;
      return !names.some(o => o !== w && o.length < w.length && w.slice(-o.length) === o);
    });
    const buckets = new Array(plan.rows).fill(null);
    keep.forEach(function (w) {
      const c = found[w];
      const b = Math.min(plan.rows - 1, Math.floor(c.first * plan.rows / Math.max(1, all.length)));
      if (!buckets[b] || score(c) > score(buckets[b].c)) buckets[b] = { w: w, c: c };
    });
    const words = buckets.filter(Boolean)
      .sort((a, b) => score(b.c) - score(a.c))
      .map(r => r.w);
    if (words.length) out.push('【候选词】' + '\n' + words.join('、'));
    return out.join('\n');
  }
  function ensureTerms() {
    const had = getTerms();
    if (had) return Promise.resolve(had);
    const texts = Array.prototype.slice
      .call(document.querySelectorAll('main p, main h2'))
      .map(el => (el.textContent || '').trim()).filter(Boolean);
    if (!texts.length) return Promise.resolve('');
    const sample = glossarySample(texts);
    return post('/translate-glossary', { texts: [sample] }).then(d => {
      if (d && d.ok && d.terms) {
        termsMem = String(d.terms);
        try { JP_LS.setItem(TERMS_KEY, termsMem); } catch (e) { }
      }
      return termsMem;
    });
  }

  function sendUnits(units, terms) {
    const cues = units.map((u, k) => ({ i: k, text: u.text }));
    return post('/translate-track', { cues: cues, to: 'zh', terms: terms || '', genre: 'book' }).then(d => {
      if (!d || !d.ok) return { ok: false, error: (d && d.error) || '' };
      const got = new Map();
      (d.translations || []).forEach(x => {
        const u = units[x.i | 0];
        if (u && x.text) got.set(u.item.i + '|' + u.part, String(x.text));
      });
      return { ok: true, got: got };
    });
  }

  /* 整块 → 二分重试 → 逐句兜底（单次最多补 10 句），和精听页一致 */
  function translateUnits(units, terms, depth, got, singles) {
    return sendUnits(units, terms).then(res => {
      if (res.ok) res.got.forEach((v, k) => got.set(k, v));
      else if (res.error) return;
      const left = units.filter(u => !got.has(u.item.i + '|' + u.part));
      if (!left.length) return;
      if (depth < 3 && left.length > 3) {
        const mid = Math.ceil(left.length / 2);
        return translateUnits(left.slice(0, mid), terms, depth + 1, got, singles)
          .then(() => translateUnits(left.slice(mid), terms, depth + 1, got, singles));
      }
      return left.reduce((p, u) => p.then(() => {
        if (singles.n >= 10) return;
        singles.n++;
        return sendUnits([u], terms).then(r => {
          if (r.ok) r.got.forEach((v, k) => got.set(k, v));
        });
      }), Promise.resolve());
    });
  }

  function runTranslate(list) {
    if (busy) return;
    const units = [];
    list.forEach(it => {
      splitLong(it.text).forEach((part, k) => units.push({ item: it, part: k, text: part }));
    });
    const total = new Map();
    units.forEach(u => total.set(u.item.i, (total.get(u.item.i) || 0) + 1));
    const chunks = [];
    let cur = [], chars = 0;
    units.forEach(u => {
      if (cur.length >= 100 || chars + u.text.length > 4500) { chunks.push(cur); cur = []; chars = 0; }
      cur.push(u);
      chars += u.text.length;
    });
    if (cur.length) chunks.push(cur);

    const got = new Map();
    const singles = { n: 0 };
    busy = true;
    setStatus(T('整理译名……', '訳名を整理しています……'));
    ensureTerms().then(terms => {
      setStatus(T('翻译中……', '翻訳中……'));
      return chunks.reduce(
        (p, chunk) => p.then(() => translateUnits(chunk, terms, 0, got, singles)),
        Promise.resolve()
      );
    }).then(() => {
      items.forEach(it => {
        const n = total.get(it.i) || 0;
        if (!n) return;
        let join = '';
        for (let k = 0; k < n; k++) join += got.get(it.i + '|' + k) || '';
        if (join && join.length >= it.text.length * 0.4) trPut(trKey(it.text), join);
      });
      busy = false;
      applyTr();
      saveState();
      const miss = units.filter(u => !got.has(u.item.i + '|' + u.part)).length;
      setStatus(miss ? T('有 ' + miss + ' 句没对上，再点一次重试', miss + ' 文が合いませんでした')
                     : T('译文已就绪', '訳は準備できています'));
    }).catch(() => {
      busy = false;
      setStatus(T('翻译失败，稍后再试', '翻訳に失敗しました'));
    });
  }

  function toggleTrans() {
    if (LANG !== 'ja') return;
    if (trOn) { trOn = false; applyTr(); saveState(); return; }
    trOn = true;
    applyTr();
    saveState();
    const missing = items.filter(it => !trGet(trKey(it.text)));
    if (!missing.length) { setStatus(T('译文已就绪', '訳は準備できています')); return; }
    if (!JP_LS.getItem('jp-token')) { setStatus(T('译需要先登录', '訳にはログインが必要です')); return; }
    runTranslate(missing);
  }

  /* 译名改了：旧键不再命中，清掉面板里的译文再按新键取；没变的句子在服务端命中缓存 */
  function retranslate() {
    if (LANG !== 'ja') return;
    Array.prototype.forEach.call(listEl.querySelectorAll('.wb-zh'), el => { el.textContent = ''; });
    const missing = items.filter(it => !trGet(trKey(it.text)));
    if (!missing.length) return;
    if (!trOn) { setStatus(T('已保存，开「译」后生效', '保存しました。「訳」で反映されます')); return; }
    if (!JP_LS.getItem('jp-token')) { setStatus(T('译需要先登录', '訳にはログインが必要です')); return; }
    runTranslate(missing);
  }

  function makeUI() {
    panel = document.createElement('aside');
    panel.className = 'wb-panel';
    panel.id = 'wbPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', T('精读工作台', '精読ワークベンチ'));
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML =
      '<div class="wb-head"><div class="study-tabs" role="tablist" aria-label="' + T('学习面板', '学習パネル') + '">' +
      '<button type="button" data-study-tab="explain" aria-pressed="false">' + T('理解', '理解') + '</button>' +
      '<button type="button" data-study-tab="wb" aria-pressed="true">' + T('精读', '精読') + '</button>' +
      '</div>' +
      '<span class="wb-status" id="wbStatus"></span>' +
      (LANG === 'ja' ? '<button class="wb-x" type="button" id="wbTermsBtn" aria-label="' + T('译名约定', '訳名の取り決め') + '" title="' + T('译名约定', '訳名の取り決め') + '">名</button>' : '') +
      '<button class="wb-x" type="button" id="wbClose" aria-label="' + T('关闭', '閉じる') + '">✕</button></div>' +
      '<div class="wb-range" id="wbRange"></div>' +
      (LANG === 'ja'
        ? '<div class="wb-terms" id="wbTerms" hidden>' +
          '<label for="wbTermsInput">' + T('译名约定（只存本机）', '訳名の取り決め（この端末のみ）') + '</label>' +
          '<textarea id="wbTermsInput" rows="7" spellcheck="false" placeholder="' + T('原文=译文，一行一条', '原文=訳，一行ずつ') + '"></textarea>' +
          '<div class="wb-row"><button type="button" id="wbTermsSave">' + T('保存', '保存') + '</button>' +
          '<button type="button" id="wbTermsReset">' + T('恢复默认', '既定に戻す') + '</button></div>' +
          '<p class="wb-hint">' + T('改完只重译含这些词的句子，其余命中缓存。', '変えた語を含む文だけ訳し直します。') + '</p>' +
        '</div>' : '') +
      '<ol class="wb-list" id="wbList"></ol>' +
      '<div class="wb-foot">' +
      '<div class="wb-grid">' +
      '<button type="button" id="wbPrev" aria-label="' + T('上一句', '前の文') + '" title="' + T('上一句', '前の文') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 5v14l-9-7z" fill="currentColor" stroke="none"/><rect x="5" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"/></svg></button>' +
      '<button type="button" class="wb-play" id="wbPlay" data-playing="0" aria-label="' + T('播放', '再生') + '" title="' + T('播放 / 暂停', '再生 / 一時停止') + '">' +
      '<svg class="wb-i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5v11l9-5.5z" fill="currentColor" stroke="none"/></svg>' +
      '<svg class="wb-i-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="6" width="3.4" height="12" rx="1" fill="currentColor" stroke="none"/><rect x="13.6" y="6" width="3.4" height="12" rx="1" fill="currentColor" stroke="none"/></svg></button>' +
      '<button type="button" id="wbNext" aria-label="' + T('下一句', '次の文') + '" title="' + T('下一句', '次の文') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5v14l9-7z" fill="currentColor" stroke="none"/><rect x="16.6" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"/></svg></button>' +
      '<button type="button" id="wbStop" aria-label="' + T('停止', '停止') + '" title="' + T('停止', '停止') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/></svg></button>' +
      (LANG === 'ja' ? '<button type="button" id="wbTrans" aria-pressed="false" aria-label="' + T('译', '訳') + '" title="' + T('译这一段', 'この段落を訳す') + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h7M7.5 5v2.2c0 2.8-1.6 5-3.5 6.3"/><path d="M5.2 9.5c1 1.9 2.6 3.3 4.4 4.1"/><path d="M13 19l3.4-9.5L20 19"/><path d="M14.3 15.6h4.6"/></svg></button>' : '') +
      '</div>' +
      '</div>';
    document.body.appendChild(panel);

    listEl = panel.querySelector('#wbList');
    statusEl = panel.querySelector('#wbStatus');
    rangeEl = panel.querySelector('#wbRange');
    playBtn = panel.querySelector('#wbPlay');
    transBtn = panel.querySelector('#wbTrans');

    panel.querySelector('#wbClose').addEventListener('click', close);
    panel.querySelector('#wbPrev').addEventListener('click', () => { if (window.JPPlayer) JPPlayer.prev(); });
    panel.querySelector('#wbNext').addEventListener('click', () => { if (window.JPPlayer) JPPlayer.next(); });
    panel.querySelector('#wbStop').addEventListener('click', () => { if (window.JPPlayer) JPPlayer.stop(); });
    playBtn.addEventListener('click', () => {
      if (!window.JPPlayer) return;
      const st = JPPlayer.snapshot().status;
      if (st === 'playing' || st === 'gap') JPPlayer.pause(); else JPPlayer.play();
    });
    if (transBtn) transBtn.addEventListener('click', toggleTrans);
    /* 译名约定：工作台里的选项，改完只重译集里含这些词的句子 */
    const termsBtn = panel.querySelector('#wbTermsBtn');
    if (termsBtn) termsBtn.addEventListener('click', () => {
      const box = panel.querySelector('#wbTerms');
      if (!box) return;
      box.hidden = !box.hidden;
      termsBtn.setAttribute('aria-pressed', String(!box.hidden));
      if (!box.hidden) {
        const ta = panel.querySelector('#wbTermsInput');
        ta.value = getTerms() || '';
        ta.focus();
      }
    });
    const termsSave = panel.querySelector('#wbTermsSave');
    if (termsSave) termsSave.addEventListener('click', () => {
      const ta = panel.querySelector('#wbTermsInput');
      const v = ((ta && ta.value) || '').trim();
      try { if (v) JP_LS.setItem(TERMS_KEY, v); else JP_LS.removeItem(TERMS_KEY); } catch (e) {}
      termsMem = v || (window.JP_TERMS ? String(window.JP_TERMS) : '');
      panel.querySelector('#wbTerms').hidden = true;
      retranslate();
    });
    const termsReset = panel.querySelector('#wbTermsReset');
    if (termsReset) termsReset.addEventListener('click', () => {
      try { JP_LS.removeItem(TERMS_KEY); } catch (e) {}
      termsMem = window.JP_TERMS ? String(window.JP_TERMS) : '';
      const ta = panel.querySelector('#wbTermsInput');
      if (ta) ta.value = termsMem;
      retranslate();
    });

    /* 理解标签：把工作台当前这一句交给右侧讲解，面板由 EXPLAIN 接管 */
    const explainTab = panel.querySelector('[data-study-tab="explain"]');
    if (explainTab) explainTab.addEventListener('click', () => {
      if (typeof EXPLAIN === 'undefined') return;
      const row = listEl.querySelector('.wb-item.is-cur') || listEl.querySelector('.wb-item');
      const gi = row ? Number(row.dataset.i) : (items[0] ? items[0].i : 0);
      const pos = Math.max(0, items.findIndex(x => x.i === gi));
      const it = items[pos];
      if (!it) { EXPLAIN.open(); return; }
      EXPLAIN.openWith({
        sentence: it.text,
        before: pos > 0 ? items[pos - 1].text : '',
        after: pos + 1 < items.length ? items[pos + 1].text : ''
      });
    });

    listEl.addEventListener('click', ev => {
      const typeBtn = ev.target.closest && ev.target.closest('.wb-type');
      if (typeBtn) {
        ev.stopPropagation();
        const it = items[Number(typeBtn.dataset.li) || 0];
        if (it && it.text) location.href = '/typing.html?lang=ja&text=' + encodeURIComponent(it.text.slice(0, 300));
        return;
      }
      const ask = ev.target.closest && ev.target.closest('.wb-ask');
      if (ask) { ev.stopPropagation(); askItem(Number(ask.dataset.li) || 0); return; }
      const row = ev.target.closest && ev.target.closest('.wb-item');
      if (!row || !window.JPPlayer) return;
      JPPlayer.seek(Number(row.dataset.i) || 0);
    });

    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && panel.classList.contains('open')) close();
    });

    if (window.JPPlayer) {
      JPPlayer.on('sentence', paint);
      JPPlayer.on('statechange', paint);
      JPPlayer.on('policy', paint);
    }
  }

  function openRange(a, b) {
    if (typeof TTS === 'undefined' || !TTS.setBlockRange) return false;
    if (!panel) makeUI();
    if (typeof window.closeToolSheet === 'function') window.closeToolSheet();
    if (typeof EXPLAIN !== 'undefined' && EXPLAIN.close) EXPLAIN.close();
    const r = TTS.setBlockRange(a, b);
    if (!r || !r.items.length) { setStatus(T('这几段取不到句子，换一段试试', 'この段落から文が取れません')); return false; }
    items = r.items;
    lastA = a;
    lastB = b;
    /* 2026-12-11：进工作面先停住声音。正在读的句子在选段里就留在原句，不在才移到段首，
       避免「声音在别处、高亮在段首」的错位。 */
    let at = r.start;
    if (window.JPPlayer) {
      const st = JPPlayer.snapshot();
      if (st.status === 'playing' || st.status === 'gap') JPPlayer.pause();
      if (st.idx >= r.start && st.idx <= r.end) at = st.idx;
    }
    TTS.setCursor(at);
    render();
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('wb-open');
    /* 2026-12-11：精读默认落在读档，退出恢复原档；只改本机当前态，不写默认值 */
    if (window.__readMode && window.__readMode.get() !== 'read') {
      modeBeforeWb = window.__readMode.get();
      window.__readMode.apply('read', false);
    }
    /* 非选段正文退到背景，选段保持原样；只标选段内的几个块，不遍历整本书 */
    markedBlocks.forEach(el => el.classList.remove('wb-in-range'));
    markedBlocks = [];
    const allBlocks = bookBlocks();
    for (let i = Math.max(0, a); i <= b && i < allBlocks.length; i++) {
      allBlocks[i].classList.add('wb-in-range');
      markedBlocks.push(allBlocks[i]);
    }
    /* 浮动控制台没被用户拖过时，停到面板左侧 */
    if (typeof window.__dockCluster === 'function') window.__dockCluster(panel);
    const rcBtn = document.getElementById('rcStudy');
    if (rcBtn) rcBtn.setAttribute('aria-pressed', 'true');
    rangeEl.textContent = T('精读 · 第 ' + (a + 1) + '–' + (b + 1) + ' 段 · ' + items.length + ' 句',
                             '精読・第 ' + (a + 1) + '–' + (b + 1) + ' 段落・' + items.length + ' 文');
    if (trOn) applyTr();
    setStatus('');
    paint();
    saveState();
    return true;
  }

  function openSelection() {
    const r = selectionBlocks();
    if (!r) return false;
    return openRange(r.a, r.b);
  }

  /* 当前句所在段；没在朗读时取视口里第一段正文（跳过章题）。返回 -1 表示没找到。 */
  function currentBlockIndex() {
    const all = bookBlocks();
    let i = -1;
    const hl = document.querySelector('.tts-hl');
    if (hl) {
      const el = hl.closest('p, h2');
      if (el) i = all.indexOf(el);
    }
    if (i < 0) {
      i = all.findIndex(el => {
        if (el.tagName !== 'P') return false;
        const r = el.getBoundingClientRect();
        return r.bottom > 80 && r.top < innerHeight - 140;
      });
    }
    if (i < 0) {
      i = all.findIndex(el => {
        const r = el.getBoundingClientRect();
        return r.bottom > 80 && r.top < innerHeight - 140;
      });
    }
    return i;
  }

  /* 公开入口：朗读控制条上的「精读」。有选区用选区，否则取当前朗读句所在段，
     都没在朗读时取视口里第一段。 */
  function openHere() {
    if (openSelection()) return true;
    const i = currentBlockIndex();
    return openRange(i < 0 ? 0 : i, i < 0 ? 0 : i);
  }
  const rcStudy = document.getElementById('rcStudy');
  if (rcStudy) {
    /* 精读工作台只给已登记用户（2026-12-08 口径）；游客的阅读页只留基础朗读 */
    let hasToken = false;
    try { hasToken = !!JP_LS.getItem('jp-token'); } catch (e) { }
    if (!hasToken) rcStudy.hidden = true;
    else rcStudy.addEventListener('click', () => {
      /* 2026-12-11：控制台上的「精读」是开 / 关，不是每次重开 */
      if (document.body.classList.contains('wb-open')) {
        if (typeof WB !== 'undefined' && WB.close) WB.close();
        return;
      }
      openHere();
    });
  }
  /* 2026-12-11：控制台第四行补「译」「解」。有选区用选区，没有就作用于当前句 /
     屏幕里第一段；和「精读」同一套目标规则。 */
  const rcTrans = document.getElementById('rcTrans');
  if (rcTrans) rcTrans.addEventListener('click', () => {
    if (typeof READER_ZH === 'undefined' || !READER_ZH.translateBlock) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim().length >= 2) {
      READER_ZH.translateSelection();
      return;
    }
    const i = currentBlockIndex();
    if (i >= 0) READER_ZH.translateBlock(i);
  });
  const rcExplain = document.getElementById('rcExplain');
  if (rcExplain) rcExplain.addEventListener('click', () => {
    if (typeof EXPLAIN === 'undefined' || !EXPLAIN.toggle) return;
    /* 没选区也没高亮句时，先把游标放到当前段第一句，讲解才有目标 */
    const sel = window.getSelection();
    if (!(sel && !sel.isCollapsed && String(sel).trim().length >= 2)
      && !document.querySelector('.tts-hl')) {
      const i = currentBlockIndex();
      if (i >= 0) {
        const r = TTS.blockRange(i, i);
        if (r && r.start != null) TTS.setCursor(r.start);
      }
    }
    EXPLAIN.toggle();
  });

  function close() {
    if (!panel) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('wb-open');
    markedBlocks.forEach(el => el.classList.remove('wb-in-range'));
    markedBlocks = [];
    if (modeBeforeWb && window.__readMode) {
      window.__readMode.apply(modeBeforeWb, false);
      modeBeforeWb = '';
    }
    if (typeof window.__undockCluster === 'function') window.__undockCluster();
    const rcBtn = document.getElementById('rcStudy');
    if (rcBtn) rcBtn.setAttribute('aria-pressed', 'false');
  }

  if (window.UI && UI.onChange) UI.onChange(paint);

  if (/[?&]debug=1(?=&|$)/.test(location.search)) {
    window.__wb = {
      openRange: openRange,
      openSelection: openSelection,
      openHere: openHere,
      close: close,
      items: () => items.map(x => ({ i: x.i, text: x.text })),
      trText: i => { const it = items[i]; return it ? trGet(trKey(it.text)) : ''; },
      setTr: on => { trOn = !!on; applyTr(); },
      state: () => ({ open: !!(panel && panel.classList.contains('open')), tr: trOn, count: items.length })
    };
  }

  return { openRange, openSelection, openHere, close };
})();

/* ---------- 本地参与（W70）：只写本机 localStorage，不改站方数据 ---------- */
(function () {
  if (window.JPLocal) return;
  var LS_KEY = 'jp-local-v1';
  function load() {
    try {
      var d = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {};
      return { items: d.items || {}, terms: d.terms || {} };
    } catch (e) { return { items: {}, terms: {} }; }
  }
  function save(d) { try { localStorage.setItem(LS_KEY, JSON.stringify(d)); } catch (e) { } }
  function ikey(src, text) { return String(src || '') + '|' + String(text || ''); }
  function fire() {
    try { document.dispatchEvent(new CustomEvent('jp-local-change')); } catch (e) { }
  }
  var JPLocal = {
    get: function (src, text) { return load().items[ikey(src, text)] || null; },
    set: function (src, text, patch) {
      var d = load(), k = ikey(src, text);
      var cur = {}, old = d.items[k] || {}, p;
      for (p in old) cur[p] = old[p];
      for (p in (patch || {})) {
        if (patch[p] === null || patch[p] === undefined) delete cur[p]; else cur[p] = patch[p];
      }
      if (!cur.tag && !cur.tr) delete d.items[k]; else d.items[k] = cur;
      save(d); fire(); return cur;
    },
    hasTr: function (src, text) { var it = this.get(src, text); return !!(it && it.tr); },
    terms: function () { return load().terms; },
    setTerm: function (from, to) {
      from = String(from || '').trim(); to = String(to || '').trim();
      if (!from || !to) return false;
      var d = load(); d.terms[from] = to; save(d); fire(); return true;
    },
    clearTerm: function (from) {
      var d = load(); if (d.terms[from] !== undefined) { delete d.terms[from]; save(d); fire(); }
    },
    /* 页面显示用：有「我的译法」就用它，再把我的术语替换进去 */
    apply: function (src, text, tr) {
      var it = this.get(src, text);
      var v = String((it && it.tr) ? it.tr : (tr == null ? '' : tr));
      var terms = load().terms, keys = Object.keys(terms), i;
      for (i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k && v.indexOf(k) >= 0) v = v.split(k).join(terms[k]);
      }
      return v;
    },
    count: function () { var d = load(); return Object.keys(d.items).length + Object.keys(d.terms).length; },
    clearAll: function () { try { localStorage.removeItem(LS_KEY); } catch (e) { } fire(); }
  };
  window.JPLocal = JPLocal;
})();

/* ---------- 回译核对（W70/W74/W75）：原文 | 译文 → 回译结果 → 先判断 → 我的译法 ---------- */
(function () {
  if (window.JPVerify) return;
  var LABELS = { ok: '一致', partial: '基本一致', bad: '不一致', unknown: '无法判定' };
  var LABELS_JA = { ok: '一致', partial: 'ほぼ一致', bad: '不一致', unknown: '判定不能' };
  var ADVICE = {
    ok: '回译和原句对得上，没有发现明显的漏译、多译或语义变化。',
    partial: '回译和原句基本对得上，仍有少量差异可以留意。',
    bad: '回译和原句有明显差异，看看下面的差异说明。',
    unknown: '这句太短或回译没有产生有效结果，暂时无法判定。'
  };
  var ADVICE_JA = {
    ok: '戻した文は原文と合っています。明らかな抜け・付け足し・意味の変化は見つかりません。',
    partial: '戻した文はほぼ原文と合っています。小さな違いだけ気にかけてください。',
    bad: '戻した文と原文に明らかな違いがあります。下の説明を見てください。',
    unknown: '文が短いか、戻した結果が有効でないため、今は判定できません。'
  };
  var ISSUE_LABEL = {
    H1: '数字', H2: '专名 / 术语', H3: '否定 / 疑问', H4: '语体 / 敬语', H5: '长度', H6: '无法判定',
    J1: '漏译', J2: '多译', J3: '语义改变', J4: '教学提示'
  };
  var ISSUE_PREFIX = {
    H1: '数字未保留：', H2: '专名 / 术语未保留：', J1: '漏译：', J2: '多出原文没有的内容：',
    J3: '语义改变：', J4: '教学相关差异：'
  };
  /* W71：来源句 ASR 风险标记（只给用户看原因，不改判定） */
  var FLAG_TEXT = {
    long_unfixed: '这句太长没切开', lang_conflict: '语言方向可能识别错了',
    tiny_text: '这句识别得太短，可能漏字', dup_text: '这句可能重复识别了',
    low_conf: '机器对这句没把握'
  };
  var pop = null, mask = null, curApi = '';
  function T(zh, ja) {
    return document.documentElement.getAttribute('data-ui-lang') === 'ja' ? ja : zh;
  }
  function surfaceFlags(o) {
    var arr = (o && Array.isArray(o.sourceFlags)) ? o.sourceFlags : [];
    var out = [];
    arr.forEach(function (f) { if (FLAG_TEXT[f] && out.indexOf(f) < 0) out.push(f); });
    return out;
  }
  function close() {
    if (mask && mask.parentNode) mask.parentNode.removeChild(mask);
    mask = null; pop = null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function row(label, text, cls) {
    return '<div class="jpv-row' + (cls ? ' ' + cls : '') + '"><b>' + label + '</b><span>' + esc(text) + '</span></div>';
  }
  function lsrcOf(o) {
    return (o && o.localSrc) || (location.pathname + location.search);
  }
  function dirOf(o, data) {
    var from = (data && data.from) || (o && o.from) || '';
    if (from !== 'zh' && from !== 'ja') from = /[ぁ-んァ-ヶ]/.test(String((o && o.text) || '')) ? 'ja' : 'zh';
    var to = from === 'zh' ? 'ja' : 'zh';
    return {
      from: from, to: to,
      code: from === 'zh' ? T('中译日', '中→日') : T('日译中', '日→中'),
      src: from === 'zh' ? T('中文', '中国語') : T('日语', '日本語'),
      dst: to === 'zh' ? T('中文', '中国語') : T('日语', '日本語'),
      back: from === 'zh' ? T('回译成中文', '中国語に戻す') : T('回译成日语', '日本語に戻す')
    };
  }
  function verdictLabel(v) {
    return T(LABELS[v] || v || '', LABELS_JA[v] || v || '');
  }
  function issueLabel(x) { return T(ISSUE_LABEL[x && x.code] || '差异', ISSUE_LABEL[x && x.code] || '違い'); }
  function issueText(x) {
    var raw = (x && typeof x === 'object') ? String(x.detail || x.code || '') : String(x || '');
    var pre = x && typeof x === 'object' ? ISSUE_PREFIX[x.code] : '';
    if (pre && raw.indexOf(pre) === 0) raw = raw.slice(pre.length);
    return raw.replace(/^\s*\{.*"detail"\s*:\s*"/, '').trim();
  }
  function compareText(tag, data) {
    if (!tag) {
      if (data && !data.loading && !data.error) {
        return T('机器回译判定：' + verdictLabel(data.verdict) + '。选一个你的判断，可以对照看看。',
          '照合結果：' + verdictLabel(data.verdict) + '。自分の判断を選んで見比べてみましょう。');
      }
      return T('先选一个你的判断；也可以直接看上面的回译结果。', 'まず自分の判断を選んでみましょう。上の照合結果を直接見てもよいです。');
    }
    var mine = tag === 'ok' ? T('忠于原句', '原文に忠実') : T('有疑问', '疑問あり');
    if (!data || data.loading) return T('已记下你的判断：' + mine + '。等回译结果出来再对照。', '判断を記録しました：' + mine + '。照合結果が出たら見比べましょう。');
    if (data.error) return T('已记下你的判断：' + mine + '。', '判断を記録しました：' + mine + '。');
    var v = data.verdict || 'unknown', tail;
    if (tag === 'ok' && v === 'ok') tail = T('想法一致。', '見立ては同じです。');
    else if (tag === 'doubt' && v === 'bad') tail = T('你抓住了差异。', '違いに気づけました。');
    else if (tag === 'ok' && v === 'bad') tail = T('回译指出了差异，可以看看上面的差异说明。', '戻した文に違いがありました。上の説明を見てみましょう。');
    else if (tag === 'doubt' && v === 'ok') tail = T('回译没有发现明显差异；你的疑问也许在原句或语境里。', '戻した文に明らかな違いはありません。疑問は原文や文脈にあるかもしれません。');
    else tail = T('可以对照回译再想想。', '戻した文と見比べてもう一度考えてみましょう。');
    return T('你的判断：', 'あなたの判断：') + mine + T(' · 回译结果：', ' · 照合結果：') + verdictLabel(v) + ' — ' + tail;
  }
  function localHtml(o) {
    var L = window.JPLocal, lsrc = lsrcOf(o);
    var mine = L ? L.get(lsrc, o.text) : null;
    var terms = L ? L.terms() : {};
    var tkeys = Object.keys(terms);
    var termList = tkeys.map(function (k) {
      return '<code data-term-del="' + esc(k) + '" title="点一下删掉这条术语">' + esc(k) + ' → ' + esc(terms[k]) + ' ×</code>';
    }).join('');
    return '<details class="jpv-more" id="jpvLocal">' +
      '<summary>' + T('我的译法 · 我的术语 · 反馈（只存本机）', '自分の訳・用語・送信（この端末だけ）') + '</summary>' +
      '<div class="jpv-more-body">' +
      '<p class="jpv-q">' + T('我的译法（只保存在这台设备）', '自分の訳（この端末にだけ保存）') + '</p>' +
      '<div class="jpv-btns">' +
      '<button type="button" class="jpv-b" id="jpvEditBtn">' + T('写下我的译法', '自分の訳を書く') + '</button>' +
      '<button type="button" class="jpv-b" id="jpvSendBtn">' + T('发给站方', '運営に送る') + '</button>' +
      '</div>' +
      '<div id="jpvEdit" hidden>' +
      '<textarea class="jpv-ta" id="jpvTrTa" aria-label="我的译法">' + esc((mine && mine.tr) || o.translation || '') + '</textarea>' +
      '<div class="jpv-btns"><button type="button" class="jpv-b" id="jpvTrSave">' + T('保存我的译法', '自分の訳を保存') + '</button>' +
      '<button type="button" class="jpv-b" id="jpvTrReset">' + T('恢复站方译文', 'サイトの訳に戻す') + '</button>' +
      '<span class="jpv-status" id="jpvTrStatus"></span></div></div>' +
      '<div id="jpvSend" hidden>' +
      '<textarea class="jpv-ta" id="jpvSendTa" aria-label="发给站方"></textarea>' +
      '<div class="jpv-btns"><button type="button" class="jpv-b" id="jpvSendGo">' + T('发送', '送信') + '</button>' +
      '<span class="jpv-status" id="jpvSendStatus"></span></div></div>' +
      '<p class="jpv-q" style="margin-top:10px">' + T('我的术语（本机：原句里的词 → 我的译法）', '自分の用語（この端末：原文の語 → 自分の訳）') + '</p>' +
      '<div><input class="jpv-in" id="jpvTermFrom" placeholder="' + T('原文里的词', '原文の語') + '">' +
      '<input class="jpv-in" id="jpvTermTo" placeholder="' + T('我的译法', '自分の訳') + '">' +
      '<button type="button" class="jpv-b" id="jpvTermSave">' + T('保存术语', '用語を保存') + '</button></div>' +
      '<div class="jpv-terms" id="jpvTermsList">' + termList + '</div>' +
      '<p class="jpv-note">' + T('修改只影响这台设备上的显示，不改站方译文，也不影响核对判定。', '変更はこの端末の表示だけで、サイトの訳や照合判定は変わりません。') + '</p>' +
      '<div class="jpv-btns" style="margin-top:6px"><button type="button" class="jpv-b link" id="jpvClearAll">' + T('清除本机修改', 'この端末の変更を消す') + '</button>' +
      '<span class="jpv-status" id="jpvClearStatus"></span></div>' +
      '</div></details>';
  }
  function bindLocal(o, rerender) {
    if (!window.JPLocal) return;
    var L = window.JPLocal, lsrc = lsrcOf(o);
    if (pop) Array.prototype.forEach.call(pop.querySelectorAll('[data-tag]'), function (b) {
      b.addEventListener('click', function () {
        var mine = L.get(lsrc, o.text), tag = b.getAttribute('data-tag');
        L.set(lsrc, o.text, { tag: (mine && mine.tag === tag) ? null : tag });
        rerender();
      });
    });
    var root = document.getElementById('jpvLocal');
    if (!root) return;
    var editBox = document.getElementById('jpvEdit');
    document.getElementById('jpvEditBtn').addEventListener('click', function () {
      root.open = true; editBox.hidden = !editBox.hidden;
    });
    document.getElementById('jpvTrSave').addEventListener('click', function () {
      var v = String(document.getElementById('jpvTrTa').value || '').trim();
      var st = document.getElementById('jpvTrStatus');
      if (!v || v === String(o.translation || '').trim()) { L.set(lsrc, o.text, { tr: null }); st.textContent = T('已恢复站方译文', 'サイトの訳に戻しました'); }
      else { L.set(lsrc, o.text, { tr: v }); st.textContent = T('已保存（只在本机）', '保存しました（この端末だけ）'); }
    });
    document.getElementById('jpvTrReset').addEventListener('click', function () {
      L.set(lsrc, o.text, { tr: null });
      document.getElementById('jpvTrTa').value = String(o.translation || '');
      document.getElementById('jpvTrStatus').textContent = T('已恢复站方译文', 'サイトの訳に戻しました');
    });
    var sendBox = document.getElementById('jpvSend');
    document.getElementById('jpvSendBtn').addEventListener('click', function () {
      root.open = true; sendBox.hidden = !sendBox.hidden;
      var ta = document.getElementById('jpvSendTa');
      if (!ta.value) {
        ta.value = T('原句：', '原文：') + (o.text || '') + '\\n' + T('译文：', '訳文：') + (o.translation || '') + '\\n' + T('我的说明：', 'メモ：');
      }
      ta.focus();
    });
    document.getElementById('jpvSendGo').addEventListener('click', function () {
      var st = document.getElementById('jpvSendStatus');
      var token = '';
      try { token = localStorage.getItem('jp-token') || ''; } catch (e) { }
      if (!token) { st.textContent = T('先登录才能发给站方', '送るにはログインが必要です'); return; }
      var msg = String(document.getElementById('jpvSendTa').value || '').trim();
      if (!msg) { st.textContent = T('写一点说明再发', 'メモを書いてから送ってください'); return; }
      st.textContent = T('发送中……', '送信中……');
      fetch(curApi + '/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ kind: 'content', page: location.pathname + location.search, text: msg, ua: navigator.userAgent })
      }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
        if (d && d.ok) st.textContent = T('已发给站方', '運営に送りました');
        else st.textContent = (d && d.error) || T('发送失败，稍后再试', '送信できませんでした。後でもう一度');
      }).catch(function () { st.textContent = T('发送失败，稍后再试', '送信できませんでした。後でもう一度'); });
    });
    document.getElementById('jpvTermSave').addEventListener('click', function () {
      var from = document.getElementById('jpvTermFrom').value, to = document.getElementById('jpvTermTo').value;
      if (L.setTerm(from, to)) rerender();
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-term-del]'), function (c) {
      c.addEventListener('click', function () { L.clearTerm(c.getAttribute('data-term-del')); rerender(); });
    });
    document.getElementById('jpvClearAll').addEventListener('click', function () {
      if (!window.confirm(T('清除这台设备上所有译文标记、我的译法和我的术语？', 'この端末の訳の印・自分の訳・用語をすべて消しますか？'))) return;
      L.clearAll();
      document.getElementById('jpvClearStatus').textContent = T('已清除', '消しました');
      rerender();
    });
  }
  function nextStep(v, sflags) {
    var txt;
    if (v === 'bad') txt = T('下一步：可写下我的译法对比，或把问题发给站方。如果原句有听写问题，先改原句再核对。', '次へ：自分の訳を書いて見比べるか、運営に送れます。原文の聞き取りに問題があれば先に原文を直してください。');
    else if (v === 'partial') txt = T('下一步：基本一致，仍可展开下方写下我的译法。', '次へ：ほぼ一致です。下で自分の訳も書けます。');
    else if (v === 'ok') txt = T('下一步：没有发现明显差异，可以继续阅读。', '次へ：明らかな違いはありません。そのまま読み進められます。');
    else txt = T('下一步：这句太短或模型没有给出结果，可以稍后再试。', '次へ：文が短いか結果が得られませんでした。後でもう一度試せます。');
    var btn = (v === 'bad' || v === 'partial') ? '<button type="button" class="jpv-b" id="jpvOpenMine">' + T('写下我的译法', '自分の訳を書く') + '</button>' : '';
    return '<p class="jpv-next">' + esc(txt) + btn + '</p>';
  }
  function resultHtml(data, dir, o, sflags) {
    if (data.loading) {
      return '<div class="jpv-loading"><span class="jpv-spinner" aria-hidden="true"></span>' +
        T('正在把译文回译成原句语言，并与原句比对……', '訳文を原文の言語に戻して、原文と照合しています……') + '</div>';
    }
    if (data.error) {
      return '<p class="jpv-err">' + esc(data.error) + '</p>' +
        '<div class="jpv-btns"><button type="button" class="jpv-b" id="jpvRetry">' + T('再试一次', 'もう一度') + '</button></div>';
    }
    var v = data.verdict || 'unknown';
    var html = '<div class="jpv-sec-head"><span class="jpv-stepnum">1</span><span>' + T('回译结果', '照合結果') + '</span>' +
      '<span class="jpv-verdict ' + esc(v) + '">' + esc(verdictLabel(v)) + '</span></div>' +
      '<p class="jpv-advice">' + esc(T(ADVICE[v] || '', ADVICE_JA[v] || '')) + '</p>';
    html += '<div class="jpv-result-grid"><div class="jpv-back-card">' + row(dir.back, data.back, 'jpv-back') + '</div>';
    html += '<div class="jpv-issues"><b>' + T('差异说明', '違いの説明') + '</b>';
    var issues = data.issues || [];
    if (issues.length) {
      html += '<ul>';
      issues.forEach(function (x) {
        var code = (x && typeof x === 'object' && x.code) ? String(x.code) : '';
        var cls = code === 'J4' ? 'teach' : ((x && x.soft) || code === 'H5' ? 'soft' : '');
        html += '<li><span class="jpv-issue-tag ' + cls + '">' + esc(issueLabel(x)) + '</span>' +
          '<span class="jpv-issue-text">' + esc(issueText(x)) + '</span></li>';
      });
      html += '</ul>';
    } else {
      html += '<p class="jpv-note">' + T('没有发现数字、专名、否定或语义上的明显变化。', '数字・固有名詞・否定・意味に明らかな変化は見つかりません。') + '</p>';
    }
    html += '</div></div>';
    html += nextStep(v, sflags);
    html += '<p class="jpv-note">' + T('回译与判定由模型给出，只作核对参考；最后以你的判断为准。', '戻した文と判定はモデルの参考情報です。最後は自分の判断で。') + '</p>';
    return html;
  }
  function render(anchor, data, opts) {
    var o = opts || {};
    curApi = String(o.api || window.JPVerifyApi || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');
    close();
    mask = document.createElement('div');
    mask.className = 'jpv-mask';
    pop = document.createElement('div');
    pop.className = 'jpv-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.setAttribute('aria-label', T('回译核对', '訳の照合'));
    var dir = dirOf(o, data);
    var sflags = surfaceFlags(o);
    var lsrc = lsrcOf(o), mine = window.JPLocal ? window.JPLocal.get(lsrc, o.text) : null;
    var tag = mine && mine.tag;
    var html = '<h4 class="jpv-h"><span>' + T('回译核对', '訳の照合') + '</span><span class="jpv-dir">' + esc(dir.code) + '</span>' +
      '<span class="jpv-sub">' + T('把译文回译成原句语言，检查意思是否一致', '訳文を原文の言語に戻し、意味が合うか確かめる') + '</span>' +
      '<button type="button" aria-label="' + T('关闭', '閉じる') + '">×</button></h4><div class="jpv-body">';
    if (sflags.length) {
      html += '<p class="jpv-flagnote">' + T('可能是听写有误：这句的来源识别可能有偏差（', '聞き取り違いの可能性があります：原文の認識に誤りがあるかもしれません（') +
        esc(sflags.map(function (f) { return FLAG_TEXT[f]; }).join('；')) + T('）。先核对原句再看译文。', '）。先に原文を確かめてください。') + '</p>';
    }
    html += '<div class="jpv-pair"><div class="jpv-card jpv-card-src">' +
      row(T('原文', '原文') + ' <span class="jpv-lang">' + dir.src + '</span>', o.text);
    if (typeof o.onPlay === 'function' || typeof o.onFix === 'function') {
      html += '<div class="jpv-tools">';
      if (typeof o.onPlay === 'function') html += '<button type="button" class="jpv-b jpv-play">▶ ' + T('听原句', '原文を聴く') + '</button>';
      if (typeof o.onFix === 'function') html += '<button type="button" class="jpv-b jpv-fix">' + T('原句听错了，改原句', '原文が違うなら直す') + '</button>';
      html += '</div><p class="jpv-note">' + T('核对只查译文是否忠于原句，不查原句是否听对；先听原声确认原句。', '照合は訳文が原文に忠実かだけを見ます。原文が正しいかは音声で確かめてください。') + '</p>';
    }
    html += '</div><div class="jpv-card jpv-card-tr">' +
      row(T('参考译文', '参考訳') + ' <span class="jpv-lang">' + dir.dst + '</span>', o.translation) + '</div></div>';
    html += '<div class="jpv-result jpv-step">' + resultHtml(data, dir, o, sflags) + '</div>';
    html += '<div class="jpv-practice jpv-step"><div class="jpv-judge"><div class="jpv-sec-head"><span class="jpv-stepnum">2</span>' +
      T('先自己判断：这句译文忠于原句吗？', 'まず自分で判断：この訳は原文に忠実ですか？') + '</div>';
    html += '<div class="jpv-btns">' +
      '<button type="button" class="jpv-b jpv-tag' + (tag === 'ok' ? ' on' : '') + '" data-tag="ok">' + T('忠于原句', '原文に忠実') + '</button>' +
      '<button type="button" class="jpv-b jpv-tag doubt' + (tag === 'doubt' ? ' on doubt' : '') + '" data-tag="doubt">' + T('有疑问', '疑問あり') + '</button></div>';
    html += '<p class="jpv-compare" id="jpvCompare" aria-live="polite">' + esc(compareText(tag, data)) + '</p></div></div>';
    html += localHtml(o) + '</div>';
    pop.innerHTML = html;
    pop.querySelector('h4 button').addEventListener('click', close);
    var playBtn = pop.querySelector('.jpv-play');
    if (playBtn) playBtn.addEventListener('click', function () { try { o.onPlay(); } catch (e) { } });
    var fixBtn = pop.querySelector('.jpv-fix');
    if (fixBtn) fixBtn.addEventListener('click', function () { close(); try { o.onFix(); } catch (e) { } });
    var retry = pop.querySelector('#jpvRetry');
    if (retry) retry.addEventListener('click', function () { open(anchor, o); });
    mask.appendChild(pop);
    document.body.appendChild(mask);
    bindLocal(o, function () { render(anchor, data, o); });
    var openMine = pop.querySelector('#jpvOpenMine');
    if (openMine) openMine.addEventListener('click', function () {
      var root = document.getElementById('jpvLocal');
      var edit = document.getElementById('jpvEdit');
      if (root) root.open = true;
      if (edit) { edit.hidden = false; var ta = document.getElementById('jpvTrTa'); if (ta) { ta.focus(); ta.scrollIntoView({ block: 'nearest' }); } }
    });
  }
  function open(anchor, opts) {
    var o = opts || {};
    var api = String(o.api || window.JPVerifyApi || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');
    var token = '';
    try { token = localStorage.getItem('jp-token') || ''; } catch (e) { }
    /* 没登录也能用「我的判断 / 我的译法 / 我的术语」；只有回译核对要登录 */
    if (!token) {
      render(anchor, { error: T('登录后可以回译核对；下面的判断和我的译法不登录也能用', 'ログインすると照合できます。下の判断と自分の訳はログインなしでも使えます') }, o);
      return Promise.resolve(null);
    }
    render(anchor, { loading: true }, o);
    return fetch(api + '/verify-roundtrip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({
        text: o.text, translation: o.translation,
        genre: o.genre || 'speech', src: o.src || '', terms: o.terms || '', from: o.from || '',
        sourceFlags: Array.isArray(o.sourceFlags) ? o.sourceFlags : []
      })
    }).then(function (res) {
      return res.text().then(function (txt) {
        var d = null;
        try { d = JSON.parse(txt); } catch (e) { d = null; }
        if (!res.ok) {
          var msg = (d && d.error) || (res.status === 404 ? T('核对服务没有连上，请稍后再试', '照合サービスに接続できません。後でもう一度') : '核对失败，稍后再试');
          render(anchor, { error: msg, status: res.status }, o);
          return null;
        }
        if (!d || !d.ok) { render(anchor, { error: (d && d.error) || '核对失败，稍后再试' }, o); return null; }
        render(anchor, d, o);
        return d;
      });
    }).catch(function () { render(anchor, { error: '核对失败，稍后再试' }, o); return null; });
  }
  document.addEventListener('click', function (ev) {
    if (!pop) return;
    var t = ev.target;
    if (t && t.closest && t.closest('.jpv-pop, .jpv-btn, .ls-verify')) return;
    close();
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && pop) close();
  });
  window.JPVerify = { open: open, close: close, api: 'https://api.hcpthanks.ccwu.cc' };
})();

/* ---------- 学习壳：右栏标签切换 + 阅读模式 ---------- */
(() => {
  if (typeof WB !== 'undefined') window.__wbClose = WB.close;
  window.__studyTab = function (tab) {
    if (tab === 'wb') {
      if (typeof WB === 'undefined') return;
      WB.openHere();
    } else if (typeof EXPLAIN !== 'undefined') {
      EXPLAIN.open();
    }
  };
})();

(() => {
  const box = document.getElementById('readMode');
  if (!box) return;
  const KEY = 'jp-read-mode';
  const btns = Array.prototype.slice.call(box.querySelectorAll('button'));
  const modeSel = document.getElementById('ttsMode');
  let prevRepeat = null;
  let current = 'read';

  function apply(mode, remember) {
    const m = ['listen', 'read', 'shadow'].indexOf(mode) >= 0 ? mode : 'read';
    current = m;
    document.body.classList.toggle('read-listen', m === 'listen');
    document.body.classList.toggle('read-shadow', m === 'shadow');
    btns.forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-read-mode') === m)));
    if (m === 'shadow') {
      if (!prevRepeat) prevRepeat = modeSel ? modeSel.value : 'sentence';
      if (modeSel && modeSel.value !== 'recall') modeSel.value = 'recall';
    } else if (prevRepeat) {
      if (modeSel && modeSel.value !== prevRepeat) modeSel.value = prevRepeat;
      prevRepeat = null;
    }
    if (remember) { try { localStorage.setItem(KEY, m); } catch (e) {} }
  }

  /* 精读进去 / 出来要临时切档，不覆盖用户默认值 */
  window.__readMode = { get: () => current, apply: (m, remember) => apply(m, remember) };

  btns.forEach(b => b.addEventListener('click', () => apply(b.getAttribute('data-read-mode'), true)));
  let saved = 'read';
  try { saved = localStorage.getItem(KEY) || 'read'; } catch (e) {}
  apply(saved, false);
})();

/* ---------- 正文译文层（W37）----------
   段落下方一行中文。公共书带 data-tr，零请求；上传书按可视段落点「译」现场翻。
   译文元素带 data-no-tts，不进朗读队列、不参与选区。
*/
const READER_ZH = (() => {
  const BOOK = document.body.getAttribute('data-book') || location.pathname;
  const MODE_KEY = 'jp-zh-mode';
  const CACHE_KEY = 'jp-book-tr:' + BOOK;
  const MAX = 3000;
  const LANG = document.documentElement.getAttribute('data-reader-lang') || 'ja';
  let mode = 'off', busy = false, timer = 0, obs = null;

  const T = (zh, ja) => document.documentElement.getAttribute('data-ui-lang') === 'ja' ? ja : zh;
  const apiBase = () => String(window.JP_API || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');

  function fnv(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  /* 缓存键只带这一句命中的术语：改一个译名，只失效含这个词的句子 */
  function termsTag(text) {
    const s = getTerms();
    if (!s) return '';
    const hit = [];
    for (const line of s.split('\n')) {
      if (!line) continue;
      const k = line.indexOf('=') >= 0 ? line.split('=')[0] : line.split('|')[0];
      if (k && text.indexOf(k) >= 0) hit.push(line);
    }
    return hit.join('\n');
  }
  const trKey = t => fnv('tr|' + termsTag(t) + '|' + t);
  function cacheAll() { try { return JSON.parse(JP_LS.getItem(CACHE_KEY) || '{}'); } catch (e) { return {}; } }
  function cget(k) { const v = cacheAll()[k]; return v && v.v ? v.v : ''; }
  function cput(k, v) {
    try {
      const all = cacheAll();
      all[k] = { t: Date.now(), v: String(v) };
      const ks = Object.keys(all);
      if (ks.length > MAX) {
        ks.sort((x, y) => (all[x].t || 0) - (all[y].t || 0));
        ks.slice(0, ks.length - MAX).forEach(x => delete all[x]);
      }
      JP_LS.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (e) { }
  }

  function blockText(el) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n => {
        for (let p = n.parentNode; p; p = p.parentNode) {
          if (p.nodeType !== 1) continue;
          if (p.nodeName === 'RT' || p.nodeName === 'RP') return NodeFilter.FILTER_REJECT;
          if (p.hasAttribute && p.hasAttribute('data-no-tts')) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let out = '';
    for (let n = w.nextNode(); n; n = w.nextNode()) out += n.nodeValue;
    return out.replace(/\s+/g, ' ').trim();
  }

  function allowed(el) {
    return !el.closest('.provenance, .ai-panel, .wb-panel, .toolbar');
  }
  function blocks() { return bookBlocks().filter(allowed); }

  function msg(text) {
    let el = document.getElementById('trMsg');
    if (!el) {
      el = document.createElement('div');
      el.id = 'trMsg';
      el.className = 'tr-msg';
      el.hidden = true;
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(msg.t);
    msg.t = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function lineFor(el) {
    let n = el.nextElementSibling;
    if (n && n.classList && n.classList.contains('tr-line')) return n;
    n = document.createElement('div');
    n.className = 'tr-line';
    n.setAttribute('data-no-tts', '');
    el.after(n);
    return n;
  }
  function chipFor(el) {
    let n = el.nextElementSibling;
    while (n && n.classList && n.classList.contains('tr-line')) n = n.nextElementSibling;
    if (n && n.classList && n.classList.contains('tr-ask')) return n;
    return null;
  }
  function ensureChip(el) {
    let n = chipFor(el);
    if (n) return n;
    n = document.createElement('button');
    n.type = 'button';
    n.className = 'tr-ask';
    n.textContent = T('译', '訳');
    n.title = T('翻译这篇里还没译的段落', 'この章の未訳の段落を翻訳');
    n.setAttribute('aria-label', T('翻译还没译的段落', '未訳の段落を翻訳'));
    n.addEventListener('click', ev => { ev.stopPropagation(); translateAround(el); });
    const line = lineFor(el);
    line.after(n);
    return n;
  }
  function dropChip(el) {
    const n = chipFor(el);
    if (n) n.remove();
  }

  function render() {
    if (mode === 'off') return;
    blocks().forEach(el => {
      const text = blockText(el);
      if (!text) return;
      const baseTr = el.getAttribute('data-tr') || cget(trKey(text));
      const srcKey = location.pathname;
      const local = window.JPLocal ? window.JPLocal.get(srcKey, text) : null;
      const tag = local && local.tag;
      const mineFlag = baseTr && window.JPLocal && window.JPLocal.hasTr(srcKey, text) ? '1' : '';
      const tr = baseTr && window.JPLocal ? window.JPLocal.apply(srcKey, text, baseTr) : baseTr;
      const line = lineFor(el);
      if (tr) {
        /* 译文后面挂「核对」按钮：点了把译文回译成原文语言，和原句比对。 */
        const trKeyNow = text + '|' + tr + '|' + (tag || '') + '|' + mineFlag;
        if (line.getAttribute('data-tr-key') !== trKeyNow) {
          line.setAttribute('data-tr-key', trKeyNow);
          line.textContent = tr;
          if (mineFlag) {
            const mk = document.createElement('span');
            mk.className = 'jpv-mine';
            mk.textContent = '我的';
            mk.setAttribute('data-no-tts', '');
            line.appendChild(mk);
          }
          if (tag) {
            const tg = document.createElement('span');
            tg.className = 'jpv-tag ' + tag;
            tg.textContent = tag === 'ok' ? '没问题' : '有疑问';
            tg.setAttribute('data-no-tts', '');
            line.appendChild(tg);
          }
          if (window.JPVerify && text.replace(/\s+/g, '').length >= 4) {
            const vb = document.createElement('button');
            vb.type = 'button';
            vb.className = 'jpv-btn';
            vb.setAttribute('aria-label', T('回译核对', '訳の照合'));
            vb.title = T('回译核对这条译文是否忠于原句', '訳を原文に戻して原文と照合');
            vb.setAttribute('data-no-tts', '');
            vb.addEventListener('click', ev => {
              ev.stopPropagation();
              window.JPVerify.open(vb, {
                text: text, translation: baseTr, genre: 'book', localSrc: srcKey, from: LANG
              });
            });
            line.appendChild(vb);
          }
        }
        line.hidden = false;
        dropChip(el);
      } else {
        if (line.textContent) line.textContent = '';
        line.removeAttribute('data-tr-key');
        line.hidden = true;
        ensureChip(el);
      }
    });
  }

  document.addEventListener('jp-local-change', () => { if (mode !== 'off') render(); });

  function cleanup() {
    document.querySelectorAll('.tr-line, .tr-ask, .jpv-mine, .jpv-tag').forEach(n => n.remove());
  }

  function startObs() {
    if (obs || mode === 'off') return;
    obs = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (mode !== 'off' && !busy) render(); }, 250);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  function stopObs() {
    if (obs) { obs.disconnect(); obs = null; }
  }

  function apply() {
    document.body.classList.toggle('tr-mode-both', mode === 'both');
    document.body.classList.toggle('tr-mode-zh', mode === 'zh');
    const sel = document.getElementById('trMode');
    if (sel && sel.value !== mode) sel.value = mode;
    if (mode === 'off') { stopObs(); cleanup(); return; }
    render();
    startObs();
  }

  /* ---- 译名约定（W41）----
     首次翻译前按书长定采样预算：≤6000 字整篇送，长篇取全书八分之一、封顶 12000 字，
     按 24 段等距窗口取样，抽一次人名 / 称谓，存 jp-terms:<书名>。
     之后每块翻译都带上，和精听页同一套做法。 */
  const TERMS_KEY = 'jp-terms:' + BOOK;
  let termsMem = '';
  function getTerms() {
    if (termsMem) return termsMem;
    /* 本机改过的译名优先于构建期术语表（jp-terms:<书名>），没有再读 window.JP_TERMS */
    try { termsMem = JP_LS.getItem(TERMS_KEY) || ''; } catch (e) { termsMem = ''; }
    if (!termsMem && window.JP_TERMS) termsMem = String(window.JP_TERMS);
    return termsMem;
  }
  /* 采样随书长放大：≤6000 字整篇送，长篇按八分之一给预算、封顶 12000 字；
     候选词按全书分成若干段各挑一个，按分数排序（与 translate_public.py 一致） */
  function samplePlan(n) {
    const text = n <= 6000 ? n : Math.min(12000, Math.max(4000, Math.floor(n / 8)));
    const windows = Math.max(1, Math.min(24, Math.round(text / 300)));
    const size = Math.max(200, Math.floor(text / windows));
    const rows = Math.max(12, Math.min(60, Math.round(text / 250)));
    return { windows: windows, size: size, rows: rows };
  }
  function glossarySample(texts) {
    const all = texts.join('\n');
    const plan = samplePlan(all.length);
    const spans = [];
    if (all.length <= plan.size || plan.windows <= 1) spans.push([0, all.length]);
    else {
      const step = (all.length - plan.size) / (plan.windows - 1);
      for (let i = 0; i < plan.windows; i++) {
        const a = Math.floor(step * i);
        spans.push([a, a + plan.size]);
      }
    }
    const out = ['【正文摘录】' + '\n' + spans.map(s => all.slice(s[0], s[1])).join('\n')];
    const found = {};
    [[3, /[一-龥]{2,8}(?=さん|君|ちゃん|氏|先生|様|殿)/g],
     [2, /[一-龥]{2,8}(?=市|町|村|県|駅|山|川|寺|神社|公園|海岸)/g],
     [1, /[ァ-ヶー]{2,10}/g]].forEach(function (p) {
      let m;
      while ((m = p[1].exec(all))) {
        const w = m[0];
        if (/^(.)\1+$/.test(w)) continue;
        const c = found[w];
        if (c) { c.n++; c.first = Math.min(c.first, m.index); c.w = Math.max(c.w, p[0]); }
        else found[w] = { first: m.index, n: 1, w: p[0] };
      }
    });
    const names = Object.keys(found);
    const score = c => c.w * 2 + Math.min(c.n, 30) / 3;
    const keep = names.filter(function (w) {
      const c = found[w];
      if (!(c.w === 3 && c.n >= 2) && !(c.w === 2 && c.n >= 2) && !(c.w === 1 && c.n >= 3)) return false;
      return !names.some(o => o !== w && o.length < w.length && w.slice(-o.length) === o);
    });
    const buckets = new Array(plan.rows).fill(null);
    keep.forEach(function (w) {
      const c = found[w];
      const b = Math.min(plan.rows - 1, Math.floor(c.first * plan.rows / Math.max(1, all.length)));
      if (!buckets[b] || score(c) > score(buckets[b].c)) buckets[b] = { w: w, c: c };
    });
    const words = buckets.filter(Boolean)
      .sort((a, b) => score(b.c) - score(a.c))
      .map(r => r.w);
    if (words.length) out.push('【候选词】' + '\n' + words.join('、'));
    return out.join('\n');
  }
  function ensureTerms() {
    const had = getTerms();
    if (had) return Promise.resolve(had);
    const texts = blocks().map(b => blockText(b)).filter(Boolean);
    if (!texts.length) return Promise.resolve('');
    const sample = glossarySample(texts);
    return fetch(apiBase() + '/translate-glossary', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (JP_LS.getItem('jp-token') || '')
      },
      body: JSON.stringify({ texts: [sample] })
    }).then(r => r.json().catch(() => ({}))).then(d => {
      if (d && d.ok && d.terms) {
        termsMem = String(d.terms);
        try { JP_LS.setItem(TERMS_KEY, termsMem); } catch (e) { }
      }
      return termsMem;
    }).catch(() => '');
  }

  /* 一次最多 40 段：先整块发，少回来的段落二分重试，最后逐段兜底。
     额度还是按服务端的 100 句 / 次算，失败重试只补漏，不重复记整块。 */
  function sendTrack(list, terms) {
    const cues = list.map((x, i) => ({ i: i, text: x.text }));
    return fetch(apiBase() + '/translate-track', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (JP_LS.getItem('jp-token') || '')
      },
      body: JSON.stringify({ cues: cues, to: 'zh', terms: terms || '', genre: 'book' })
    }).then(r => r.json().catch(() => ({}))).then(d => {
      if (!d || !d.ok) return { ok: false, error: (d && d.error) || '' };
      const got = new Map();
      (d.translations || []).forEach(x => {
        const it = list[x.i | 0];
        if (it && x.text) got.set(it.text, String(x.text));
      });
      return { ok: true, got: got };
    }).catch(() => ({ ok: false, error: '' }));
  }

  function runChunk(list, terms, depth, sink, singles) {
    return sendTrack(list, terms).then(res => {
      if (res.ok) res.got.forEach((v, k) => sink.set(k, v));
      else if (res.error) return; // 登录过期 / 额度用完这类，拆小也没用
      const left = list.filter(x => !sink.has(x.text));
      if (!left.length) return;
      if (depth < 3 && left.length > 3) {
        const mid = Math.ceil(left.length / 2);
        return runChunk(left.slice(0, mid), terms, depth + 1, sink, singles)
          .then(() => runChunk(left.slice(mid), terms, depth + 1, sink, singles));
      }
      return left.reduce((p, x) => p.then(() => {
        if (singles.n >= 10) return;
        singles.n++;
        return sendTrack([x], terms).then(r => {
          if (r.ok) r.got.forEach((v, k) => sink.set(k, v));
        });
      }), Promise.resolve());
    });
  }

  function run(list) {
    if (busy) return;
    busy = true;
    msg(T('翻译中……', '翻訳中……'));
    ensureTerms().then(terms => {
      const sink = new Map();
      return runChunk(list, terms, 0, sink, { n: 0 }).then(() => {
        busy = false;
        sink.forEach((v, k) => cput(trKey(k), v));
        render();
        const miss = list.filter(x => !sink.has(x.text)).length;
        msg(miss ? T('有 ' + miss + ' 段没对上，再点一次重试', miss + ' 段落が合いませんでした')
                 : T('译文已就绪', '訳は準備できています'));
      });
    }).catch(() => {
      busy = false;
      msg(T('翻译失败，稍后再试', '翻訳に失敗しました'));
    });
  }

  function closestBlock(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const b = el && el.closest ? el.closest('p, h2') : null;
    if (!b || !b.closest) return null;
    if (b.closest('.provenance, .ai-panel, .wb-panel, .toolbar')) return null;
    return b;
  }
  function selectionRange() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const all = blocks();
    const a0 = closestBlock(sel.getRangeAt(0).startContainer);
    const b0 = closestBlock(sel.getRangeAt(0).endContainer) || a0;
    if (!a0) return null;
    let a = all.indexOf(a0), b = all.indexOf(b0);
    if (a < 0) return null;
    if (b < a) { const t = a; a = b; b = t; }
    return { a: a, b: Math.min(b, a + 39) };
  }

  /* 选中浮动条的「译」：把选中的段落整段译出来 */
  function translateSelection() {
    if (LANG !== 'ja') return;
    const r = selectionRange();
    if (!r) { msg(T('先选中要译的段落', '訳す段落を選んでください')); return; }
    if (mode === 'off') {
      mode = 'both';
      try { JP_LS.setItem(MODE_KEY, 'both'); } catch (e) { }
      apply();
    }
    translateRange(r.a, r.b);
  }
  /* 控制台「译」没有选区时：只译当前这一段，并把译文层打开 */
  function translateBlock(i) {
    if (LANG !== 'ja') return;
    if (mode === 'off') {
      mode = 'both';
      try { JP_LS.setItem(MODE_KEY, 'both'); } catch (e) { }
      apply();
    }
    translateRange(i, i);
  }
  function translateRange(a, b) {
    if (LANG !== 'ja' || busy) return;
    if (!JP_LS.getItem('jp-token')) { msg(T('译文需要先登录', '訳にはログインが必要です')); return; }
    const all = blocks();
    const list = [];
    for (let i = Math.max(0, a); i <= Math.min(all.length - 1, b) && list.length < 40; i++) {
      const el = all[i];
      const t = blockText(el);
      if (!t || el.getAttribute('data-tr') || cget(trKey(t))) continue;
      list.push({ el: el, text: t });
    }
    if (!list.length) { render(); msg(T('这段已经有译文了', 'この段落は訳済みです')); return; }
    run(list);
  }

  function translateAround(el) {
    if (LANG !== 'ja' || busy) return;
    if (!JP_LS.getItem('jp-token')) { msg(T('译文需要先登录', '訳にはログインが必要です')); return; }
    const list = [];
    blocks().forEach(b => {
      if (list.length >= 40) return;
      const t = blockText(b);
      if (!t) return;
      if (b.getAttribute('data-tr') || cget(trKey(t))) return;
      const r = b.getBoundingClientRect();
      if (r.bottom < -400 || r.top > innerHeight + 400) return;
      list.push({ el: b, text: t });
    });
    if (!list.some(x => x.el === el)) {
      const t = blockText(el);
      if (t) list.unshift({ el: el, text: t });
    }
    if (!list.length) return;
    run(list.slice(0, 40));
  }

  const sel = document.getElementById('trMode');
  if (sel) {
    try { mode = JP_LS.getItem(MODE_KEY) || 'off'; } catch (e) { mode = 'off'; }
    if (mode !== 'both' && mode !== 'zh') mode = 'off';
    sel.value = mode;
    sel.addEventListener('change', () => {
      mode = sel.value === 'zh' ? 'zh' : (sel.value === 'both' ? 'both' : 'off');
      try { JP_LS.setItem(MODE_KEY, mode); } catch (e) { }
      apply();
    });
    apply();
  }

  if (/[?&]debug=1(?=&|$)/.test(location.search)) {
    window.__tr = {
      mode: () => mode,
      setMode: m => { mode = (m === 'zh' || m === 'both') ? m : 'off'; apply(); },
      blocks: () => blocks().map(b => blockText(b)),
      line: i => {
        const el = blocks()[i];
        if (!el) return '';
        let n = el.nextElementSibling;
        return n && n.classList.contains('tr-line') ? n.textContent : '';
      },
      askVisible: () => {
        const el = blocks().find(b => chipFor(b));
        if (el) translateAround(el);
      }
    };
  }

  /* W84：助手交接取段落译文（公共书 data-tr / 缓存 / 我的译法） */
  function translationOf(el) {
    if (!el) return '';
    const text = blockText(el);
    const baseTr = el.getAttribute('data-tr') || cget(trKey(text));
    if (!baseTr) return '';
    const srcKey = location.pathname;
    return window.JPLocal ? window.JPLocal.apply(srcKey, text, baseTr) : baseTr;
  }

  return { apply, render, translateSelection, translateBlock, translateRange, translationOf };
})();

/* ---------- 登记 / 权限 / 每日额度 ---------- */
(function () {
  var PROD_API = 'https://api.hcpthanks.ccwu.cc';
  var PROD_MEDIA = 'https://api.hcpthanks.ccwu.cc';
  var localish = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  var API = localish ? 'http://127.0.0.1:8787' : PROD_API;
  var MEDIA = localish ? 'http://127.0.0.1:8787' : PROD_MEDIA;
  try { window.JP_API = API; window.JP_MEDIA = MEDIA; } catch (e) { }

  var de = document.documentElement;
  var chip = document.getElementById('jpChip');
  if (!chip) return;
  var chipLabel = document.getElementById('jpChipLabel');
  var chipTime = document.getElementById('jpChipTime');
  var gate = document.getElementById('jpGate');
  var auth = document.getElementById('jpAuth');
  var remind = document.getElementById('jpRemind');
  var authMsg = document.getElementById('authMsg');

  var REFRESH_MS = 2 * 60 * 1000;
  var PING_MS = 15000;
  var REMIND_SEC = 30 * 60;

  var snap = null;
  var sessionSec = 0;
  var reminded = false;

  try { snap = JSON.parse(JP_LS.getItem('jp-ent') || 'null'); } catch (e) { snap = null; }

  /* 身份只认服务端给的 tier；旧缓存没有 tier 时按 state 推一次，兼容已登录的老用户。 */
  function tierOf(s) {
    if (!s) return '';
    if (s.tier) return s.tier;
    if (s.state === 'paid') return 'paid';
    if (s.state === 'member') return 'trial';
    return 'registered';
  }
  if (snap) de.dataset.tier = tierOf(snap);

  function tok() { try { return JP_LS.getItem('jp-token') || ''; } catch (e) { return ''; } }
  function storeEnt(s) {
    try { s._at = Date.now(); s.exp = Date.now() + REFRESH_MS; JP_LS.setItem('jp-ent', JSON.stringify(s)); } catch (e) { }
  }
  function wipe() {
    try { JP_LS.removeItem('jp-token'); JP_LS.removeItem('jp-ent'); } catch (e) { }
    snap = null;
    delete de.dataset.tier;
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmt(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    if (s >= 3600) return Math.floor(s / 3600) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60);
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }
  function dateOf(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /* 额度到期时，设置面板、讲解面板、选段播放器一起收起。
     底下的四个按钮（上一句 / 播放暂停 / 停止 / 下一句）不动，阅读继续。 */
  function closeUpgradePanels() {
    document.body.classList.remove('tools-open');
    document.body.classList.remove('ai-open');
    document.body.classList.remove('explain-open');
    var gateOpen = gate && !gate.hidden;
    var authOpen = auth && !auth.hidden;
    var remindOpen = remind && !remind.hidden;
    if (!gateOpen && !authOpen && !remindOpen) document.body.style.overflow = '';
  }
  function setFull(full) {
    var wasFull = de.classList.contains('jp-full');
    de.classList.toggle('jp-full', !!full);
    de.classList.toggle('jp-limited', !full);
    window.JP_FULL = !!full;
    var gear = document.getElementById('toolGear');
    if (gear) gear.hidden = !full;
    if (!full) closeUpgradePanels();
    // 权限恢复时，若用户没显式关过假名，就把它放回来
    if (full && !wasFull) {
      var pref = null;
      try { pref = JP_LS.getItem('jp-ruby'); } catch (e) { }
      if (pref === null) {
        de.classList.remove('no-ruby');
        document.body.classList.remove('no-ruby');
      }
    }
    // 运行期注音（拼音 / 上传书的假名）跟着权限与开关一起同步。
    // BASE 初始化时权限还没算出来，这里必须补一刀，否则永远停在「关」。
    var rt = window.RUBY_RUNTIME || window.PINYIN;
    if (rt) {
      try { rt.setEnabled(!!full && !de.classList.contains('no-ruby')); } catch (e) { }
    }
  }
  function label(a, b, t) {
    chip.hidden = false;
    var longText = (a || '').length > 12;
    chip.classList.toggle('is-long', longText);
    /* 长句在第一个逗号处换行，免得在词中间断开；文案都是常量，安全。 */
    if (longText) chipLabel.innerHTML = String(a).replace(/[，、]/, function (m) { return m + '<br>'; });
    else chipLabel.textContent = a;
    chipTime.textContent = b || '';
    chipTime.hidden = !b;
    chip.setAttribute('data-tone', t || 'ok');
  }
  function remainOf(s) {
    if (s.unlimited) return Infinity;
    var age = s._at ? Date.now() - s._at : 0;
    return Math.max(0, (s.remaining || 0) - age);
  }
  function T(zh, ja) { return window.UI ? UI.t(zh, ja) : zh; }
  function renderChip() {
    chip.title = snap ? T('已登记', '登録済み') : T('点此登记', 'ここで登録');
    if (snap) {
      var r = remainOf(snap);
      if (snap.state === 'paid') { label(T('通票', '定期券'), dateOf(snap.accessUntil), 'ok'); return; }
      if (snap.unlimited) { label(T('已登记', '登録済み'), '', 'ok'); return; }
      if (snap.state === 'member') { label(T('已登记', '登録済み'), fmt(r), r < 3600000 ? 'warn' : 'ok'); return; }
      if (snap.state === 'daily') { label(T('今日', '本日'), fmt(r), r < 60000 ? 'warn' : 'ok'); return; }
      if (snap.state === 'limited') { label(T('今日的额度已耗尽，唯有书卷，仍可相伴。', '今日の枠は尽きました。書物だけは、そばに残ります。'), '', 'off'); return; }
      return;
    }
    label(T('未登记', '未登録'), '', 'ok');
  }
  if (window.UI) UI.onChange(renderChip);
  function applySnap(s) {
    snap = s;
    storeEnt(s);
    de.dataset.tier = tierOf(s);
    setFull(!!s.full);
    renderChip();
  }

  function api(path, body) {
    var h = { 'Content-Type': 'application/json' };
    var t = tok();
    if (t) h.Authorization = 'Bearer ' + t;
    return fetch(API + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) })
      .then(function (r) {
        return r.json().then(
          function (d) { return { status: r.status, data: d }; },
          function () { return { status: r.status, data: {} }; }
        );
      })
      .catch(function () { return { status: 0, data: {} }; });
  }

  function ping() {
    if (!tok()) return;
    api('/heartbeat', {}).then(function (res) {
      if (res.status === 401) { wipe(); setFull(false); renderChip(); return; }
      if (res.data && res.data.ok) applySnap(res.data);
    });
  }

  function open(el) {
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    var card = el.querySelector('.gate-card');
    if (card) { card.setAttribute('tabindex', '-1'); card.focus(); }
  }
  function close(el) {
    if (!el) return;
    el.hidden = true;
    if (gate.hidden && auth.hidden && remind.hidden) document.body.style.overflow = '';
  }

  function bind(ids, fn) {
    ids.split(',').forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.addEventListener('click', fn);
    });
  }

  function hideExpiredNote() {
    var ex = document.getElementById('jpAuthExpired');
    if (ex) ex.hidden = true;
  }
  chip.addEventListener('click', function () {
    if (tok()) return;
    hideExpiredNote();
    open(auth);
  });
  bind('jpGateX,jpGateLater', function () { close(gate); });
  bind('jpRemindX,jpRemindLater', function () { close(remind); });
  bind('jpAuthX,authSkip', function () { close(auth); });

  var gateLogin = document.getElementById('jpGateLogin');
  if (gateLogin) gateLogin.addEventListener('click', function () { hideExpiredNote(); close(gate); open(auth); });
  function payHref() {
    return /\/books\/|\/cn\//.test(location.pathname) ? '../pay.html' : './pay.html';
  }
  var payLink = document.getElementById('jpGatePay');
  if (payLink) payLink.setAttribute('href', payHref());
  var remindPay = document.getElementById('jpRemindPay');
  if (remindPay) remindPay.addEventListener('click', function () { location.href = payHref(); });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!remind.hidden) { close(remind); return; }
    if (!gate.hidden) { close(gate); return; }
    if (!auth.hidden) close(auth);
  });

  /* ---------- 登记 ---------- */
  var emailEl = document.getElementById('authEmail');
  var codeEl = document.getElementById('authCode');
  var codeWrap = document.getElementById('authCodeWrap');
  var sendBtn = document.getElementById('authSend');
  var loginBtn = document.getElementById('authLogin');

  function msg(t, t2) {
    authMsg.textContent = t || '';
    authMsg.setAttribute('data-tone', t2 || '');
  }

  if (sendBtn) sendBtn.addEventListener('click', function () {
    var email = (emailEl.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { msg(T('邮箱格式不对', 'メールの形式が正しくありません'), 'err'); emailEl.focus(); return; }
    sendBtn.disabled = true;
    msg(T('正在发送…', '送信中…'));
    api('/auth/request-code', { email: email }).then(function (res) {
      sendBtn.disabled = false;
      if (res.status === 429) { msg((res.data && res.data.error) || T('请求太频繁，过一会儿再来', '回数が多すぎます。しばらくしてから'), 'err'); return; }
      if (!res.data || !res.data.ok) { msg(T('验证码没发出去，稍后再试', '認証コードを送れませんでした。あとで'), 'err'); return; }
      codeWrap.hidden = false;
      loginBtn.hidden = false;
      sendBtn.hidden = true;
      if (localish && res.data.devCode) {
        codeEl.value = res.data.devCode;
        msg(T('开发模式：验证码 ', '開発モード：認証コード ') + res.data.devCode, 'ok');
      } else {
        msg(T('验证码已发出，十分钟内有效', '認証コードを送りました。十分間有効です'), 'ok');
      }
      codeEl.focus();
    });
  });

  if (loginBtn) loginBtn.addEventListener('click', function () {
    var email = (emailEl.value || '').trim();
    var code = (codeEl.value || '').trim();
    if (!/^\d{6}$/.test(code)) { msg(T('请填六位验证码', '六桁の認証コードを入れてください'), 'err'); codeEl.focus(); return; }
    loginBtn.disabled = true;
    msg(T('正在登录…', 'ログイン中…'));
    api('/auth/verify', { email: email, code: code }).then(function (res) {
      loginBtn.disabled = false;
      if (res.data && res.data.ok && res.data.token) {
        try { JP_LS.setItem('jp-token', res.data.token); } catch (e) { }
        applySnap(res.data);
        close(auth);
        codeWrap.hidden = true;
        loginBtn.hidden = true;
        sendBtn.hidden = false;
        codeEl.value = '';
        msg('');
        ping();
        return;
      }
      msg((res.data && res.data.error) || T('验证码不对或已过期', '認証コードが違うか、期限切れです'), 'err');
    });
  });

  /* ---------- 计时 ---------- */
  var lastTick = Date.now();
  function tick() {
    var now = Date.now();
    // 后台标签页的定时器会被浏览器降频，按真实经过时间补，单次最多补 90 秒
    var delta = Math.min(90000, Math.max(0, now - lastTick));
    lastTick = now;
    sessionSec += delta / 1000;
    if (!reminded && sessionSec >= REMIND_SEC) { reminded = true; open(remind); }
    /* 权限只由服务端判定（铁律 4）。本机时钟只用于展示剩余时间，
       不再按 remainOf 撤权，也不再恢复每日 / 72 小时倒计时。 */
    renderChip();
  }

  renderChip();
  setFull(!de.classList.contains('jp-limited'));
  if (tok()) ping();
  setInterval(tick, 1000);
  setInterval(ping, PING_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) ping(); });
})();

/* W84 双语助手交接：阅读页（#rcAssist / 讲解面板 #askGo / #askPara）与精听页（#lsAssist / #askGo） */
(function () {
  'use strict';
  var STORE_KEY = 'jp-assistant-ctx';
  var ASSIST_URL = '/assistant.html';
  var pendingSel = null;

  function info() {
    if (typeof EXPLAIN !== 'undefined' && EXPLAIN && EXPLAIN.info) return EXPLAIN.info();
    return { open: false, sentence: '', block: '', explanation: '' };
  }
  function liveSel() {
    if (typeof EXPLAIN === 'undefined' || !EXPLAIN || !EXPLAIN.selection) return null;
    var s = EXPLAIN.selection();
    if (!s || !s.text) return null;
    var t = String(s.text).replace(/\s+/g, ' ').trim();
    if (t.length < 2) return null;
    return { text: t, block: s.block || '', before: s.before || '', after: s.after || '' };
  }
  function selForClick() {
    var s = liveSel();
    if (s) return s;
    if (pendingSel && pendingSel.text && pendingSel.text.length >= 2) return pendingSel;
    return null;
  }
  function norm(s) { return String(s || '').replace(/\s+/g, ''); }
  function readerLang() {
    return document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja';
  }
  function bookName() {
    return (document.body && document.body.getAttribute('data-book')) || document.title || '';
  }
  function blockItems(el) {
    if (!el || typeof TTS === 'undefined' || !TTS || !TTS.blockRange) return [];
    var blocks = typeof bookBlocks === 'function' ? bookBlocks() : [];
    var i = blocks.indexOf(el);
    if (i < 0) return [];
    try {
      var r = TTS.blockRange(i, i);
      return r && r.items ? r.items : [];
    } catch (e) { return []; }
  }
  function viewportBlock() {
    var blocks = typeof bookBlocks === 'function' ? bookBlocks() : [];
    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i];
      if (el.tagName !== 'P') continue;
      var r = el.getBoundingClientRect();
      if (r.bottom > 80 && r.top < innerHeight - 140) return el;
    }
    for (var j = 0; j < blocks.length; j++) {
      var rr = blocks[j].getBoundingClientRect();
      if (rr.bottom > 80 && rr.top < innerHeight - 140) return blocks[j];
    }
    return blocks[0] || null;
  }
  function blockById(id) {
    return id ? document.getElementById(id) : null;
  }
  function pickBlock(opts) {
    opts = opts || {};
    var inf = info();
    var sel = opts.sel || null;
    if (sel && sel.block) {
      var se = blockById(sel.block);
      if (se) return se;
    }
    if (opts.block) {
      var oe = blockById(opts.block);
      if (oe) return oe;
    }
    if (inf.open && inf.block) {
      var ie = blockById(inf.block);
      if (ie) return ie;
    }
    var hl = document.querySelector('.tts-hl');
    if (hl && hl.closest) {
      var he = hl.closest('p, h2');
      if (he) return he;
    }
    return viewportBlock();
  }
  function findSentenceIdx(items, text) {
    var want = norm(text);
    if (!want) return -1;
    var k;
    for (k = 0; k < items.length; k++) {
      var t = norm(items[k].text);
      if (t === want) return k;
    }
    for (k = 0; k < items.length; k++) {
      var tt = norm(items[k].text);
      if (tt.indexOf(want) >= 0 || want.indexOf(tt) >= 0) return k;
    }
    var head = want.slice(0, 12);
    if (head.length >= 4) {
      for (k = 0; k < items.length; k++) {
        if (norm(items[k].text).indexOf(head) >= 0) return k;
      }
    }
    return -1;
  }
  function translationOf(el) {
    if (!el || typeof READER_ZH === 'undefined' || !READER_ZH || !READER_ZH.translationOf) return '';
    try { return READER_ZH.translationOf(el) || ''; } catch (e) { return ''; }
  }
  function buildReaderCtx(scope, opts) {
    opts = opts || {};
    var inf = info();
    var sel = opts.sel || null;
    if (scope === 'sel' && !sel) scope = 'sent';
    var blockEl = pickBlock(opts);
    var items = blockItems(blockEl);
    var blocks = typeof bookBlocks === 'function' ? bookBlocks() : [];
    var bi = blockEl ? blocks.indexOf(blockEl) : -1;
    var idx = 0;
    var sentence = '';
    var selIdx = 0;
    var selSentence = '';
    if (scope === 'sel') {
      var at = findSentenceIdx(items, sel.text);
      if (at < 0) at = findSentenceIdx(items, opts.sentence || inf.sentence || '');
      selIdx = at >= 0 ? at : 0;
      idx = selIdx;
      selSentence = items[selIdx] ? items[selIdx].text : (sel.text || inf.sentence || '');
      sentence = selSentence;
    } else if (scope === 'para') {
      var anchor = opts.sentence || inf.sentence || '';
      var pi = anchor ? findSentenceIdx(items, anchor) : -1;
      idx = pi >= 0 ? pi : 0;
      sentence = items.map(function (it) { return it.text; }).join('') || anchor;
    } else {
      var target = opts.sentence || inf.sentence || '';
      if (!target && typeof TTS !== 'undefined' && TTS && TTS.currentItem) {
        var cur = TTS.currentItem();
        if (cur && cur.text) target = cur.text;
      }
      var si = findSentenceIdx(items, target);
      idx = si >= 0 ? si : 0;
      sentence = items[idx] ? items[idx].text : target;
    }
    var before = (scope !== 'para' && idx > 0 && items[idx - 1]) ? items[idx - 1].text : '';
    var after = (scope !== 'para' && items[idx + 1]) ? items[idx + 1].text : '';
    var sentences = items.map(function (it) { return { text: it.text, tr: '' }; });
    if (!sentences.length && sentence) sentences = [{ text: sentence, tr: '' }];
    var url = location.pathname + location.search + (blockEl && blockEl.id ? '#' + blockEl.id : '');
    return {
      v: 1, src: 'reader',
      book: bookName(),
      paraNo: bi >= 0 ? bi + 1 : 0,
      paraCount: blocks.length,
      scope: scope,
      idx: idx,
      sentence: sentence,
      translation: translationOf(blockEl),
      before: before,
      after: after,
      sentences: sentences,
      sel: scope === 'sel' ? { text: sel.text, idx: selIdx, sentence: selSentence } : null,
      explanation: inf.open ? (inf.explanation || '') : '',
      url: url,
      lang: readerLang()
    };
  }
  function navigate(ctx) {
    try {
      if (ctx) sessionStorage.setItem(STORE_KEY, JSON.stringify(ctx));
      else sessionStorage.removeItem(STORE_KEY);
    } catch (e) { }
    location.href = ASSIST_URL;
  }
  function goReader(scope, opts) {
    navigate(buildReaderCtx(scope, opts || {}));
  }
  function goAuto() {
    var sel = selForClick();
    if (sel) { goReader('sel', { sel: sel }); pendingSel = null; return; }
    goClusterOrPanel();
    pendingSel = null;
  }
  function goClusterOrPanel() {
    var inf = info();
    if (inf.open && inf.sentence) {
      goReader('sent', { sentence: inf.sentence, block: inf.block });
      return;
    }
    if (typeof TTS !== 'undefined' && TTS && TTS.currentItem && document.querySelector('.tts-hl')) {
      var it = TTS.currentItem();
      if (it && it.text) {
        goReader('sent', { sentence: it.text, block: it.el && it.el.id ? it.el.id : '' });
        return;
      }
    }
    goReader('sent', {});
  }
  function goPara() {
    var inf = info();
    var sel = liveSel();
    if (inf.open && inf.block) {
      goReader('para', { block: inf.block, sentence: inf.sentence, sel: sel });
      return;
    }
    goReader('para', { sel: sel, sentence: inf.sentence });
  }
  function uiJa() {
    return document.documentElement.getAttribute('data-ui-lang') === 'ja';
  }
  function updateHandoff() {
    var go = document.getElementById('askGo');
    if (!go || !document.getElementById('aiPanel')) return;
    var inf = info();
    if (!inf.open) return;
    var sel = liveSel();
    var lead = document.getElementById('askLead');
    if (sel) {
      go.textContent = uiJa()
        ? '選択範囲を聞く（' + sel.text.length + ' 字）→'
        : '问选区（' + sel.text.length + ' 字）→';
      if (lead) lead.textContent = uiJa()
        ? '選んだ文字と上の解説を一緒に持っていって、文法やニュアンス、例文、訳し方を続けて聞けます。'
        : '把选中的文字和上面的讲解一起带过去，接着问语法、语气、例句或译法。';
    } else {
      go.textContent = uiJa() ? 'この文を聞く →' : '问这一句 →';
      if (lead) lead.textContent = uiJa()
        ? 'この文と上の解説を一緒に持っていって、文法やニュアンス、例文、訳し方を続けて聞けます。'
        : '把这一句和上面的讲解一起带过去，接着问语法、语气、例句或译法。';
    }
    var para = document.getElementById('askPara');
    if (para) {
      var items = blockItems(pickBlock({ sel: sel, block: inf.block, sentence: inf.sentence }));
      para.hidden = !(items.length > 1);
    }
  }

  /* 精听页：上下文由 listen_page.py 的 window.__listenAssist.context 组装 */
  function goListen(withExplain) {
    var api = window.__listenAssist;
    var ctx = api && api.context ? api.context(withExplain) : null;
    navigate(ctx);
  }

  /* ---------- 绑定 ---------- */
  var isListen = !!document.getElementById('lsExplainBox');
  if (isListen) {
    var lgo = document.getElementById('askGo');
    if (lgo) lgo.addEventListener('click', function (ev) { ev.preventDefault(); goListen(true); });
    var lassist = document.getElementById('lsAssist');
    if (lassist) lassist.addEventListener('click', function () { goListen(false); });
    return;
  }

  window.__readerAssist = { go: function (kind) { if (kind === 'para') goPara(); else goAuto(); }, updateHandoff: updateHandoff };
  var rc = document.getElementById('rcAssist');
  if (rc) rc.addEventListener('click', goAuto);

  document.addEventListener('pointerdown', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('#askGo, #rcAssist') : null;
    if (!t) return;
    pendingSel = liveSel();
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateHandoff);
  } else {
    updateHandoff();
  }
})();