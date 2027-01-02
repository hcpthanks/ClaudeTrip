/* 我的书：PDF 文字层重建（W117 C3）。
   把一页 PDF 的文本项按坐标聚成行（横排按 y、竖排按列），再合成段落块；
   每块记录文字与逐段矩形（scale=1 的页面坐标），供 PdfSource 做映射与高亮。 */

const SENT_END = /[。！？!?…」』）)]$/
const WORD = /[0-9A-Za-z]/
const HIT_TOL = 34

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)) }
function hasText(s) { return !!String(s || '').trim() }

function medianNum(arr) {
  if (!arr.length) return 0
  const a = arr.slice().sort((x, y) => x - y)
  return a[Math.floor(a.length / 2)]
}
function medianFont(items) {
  return medianNum(items.map(g => g.fontH)) || 12
}
function clusterBy(items, keyFn, tol) {
  const sorted = items.slice().sort((a, b) => keyFn(a) - keyFn(b))
  const groups = []
  for (const it of sorted) {
    const k = keyFn(it)
    const last = groups[groups.length - 1]
    if (last && Math.abs(k - last.k) <= tol) {
      last.items.push(it)
      last.k = (last.k * (last.items.length - 1) + k) / last.items.length
    } else {
      groups.push({ k, items: [it] })
    }
  }
  return groups
}
function clusterCount(items, keyFn, tol) {
  const sorted = items.map(keyFn).sort((a, b) => a - b)
  let n = 0, sum = 0, cnt = 0
  for (const k of sorted) {
    const avg = cnt ? sum / cnt : 0
    if (!cnt || Math.abs(k - avg) > tol) { n++; sum = k; cnt = 1 }
    else { sum += k; cnt++ }
  }
  return n
}
function needSpace(prev, g, vertical) {
  if (vertical) return false
  const gap = g.x - (prev.x + prev.w)
  if (gap <= Math.max(1, prev.fontH * 0.12)) return false
  return WORD.test(prev.str.slice(-1)) && WORD.test(g.str.charAt(0))
}
function joinSep(prevText, nextText) {
  const a = prevText.slice(-1), b = nextText.charAt(0)
  return (WORD.test(a) && WORD.test(b)) ? ' ' : ''
}

/* 单个文本项在页面 viewport(scale=1) 下的框（左上角为原点，y 向下） */
function itemGeom(lib, vp1, it) {
  const t = it.transform
  if (!t || t.length < 6 || typeof it.str !== 'string' || !it.str.length) return null
  const tx = lib.Util.transform(vp1.transform, t)
  const fontH = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 10
  const ang = Math.atan2(tx[1], tx[0])
  const adv = Math.max(0, it.width || 0) || (fontH * 0.5 * it.str.length)
  const asc = fontH * 0.82
  if (Math.abs(Math.cos(ang)) >= 0.5) {
    const x = tx[0] < 0 ? tx[4] - adv : tx[4]
    return { str: it.str, x, y: tx[5] - asc, w: Math.max(1, adv), h: fontH, fontH, vertical: false }
  }
  const down = Math.sin(ang) >= 0
  return {
    str: it.str, x: tx[4] - asc, y: down ? tx[5] : tx[5] - adv,
    w: fontH, h: Math.max(1, adv), fontH, vertical: true
  }
}

function detectVertical(items) {
  let vc = 0, hc = 0
  for (const g of items) {
    const n = g.str.replace(/\s/g, '').length
    if (g.vertical) vc += n
    else hc += n
  }
  if (vc > hc) return true
  if (vc > 0 && vc >= hc * 0.4) return true
  const fh = medianFont(items)
  const ys = clusterCount(items, g => g.y + g.h / 2, Math.max(3, fh * 0.45))
  const xs = clusterCount(items, g => g.x + g.w / 2, Math.max(3, fh * 0.6))
  const n = items.length || 1
  return xs < ys && ys >= 3 && (n / xs) > (n / ys) * 1.8
}

