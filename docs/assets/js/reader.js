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
  + ' .toolbar, .tool-gear, .read-cluster, .jp-player, .gate, .ai-panel, .dict-panel,'
  + ' .tts-repeat-badge, .read-progress, .trial-chip, .book-back, .ui-switch, .skip-link,'
  + ' .range-chip, .range-action, .range-toast, .sel-bar';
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
  const CHAPTER_KEY = 'jp-chapter:' + BOOK_ID;
  let HASH_TARGET = '';
  try { HASH_TARGET = location.hash ? decodeURIComponent(location.hash.slice(1)) : ''; } catch (e) { HASH_TARGET = ''; }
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
  function restorePos() {
    // 带句子深链（#b12）时以链接为准，不再恢复上次位置
    if (HASH_TARGET) {
      const target = document.getElementById(HASH_TARGET);
      if (target) {
        if (!hashShown) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
          target.classList.add('hash-hl');
          setTimeout(() => target.classList.remove('hash-hl'), 2600);
          hashShown = true;
        }
        restored = true;
        return;
      }
    }
    const parts = (JP_LS.getItem(ANCHOR_KEY) || '').split(':');
    const i = parseInt(parts[0], 10);
    const off = parseInt(parts[1], 10);
    const ps = blocks();
    const el = i >= 0 && i < ps.length ? ps[i] : null;
    const y = JP_LS.getItem(SCROLL_KEY) || JP_LS.getItem('jp-book-scroll');
    if (el) {
      el.scrollIntoView({ block: 'start', behavior: 'instant' });
      if (off) scrollBy(0, -off);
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
    document.body.classList.remove('tools-open');
    if (panel) panel.classList.remove('open');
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
      if (ev.target.closest('.tool-sheet-x')) return;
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

  gear.addEventListener('click', ev => {
    ev.stopPropagation();
    restorePos();
    document.body.classList.add('tools-open');
    if (panel) panel.classList.add('open');
  });
  const x = sheet.querySelector('.tool-sheet-x');
  if (x) x.addEventListener('click', closeSheet);
  document.addEventListener('click', ev => {
    if (!document.body.classList.contains('tools-open')) return;
    if (ev.target.closest && (ev.target.closest('.toolbar') || ev.target.closest('.tool-gear'))) return;
    // 延后关闭：让「点句子设起点 / 终点」先执行
    setTimeout(closeSheet, 0);
  });
  // 只有「解」会切到解析面板；其余设置改完面板保持打开，免得反复重开
  const aiOpenBtn = sheet.querySelector('#aiBtn');
  if (aiOpenBtn) aiOpenBtn.addEventListener('click', closeSheet);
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
  const playBtn = document.getElementById('ttsPlayBtn');
  const rcPlay = document.getElementById('rcPlay');
  const voiceSel = document.getElementById('ttsVoice');
  const auditionBtn = document.getElementById('ttsAudition');
  const voiceNote = document.getElementById('ttsVoiceNote');
  const rateEl = document.getElementById('ttsRate');
  const rateVal = document.getElementById('ttsRateVal');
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
  let pickConsumed = 0;    // 刚因设范围消费掉的点击，避免 320ms 后又被当成「从这句开始读」
  let tapTimer = null;     // 单击起读的 320ms 延迟，双击时取消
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
      a.onended = function () { cleanupAiAudio(); if (g === gen) onend(); };
      a.onerror = function () {
        cleanupAiAudio(); aiFailed = true; syncVoiceNote();
        if (g === gen) onerror({ error: 'synthesis-failed' });
      };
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
    playBtn.classList.toggle('is-playing', playing);
    playBtn.setAttribute('aria-label', playing ? UI.t('暂停朗读', '朗読を一時停止') : UI.t('朗读', '朗読'));
    playBtn.setAttribute('aria-pressed', String(playing));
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
    clearTimeout(tapTimer);   // 停止后不再接受待触发的单击起读
    tapTimer = null;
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
    clearTimeout(tapTimer);
    tapTimer = null;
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
    // 普通单击：不改范围。单击起读由 TTS 的 320ms 单击处理器统一负责（中日同一套）。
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

  rateEl.value = JP_LS.getItem('jp-tts-rate') || '1';
  const syncRate = () => { rateVal.textContent = parseFloat(rateEl.value); };
  syncRate();
  rateEl.addEventListener('input', () => {
    syncRate();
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
  // 单击正文：延后 320ms，等双击判定；双击时由查词脚本调用 TTS.cancelTap() 取消
  document.addEventListener('click', ev => {
    clearTimeout(tapTimer);
    if (isUiTarget(ev.target)) return;
    // 面板开着时点正文只关面板，不顺手起读
    const sheetWasOpen = document.body.classList.contains('tools-open');
    tapTimer = setTimeout(() => { if (!sheetWasOpen) jumpToPoint(ev.clientX, ev.clientY); }, 320);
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
    if (!hasRange && getState() !== 'playing' && getState() !== 'paused' && getState() !== 'gap') return false;
    if (!queue.length) buildQueue();
    if (!queue.length) return false;
    const i = queueIndexAtRange(pointRange(x, y));
    if (i < 0) return false;
    if (hasRange) {
      const s = startIdx == null ? 0 : startIdx;
      const e = endIdx == null ? queue.length - 1 : endIdx;
      if (i < s || i > e) { flash(UI.t('这一句在选段之外，先清除或重设范围', 'この文は範囲の外です。先に範囲を消すか設定し直してください')); return false; }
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
    cancelTap() { clearTimeout(tapTimer); },
    /* W36：精读工作台只读接口 */
    blockRange: blockRangeOf,
    setBlockRange,
    setCursor,
    /* 正文后追加了新内容（分批加载的书）时重建句子队列，已读位置不变 */
    refreshQueue() { queue = []; if (getState() !== 'idle') buildQueue(); },
    getTarget: explainTarget,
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
    const mediaUrl = u => (u && u.indexOf('/song-audio/') === 0) ? ((window.JP_API || '') + u) : u;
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

/* ---------- 查词：点正文里的词，右侧出词条 ---------- */
const DICT = (() => {
  const STORE_KEY = 'jp-dict';
  const SKIP_POS = /^(助詞|助動詞|記号|空白|フィラー)/;

  let data = null, maxLen = 1;
  let panel = null, bodyEl = null;
  let cur = null;
  let downX = 0, downY = 0;

  const enabled = () => JP_LS.getItem(STORE_KEY) !== '0';
  const readonly = () => document.documentElement.classList.contains('jp-limited');

  let pending = null;
  function load() {
    if (data) return data;
    data = { s: {}, w: {} };
    const el = document.getElementById('dictData');
    if (el) {
      try { data = JSON.parse(el.textContent); } catch (e) { data = { s: {}, w: {} }; }
    }
    for (const k in data.w) { if (k.length > maxLen) maxLen = k.length; }
    return data;
  }
  /* 站内书页把词库放在 assets/dict/<slug>.json：空闲预取，双击时若还没到就等它 */
  function metaUrl() {
    const m = document.getElementById('dictMeta');
    if (!m) return '';
    try { return (JSON.parse(m.textContent) || {}).url || ''; } catch (e) { return ''; }
  }
  function ensure() {
    if (data) return Promise.resolve(data);
    if (pending) return pending;
    const url = metaUrl();
    if (!url) return Promise.resolve(load());
    pending = fetch(url).then(r => r.json()).then(j => {
      data = j || { s: {}, w: {} };
      for (const k in data.w) { if (k.length > maxLen) maxLen = k.length; }
      pending = null;
      return data;
    }).catch(() => { data = { s: {}, w: {} }; pending = null; return data; });
    return pending;
  }

  /* ---- 文本偏移工具：跳过 rt，口径与朗读/位置记忆一致 ---- */
  function textNodes(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      if (n.parentElement && n.parentElement.tagName === 'RT') continue;
      out.push(n);
    }
    return out;
  }
  const plain = root => textNodes(root).map(n => n.nodeValue).join('');
  function offsetOf(root, node, local) {
    let acc = 0;
    for (const n of textNodes(root)) {
      if (n === node) return acc + local;
      acc += n.nodeValue.length;
    }
    return null;
  }
  function nodeAt(root, off) {
    let acc = 0, edge = null;
    for (const n of textNodes(root)) {
      const L = n.nodeValue.length;
      if (off < acc + L) return { node: n, local: off - acc };
      if (off === acc + L) edge = { node: n, local: L };
      acc += L;
    }
    return edge;
  }
  function pointOffset(root, x, y) {
    const r = document.caretRangeFromPoint(x, y);
    if (!r) return null;
    let node = r.startContainer;
    if (node.nodeType === 3 && node.parentElement && node.parentElement.tagName === 'RT') {
      node = textNodes(node.parentElement.parentElement)[0];
      if (!node) return null;
      return offsetOf(root, node, 0);
    }
    if (node.nodeType !== 3) return null;
    return offsetOf(root, node, r.startOffset);
  }

  /* ---- 取词：包含点击位置的最长词（不是从点击处往后匹配）---- */
  function resolve(text, off) {
    const d = load();
    let best = null;
    for (let s = Math.max(0, off - 8); s <= off; s++) {
      for (let L = Math.min(maxLen, text.length - s); L >= 1; L--) {
        if (s + L <= off) break;
        const cand = text.slice(s, s + L);
        const base = d.s[cand] || cand;
        if (d.w[base] && (!best || L > best.L)) best = { s, L, word: cand, base };
      }
    }
    return best;
  }

  /* 取包含该位置的整句：以 。！？ 断句，带上成对的引号 */
  function sentenceBounds(t, s, e) {
    const END = '。！？!?．';
    const CLOSE = '」』）)】〕';
    let a = s;
    while (a > 0 && END.indexOf(t[a - 1]) < 0 && CLOSE.indexOf(t[a - 1]) < 0) a--;
    while (a < t.length && CLOSE.indexOf(t[a]) >= 0) a++;
    let b = e;
    while (b < t.length && END.indexOf(t[b]) < 0) b++;
    if (b < t.length) b++;
    while (b < t.length && CLOSE.indexOf(t[b]) >= 0) b++;
    if (t[b - 1] === '」' || t[b - 1] === '』') {
      const open = t[b - 1] === '」' ? '「' : '『';
      const hit = t.lastIndexOf(open, a);
      if (hit >= 0) a = hit;
    }
    return [a, b];
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  /* 从原文里切一段，保留 ruby，例句也能看到假名 */
  function sliceFragment(root, start, end) {
    const a = nodeAt(root, start), b = nodeAt(root, end);
    if (!a || !b) return null;
    const r = document.createRange();
    r.setStart(a.node, a.local);
    r.setEnd(b.node, b.local);
    return r.cloneContents();
  }

  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('aside');
    panel.className = 'ai-panel dict-panel';
    panel.id = 'dictPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '查词');
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML =
      '<div class="ai-head"><b>查词</b><span class="ai-status" id="dictStatus"></span>' +
      '<button class="ai-x" type="button" id="dictClose" title="关闭（Esc）">✕</button></div>' +
      '<div class="dict-body" id="dictBody"></div>' +
      '<p class="dict-credit">释义来自 <a href="https://jitendex.org" target="_blank" rel="noopener">Jitendex</a>（CC BY-SA 4.0）</p>';
    document.body.appendChild(panel);
    bodyEl = panel.querySelector('#dictBody');
    panel.querySelector('#dictClose').addEventListener('click', close);
  }

  function open() {
    if (!panel) return;
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ai-open');
  }
  function close() {
    if (!panel) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.ai-panel.open:not(.song-panel)')) document.body.classList.remove('ai-open');
  }

  function jump(pid, off) {
    const host = document.getElementById('b' + pid);
    if (!host) return;
    const at = typeof off === 'number' ? nodeAt(host, off) : null;
    const r = at ? (() => {
      const rg = document.createRange();
      rg.setStart(at.node, at.local);
      rg.setEnd(at.node, Math.min(at.local + 1, at.node.nodeValue.length));
      return rg.getBoundingClientRect();
    })() : null;
    if (r && (r.top || r.height)) {
      const top = window.scrollY + r.top - window.innerHeight * 0.35;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } else {
      host.scrollIntoView({ block: 'center' });
    }
    host.classList.remove('dict-jump');
    void host.offsetWidth;
    host.classList.add('dict-jump');
    setTimeout(() => host.classList.remove('dict-jump'), 1700);
  }

  function askAI() {
    if (!cur) return;
    const { paraEl, start, len } = cur;
    const a = nodeAt(paraEl, start), b = nodeAt(paraEl, start + len);
    let x = 0, y = 0;
    if (a && b) {
      const r = document.createRange();
      r.setStart(a.node, a.local);
      r.setEnd(b.node, b.local);
      const rc = r.getBoundingClientRect();
      x = rc.left + rc.width / 2;
      y = rc.top + rc.height / 2;
    }
    paraEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
    close();
    if (typeof EXPLAIN !== 'undefined' && typeof EXPLAIN.open === 'function') EXPLAIN.open();
  }

  function render(rec, word) {
    bodyEl.textContent = '';

    const head = el('div', 'dict-word');
    head.appendChild(el('b', null, word));
    if (rec.r) head.appendChild(el('span', 'dict-read', rec.r));
    if (rec.p) head.appendChild(el('span', 'dict-pos', rec.p));
    bodyEl.appendChild(head);

    bodyEl.appendChild(el('p', rec.g ? 'dict-gloss' : 'dict-gloss dict-none',
      rec.g || '词典里没有。'));

    const meta = el('div', 'dict-meta');
    meta.appendChild(el('span', 'dict-pill', '本书内'));
    meta.appendChild(document.createTextNode('出现 ' + rec.n + ' 次'));
    bodyEl.appendChild(meta);

    const list = [];
    for (const item of rec.e || []) {
      const pid = item[0], s = item[1], e = item[2];
      const host = document.getElementById('b' + pid);
      if (!host) continue;
      const t = plain(host);
      const bounds = sentenceBounds(t, s, e);
      const sa = bounds[0], sb = bounds[1];
      const a = Math.max(sa, s - 24);
      const b = Math.min(sb, e + 24);
      const mid = sliceFragment(host, s, Math.min(e, b));
      if (!mid) continue;
      const p = el('p', 'dict-ex');
      p.setAttribute('data-para', String(pid));
      p.setAttribute('data-start', String(sa));
      if (a > sa) p.appendChild(document.createTextNode('…'));
      const before = sliceFragment(host, a, s);
      if (before) p.appendChild(before);
      const mark = document.createElement('mark');
      mark.appendChild(mid);
      p.appendChild(mark);
      const after = sliceFragment(host, Math.min(e, b), b);
      if (after) p.appendChild(after);
      if (b < sb) p.appendChild(document.createTextNode('…'));
      list.push(p);
    }
    if (list.length) {
      bodyEl.appendChild(el('div', 'dict-sec', '本书例句'));
      for (const p of list) {
        p.addEventListener('click', () => jump(
          Number(p.getAttribute('data-para')), Number(p.getAttribute('data-start'))));
        bodyEl.appendChild(p);
      }
    }

    const acts = el('div', 'dict-actions');
    const ask = el('button', 'primary', '让 AI 讲讲这句');
    ask.type = 'button';
    ask.addEventListener('click', askAI);
    acts.appendChild(ask);
    if (list.length && cur) {
      const go = el('button', null, '跳到该句');
      go.type = 'button';
      go.addEventListener('click', () => {
        const text = plain(cur.paraEl);
        jump(cur.paraEl.id.slice(1), sentenceBounds(text, cur.start, cur.start + cur.len)[0]);
      });
      acts.appendChild(go);
    }
    bodyEl.appendChild(acts);
    bodyEl.scrollTop = 0;
  }

  function textBlock(ev) {
    const t = ev.target;
    if (!t || !t.closest) return null;
    if (t.closest('.toolbar, .ai-panel, .dict-panel, .read-cluster, .tool-gear, .book-back, .ui-switch, .skip-link, .read-progress, .trial-chip, .jp-player')) return null;
    if (document.body.classList.contains('tools-open')) return null;
    if (typeof TTS !== 'undefined' && typeof TTS.isPicking === 'function' && TTS.isPicking()) return null;
    if (Math.abs(ev.clientX - downX) > 5 || Math.abs(ev.clientY - downY) > 5) return null;  // 拖动选字
    return t.closest('p, h2');
  }

  function lookupAt(ev) {
    if (!enabled() || readonly()) return;
    const p = textBlock(ev);
    if (!p) return;
    const off = pointOffset(p, ev.clientX, ev.clientY);
    if (off === null) return;
    const text = plain(p);
    const hit = resolve(text, off);
    if (!hit) return;
    const rec = load().w[hit.base];
    if (!rec || SKIP_POS.test(rec.p || '')) return;
    // 单假名（の・に・で・と…）多半是助词用法，不弹
    if (hit.word.length === 1 && /[぀-ヿ]/.test(hit.word)) return;
    cur = { paraEl: p, start: hit.s, len: hit.L, word: hit.word };
    ensurePanel();
    if (typeof EXPLAIN !== 'undefined' && document.body.classList.contains('ai-open')) EXPLAIN.close();
    render(rec, hit.word);
    open();
  }

  /* 规则：双击 = 查词；朗读中单击 = 从该句接着读；其它情况单击不做事 */
  document.addEventListener('mousedown', ev => {
    downX = ev.clientX;
    downY = ev.clientY;
  }, true);

  // 单击起读由 TTS 统一处理（中日共用），这里只负责双击查词时取消那次单击
  document.addEventListener('dblclick', ev => {
    if (!textBlock(ev)) return;
    if (typeof TTS !== 'undefined' && TTS.cancelTap) TTS.cancelTap();
    if (data) { lookupAt(ev); return; }
    ensure().then(() => lookupAt(ev));
  }, true);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && panel && panel.classList.contains('open')) close();
  });

  function bindSetting() {
    const mode = document.getElementById('dictMode');
    if (!mode) return;
    mode.value = enabled() ? 'on' : 'off';
    mode.addEventListener('change', () => {
      JP_LS.setItem(STORE_KEY, mode.value === 'on' ? '1' : '0');
      if (mode.value === 'off') close();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindSetting);
  else bindSetting();
  /* 词库放到空闲时再取，不影响首屏；双击时若还没到会等同一个请求 */
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1500));
  idle(() => { ensure(); });

  return { open, close, jump, askAI, enabled, load, ensure };
})();

/* ---------- 句子解析：选中或点击句子，调用本机 Ollama 讲解意思和语法 ---------- */
const EXPLAIN = (() => {
  const SYS = `你是日语精读老师。学生是中文母语的日语学习者，正在读日文原版小说。
学生能看懂基本句型，但常被长句、省略和口语表达卡住。

请只根据给出的原文讲解，不要编造句子里没有的语法或生词。不确定的地方直接说不确定。
只讲解 <<<要讲解的句子>>> 这一段。<<<前一句>>> 和 <<<后一句>>> 只是用来理解上下文：
不要翻译它们，不要解释它们，不要把它们的词写进【生词】，也不要让它们出现在【句意】【语法】【语气与语境】里。
如果 <<<要讲解的句子>>> 不是一个完整句（结尾是逗号、助词或没有句末标点），就只讲它本身，不要和后一句拼成一句。
输出用中文，纯文本，不要使用 Markdown 符号（不要 #、**、-）。按下面四段输出：

【句意】
先给自然的中文意译，再用「」给一份贴近原文语序的直译（直译要能看出日语原来的语序）。

【语法】
逐条列出句中的语法点、句型和关键助词。每条一行，格式：引用原文片段 —— 接续方式；在这句话里起什么作用。
只列真正影响理解的，通常 2~6 条；句子很简单就少写，不要硬凑。

【语气与语境】
说话人的态度、省略了什么、有什么潜台词；这句在前后文里的作用。

【生词】
只列这段原文里实际出现的、N2 以上或影响理解的词。格式：词（平假名读音）词性 —— 释义。
读音一律用平假名，不要写罗马字；没有就写「无」。`;

  const PROMPT_VERSION = 3;

  const CACHE_KEY = 'jp-explain-cache';
  const CACHE_MAX = 120;
  const TOPIC_MAX = 260;

  const PRESETS = [
    { id: 'ollama', name: 'Ollama 本地（免费）', base: 'http://127.0.0.1:11434', model: 'qwen2.5:7b-instruct', key: false },
    { id: 'deepseek', name: 'DeepSeek（需 Key）', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', key: true },
    { id: 'kimi', name: 'Kimi 月之暗面（需 Key）', base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', key: true },
    { id: 'qwen', name: '通义千问 DashScope（需 Key）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', key: true },
    { id: 'silicon', name: 'SiliconFlow 硅基流动（需 Key）', base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct', key: true },
    { id: 'openai', name: 'OpenAI（需 Key）', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: true },
    { id: 'custom', name: '自定义', base: '', model: '', key: false }
  ];

  let ui = null;
  let qState = null;
  let current = null;
  let lastClick = null;
  let lastSel = null;
  let busy = false;
  let ctrl = null;
  let gen = 0;

  const base = () => (JP_LS.getItem('jp-ai-base') || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = () => JP_LS.getItem('jp-ai-model') || 'qwen2.5:7b-instruct';
  const apiKey = () => JP_LS.getItem('jp-ai-key') || '';
  const presetId = () => JP_LS.getItem('jp-ai-preset') || 'ollama';
  const preset = () => PRESETS.find(p => p.id === presetId()) || PRESETS[0];
  // server = 本站 Worker 代调（默认）；byok = 用户自己的模型 / Key（进阶）
  const modeKey = 'jp-ai-mode';
  const useServer = () => (JP_LS.getItem(modeKey) || 'server') !== 'byok';
  const apiBase = () => String(window.JP_API || 'https://api.hcpthanks.ccwu.cc').replace(/\/+$/, '');
  const token = () => JP_LS.getItem('jp-token') || '';
  const needsKey = () => {
    if (useServer()) return false;
    const p = preset();
    return p.key && !apiKey();
  };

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
        <b>句子解析</b><span class="ai-status" id="aiStatus"></span>
        <span class="ai-quota" id="aiQuota"></span>
        <button class="ai-gear" type="button" id="aiGear" title="使用方式与设置" aria-label="使用方式与设置">⚙</button>
        <button class="ai-x" type="button" id="aiClose" title="关闭（Esc）">✕</button>
      </div>
      <div class="ai-target" id="aiTarget"></div>
      <div class="ai-set" id="aiSet">
        <button type="button" class="ai-set-back" id="aiSetBack">← 返回解析</button>
        <label>使用方式</label>
        <div class="ai-mode" id="aiMode" role="group" aria-label="使用方式">
          <button type="button" data-mode="server" aria-pressed="true">本站服务</button>
          <button type="button" data-mode="byok" aria-pressed="false">我自己接模型</button>
        </div>
        <p class="ai-mode-tip" id="aiModeTip">登录后每天 10 次，通票 100 次；看过的句子会缓存。想用本机的 Ollama 或自己的 Key，选右边。</p>
        <div id="aiByok">
          <label>服务商</label>
          <select id="aiPreset"></select>
          <label>接口地址</label>
          <input id="aiBase" placeholder="http://127.0.0.1:11434">
          <label>模型名</label>
          <input id="aiModel" placeholder="qwen2.5:7b-instruct">
          <label>API Key（本地 Ollama 可留空）</label>
          <input id="aiKey" type="password" autocomplete="off" placeholder="sk-...">
          <div class="ai-hint">Key 只存在你自己的浏览器里，随请求直接发给你选的服务商，本站不经手。改完点「重新解析」生效。</div>
        </div>
        <div class="ai-hint" id="aiHint"></div>
      </div>
      <div class="ai-body" id="aiBody"></div>
      <div class="ai-foot">
        <button type="button" id="aiCopy" title="复制这段讲解">复制</button>
        <button type="button" id="aiCopyQ" title="复制这段话，贴到任意 AI 网页">提问</button>
        <button type="button" id="aiLink" title="复制这一句的网址。打开就停在这里。">链接</button>
        <button type="button" id="aiStop" style="display:none">停止</button>
        <button type="button" id="aiRetry">重新解析</button>
      </div>`;
    document.body.appendChild(panel);

    ui = {
      panel: panel,
      status: panel.querySelector('#aiStatus'),
      quota: panel.querySelector('#aiQuota'),
      target: panel.querySelector('#aiTarget'),
      body: panel.querySelector('#aiBody'),
      stopBtn: panel.querySelector('#aiStop'),
      setBox: panel.querySelector('#aiSet'),
      modeBtns: Array.prototype.slice.call(panel.querySelectorAll('#aiMode button')),
      modeTip: panel.querySelector('#aiModeTip'),
      byokBox: panel.querySelector('#aiByok'),
      presetSel: panel.querySelector('#aiPreset'),
      baseInput: panel.querySelector('#aiBase'),
      modelInput: panel.querySelector('#aiModel'),
      keyInput: panel.querySelector('#aiKey'),
      hint: panel.querySelector('#aiHint')
    };
    for (const p of PRESETS) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      ui.presetSel.appendChild(o);
    }
    syncMode();
    ui.byokBox.hidden = useServer();
    ui.presetSel.value = presetId();
    ui.baseInput.value = base();
    ui.modelInput.value = model();
    ui.keyInput.value = apiKey();
    updateHint();

    panel.querySelector('#aiClose').addEventListener('click', closePanel);
    panel.querySelector('#aiRetry').addEventListener('click', rerun);
    panel.querySelector('#aiCopy').addEventListener('click', copyText);
    panel.querySelector('#aiCopyQ').addEventListener('click', copyQuestion);
    panel.querySelector('#aiLink').addEventListener('click', copyLink);
    ui.stopBtn.addEventListener('click', stop);
    const gearBtn = panel.querySelector('#aiGear');
    const setBack = panel.querySelector('#aiSetBack');
    gearBtn.setAttribute('aria-expanded', 'false');
    function setSettingsOpen(open) {
      ui.setBox.classList.toggle('open', open);
      ui.panel.classList.toggle('set-open', open);
      gearBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) { syncMode(); updateHint(); }
    }
    gearBtn.addEventListener('click', () => setSettingsOpen(!ui.setBox.classList.contains('open')));
    setBack.addEventListener('click', () => { setSettingsOpen(false); gearBtn.focus(); });
    ui.modeBtns.forEach(btn => btn.addEventListener('click', () => {
      JP_LS.setItem(modeKey, btn.dataset.mode);
      ui.byokBox.hidden = useServer();
      syncMode();
      updateHint();
    }));
    ui.presetSel.addEventListener('change', () => {
      JP_LS.setItem('jp-ai-preset', ui.presetSel.value);
      const p = preset();
      if (p.id !== 'custom') {
        ui.baseInput.value = p.base;
        ui.modelInput.value = p.model;
        JP_LS.setItem('jp-ai-base', p.base);
        JP_LS.setItem('jp-ai-model', p.model);
      }
      updateHint();
    });
    ui.baseInput.addEventListener('change', () => {
      JP_LS.setItem('jp-ai-base', ui.baseInput.value.trim());
      updateHint();
    });
    ui.baseInput.addEventListener('input', updateHint);
    ui.modelInput.addEventListener('change', () => JP_LS.setItem('jp-ai-model', ui.modelInput.value.trim()));
    ui.keyInput.addEventListener('change', () => {
      JP_LS.setItem('jp-ai-key', ui.keyInput.value.trim());
      updateHint();
    });
  }

  function syncMode() {
    if (!ui) return;
    const cur = useServer() ? 'server' : 'byok';
    ui.modeBtns.forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === cur ? 'true' : 'false'));
    if (ui.modeTip) {
      ui.modeTip.textContent = cur === 'server'
        ? '登录后每天 10 次，通票 100 次；看过的句子会缓存。想用本机的 Ollama 或自己的 Key，选右边。'
        : '请求从浏览器直接发给你填的服务商，本站不经手。本机 Ollama 填 http://127.0.0.1:11434，改完点「重新解析」。';
    }
  }

  function updateHint() {
    if (!ui) return;
    if (useServer()) {
      ui.hint.classList.remove('ok');
      ui.hint.textContent = token()
        ? '用本站服务：每天 10 次，通票 100 次；看过的句子会缓存，重看不计次。'
        : '用本站服务需要先登录。也可以切到「我自己接模型」，用本机的 Ollama。';
      return;
    }
    const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(base());
    const parts = [];
    ui.hint.classList.toggle('ok', local);
    if (local) {
      parts.push('本地 Ollama，不需要 Key。');
    } else {
      if (preset().key) parts.push('这个服务商需要 API Key。');
      parts.push('浏览器直连可能被拦（CORS）。被拦时要用 Worker 反代，或者改用「复制提问」。');
    }
    ui.hint.textContent = parts.join(' ');
  }

  function setStatus(s) { if (ui) ui.status.textContent = s; }
  /* 今日剩余次数：只显示，额度判定在服务端 */
  function paintQuota() {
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
    if (needsKey()) {
      ui.body.textContent = '这个服务商要 API Key：点面板底部的 ⚙，填自己的 Key，再点「重新解析」。\n\n不想配 Key，就点「复制提问」，贴到任意 AI 网页。';
      setStatus('缺少 API Key');
      return;
    }
    const t = current;
    const cacheKey = useServer()
      ? hash('server\u0000v' + PROMPT_VERSION + '\u0000' + t.sentence + '\u0000' + t.before + '\u0000' + t.after)
      : hash(PROMPT_VERSION + '\u0000' + base() + '\u0000' + model() + '\u0000' + t.sentence + '\u0000' + t.before + '\u0000' + t.after);
    if (!force) {
      const hit = cacheGet(cacheKey);
      if (hit) {
        ui.body.textContent = hit;
        setStatus('缓存结果 · 点「重新解析」可重来');
        return;
      }
    }

    if (useServer()) {
      if (!token()) {
        ui.body.textContent = '本站服务需要先登录。点页面右上角登录，或者把 ⚙ 里切成「我自己接模型」。';
        setStatus('需要登录');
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
          body: JSON.stringify({ text: t.sentence, before: t.before, after: t.after, kind: 'sentence' }),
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
        cachePut(cacheKey, data.reply);
        if (!data.cached && qState) { qState.explain.used++; paintQuota(); }
        setStatus(data.cached ? '缓存结果' : '解析完成 · 今天还剩 ' + data.remaining + ' 次');
      } catch (e) {
        if (e && e.name === 'AbortError') { setStatus('已停止'); return; }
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
    setStatus('连接 Ollama…');
    let out = '';
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey()) headers['Authorization'] = 'Bearer ' + apiKey();
      const res = await fetch(base() + '/v1/chat/completions', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          model: model(),
          stream: true,
          temperature: 0.2,
          messages: [
            { role: 'system', content: SYS },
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
        setStatus('完成');
      } else {
        setStatus('模型没有返回内容，检查模型名是否正确');
      }
    } catch (e) {
      if (my !== gen) return;
      if (e.name === 'AbortError') { setStatus('已停止'); return; }
      const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(base());
      ui.body.textContent = local
        ? '解析失败：' + e.message + '\n\n检查清单：\n' +
          '1. Ollama 是否在运行（托盘有羊驼图标，或终端执行 ollama list）\n' +
          '2. 模型是否已下载：ollama list 里要有 ' + model() + '\n' +
          '3. 是否允许网页访问：启动 Ollama 前设置 OLLAMA_ORIGINS=*\n' +
          '4. 地址是否正确：' + base()
        : '解析失败：' + e.message + '\n\n检查清单：\n' +
          '1. API Key 是否正确（点 ⚙ 重新填写；401/403 多半是这个）\n' +
          '2. 浏览器直连是否被服务商拦截（CORS）：DeepSeek、通义等常见，需要 Worker 反代，或改用「复制提问」\n' +
          '3. 地址和模型名是否正确：' + base() + ' / ' + model() + '\n' +
          '4. 账户余额是否足够';
      setStatus('出错了');
    } finally {
      if (my === gen) setBusy(false);
    }
  }

  function copyText() {
    const txt = (ui.body.textContent || '').trim();
    if (!txt) return;
    copyTextContent(txt, '已复制');
  }
  function copyQuestion() {
    if (!current) { setStatus('先选一句，再复制。'); return; }
    copyTextContent(SYS + '\n\n' + buildPrompt(current), '已复制。贴到任意 AI 网页。');
  }
  function copyLink() {
    if (!current || !current.block) { setStatus('先选一句，再复制链接。'); return; }
    const url = location.href.split('#')[0] + '#' + current.block;
    copyTextContent(url, '链接已复制。');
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
    ui.panel.classList.add('open');
    ui.panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ai-open');
    const t = target || resolveTarget();
    if (!t) {
      current = null;
      ui.target.textContent = '';
      ui.body.textContent = '点一下句子，再点「解」。或者先选中文字。';
      setStatus('');
      return;
    }
    current = t;
    ui.target.textContent = t.sentence;
    run(false);
    loadQuota();
  }
  function closePanel() {
    stop();
    document.body.classList.remove('ai-open');
    if (ui) {
      if (ui.panel.contains(document.activeElement)) {
        const btn = document.getElementById('aiBtn');
        if (btn) btn.focus();
      }
      ui.panel.classList.remove('open');
      ui.panel.classList.remove('set-open');
      ui.panel.setAttribute('aria-hidden', 'true');
      if (ui.setBox) ui.setBox.classList.remove('open');
      const gear = ui.panel.querySelector('#aiGear');
      if (gear) gear.setAttribute('aria-expanded', 'false');
    }
  }

  document.addEventListener('mouseup', ev => {
    const t = ev.target;
    if (!t || !t.closest) return;
    // 只有点在正文块上才记录；点工具按钮 / 面板不能覆盖上一次的句子位置
    if (t.closest('.toolbar, .ai-panel, .read-cluster, .book-back, .ui-switch, .skip-link, .read-progress, .sel-bar')) return;
    if (!t.closest('p, h2')) return;
    lastClick = { x: ev.clientX, y: ev.clientY };
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) lastSel = null;
  });
  document.addEventListener('selectionchange', () => {
    const sel = selectionInput();
    if (sel) lastSel = sel;
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || !ui || !ui.panel.classList.contains('open')) return;
    if (ui.setBox.classList.contains('open')) {
      ui.setBox.classList.remove('open');
      ui.panel.classList.remove('set-open');
      const gear = ui.panel.querySelector('#aiGear');
      if (gear) { gear.setAttribute('aria-expanded', 'false'); gear.focus(); }
      return;
    }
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
    close: closePanel
  };
})();

/* ---------- 选中文字后的浮动条：解 / 读 / 更多 ---------- */
(() => {
  if (!document.body) return;
  const bar = document.createElement('div');
  bar.className = 'sel-bar';
  bar.id = 'selBar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '选中文字');
  var canStudy = false;
  try { canStudy = !!JP_LS.getItem('jp-token'); } catch (e) { }
  bar.innerHTML =
    (canStudy ? '<button type="button" data-act="workbench" class="primary">精读</button>' : '') +
    '<button type="button" data-act="translate">译</button>' +
    '<button type="button" data-act="explain">解</button>' +
    '<button type="button" data-act="read">读</button>' +
    '<button type="button" data-act="more" aria-label="更多">⋯</button>';
  document.body.appendChild(bar);

  let timer = 0;
  let lastRange = null;  // iPad 点浮条时选区可能先被收掉，先存一份
  // iPad / 触屏：系统自带的拷贝 / 翻译气泡就浮在选区上方，我们的条改停屏幕底部
  const TOUCH = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  if (TOUCH) bar.classList.add('touch');
  const hide = () => { bar.hidden = true; document.body.classList.remove('sel-open'); };
  function place(rect) {
    if (TOUCH) return;
    const w = bar.offsetWidth || 150, h = bar.offsetHeight || 42;
    let x = rect.left + rect.width / 2 - w / 2;
    let y = rect.top - h - 8;
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    if (y < 8) y = Math.min(innerHeight - h - 8, rect.bottom + 8);
    bar.style.left = x + 'px';
    bar.style.top = y + 'px';
  }
  function check() {
    // 双击查词会开词条面板：让位给它，不叠两个浮层
    if (document.querySelector('.dict-panel.open')) { hide(); return; }
    // 动作已经打开了讲解 / 工作台，浮条不该再飘在面板上
    if (document.body.classList.contains('ai-open')
      || document.body.classList.contains('wb-open')
      || document.body.classList.contains('tools-open')) { hide(); return; }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hide(); return; }
    if (String(sel.toString() || '').trim().length < 2) { hide(); return; }
    const node = sel.anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !el.closest || !el.closest('p, h2')
      || el.closest('.toolbar, .ai-panel, .dict-panel, .jp-btip')) { hide(); return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hide(); return; }
    lastRange = sel.getRangeAt(0).cloneRange();
    if (TOUCH) document.body.classList.add('sel-open');
    bar.hidden = false;
    place(rect);
  }
  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = setTimeout(check, 380);  // 等双击判定和词条面板先走完
  });
  window.addEventListener('scroll', hide, { passive: true });
  window.addEventListener('resize', hide);
  bar.addEventListener('mousedown', e => e.preventDefault());  // 保住选区
  bar.addEventListener('click', e => {
    e.stopPropagation();  // 别让「点正文」的处理器把刚开的面板又关掉
    // iPad：点浮条常会把选区收掉，用刚才存的 range 补回来
    if (lastRange) {
      const sel = window.getSelection() || document.getSelection();
      if (sel && sel.isCollapsed) { sel.removeAllRanges(); sel.addRange(lastRange); }
    }
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.getAttribute('data-act');
    if (act === 'workbench') {
      if (typeof WB !== 'undefined') WB.openSelection();
    } else if (act === 'translate') {
      if (typeof READER_ZH !== 'undefined' && READER_ZH.translateSelection) READER_ZH.translateSelection();
    } else if (act === 'explain') {
      if (typeof EXPLAIN !== 'undefined') EXPLAIN.toggle();
    } else if (act === 'read') {
      if (typeof TTS !== 'undefined') TTS.playPause();
    } else {
      document.body.classList.add('tools-open');
    }
    hide();
  });
})();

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
      }
      listEl.appendChild(row);
    });
    paint();
    /* 重新渲染出的是新节点，注音引擎的观测要补一遍。 */
    if (window.RUBY_RUNTIME && RUBY_RUNTIME.isOn() && RUBY_RUNTIME.refresh) RUBY_RUNTIME.refresh();
    kwFallback();
  }

  /* 上传书没有构建期的 data-kw，运行期注音也没有级别信息：整页找不到标记就全按重点词处理 */
  function kwFallback() {
    if (document.querySelector('main ruby[data-kw]')) return;
    Array.prototype.forEach.call(panel.querySelectorAll('ruby'), r => {
      if (!r.hasAttribute('data-kw')) r.setAttribute('data-kw', '1');
    });
  }

  const KW_KEY = 'jp-wb-kw';
  function syncRubyBtn() {
    if (!panel) return;
    const b = panel.querySelector('#wbRuby');
    if (!b) return;
    /* 工作台的假名只管面板里的重点词，不动全局注音开关。 */
    b.setAttribute('aria-pressed', document.body.classList.contains('wb-kw') ? 'true' : 'false');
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
    return post('/translate-track', { cues: cues, to: 'zh', terms: terms || '' }).then(d => {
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
      '<div class="wb-head"><b>' + T('精读工作台', '精読ワークベンチ') + '</b>' +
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
      '<div class="wb-row">' +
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
      '<button type="button" id="wbExplain" aria-label="' + T('解', '解') + '" title="' + T('讲解当前句', 'この文を解説') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6.2 6.2 0 0 1 3.7 11.2c-.6.5-.7 1-.7 1.8h-6c0-.8-.1-1.3-.7-1.8A6.2 6.2 0 0 1 12 3z"/></svg></button>' +
      (LANG === 'ja' ? '<button type="button" id="wbRuby" aria-pressed="false" aria-label="' + T('假名', 'ふりがな') + '" title="' + T('显示 / 隐藏假名', 'ふりがなを表示 / 隠す') + '"><span class="wb-kana" aria-hidden="true">あ</span></button>' : '') +
      '</div>' +
      '<div class="wb-row">' +
      '<select id="wbLoop" aria-label="' + T('重复次数', 'くり返し') + '">' +
      '<option value="1">1 次</option><option value="3">3 次</option><option value="5">5 次</option>' +
      '<option value="10">10 次</option><option value="20">20 次</option><option value="-1">∞</option></select>' +
      '<select id="wbRate" aria-label="' + T('语速', '速さ') + '">' +
      '<option value="0.75">0.75×</option><option value="1">1×</option>' +
      '<option value="1.25">1.25×</option><option value="1.5">1.5×</option></select>' +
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
    const rubyBtn = panel.querySelector('#wbRuby');
    if (rubyBtn) rubyBtn.addEventListener('click', () => {
      const on = document.body.classList.toggle('wb-kw');
      try { JP_LS.setItem(KW_KEY, on ? '1' : '0'); } catch (e) {}
      syncRubyBtn();
      setTimeout(kwFallback, 250);
    });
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

    /* 解：和精听页一样，讲当前这一句（工作台里正在播或第一句） */
    panel.querySelector('#wbExplain').addEventListener('click', () => {
      if (typeof EXPLAIN === 'undefined') return;
      const row = listEl.querySelector('.wb-item.is-cur') || listEl.querySelector('.wb-item');
      const gi = row ? Number(row.dataset.i) : (items[0] ? items[0].i : 0);
      const pos = Math.max(0, items.findIndex(x => x.i === gi));
      const it = items[pos];
      if (!it) return;
      EXPLAIN.openWith({
        sentence: it.text,
        before: pos > 0 ? items[pos - 1].text : '',
        after: pos + 1 < items.length ? items[pos + 1].text : ''
      });
    });

    /* 循环 / 语速直接驱动阅读设置里的同一组控件，保持两处一致 */
    const loopSel = panel.querySelector('#wbLoop');
    const rateSel = panel.querySelector('#wbRate');
    const srcLoop = document.getElementById('ttsRepeat');
    const srcRate = document.getElementById('ttsRate');
    if (srcLoop) loopSel.value = srcLoop.value;
    /* 设置面板的语速是滑杆，工作台只能给四档：显示最接近的一档 */
    const syncRate = () => {
      const v = srcRate ? (parseFloat(srcRate.value) || 1) : 1;
      let best = 0.75;
      [0.75, 1, 1.25, 1.5].forEach(o => { if (Math.abs(o - v) < Math.abs(best - v)) best = o; });
      rateSel.value = String(best);
    };
    syncRate();
    loopSel.addEventListener('change', () => {
      if (!srcLoop) return;
      srcLoop.value = loopSel.value;
      srcLoop.dispatchEvent(new Event('change'));
    });
    rateSel.addEventListener('change', () => {
      if (!srcRate) return;
      srcRate.value = rateSel.value;
      srcRate.dispatchEvent(new Event('input'));
    });

    listEl.addEventListener('click', ev => {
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
    const r = TTS.setBlockRange(a, b);
    if (!r || !r.items.length) { setStatus(T('这几段取不到句子，换一段试试', 'この段落から文が取れません')); return false; }
    items = r.items;
    lastA = a;
    lastB = b;
    /* 设置面板的语速是滑杆，工作台只能给四档：显示最接近的一档 */
    const rs = document.getElementById('wbRate');
    const sr = document.getElementById('ttsRate');
    if (rs && sr) {
      const v = parseFloat(sr.value) || 1;
      let best = 0.75;
      [0.75, 1, 1.25, 1.5].forEach(o => { if (Math.abs(o - v) < Math.abs(best - v)) best = o; });
      rs.value = String(best);
    }
    TTS.setCursor(r.start);
    render();
    try { document.body.classList.toggle('wb-kw', JP_LS.getItem(KW_KEY) === '1'); } catch (e) {}
    syncRubyBtn();
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('wb-open');
    rangeEl.textContent = T('第 ' + (a + 1) + '–' + (b + 1) + ' 段 · ' + items.length + ' 句',
                             '第 ' + (a + 1) + '–' + (b + 1) + ' 段落・' + items.length + ' 文');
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

  /* 公开入口：朗读控制条上的「精读」。有选区用选区，否则取当前朗读句所在段，
     都没在朗读时取视口里第一段。 */
  function openHere() {
    if (openSelection()) return true;
    const all = bookBlocks();
    let i = -1;
    const hl = document.querySelector('.tts-hl');
    if (hl) {
      const el = hl.closest('p, h2');
      if (el) i = all.indexOf(el);
    }
    if (i < 0) {
      /* 没在朗读时优先取视口里的正文段，别一上来就停在章题上 */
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
    if (i < 0) i = 0;
    return openRange(i, i);
  }
  const rcStudy = document.getElementById('rcStudy');
  if (rcStudy) {
    /* 精读工作台只给已登记用户（2026-12-08 口径）；游客的阅读页只留基础朗读 */
    let hasToken = false;
    try { hasToken = !!JP_LS.getItem('jp-token'); } catch (e) { }
    if (!hasToken) rcStudy.hidden = true;
    else rcStudy.addEventListener('click', openHere);
  }

  function close() {
    if (!panel) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('wb-open');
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
      const tr = el.getAttribute('data-tr') || cget(trKey(text));
      const line = lineFor(el);
      if (tr) {
        if (line.textContent !== tr) line.textContent = tr;
        line.hidden = false;
        dropChip(el);
      } else {
        if (line.textContent) line.textContent = '';
        line.hidden = true;
        ensureChip(el);
      }
    });
  }

  function cleanup() {
    document.querySelectorAll('.tr-line, .tr-ask').forEach(n => n.remove());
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
     首次翻译前按这本书采样首尾各 2000 字，抽一次人名 / 称谓，存 jp-terms:<书名>。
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
      body: JSON.stringify({ cues: cues, to: 'zh', terms: terms || '' })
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

  return { apply, render, translateSelection, translateRange };
})();

/* ---------- 登记 / 权限 / 每日额度 ---------- */
(function () {
  var PROD_API = 'https://api.hcpthanks.ccwu.cc';
  var localish = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  var API = localish ? 'http://127.0.0.1:8787' : PROD_API;
  try { window.JP_API = API; } catch (e) { }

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
    if (snap && !snap.unlimited && snap.full && remainOf(snap) <= 0) {
      snap.full = false;
      snap.state = 'limited';
      snap.remaining = 0;
      setFull(false);
    }
    renderChip();
  }

  renderChip();
  setFull(!de.classList.contains('jp-limited'));
  if (tok()) ping();
  setInterval(tick, 1000);
  setInterval(ping, PING_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) ping(); });
})();
