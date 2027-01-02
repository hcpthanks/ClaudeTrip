/* 中文拼音注音：只在 data-reader-lang="zh" 的页面注入。
   只在可见段落上注音，滚动到哪注到哪；关掉时还原成纯文本。
   依赖先加载的 vendor/pinyin-pro.js（全局 pinyinPro）。 */
(function () {
  var root = document.documentElement;
  if (root.getAttribute('data-reader-lang') !== 'zh') return;
  var lib = window.pinyinPro;
  if (!lib) return;

  var CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  var origin = new WeakMap();
  var done = new WeakSet();
  var observer = null;
  var enabled = false;

  function esc(s) {
    return String(s).replace(/[&<>]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
    });
  }

  function markup(text) {
    // 读音生效区覆盖优先（按词边界匹配）；未命中片段再按词注音
    var rv = window.JPReadingOverrides;
    var allSegs = lib.segment(text);
    var parts = rv ? rv.split(text, 'zh', rv.boundsOf(allSegs, 'origin')) : [{ t: text, r: null }];
    var out = [];
    for (var p = 0; p < parts.length; p++) {
      var part = parts[p];
      if (part.r) { out.push('<ruby>' + esc(part.t) + '<rt>' + esc(part.r) + '</rt></ruby>'); continue; }
      // 按词注音：一个词一条 rt，长音节才有地方放（按字注音会互相压）
      var segs = lib.segment(part.t);
      for (var i = 0; i < segs.length; i++) {
        var o = segs[i].origin, r = segs[i].result;
        if (!CJK.test(o.charAt(0)) || o === r) { out.push(esc(o)); continue; }
        out.push('<ruby>' + esc(o) + '<rt>' + esc(r) + '</rt></ruby>');
      }
    }
    return out.join('');
  }

  function sourceNow() {
    try { return (typeof activeSource === 'function') ? activeSource() : null; } catch (e) { return null; }
  }

  function blocks() {
    var src = sourceNow();
    if (src && typeof src.blocks === 'function') {
      return src.blocks().filter(function (el) {
        var tag = String(el.tagName || '').toUpperCase();
        return /^(P|H1|H2|H3|H4|H5|H6|LI|BLOCKQUOTE)$/.test(tag) && !el.closest('[data-no-tts]');
      });
    }
    return Array.prototype.slice.call(document.querySelectorAll('main p, main h2')).filter(function (el) {
      return !el.closest('.toolbar') && !el.closest('[data-no-tts]');
    });
  }

  function annotate(el) {
    if (done.has(el)) return;
    // 有嵌套标记的段落不动，避免破坏结构
    if (el.children.length) { done.add(el); return; }
    var text = el.textContent || '';
    if (!text || !CJK.test(text)) { done.add(el); return; }
    origin.set(el, text);
    el.innerHTML = markup(text);
    done.add(el);
  }

  function plain(el) {
    if (!done.has(el)) return;
    var t = origin.get(el);
    if (t != null) el.textContent = t;
    done.delete(el);
  }

  function onVisible(entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].isIntersecting) annotate(entries[i].target);
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    root.classList.toggle('pinyin-on', enabled);
    var list = blocks();
    if (sourceNow()) {                                  // 原格式书：iframe 里按节一次性注 / 还原
      for (var s0 = 0; s0 < list.length; s0++) { if (enabled) annotate(list[s0]); else plain(list[s0]); }
      return;
    }
    if (!('IntersectionObserver' in window)) {          // 老浏览器：退化成一次性全注
      for (var k = 0; k < list.length; k++) { if (enabled) annotate(list[k]); else plain(list[k]); }
      return;
    }
    if (!observer) observer = new IntersectionObserver(onVisible, { rootMargin: '300px 0px' });
    for (var i = 0; i < list.length; i++) {
      if (enabled) observer.observe(list[i]);            // 只注视，进入视口才注音
      else { observer.unobserve(list[i]); plain(list[i]); }
    }
  }

  document.addEventListener('jp-source-change', function () {
    if (enabled) setEnabled(true);
  });

  window.PINYIN = {
    setEnabled: setEnabled,
    isOn: function () { return enabled; },
    /* 内容异步插入（上传的书）后重新挂载 */
    refresh: function () { if (enabled) setEnabled(true); },
    _markup: function (t) { return markup(String(t || '')); }
  };
  window.RUBY_RUNTIME = window.PINYIN;
})();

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
function domBlocks() {
  return Array.from(document.querySelectorAll('h2, p')).filter(el =>
    !el.closest('.toolbar') && !el.closest('.jp-btip') && !el.closest('.jp-btip-mask')
    && !el.closest('.ai-panel') && !el.closest('.provenance')
    && !el.closest('.study-panel') && !el.closest('.dock') && !el.closest('.dialog')
    && !el.closest('.jpv-mask') && !el.closest('.overlay')
    && !el.closest('#cnMissing') && !el.closest('#mbView') && !el.closest('#mbPdf') && !el.closest('#mbPdfModel') && !el.closest('#mbToc'));
}
/* 内容源适配层（W117）：公共书 / TXT 用默认 DomSource；原格式书接 FoliateSource / PdfSource。
   TTS / 精读 / 译文统一经 bookBlocks() 与 activeSource() 取内容，不直接认文档结构。 */
