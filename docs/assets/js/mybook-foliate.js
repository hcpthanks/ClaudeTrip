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
  const font = fontPx > 0 ? Math.round(Math.max(70, Math.min(140, fontPx / 19 * 100))) : (FONT_PCT[p.font] || FONT_PCT.normal)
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

export async function openBook(opts) {
  const { container, file, lastLocation, css, onRelocate, onToc } = opts
  const view = document.createElement('foliate-view')
  container.replaceChildren(view)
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
