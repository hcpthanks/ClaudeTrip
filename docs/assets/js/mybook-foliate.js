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

export async function openBook(opts) {
  const { container, file, lastLocation, css, onRelocate, onToc } = opts
  const view = document.createElement('foliate-view')
  container.replaceChildren(view)
  const attachPaging = bindPaging(view)
  view.addEventListener('load', e => attachPaging(e.detail && e.detail.doc))
  await view.open(await repairEpubZip(file))
  const book = view.book || {}
  if (book.transformTarget && book.transformTarget.addEventListener) {
    book.transformTarget.addEventListener('data', ({ detail }) => {
      detail.data = Promise.resolve(detail.data).catch(() => '')
    })
  }
  if (view.renderer && view.renderer.setStyles) view.renderer.setStyles(css || '')
  if (onToc) onToc(Array.isArray(book.toc) ? book.toc : [])
  view.addEventListener('relocate', e => {
    if (onRelocate) onRelocate(e.detail || {})
  })
  await view.init({ lastLocation: lastLocation || null })
  try {
    const contents = view.renderer && view.renderer.getContents ? view.renderer.getContents() : []
    for (const c of contents || []) if (c && c.doc) attachPaging(c.doc)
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
    destroy: () => view.close(),
  }
}