const JP_DOM_SOURCE = {
  kind: 'dom',
  lang: document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja',
  blocks: domBlocks,
};
window.JPBookSource = JP_DOM_SOURCE;
function activeSource() {
  const s = window.JPBookSource;
  return s && s.kind && s.kind !== 'dom' ? s : null;
}
function bookBlocks() {
  const s = activeSource();
  if (s && typeof s.blocks === 'function') return s.blocks();
  return domBlocks();
}
/* 当前句是否正高亮（iframe 内容源的 .tts-hl 在子文档里，主文档 querySelector 看不到） */
function jpHasHighlight() {
  const s = activeSource();
  if (s && typeof s.hasHighlight === 'function') { try { return !!s.hasHighlight(); } catch (e) { } }
  return !!document.querySelector('.tts-hl');
}
// 「点正文」的边界：按钮、齿轮、播放条、弹窗一律不算点句子。
// 齿轮在 .toolbar 外面，只判断 .toolbar 会把「打开设置」误当成「点句子」。
const UI_CLICK_SEL = 'button, a, select, input, textarea, label, option,'
  + ' .toolbar, .tool-gear, .dock, .read-cluster, .gate, .ai-panel,'
  + ' .study-panel, .dialog, .overlay, .scrim, .jpv-mask,'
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
  try { document.dispatchEvent(new CustomEvent('jp-font-change', { detail: { fs: fs } })); } catch (e) { }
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
  try { document.dispatchEvent(new CustomEvent('jp-ruby-change', { detail: { mode: m } })); } catch (e) { }
}
function toggleRuby() {
  const off = document.documentElement.classList.contains('no-ruby') || document.body.classList.contains('no-ruby');
  setRuby(off ? 'on' : 'off');
}
function toggleTheme() {
  const dark = document.body.classList.toggle('dark');
  document.documentElement.classList.toggle('theme-dark', dark);
  document.documentElement.classList.toggle('theme-light', !dark);
  try { localStorage.setItem(THEME_KEY, dark ? '1' : '0'); } catch (e) { }
  const btn = document.getElementById('themeBtn');
  if (btn) btn.setAttribute('aria-pressed', String(dark));
  try { document.dispatchEvent(new CustomEvent('jp-theme-change', { detail: { dark: dark } })); } catch (e) { }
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
  const darkNow = darkSaved !== null
    ? darkSaved === '1'
    : document.documentElement.classList.contains('theme-dark');
  document.body.classList.toggle('dark', darkNow);
  document.documentElement.classList.toggle('theme-dark', darkNow);
  document.documentElement.classList.toggle('theme-light', !darkNow);
  const orig = toggleTheme;
  toggleTheme = function () {
    orig();
    const d = document.body.classList.contains('dark');
    JP_LS.setItem(THEME_KEY, d ? '1' : '0');
    document.documentElement.classList.toggle('theme-dark', d);
    document.documentElement.classList.toggle('theme-light', !d);
  };
})();
(function () {
  const gear = document.getElementById('toolGear');
  const sheet = document.querySelector('.toolbar');
  const panel = document.getElementById('ttsPanel');
  if (!gear || !sheet) return;
  function closeSheet() {
    document.body.classList.remove('tools-open');
    if (panel) panel.classList.remove('open');
  }
  window.closeToolSheet = closeSheet;
  window.openToolSheet = openSheet;
  const overlay = document.getElementById('toolOverlay');
  function openSheet() {
    /* 设置与精读面板互斥：打开设置前先收起面板 */
    if (window.STUDY && window.STUDY.isOpen && window.STUDY.isOpen()) window.STUDY.close();
    document.body.classList.add('tools-open');
    if (panel) panel.classList.add('open');
  }
  gear.addEventListener('click', ev => {
    ev.stopPropagation();
    openSheet();
  });
  if (overlay) overlay.addEventListener('click', closeSheet);
  const x = sheet.querySelector('.tool-sheet-x');
  if (x) x.addEventListener('click', closeSheet);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && document.body.classList.contains('tools-open')) closeSheet();
  });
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
/* W80：中文书选中条「打」——把选中的句子带到打字页（日文页由 STUDY 接管） */
(function () {
  if (document.getElementById('studyPanel')) return;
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
    var ref = '';
    try {
      var blk = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      blk = blk && blk.closest ? blk.closest('p') : null;
      if (blk) {
        var slug = location.pathname.replace(/^\/books\//, '').replace(/^\/cn\//, '')
          .replace(/\/.*$/, '').replace(/\.html$/, '');
        var ps = Array.prototype.slice.call(document.querySelectorAll('p[id^="b"]'));
        var pi = ps.indexOf(blk);
        var c = blk.cloneNode(true);
        c.querySelectorAll('rt, rp, .tr-line, .tr-ask').forEach(function (n) { n.remove(); });
        var plain = (c.textContent || '').replace(/\s+/g, '');
        var strip = function (x) { return String(x || '').replace(/[\s。、，．！？!?.,]/g, ''); };
        var m, si = -1, k = 0, re = /[^。！？!?]+[。！？!?]+[」』）)\]]?/g, want = strip(text);
        while ((m = re.exec(plain))) { if (strip(m[0]) === want) { si = k; break; } k++; }
        if (slug && pi >= 0 && si >= 0) {
          ref = (lang === 'ja' ? 'book:' + slug + ':' : 'book:cn:' + slug + ':') + pi + '.' + si;
        }
      }
    } catch (e) { ref = ''; }
    location.href = '/typing.html?lang=' + lang + '&text=' + encodeURIComponent(text.slice(0, 300))
      + (ref ? '&ref=' + encodeURIComponent(ref) : '') + '&src=book';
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
  // 线上 AI 人声：短 id 由 Worker 映射；列表由 /tts/voices 下发（W26）。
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
  // AI 人声运行态：失败一次就整场回落到浏览器语音，不打断阅读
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
      const nm = String(p.nodeName || '').toUpperCase();
      if (nm === 'RT' || nm === 'RP') return true;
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
    const doc = (el && el.ownerDocument) || document;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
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
    const sv = activeSource();
    if (sv && typeof sv.viewportBlock === 'function') {
      try {
        const vb = sv.viewportBlock();
        if (vb) { for (let i = 0; i < queue.length; i++) if (queue[i].el === vb) return i; }
      } catch (e) { }
    }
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
    const src0 = activeSource();
    if (src0 && typeof src0.clearHighlight === 'function') { try { src0.clearHighlight(); } catch (e) { } }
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
    const src1 = activeSource();
    if (src1 && typeof src1.highlight === 'function') {
      clearHL();
      try { src1.highlight(item); } catch (e) { }
      mirror();
      return;
    }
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
      if (String(node.parentNode.nodeName || '').toUpperCase() === 'RUBY') {
        node.parentNode.classList.add('tts-hl');
        rubyHls.push(node.parentNode);
        continue;
      }
      let target = node;
      if (e < len) target.splitText(e);
      if (s > 0) target = target.splitText(s);
      const ownDoc = item.el.ownerDocument || document;
      const span = ownDoc.createElement('span');
      span.className = 'tts-hl';
      target.parentNode.insertBefore(span, target);
      span.appendChild(target);
      wraps.push(span);
    }
    const first = wraps[0] || rubyHls[0];
    const srcH = activeSource();
    if (srcH && typeof srcH.scrollTo === 'function') {
      try { srcH.scrollTo(item, first); } catch (e) { }
    } else if (first) {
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
        voiceNote.textContent = UI.t('AI 人声中断，已切回浏览器语音。', 'AIボイスが途切れたため、ブラウザ音声に戻します。');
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
        voiceNote.textContent = UI.t('AI 人声用完了，已切回浏览器语音。', 'AIボイスを使い切りました。ブラウザ音声に戻します。');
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
    const srcS = activeSource();
    let r = null, selText = '';
    if (srcS && typeof srcS.selectionRange === 'function') {
      try {
        const sr = srcS.selectionRange();
        if (sr && sr.range) {
          r = sr.visual || sr.range;
          selText = String(sr.text != null ? sr.text : (sr.range.toString() || ''));
        }
      } catch (e) { }
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) { r = sel.getRangeAt(0); selText = String(sel.toString() || ''); }
    }
    if (!r || !selText.trim()) { hideRangeAction(); return; }
    const anchor = r.commonAncestorContainer;
    const el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    if (isUiTarget(el)) { hideRangeAction(); return; }
    let offX = 0, offY = 0;
    if (srcS && typeof srcS.iframeRect === 'function') {
      try { const ir = srcS.iframeRect(); offX = ir.left; offY = ir.top; } catch (e) { }
    }
    // 跨段选区常常很长：取视口内的一段来定位，别用整块外接矩形
    let rect = null;
    const rects = Array.from(r.getClientRects()).filter(x => x.width > 0 || x.height > 0);
    for (const x of rects) {
      if (x.bottom > 70 && x.top < innerHeight - 12) { rect = x; break; }
    }
    if (!rect) rect = r.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hideRangeAction(); return; }
    const mrect = { left: rect.left + offX, right: rect.right + offX, top: rect.top + offY, bottom: rect.bottom + offY, width: rect.width, height: rect.height };
    const below = mrect.top < 80 && mrect.bottom < innerHeight - 70;
    const left = Math.max(80, Math.min(innerWidth - 80, mrect.left + mrect.width / 2));
    const top = below
      ? Math.min(innerHeight - 62, mrect.bottom + 8)
      : Math.max(64, mrect.top - 8);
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
    Promise.resolve(L.loadMore()).then(function (res) {
      loadingMore = false;
      if (g !== gen) return;
      const isSrc = !!activeSource();
      /* 内容追加后必须整本重切：buildQueue() 有「已有队列就返回」的快路径 */
      queue = [];
      buildQueue();
      if (isSrc) {
        /* 原格式书换节：旧节队列被新节替换，从新节第一句接着读 */
        if (res === false) { finish(); return; }
        startIdx = null; endIdx = null;
        updateRangeInfo();
        target = 0;
      }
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

  /* 点句入口：原格式书由内容源把坐标映射成队列下标（或模型块里的 Range）；公共书 / TXT 仍走 DOM。 */
  function sourceQueueIndex(x, y) {
    const s = activeSource();
    if (s && typeof s.pointSentence === 'function') {
      try {
        const v = s.pointSentence(x, y);
        if (typeof v === 'number') return v;
        if (v && v.startContainer) return queueIndexAtRange(v);
      } catch (e) { }
    }
    return queueIndexAtRange(pointRange(x, y));
  }

  function blockOfNode(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !el.closest) return null;
    const b = el.closest('p, h2');
    if (b) return b;
    const all = bookBlocks();
    for (let i = 0; i < all.length; i++) if (all[i].contains(el)) return all[i];
    return null;
  }

  function queueIndexAtRange(range) {
    if (!range) return -1;
    let node = range.startContainer;
    let off = range.startOffset;
    if (node.nodeType === 3 && inRt(node)) {
      let p = node.parentNode;
      while (p && String(p.nodeName || '').toUpperCase() !== 'RUBY') p = p.parentNode;
      const base = p && textNodesOf(p)[0];
      if (base) { node = base; off = 0; }
    }
    const block = blockOfNode(node);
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
    const i = sourceQueueIndex(x, y);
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
      while (p && String(p.nodeName || '').toUpperCase() !== 'RUBY') p = p.parentNode;
      const base = p && textNodesOf(p)[0];
      if (base) { node = base; off = 0; }
    }
    if (node.nodeType !== 3) {
      const block = blockOfNode(node);
      if (!block) return -1;
      const nodes = textNodesOf(block);
      if (!nodes.length) return -1;
      const target = nodes[Math.min(off, nodes.length - 1)];
      return globalTextOffset(target, off >= nodes.length ? target.nodeValue.length : 0);
    }
    return globalTextOffset(node, off);
  }

  function applySelectionRange() {
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const src2 = activeSource();
    if (src2 && typeof src2.selectionSentences === 'function') {
      try {
        const r = src2.selectionSentences();
        if (r && typeof r.start === 'number' && typeof r.end === 'number') {
          startIdx = r.start; endIdx = r.end; idx = r.start; pickConsumed = Date.now();
          if (getState() !== 'idle') stop();
          updateRangeInfo();
          return r.end - r.start + 1;
        }
      } catch (e) { }
    }
    let r = null;
    if (src2 && typeof src2.selectionRange === 'function') {
      try {
        const sr = src2.selectionRange();
        if (sr && sr.range) r = sr.range;
      } catch (e) { }
    }
    if (!r) {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
      r = sel.getRangeAt(0);
    }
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

  /* 设起点 / 终点或 Shift+点击：公共书与 iframe 原格式书共用这一段 */
  function handlePickOrShift(i, ev) {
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
      return true;
    }
    if (ev && ev.shiftKey) {
      if (startIdx != null && i < startIdx) i = startIdx;
      endIdx = i;
      pickConsumed = Date.now();
      if (getState() !== 'idle') stop();
      updateRangeInfo();
      return true;
    }
    return false;
  }

  function onDocClick(ev) {
    if (isUiTarget(ev.target)) return;
    if (Math.abs(ev.clientX - downX) > 5 || Math.abs(ev.clientY - downY) > 5) return; // 拖动选字，不改范围
    if (!queue.length) buildQueue();
    if (!queue.length) return;
    let i = sourceQueueIndex(ev.clientX, ev.clientY);
    if (i < 0) return;
    handlePickOrShift(i, ev);
    // 普通单击：不改范围。单击起读由正文 click 处理器即时处理，没有 320ms 延迟。
  }

  /* iframe 内容源（FoliateSource）里的点句：range 来自 iframe 文档，直接当成点击处理 */
  function sourceClick(range, ev) {
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const i = queueIndexAtRange(range);
    if (i < 0) return false;
    if (handlePickOrShift(i, ev)) return true;
    if (Date.now() - pickConsumed < 500) return false;
    if (document.body.classList.contains('tools-open')) return false;
    if (panel.classList.contains('open') || pickMode) return false;
    const hasRange = startIdx != null || endIdx != null;
    if (hasRange) {
      const s0 = startIdx == null ? 0 : startIdx;
      const e0 = endIdx == null ? queue.length - 1 : endIdx;
      if (i < s0 || i > e0) return false;
    }
    idx = i;
    startFrom(i);
    return true;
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
      voiceNote.textContent = UI.t('AI 人声暂时不可用，已切回浏览器语音。', 'AIボイスは一時的に使えません。ブラウザ音声に戻しました。');
    } else if (!hasToken()) {
      voiceNote.textContent = UI.t('AI 人声需要先登录。', 'AIボイスはログインが必要です。');
    } else if (aiRemain != null && aiRemain > 0) {
      voiceNote.textContent = UI.t('AI 人声 · 剩余 ' + aiRemain + ' 分钟', 'AIボイス・残り' + aiRemain + '分');
    } else if (aiRemain === 0) {
      voiceNote.textContent = UI.t('AI 人声还没有开通。', 'AIボイスはまだ開通していません。');
    } else {
      voiceNote.textContent = UI.t('AI 人声：按剩余时长计费，从下一句开始生效。', 'AIボイスは残り時間で課金、次の文から有効です。');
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
    aiGroup.label = UI.t('AI 人声 · 更自然', 'AIボイス・より自然');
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

  /* 单击正文：只移动播放位置，不改选段；选段外的句子不接管播放。
     中日两页共用这一个入口（以前只在查词脚本里接线，中文页因此没有单击起读）。 */
  function jumpToPoint(x, y) {
    if (Date.now() - pickConsumed < 500) return false;
    if (panel.classList.contains('open') || pickMode) return false;
    const hasRange = startIdx != null || endIdx != null;
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const i = sourceQueueIndex(x, y);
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
    rangeInfo,
    prev() { jump(-1); },
    next() { jump(1); },
    replay,
    clearRange,
    setPick,
    isPicking() { return !!pickMode; },
    jumpToPoint,
    sourceClick,
    showSelectionAction: showRangeAction,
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

  /* 内容源换节：旧的整节队列作废；正在跨节续读（loadingMore）时交给 tryLoadMore 重建 */
  document.addEventListener('jp-source-change', function (ev) {
    const d = (ev && ev.detail) || {};
    if (loadingMore || d.sameDoc) return;
    if (getState() !== 'idle') stop();
    queue = [];
    clearHL();
    hlIdx = -1;
    idx = 0;
    startIdx = null;
    endIdx = null;
    repDone = 0;
    loopDone = 0;
    updateRangeInfo();
    updateBtn();
    updateRepeatBadge();
  });
})();
window.JP_TTS = TTS;