function trimLine(text, runs) {
  let a = 0, b = text.length
  while (a < b && /\s/.test(text[a])) a++
  while (b > a && /\s/.test(text[b - 1])) b--
  if (a >= b) return null
  const out = []
  for (const r of runs) {
    const rawStart = r.start, len = Math.max(1, r.end - r.start)
    const s = Math.max(rawStart, a), e = Math.min(r.end, b)
    if (e <= s) continue
    const k0 = (s - rawStart) / len, k1 = (e - rawStart) / len
    const nr = { start: s - a, end: e - a, x: r.x, y: r.y, w: r.w, h: r.h }
    if (k0 > 0 || k1 < 1) {
      if (r.vertical) { nr.y = r.y + r.h * k0; nr.h = Math.max(1, r.h * (k1 - k0)) }
      else { nr.x = r.x + r.w * k0; nr.w = Math.max(1, r.w * (k1 - k0)) }
    }
    out.push(nr)
  }
  return { text: text.slice(a, b), runs: out }
}

function lineFromItems(list, vertical) {
  let text = ''
  const runs = []
  let prev = null
  for (const g of list) {
    if (!g.str) continue
    if (prev && needSpace(prev, g, vertical)) text += ' '
    const start = text.length
    text += g.str
    runs.push({ start, end: text.length, x: g.x, y: g.y, w: g.w, h: g.h })
    prev = g
  }
  const trimmed = trimLine(text, runs)
  if (!trimmed || !hasText(trimmed.text)) return null
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const r of trimmed.runs) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h)
  }
  return {
    text: trimmed.text, runs: trimmed.runs, x: x0, y: y0, x1, y1,
    fontH: (list[0] && list[0].fontH) || 12
  }
}

function buildLines(items, vertical) {
  const fh = medianFont(items)
  const groups = vertical
    ? clusterBy(items, g => g.x + g.w / 2, Math.max(3, fh * 0.6))
    : clusterBy(items, g => g.y + g.h / 2, Math.max(3, fh * 0.45))
  if (vertical) groups.sort((a, b) => b.k - a.k)
  const lines = []
  for (const grp of groups) {
    grp.items.sort(vertical ? (a, b) => a.y - b.y : (a, b) => a.x - b.x)
    const ln = lineFromItems(grp.items, vertical)
    if (ln) { ln.cx = grp.k; lines.push(ln) }
  }
  if (!vertical) lines.sort((a, b) => a.y - b.y)
  return lines
}

function finishBlock(cur, pi, vertical) {
  return { idx: cur.idx, page: pi, text: cur.text, runs: cur.runs, vertical, el: null }
}

function assembleBlocks(lines, vertical, pi) {
  const blocks = []
  let cur = null
  function flush() {
    if (cur && hasText(cur.text)) {
      cur.idx = blocks.length
      blocks.push(finishBlock(cur, pi, vertical))
    }
    cur = null
  }
  const gaps = []
  for (let i = 1; i < lines.length; i++) {
    gaps.push(vertical ? Math.abs(lines[i - 1].cx - lines[i].cx) : lines[i].y - lines[i - 1].y)
  }
  const medGap = medianNum(gaps)
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    if (cur && cur.text) {
      const gap = vertical ? Math.abs(cur.lastCx - ln.cx) : ln.y - cur.lastY
      const big = vertical ? gap > Math.max(medGap * 1.55, 6) : gap > Math.max(medGap * 1.9, ln.fontH * 2.1)
      if (big) flush()
    }
    if (!cur) cur = { idx: 0, text: '', runs: [], lastY: ln.y, lastCx: ln.cx }
    if (cur.text) cur.text += joinSep(cur.text, ln.text)
    const base = cur.text.length
    cur.text += ln.text
    for (const r of ln.runs) {
      cur.runs.push({ start: base + r.start, end: base + r.end, x: r.x, y: r.y, w: r.w, h: r.h })
    }
    cur.lastY = ln.y
    cur.lastCx = ln.cx
    if (SENT_END.test(ln.text) || cur.text.length > 1200) flush()
  }
  flush()
  return blocks
}

export async function extractPageModel(pdf, lib, pi) {
  let page = null, tc = null
  try {
    page = await pdf.getPage(pi + 1)
    tc = await page.getTextContent()
  } catch (e) {
    return { page: pi, blocks: [], vertical: false }
  }
  const raw = (tc && tc.items) || []
  const vp1 = page.getViewport({ scale: 1 })
  const items = []
  for (const it of raw) {
    const g = itemGeom(lib, vp1, it)
    if (g) items.push(g)
  }
  if (!items.some(g => hasText(g.str))) return { page: pi, blocks: [], vertical: false }
  const vertical = detectVertical(items)
  const lines = buildLines(items, vertical)
  const blocks = assembleBlocks(lines, vertical, pi)
  return { page: pi, blocks, vertical }
}

export { clamp, HIT_TOL }
