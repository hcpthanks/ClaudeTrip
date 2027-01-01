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
  const font = FONT_PCT[p.font] || FONT_PCT.normal
  const lh = LINE_HEIGHT[p.lh] || LINE_HEIGHT.normal
  const th = THEME[p.theme] || THEME.light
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

export async function openBook(opts) {
  const { container, file, lastLocation, css, onRelocate, onToc } = opts
  const view = document.createElement('foliate-view')
  container.replaceChildren(view)
  await view.open(file)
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