if (/[?&]debug=1(?=&|$)/.test(location.search)) {
  window.__readerTest = {
    snap: function () { return TTS.debugSnapshot(); },
    count: function () { return TTS.debugSnapshot().count; },
    lang: function () { return document.documentElement.lang; },
    ttsLang: function () { return TTS.debugSnapshot().lang; },
    goTo: function (i) { if (TTS.debugGoTo) TTS.debugGoTo(i); }
  };
}

/* ---------- 登录 / 权限 / 每日额度 ---------- */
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
    var authOpen = auth && !auth.hidden;
    var remindOpen = remind && !remind.hidden;
    if (!authOpen && !remindOpen) document.body.style.overflow = '';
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
  function isPaid() { return !!(snap && (tierOf(snap) === 'paid' || snap.state === 'paid')); }
  function remainOf(s) {
    if (s.unlimited) return Infinity;
    var age = s._at ? Date.now() - s._at : 0;
    return Math.max(0, (s.remaining || 0) - age);
  }
  function T(zh, ja) { return window.UI ? UI.t(zh, ja) : zh; }
  function renderChip() {
    chip.title = snap ? T('已登录', 'ログイン済み') : T('点此登录', 'ここでログイン');
    if (snap) {
      var r = remainOf(snap);
      if (snap.state === 'paid') { label(T('通票', '定期券'), dateOf(snap.accessUntil), 'ok'); return; }
      if (snap.unlimited) { label(T('已登录', 'ログイン済み'), '', 'ok'); return; }
      if (snap.state === 'member') { label(T('已登录', 'ログイン済み'), fmt(r), r < 3600000 ? 'warn' : 'ok'); return; }
      if (snap.state === 'daily') { label(T('今日', '本日'), fmt(r), r < 60000 ? 'warn' : 'ok'); return; }
      if (snap.state === 'limited') { label(T('今日的额度已耗尽，唯有书卷，仍可相伴。', '今日の枠は尽きました。書物だけは、そばに残ります。'), '', 'off'); return; }
      return;
    }
    label(T('未登录', '未ログイン'), '', 'ok');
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
    if (!auth && !remind) document.body.style.overflow = '';
    else if ((!auth || auth.hidden) && (!remind || remind.hidden)) document.body.style.overflow = '';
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
  bind('jpRemindX,jpRemindLater', function () { close(remind); });
  bind('jpAuthX,authSkip', function () { close(auth); });

  function payHref() {
    return /\/books\/|\/cn\//.test(location.pathname) ? '../pay.html' : './pay.html';
  }
  var remindPay = document.getElementById('jpRemindPay');
  if (remindPay) remindPay.addEventListener('click', function () { location.href = payHref(); });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (remind && !remind.hidden) { close(remind); return; }
    if (auth && !auth.hidden) close(auth);
  });

  /* ---------- 登录 ---------- */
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
    if (!reminded && sessionSec >= REMIND_SEC) { reminded = true; if (!isPaid()) open(remind); }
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
