/* 我的书：原格式阅读壳（PDF / EPUB / MOBI / AZW3 / FB2）。
   TXT 仍走 reader-cn.js / reader.js 老路径；这里只负责把原文件按本来面貌画出来：
   - PDF：PDF.js 逐页 canvas + 文字层（连续滚动、缩放、目录、页码）
   - EPUB / MOBI / AZW3 / FB2：foliate-js 原格式渲染（保留假名、竖排、图片、版式）
   进度与显示偏好存在 localStorage，按书 id 记位置。 */
(function () {
  'use strict';
  var PREF_KEY = 'jp-mybook-prefs-v1';
  var POS_KEY = 'jp-mybook-pos-v1';
  var S = { meta: null, store: null, ctrl: null, kind: '', prefs: {}, toc: [], folCss: null };

  function $(id) { return document.getElementById(id); }
  function T(zh, ja) {
    try { if (window.UI && UI.t) return UI.t(zh, ja); } catch (e) { }
    return zh;
  }
  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { }
  }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function openErr(e) {
    var m = (e && e.message) || '';
    if (/encrypt|DRM|密码/i.test(m)) return T('这本书有加密保护，打不开。', 'この本は暗号化されていて開けません。');
    if (/Zip|inflate|invalid|corrupt|Offset|bounds/i.test(m)) {
      return T('文件读不出来，可能损坏或格式不标准。', 'ファイルを読めません。壊れているか、標準的でない形式かもしれません。');
    }
    return T('打开失败：', '開けませんでした：') + (m || T('未知错误', '不明なエラー'));
  }
  function setLoading(on, text) {
    var el = $('mbLoading');
    if (!el) return;
    if (text) el.textContent = text;
    el.hidden = !on;
  }
  function showError(msg) {
    setLoading(false);
    var el = $('mbErr');
    el.textContent = msg;
    el.hidden = false;
  }

  /* ---------- 显示偏好（主题 / 字号走站点统一设置） ---------- */
  function savePrefs() { writeJson(PREF_KEY, S.prefs); }
  function isDark() {
    return document.documentElement.classList.contains('theme-dark') || document.body.classList.contains('dark');
  }
  function currentFontPx() {
    try {
      var v = parseFloat(window.JP_LS ? JP_LS.getItem('jp-fs') : localStorage.getItem('jp-fs'));
      if (v) return v;
    } catch (e) { }
    var cs = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs'));
    return cs || 19;
  }
  /* EPUB 自己的字号比例（50%–300%，步进 10%）：和站点统一设置的 3 档字号分开存，
     页面上只保留页面条一处调整，避免两套控件互相覆盖、卡在 25px 上限。 */
  function epubPct() {
    var v = Number(S.prefs.fontPct);
    if (!(v > 0)) {
      var old = parseFloat(S.prefs.fontPx) || currentFontPx();
      v = old > 0 ? Math.round(old / 19 * 100) : 100;
    }
    return Math.max(50, Math.min(300, Math.round(v)));
  }
  function rubyOffNow() {
    return document.documentElement.classList.contains('no-ruby') || document.body.classList.contains('no-ruby');
  }
  function folPrefs() {
    return Object.assign({}, S.prefs, { dark: isDark(), fontPct: epubPct(), rubyOff: rubyOffNow() });
  }
  function folCssNow() { return S.folCss ? S.folCss(folPrefs()) : ''; }
  function syncFontLbl() {
    var lbl = $('mbFontLbl');
    if (lbl) lbl.textContent = epubPct() + '%';
  }
  function syncPressed() {
    var p = S.prefs;
    document.querySelectorAll('[data-mb-cols]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mb-cols') === (p.cols || '2') ? 'true' : 'false');
    });
    document.querySelectorAll('[data-mb-cols-bar]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mb-cols-bar') === (p.cols || '2') ? 'true' : 'false');
    });
    document.querySelectorAll('[data-mb-view]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mb-view') === (p.pdfView || 'single') ? 'true' : 'false');
    });
    var zl = $('mbZoomLbl');
    if (zl) zl.textContent = Math.round(p.pdfZoom || 100) + '%';
  }
  function restyleFoliate() {
    if (S.kind === 'foliate' && S.ctrl && S.folCss) S.ctrl.setStyles(folCssNow());
  }
  /* 底栏（dock）高度 → 给 #mbView / #mbPdf 让出空间 */
  function stepFont(dir) {
    S.prefs.fontPct = Math.max(50, Math.min(300, epubPct() + (dir > 0 ? 10 : -10)));
    savePrefs();
    syncFontLbl();
    restyleFoliate();
  }
  function syncDock() {
    var d = $('dock');
    var h = 0;
    if (d) {
      var r = d.getBoundingClientRect();
      if (r.height > 0) h = Math.ceil(r.height) + 20;
    }
    document.documentElement.style.setProperty('--mb-dock-h', h + 'px');
  }

  /* ---------- 进度记忆 ---------- */
  function posOf(id) { return readJson(POS_KEY)[id] || {}; }
  function savePos(id, data) {
    var all = readJson(POS_KEY);
    all[id] = Object.assign({}, all[id] || {}, data, { at: Date.now() });
    var keys = Object.keys(all);
    if (keys.length > 80) {
      keys.sort(function (a, b) { return (all[a].at || 0) - (all[b].at || 0); });
      for (var i = 0; i < keys.length - 80; i++) delete all[keys[i]];
    }
    writeJson(POS_KEY, all);
  }

  /* ---------- 目录 ---------- */
  function tocLabel(x) {
    if (!x) return '';
    if (typeof x === 'string') return x;
    var keys = Object.keys(x);
    return keys.length ? String(x[keys[0]] || '') : '';
  }
  function flattenToc(list, depth, out) {
    out = out || [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      out.push({ label: tocLabel(it.label) || T('（未命名）', '（名称なし）'), href: it.href || '', page: it.page || 0, depth: depth || 0 });
      if (it.subitems && it.subitems.length) flattenToc(it.subitems, (depth || 0) + 1, out);
    }
    return out;
  }
  function renderToc() {
    var box = $('mbTocList');
    box.innerHTML = '';
    if (!S.toc.length) {
      var empty = document.createElement('p');
      empty.className = 'mb-toc-empty';
      empty.textContent = T('这本书没有目录。', 'この本に目次はありません。');
      box.appendChild(empty);
      return;
    }
    S.toc.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'mb-tocitem';
      b.setAttribute('data-depth', String(Math.min(2, it.depth || 0)));
      b.textContent = it.label;
      b.addEventListener('click', function () {
        closeDrawers();
        if (!S.ctrl) return;
        if (S.kind === 'pdf' && it.page) S.ctrl.goToPage(it.page);
        else if (S.kind === 'foliate' && it.href) S.ctrl.goTo(it.href).catch(function () { });
      });
      box.appendChild(b);
    });
  }
  function setToc(items) {
    S.toc = items || [];
    renderToc();
  }

  /* ---------- 顶栏 / 抽屉 ---------- */
  function closeDrawers() {
    $('mbToc').hidden = true;
  }
  function toggleDrawer(id) {
    var el = $(id);
    var willOpen = el.hidden;
    closeDrawers();
    el.hidden = !willOpen;
  }
  function step(dir) {
    if (!S.ctrl) return;
    try { if (dir > 0) S.ctrl.next(); else S.ctrl.prev(); } catch (e) { }
  }
  function onPdfState(st) {
    $('mbProg').textContent = T('第 ' + st.page + ' / ' + st.total + ' 页', st.page + ' / ' + st.total + ' ページ');
    savePos(S.meta.id, { page: st.page });
    var dirty = false;
    if (st.zoom && Math.round(st.zoom) !== Math.round(S.prefs.pdfZoom || 0)) {
      S.prefs.pdfZoom = Math.round(st.zoom);
      dirty = true;
    }
    if (st.view && st.view !== (S.prefs.pdfView || 'single')) {
      S.prefs.pdfView = st.view;
      dirty = true;
    }
    if (dirty) { savePrefs(); syncPressed(); }
  }
  function onFolLoc(detail, view) {
    var rawFrac = detail.fraction;
    var fracOk = typeof rawFrac === 'number' && isFinite(rawFrac);
    var frac = fracOk ? clamp(rawFrac, 0, 1) : 0;
    $('mbProg').textContent = Math.round(frac * 100) + '%';
    var data = { cfi: detail.cfi || '' };
    if (fracOk) data.fraction = frac;
    /* 另存「第几节 + 节内位置」：书名 / 假名 / 高亮会改 iframe DOM，CFI 可能失效；
       节序号 + 节内比例不受 DOM 结构影响，恢复更稳。 */
    try {
      var sec = detail.section && typeof detail.section.current === 'number' ? detail.section.current : -1;
      if (fracOk && sec >= 0 && view && typeof view.getSectionFractions === 'function') {
        var fr = view.getSectionFractions();
        var a = sec === 0 ? 0 : (fr[sec] - Number.EPSILON);
        var b = (fr[sec + 1] != null ? fr[sec + 1] : 1) - Number.EPSILON;
        if (b > a) {
          data.sec = sec;
          data.sub = clamp((rawFrac - a) / (b - a), 0, 1);
        }
      }
    } catch (e) { }
    savePos(S.meta.id, data);
  }
  function bindBar() {
    var back = $('mbBack');
    if (back) {
      var isZh = document.documentElement.getAttribute('data-reader-lang') === 'zh';
      back.href = isZh ? './upload.html' : './upload-ja.html';
      var backLabel = T('返回我的书', 'マイ本棚へ戻る');
      back.title = backLabel;
      back.setAttribute('aria-label', backLabel);
    }
    $('mbTocBtn').addEventListener('click', function () { toggleDrawer('mbToc'); });
    $('mbSetBtn').addEventListener('click', function (ev) {
      if (ev) ev.stopPropagation();
      if (window.openToolSheet) { window.openToolSheet(); return; }
      /* 中文页的脚本包不含 SHELL_SCRIPT：这里自己开同一个设置弹层 */
      if (window.STUDY && window.STUDY.isOpen && window.STUDY.isOpen()) window.STUDY.close();
      document.body.classList.add('tools-open');
    });
    function closeTools() {
      if (window.closeToolSheet) window.closeToolSheet();
      else document.body.classList.remove('tools-open');
    }
    var ov = $('toolOverlay');
    if (ov) ov.addEventListener('click', closeTools);
    var tx = document.querySelector('.toolbar .tool-sheet-x');
    if (tx) tx.addEventListener('click', closeTools);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('tools-open')) closeTools();
    });
    document.addEventListener('click', function (ev) {
      if (!document.body.classList.contains('tools-open')) return;
      var t = ev.target;
      if (t && t.closest && (t.closest('.toolbar') || t.closest('.tool-gear') || t.closest('#mbSetBtn'))) return;
      setTimeout(closeTools, 0);
    });
    $('mbTocClose').addEventListener('click', closeDrawers);
    $('mbPrev').addEventListener('click', function () { step(-1); });
    $('mbNext').addEventListener('click', function () { step(1); });
    document.addEventListener('jp-theme-change', restyleFoliate);
    document.addEventListener('jp-ruby-change', restyleFoliate);
    $('mbFontOut').addEventListener('click', function () { stepFont(-1); });
    $('mbFontIn').addEventListener('click', function () { stepFont(1); });
    document.querySelectorAll('[data-mb-cols-bar]').forEach(function (b) {
      b.addEventListener('click', function () {
        var n = b.getAttribute('data-mb-cols-bar');
        S.prefs.cols = n;
        savePrefs(); syncPressed();
        if (S.kind === 'foliate' && S.ctrl && S.ctrl.setColumns) S.ctrl.setColumns(n);
      });
    });
    window.addEventListener('resize', syncDock);
    setTimeout(syncDock, 300);
    setTimeout(syncDock, 1200);
    $('mbZoomOut').addEventListener('click', function () { if (S.ctrl && S.ctrl.zoomBy) S.ctrl.zoomBy(1 / 1.15); });
    $('mbZoomIn').addEventListener('click', function () { if (S.ctrl && S.ctrl.zoomBy) S.ctrl.zoomBy(1.15); });
    $('mbFitW').addEventListener('click', function () {
      S.prefs.pdfZoom = 100; savePrefs(); syncPressed();
      if (S.ctrl && S.ctrl.setZoom) S.ctrl.setZoom(100);
    });
    $('mbFitP').addEventListener('click', function () {
      if (S.ctrl && S.ctrl.fitPage) S.ctrl.fitPage();
    });
    document.querySelectorAll('[data-mb-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-mb-view');
        S.prefs.pdfView = v;
        savePrefs(); syncPressed();
        if (S.ctrl && S.ctrl.setView) S.ctrl.setView(v);
      });
    });
    document.querySelectorAll('[data-mb-cols]').forEach(function (b) {
      b.addEventListener('click', function () {
        var n = b.getAttribute('data-mb-cols');
        S.prefs.cols = n;
        savePrefs(); syncPressed();
        if (S.kind === 'foliate' && S.ctrl && S.ctrl.setColumns) S.ctrl.setColumns(n);
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeDrawers(); return; }
      if (S.kind !== 'foliate') return;
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '')) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    });
  }

  /* ---------- 打开书 ---------- */
  function fileOf(record, meta) {
    var blob = record && record.blob;
    if (!blob) return null;
    if (typeof File !== 'undefined' && blob instanceof File) return blob;
    var name = (record && record.name) || meta.fileName || 'book';
    return new File([blob], name, { type: blob.type || '' });
  }
  /* 扫描版 PDF（无文字层）：提示 15 秒后自动消失 + 禁用学习按钮；带文字层时恢复。 */
  var noticeTimer = 0;
  function hideNotice() {
    var n = $('mbPdfNotice');
    if (n) n.hidden = true;
    noticeTimer = 0;
  }
  function setScanned(on) {
    document.body.classList.toggle('mb-pdf-scanned', !!on);
    var note = $('mbPdfNotice');
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = 0; }
    if (note) {
      note.hidden = !on;
      if (on) {
        note.textContent = T('扫描版 PDF 没有文字层，暂时只能原样阅读。', 'スキャン版 PDF はテキスト層がないため、今はそのまま読むことだけできます。');
        noticeTimer = setTimeout(hideNotice, 15000);
      }
    }
    var sel = '#rcPlay,#rcPrev,#rcNext,#rcStop,#rcTrans,#rcStudy,#rcType,#rcAssist,#rubyMode,#readMode button,.dock-play button,.dock-play select';
    document.querySelectorAll(sel).forEach(function (b) {
      b.disabled = !!on;
      if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    });
  }
  function bindPdfSource(ctrl) {
    var src = ctrl && ctrl.source;
    window.JPBookSource = src || null;
    var scanned = !!(src && src.textLayer === false);
    setScanned(scanned);
    if (src) {
      window.JP_BOOK_LOADER = {
        hasMore: function () { return src.hasMore(); },
        loadMore: function () { return src.loadMore(); }
      };
    }
    try { document.dispatchEvent(new CustomEvent('jp-source-change', { detail: { kind: 'open' } })); } catch (e) { }
    try { if (typeof TTS !== 'undefined' && TTS && TTS.refreshQueue) TTS.refreshQueue(); } catch (e) { }
  }
  function startPdf(file) {
    var pos = posOf(S.meta.id);
    $('mbPdf').hidden = false;
    $('mbPdfBar').hidden = false;
    setLoading(true, T('正在打开 PDF…', 'PDF を開いています…'));
    import('./mybook-pdf.js').then(function (mod) {
      return mod.openPdf({
        container: $('mbPdf'),
        file: file,
        initial: pos.page || 1,
        zoom: S.prefs.pdfZoom || 100,
        view: S.prefs.pdfView || 'single',
        onState: onPdfState,
        onToc: setToc
      });
    }).then(function (ctrl) {
      S.ctrl = ctrl; S.kind = 'pdf';
      bindPdfSource(ctrl);
      setLoading(false);
    }).catch(function (e) {
      try { console.error('PDF 打开失败', e); } catch (_) { }
      showError(openErr(e));
    });
  }
  function startFoliate(file) {
    var pos = posOf(S.meta.id);
    $('mbView').hidden = false;
    /* 位置恢复顺序：节序号 + 节内比例（最稳）→ 全书 fraction → CFI（DOM 变了可能失效）→ 从头 */
    var locs = [];
    if (typeof pos.sec === 'number' && typeof pos.sub === 'number' && isFinite(pos.sub)) {
      locs.push({ sec: pos.sec, sub: pos.sub });
    }
    if (typeof pos.fraction === 'number' && isFinite(pos.fraction)) locs.push({ fraction: pos.fraction });
    if (pos.cfi) locs.push(pos.cfi);
    setLoading(true, T('正在打开…', '開いています…'));
    import('./mybook-foliate.js').then(function (mod) {
      S.folCss = mod.foliateCss;
      return mod.openBook({
        container: $('mbView'),
        file: file,
        locations: locs,
        css: folCssNow(),
        onRelocate: onFolLoc,
        onToc: function (raw) { setToc(flattenToc(raw)); }
      });
    }).then(function (ctrl) {
      S.ctrl = ctrl; S.kind = 'foliate';
      if (ctrl.setColumns) ctrl.setColumns(S.prefs.cols || '2');
      var ebar = $('mbEpubBar');
      if (ebar) ebar.hidden = false;
      if (ctrl.source) window.JPBookSource = ctrl.source;
      try { document.dispatchEvent(new CustomEvent('jp-source-change', { detail: { kind: 'open' } })); } catch (e) { }
      try { if (typeof TTS !== 'undefined' && TTS && TTS.refreshQueue) TTS.refreshQueue(); } catch (e) { }
      syncPressed();
      setLoading(false);
    }).catch(function (e) {
      try { console.error('电子书打开失败', e); } catch (_) { }
      showError(openErr(e));
    });
  }
  function open(meta, store) {
    if (S.ctrl && S.ctrl.destroy) { try { S.ctrl.destroy(); } catch (e) { } }
    S.ctrl = null;
    try { window.JPBookSource = window.JP_DOM_SOURCE || null; } catch (e) { }
    try { delete window.JP_BOOK_LOADER; } catch (e) { window.JP_BOOK_LOADER = null; }
    setScanned(false);
    S.meta = meta;
    S.store = store;
    S.prefs = readJson(PREF_KEY);
    if (!S.prefs.cols) S.prefs.cols = '2';
    var fmt = String(meta.format || '').toLowerCase();
    var isPdf = fmt === 'pdf';
    document.body.classList.add('mb-orig');
    if (isPdf) document.body.classList.add('mb-pdf');
    $('mbBar').hidden = false;
    $('mbBookTitle').textContent = meta.title || '';
    $('mbProg').textContent = '…';
    if (!S.prefs.fontPct) S.prefs.fontPct = epubPct();
    var ebar0 = $('mbEpubBar');
    if (ebar0) ebar0.hidden = isPdf;
    syncFontLbl();
    syncPressed();
    bindBar();
    syncDock();
    setToc([]);
    store.file(meta.id).then(function (rec) {
      var file = fileOf(rec, meta);
      if (!file) {
        showError(T('原文件不在这台电脑上（可能换了浏览器或清过数据），请重新上传一本。',
          '元のファイルがこの端末にありません。もう一度アップロードしてください。'));
        return;
      }
      if (isPdf) startPdf(file); else startFoliate(file);
    }).catch(function (e) {
      try { console.error('读取原文件失败', e); } catch (_) { }
      showError(openErr(e));
    });
  }

  window.MyBook = { open: open };
})();
