/* 我的书：EPUB / MOBI / AZW3 / FB2 原格式渲染（foliate-js，MIT）。
   保留书里的假名、竖排、图片和版式；不抽成纯段落。
   显示偏好（主题 / 字号 / 行距）以 CSS 注入书页。 */
import './foliate/view.js'

const FONT_PCT = { small: 90, normal: 100, large: 112, xlarge: 126 }
const LINE_HEIGHT = { tight: 1.6, normal: 1.8, loose: 2.0 }
const THEME = {
  light: { bg: '#fffdf8', fg: '#222222', link: '#8a5a2b' },
  sepia: { bg: '#f4ead5', fg: '#3a2f1b', link: '#8a5a2b' },
  dark: { bg: '#17181b', fg: '#dfe0dc', link: '#d59b5e' },
}
function clamp01(n) { const v = Number(n); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0 }

export function foliateCss(prefs) {
  const p = prefs || {}
  const fontPx = parseFloat(p.fontPx)
  const rawPct = Number(p.fontPct) > 0 ? Number(p.fontPct)
    : (fontPx > 0 ? Math.round(fontPx / 19 * 100) : (FONT_PCT[p.font] || FONT_PCT.normal))
  const font = Math.round(Math.max(30, Math.min(500, rawPct)))
  const lh = LINE_HEIGHT[p.lh] || LINE_HEIGHT.normal
  const th = p.dark ? THEME.dark : (THEME[p.theme] || THEME.light)
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html, body {
      background: ${th.bg} !important;
      color: ${th.fg} !important;
    }
    html { font-size: ${font}% !important; }
    p, li, blockquote, dd {
      line-height: ${lh} !important;
      -webkit-hyphens: auto;
      hyphens: auto;
    }
    a:link, a:visited { color: ${th.link} !important; }
    img, svg, image { max-width: 100% !important; height: auto !important; }
    pre { white-space: pre-wrap !important; }
    .tts-hl { background: ${p.dark ? '#574619' : '#ffe9a8'} !important; border-radius: 3px; }
    .tts-start-mark { box-shadow: inset 3px 0 0 #3a8f5c; }
    .tts-end-mark { box-shadow: inset -3px 0 0 ${th.link}; }
    .tr-line { display: block; margin: 4px 0 10px; padding: 5px 9px;
      border-left: 3px solid ${th.link};
      background: ${p.dark ? 'rgba(255,255,255,.06)' : 'rgba(138,90,43,.07)'};
      color: ${th.fg}; font-size: .88em; line-height: 1.7; }
    .tr-line[hidden] { display: none !important; }
    .tr-line .tr-acts { display: inline-flex; gap: 6px; margin-left: 8px; }
    .tr-line .tr-act, .tr-ask { font-size: .82em; padding: 1px 6px; border: 1px solid ${th.link};
      border-radius: 6px; background: transparent; color: ${th.link}; cursor: pointer; }
    .tr-ask { margin: 2px 0 8px; opacity: .55; }
    .tr-ask:hover { opacity: 1; }
    html.tr-mode-zh p, html.tr-mode-zh li, html.tr-mode-zh blockquote, html.tr-mode-zh pre { display: none !important; }
    ${p.rubyOff ? 'rt { display: none !important; }' : ''}
  `
}

/* 有些中文 EPUB 的 ZIP 结尾（EOCD）把「本盘条目数」写错，例如 31 条写成 62，
   foliate 的 zip.js 按这个字段读中央目录就会越界（RangeError: Offset is outside the
   bounds of the DataView / Out of bounds access）。只在两个条目数字段不一致时，
   按中央目录实际条目数修正一份副本；正常书不读整份文件。 */
export async function repairEpubZip(file) {
  if (!file || typeof file.slice !== 'function' || typeof file.arrayBuffer !== 'function') return file
  let head
  try { head = new Uint8Array(await file.slice(0, 4).arrayBuffer()) } catch (e) { return file }
  if (!(head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)) return file
  const tailLen = Math.min(file.size, 65536 + 22)
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer())
  let eocd = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return file
  const onDisk = tail.getUint16(eocd + 8, true)
  const total = tail.getUint16(eocd + 10, true)
  if (onDisk === total) return file
  let count = total
  try {
    const cdSize = tail.getUint32(eocd + 12, true)
    const cdOffset = tail.getUint32(eocd + 16, true)
    if (cdSize > 0 && cdSize < 16 * 1024 * 1024 && cdOffset + cdSize <= file.size) {
      const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer())
      let p = 0, n = 0
      while (p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50) {
        p += 46 + cd.getUint16(p + 28, true) + cd.getUint16(p + 30, true) + cd.getUint16(p + 32, true)
        n++
      }
      if (n > 0 && n <= 0xffff) count = n
    }
  } catch (e) { }
  if (count === onDisk || count <= 0 || count > 0xffff) return file
  const buf = await file.arrayBuffer()
  const dv = new DataView(buf)
  const at = buf.byteLength - tailLen + eocd
  dv.setUint16(at + 8, count, true)
  dv.setUint16(at + 10, count, true)
  return new File([buf], file.name || 'book.epub', { type: file.type || 'application/epub+zip' })
}

/* 翻页手势：滚轮 / 触控板上下滑、左右方向键 / PageUp/PageDown、手机左右划。
   foliate 的 paginator 默认只响应它自己的翻页按钮和点击边缘，滚轮在 iframe 里没有反应；
   事件分别挂在 foliate-view 和各节 iframe 的 doc 上（iframe 内滚轮不会冒泡到父页）。 */
function bindPaging(view) {
  let acc = 0, last = 0, touchX = 0, touchY = 0, touching = false
  function turn(dir) {
    const now = Date.now()
    if (now - last < 240) return
    last = now
    try {
      const p = dir > 0 ? view.next() : view.prev()
      if (p && p.catch) p.catch(() => { })
    } catch (e) { }
  }
  function onWheel(e) {
    if (e.ctrlKey || e.metaKey) return
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
    if (!d) return
    e.preventDefault()
    if (Date.now() - last > 420) acc = 0
    acc += d
    if (Math.abs(acc) >= 40) { const dir = acc > 0 ? 1 : -1; acc = 0; turn(dir) }
  }
  function onKey(e) {
    const tag = e.target && e.target.tagName || ''
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); turn(1) }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turn(-1) }
  }
  function onTouchStart(e) {
    if (!e.touches || e.touches.length !== 1) { touching = false; return }
    touching = true; touchX = e.touches[0].clientX; touchY = e.touches[0].clientY
  }
  function onTouchEnd(e) {
    if (!touching || !e.changedTouches || !e.changedTouches.length) return
    touching = false
    const dx = e.changedTouches[0].clientX - touchX
    const dy = e.changedTouches[0].clientY - touchY
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.2) return
    const sel = (e.target && e.target.ownerDocument && e.target.ownerDocument.getSelection)
      ? String(e.target.ownerDocument.getSelection()) : ''
    if (sel.trim()) return
    turn(dx < 0 ? 1 : -1)
  }
  const seen = new WeakSet()
  function attach(doc) {
    if (!doc || seen.has(doc)) return
    seen.add(doc)
    doc.addEventListener('wheel', onWheel, { passive: false })
    doc.addEventListener('keydown', onKey)
    doc.addEventListener('touchstart', onTouchStart, { passive: true })
    doc.addEventListener('touchend', onTouchEnd, { passive: true })
  }
  view.addEventListener('wheel', onWheel, { passive: false })
  view.addEventListener('keydown', onKey)
  return attach
}

/* 内容源适配（W117 C2）：把 foliate 当前一节的 iframe DOM 暴露成 window.JPBookSource，
   让 TTS / 精读 / 译文 / 助手 / 齐读（假名）沿用公共书那套脚本。
   - blocks()：当前节里的正文块（p / h1-h6 / li / blockquote / pre / dd / dt / td，最内层）
   - 事件：iframe 里的点句、选区、鼠标抬起转发给 TTS；换节广播 jp-source-change
   - 翻页到下一节：loadMore() 给 TTS 的 tryLoadMore 用（读到节末自动续读下一节） */
const F_BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, dd, dt, td'
const F_SKIP_SEL = 'rt, rp, script, style, nav, [data-no-tts], .tr-line, .tr-ask, .tr-acts'

function extractBlocks(doc, index) {
  if (!doc || !doc.body) return []
  const out = []
  const add = sel => {
    const list = doc.body.querySelectorAll(sel)
    for (const el of list) {
      if (el.closest(F_SKIP_SEL)) continue
      if (el.querySelector(F_BLOCK_SEL)) continue
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim()
      if (!txt) continue
      if (!el.hasAttribute('data-mb-bid')) {
        const bid = index + '-' + out.length
        el.setAttribute('data-mb-bid', bid)
        if (!el.id) el.setAttribute('id', 'mb-s' + index + '-b' + out.length)
      }
      out.push(el)
    }
  }
  add(F_BLOCK_SEL)
  if (!out.length) add('div, section, article')
  return out
}

function rangeAtPoint(doc, x, y) {
  if (doc.caretRangeFromPoint) return doc.caretRangeFromPoint(x, y)
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y)
    if (!p) return null
    const r = doc.createRange()
    r.setStart(p.offsetNode, p.offset)
    r.collapse(true)
    return r
  }
  return null
}

function createFoliateSource(view) {
  let curDoc = null
  let curIndex = 0
  let blocksArr = []
  let trMode = 'off'
  let downX = 0, downY = 0
  const seenDocs = new WeakSet()

  function attachDoc(doc) {
    if (!doc || seenDocs.has(doc)) return
    seenDocs.add(doc)
    doc.addEventListener('mousedown', e => { downX = e.clientX; downY = e.clientY })
    doc.addEventListener('click', e => onDocClick(doc, e))
    doc.addEventListener('mouseup', e => onDocMouseUp(doc, e))
    doc.addEventListener('selectionchange', () => {
      try { document.dispatchEvent(new Event('selectionchange')) } catch (e) { }
    })
  }
  function onDocClick(doc, e) {
    const el = e.target && (e.target.nodeType === 1 ? e.target : e.target.parentElement)
    if (el && el.closest && el.closest('a, button, input, textarea, select, label, .tr-line, .tr-ask, .tr-acts, [data-no-tts]')) return
    if (Math.abs(e.clientX - downX) > 5 || Math.abs(e.clientY - downY) > 5) return
    const win = doc.defaultView
    const sel = win && win.getSelection ? win.getSelection() : null
    if (sel && !sel.isCollapsed && String(sel).trim()) return
    const r = rangeAtPoint(doc, e.clientX, e.clientY)
    if (!r) return
    const tts = window.JP_TTS
    if (tts && typeof tts.sourceClick === 'function') tts.sourceClick(r, e)
  }
  function onDocMouseUp() {
    setTimeout(() => {
      const tts = window.JP_TTS
      if (tts && typeof tts.showSelectionAction === 'function') tts.showSelectionAction()
    }, 0)
  }
  function applyTr(doc) {
    if (doc && doc.documentElement) doc.documentElement.classList.toggle('tr-mode-zh', trMode === 'zh')
  }
  function syncCurrent() {
    try {
      const cs = (view.renderer && view.renderer.getContents) ? view.renderer.getContents() : []
      const c = cs && cs[0]
      if (c && c.doc) handleLoad(c.doc, c.index)
    } catch (e) { }
  }
  function handleLoad(doc, index) {
    if (!doc) return
    const same = doc === curDoc && index === curIndex
    curDoc = doc
    if (typeof index === 'number') curIndex = index
    blocksArr = extractBlocks(doc, curIndex)
    applyTr(doc)
    attachDoc(doc)
    if (same) return
    try {
      document.dispatchEvent(new CustomEvent('jp-source-change', { detail: { kind: 'section', index: curIndex } }))
    } catch (e) { }
  }
  function sectionList() {
    const r = view.renderer
    if (r && r.sections) return r.sections
    const b = view.book
    return (b && b.sections) || []
  }
  function hasMore() {
    const list = sectionList()
    for (let i = curIndex + 1; i < list.length; i++) {
      if (!list[i] || list[i].linear !== 'no') return true
    }
    return false
  }
  async function loadMore() {
    const r = view.renderer
    if (!r || typeof r.nextSection !== 'function' || !hasMore()) return false
    const beforeIndex = curIndex
    const beforeDoc = curDoc
    try { await r.nextSection() } catch (e) { return false }
    if (curIndex === beforeIndex && curDoc === beforeDoc) syncCurrent()
    return curIndex !== beforeIndex || curDoc !== beforeDoc
  }
  function selectionRange() {
    if (!curDoc) return null
    const win = curDoc.defaultView
    const sel = win && win.getSelection ? win.getSelection() : null
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null
    const range = sel.getRangeAt(0)
    if (!String(range.toString() || '').trim()) return null
    return { range: range, collapsed: false }
  }
  function scrollTo(item, anchorEl) {
    const el = anchorEl || (item && item.el)
    if (!el || !view.renderer) return
    if (el.ownerDocument && curDoc && el.ownerDocument !== curDoc) return
    try {
      if (typeof view.renderer.scrollToAnchor === 'function') {
        const p = view.renderer.scrollToAnchor(el)
        if (p && p.catch) p.catch(() => { })
      } else if (typeof view.renderer.goTo === 'function') {
        const p = view.renderer.goTo({ index: curIndex, anchor: el })
        if (p && p.catch) p.catch(() => { })
      }
    } catch (e) { }
  }
  function hasHighlight() {
    if (curDoc && curDoc.querySelector && curDoc.querySelector('.tts-hl')) return true
    try {
      const cs = (view.renderer && view.renderer.getContents) ? view.renderer.getContents() : []
      for (const c of cs || []) if (c && c.doc && c.doc.querySelector('.tts-hl')) return true
    } catch (e) { }
    return false
  }
  function documents() {
    const out = []
    try {
      const cs = (view.renderer && view.renderer.getContents) ? view.renderer.getContents() : []
      for (const c of cs || []) if (c && c.doc && out.indexOf(c.doc) < 0) out.push(c.doc)
    } catch (e) { }
    if (curDoc && out.indexOf(curDoc) < 0) out.push(curDoc)
    return out.length ? out : (curDoc ? [curDoc] : [])
  }
  return {
    kind: 'foliate',
    lang: document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja',
    blocks: () => blocksArr,
    documents,
    selectionRange,
    scrollTo,
    hasHighlight,
    hasMore,
    loadMore,
    handleLoad,
    syncCurrent,
    setTranslationMode: mode => {
      trMode = mode === 'zh' ? 'zh' : 'off'
      applyTr(curDoc)
    },
    iframeRect: () => {
      try { const r = view.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }
      catch (e) { return { left: 0, top: 0, width: 0, height: 0 } }
    },
    currentIndex: () => curIndex,
  }
}

/* 建一个 foliate-view 并打开 + 恢复位置。失败时清掉这个 view，方便换一种恢复方式重试。 */
async function mountView(opts, loc) {
  const { container, file, css, onRelocate } = opts
  const view = document.createElement('foliate-view')
  container.replaceChildren(view)
  const attachPaging = bindPaging(view)
  const source = createFoliateSource(view)
  view.addEventListener('load', e => {
    const doc = e.detail && e.detail.doc
    attachPaging(doc)
    source.handleLoad(doc, e.detail && e.detail.index)
  })
  let stage = 'open'
  try {
    await view.open(await repairEpubZip(file))
    stage = 'init'
    const book = view.book || {}
    if (book.transformTarget && book.transformTarget.addEventListener) {
      book.transformTarget.addEventListener('data', ({ detail }) => {
        detail.data = Promise.resolve(detail.data).catch(() => '')
      })
    }
    if (view.renderer && view.renderer.setStyles) view.renderer.setStyles(css || '')
    view.addEventListener('relocate', e => {
      if (onRelocate) onRelocate(e.detail || {}, view)
    })
    if (loc && typeof loc.sec === 'number') {
      const total = (book.sections || []).length
      const idx = Math.max(0, Math.min(Math.max(0, total - 1), loc.sec | 0))
      await view.renderer.goTo({ index: idx, anchor: clamp01(loc.sub) })
    } else {
      await view.init({ lastLocation: loc || null })
    }
    let hasContent = false
    try {
      const cs = view.renderer && view.renderer.getContents ? view.renderer.getContents() : []
      hasContent = (cs || []).some(c => c && c.doc)
    } catch (_) { }
    if (!hasContent) throw new Error('EPUB 位置恢复后没有内容')
    return { view, source, book, attachPaging }
  } catch (e) {
    try { view.close() } catch (_) { }
    try { e.mbStage = stage } catch (_) { }
    throw e
  }
}

export async function openBook(opts) {
  const tries = []
  const locs = Array.isArray(opts.locations) ? opts.locations
    : [opts.lastLocation, opts.altLocation].filter(Boolean)
  for (const loc of locs) {
    if (loc && tries.every(x => JSON.stringify(x) !== JSON.stringify(loc))) tries.push(loc)
  }
  tries.push(null)
  let mounted = null
  let lastErr = null
  for (const loc of tries) {
    try {
      mounted = await mountView(opts, loc)
      break
    } catch (e) {
      if (e && e.mbStage === 'open') throw e
      lastErr = e
      try {
        if (loc) console.warn('EPUB 位置恢复失败，换一种方式重试', e)
      } catch (_) { }
    }
  }
  if (!mounted) throw lastErr || new Error('打开失败')
  const { view, source, book, attachPaging } = mounted
  const loader = { hasMore: () => source.hasMore(), loadMore: () => source.loadMore() }
  window.JP_BOOK_LOADER = loader
  if (opts.onToc) opts.onToc(Array.isArray(book.toc) ? book.toc : [])
  try {
    const contents = view.renderer && view.renderer.getContents ? view.renderer.getContents() : []
    for (const c of contents || []) {
      if (c && c.doc) {
        attachPaging(c.doc)
        source.handleLoad(c.doc, c.index)
      }
    }
  } catch (e) { }
  return {
    kind: 'foliate',
    next: () => view.next(),
    prev: () => view.prev(),
    goTo: target => view.goTo(target),
    goToFraction: frac => view.goToFraction(frac),
    setStyles: nextCss => { if (view.renderer && view.renderer.setStyles) view.renderer.setStyles(nextCss || '') },
    setColumns: n => {
      if (!view.renderer) return
      view.renderer.setAttribute('max-column-count', String(parseInt(n, 10) === 1 ? 1 : 2))
    },
    getBook: () => book,
    source,
    destroy: () => {
      if (window.JP_BOOK_LOADER === loader) {
        try { delete window.JP_BOOK_LOADER } catch (e) { window.JP_BOOK_LOADER = null }
      }
      return view.close()
    },
  }
}
