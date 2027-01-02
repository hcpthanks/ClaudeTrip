/* 我的书：PDF 文字层内容源（W117 C3）。
   按批（当前页前后 1 页）把 PDF 文本重建成「行 → 段」模型，写进隐藏语义块 #mbPdfModel，
   供 TTS / READER_ZH / STUDY / EXPLAIN / 助手共用；同时负责：
   - 坐标 ↔ 模型 ↔ 句子映射（点句、拖选）
   - 句子高亮层 .mb-pdf-hl 与运行期假名 / 拼音覆盖层 .mb-pdf-rt
   - 按批翻段续读（JP_BOOK_LOADER）、当前页译文条 #mbPdfTr
   扫描版（无文字层）由 init() 判定 textLayer=false。 */

import { extractPageModel, clamp, HIT_TOL } from './mybook-pdf-text.js'

const SCAN_LIMIT = 20

function upper(s) { return String(s || '').toUpperCase() }
function T(zh, ja) {
  try { if (window.UI && UI.t) return UI.t(zh, ja) } catch (e) { }
  return zh
}
function normText(s) { return String(s || '').replace(/\s+/g, '') }
function normToRaw(text, nidx) {
  let k = 0
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue
    if (k === nidx) return i
    k++
  }
  return text.length
}

export function createPdfSource(ctx) {
  const { pdf, lib, container, pages, sizes, st, total } = ctx
  let modelRoot = document.getElementById('mbPdfModel')
  if (!modelRoot) {
    modelRoot = document.createElement('div')
    modelRoot.id = 'mbPdfModel'
    modelRoot.hidden = true
    document.body.appendChild(modelRoot)
  }
  const pageCache = new Map()
  const pageJobs = new Map()
  const blockOfEl = new WeakMap()
  const hlPages = new Set()
  const rubyPages = new Set()
  let batchStart = 0
  let batchEnd = -1
  let blocksArr = []
  let textLayer = true
  let dead = false
  let curHL = null
  let trMode = 'off'
  let rebatching = false
  let obs = null
  let scrollTimer = 0
  let redrawTimer = 0

  function pageScale(pi) {
    const el = pages[pi]
    if (el && el._dispScale) return el._dispScale
    const w = (sizes[pi] && sizes[pi].w) || 1
    return (st.dispW || 1) / w
  }

  function getPageModel(pi) {
    if (pageCache.has(pi)) return Promise.resolve(pageCache.get(pi))
    if (pageJobs.has(pi)) return pageJobs.get(pi)
    const job = extractPageModel(pdf, lib, pi).then(pm => {
      pageCache.set(pi, pm)
      pageJobs.delete(pi)
      return pm
    }, () => {
      const empty = { page: pi, blocks: [], vertical: false }
      pageCache.set(pi, empty)
      pageJobs.delete(pi)
      return empty
    })
    pageJobs.set(pi, job)
    return job
  }

  function makeBlockEl(bm) {
    const p = document.createElement('p')
    p.id = 'mbp-p' + (bm.page + 1) + '-' + bm.idx
    p.setAttribute('data-mb-bid', (bm.page + 1) + '-' + bm.idx)
    p.setAttribute('data-page', String(bm.page + 1))
    p.textContent = bm.text
    blockOfEl.set(p, bm)
    bm.el = p
    return p
  }

  async function buildBatch(startPi, endPi) {
    const jobs = []
    for (let i = startPi; i <= endPi; i++) jobs.push(getPageModel(i))
    const models = await Promise.all(jobs)
    if (dead) return 0
    batchStart = startPi
    batchEnd = endPi
    const els = []
    for (const pm of models) {
      for (const bm of pm.blocks) {
        els.push(bm.el || makeBlockEl(bm))
      }
    }
    blocksArr = els
    modelRoot.replaceChildren.apply(modelRoot, els)
    return els.length
  }

  function notifyChange() {
    try {
      document.dispatchEvent(new CustomEvent('jp-source-change', { detail: { kind: 'page', source: 'pdf' } }))
    } catch (e) { }
  }

  async function findNearText(cur) {
    for (let d = 0; d <= 8; d++) {
      const cand = d === 0 ? [cur] : [cur + d, cur - d]
      for (const i of cand) {
        if (i < 0 || i >= total) continue
        const pm = await getPageModel(i)
        if (pm.blocks.length) return i
      }
    }
    return -1
  }

  async function init() {
    const cur = clamp(st.current | 0, 0, total - 1)
    const cand = []
    const push = i => { if (i >= 0 && i < total && cand.indexOf(i) < 0) cand.push(i) }
    ;[cur, cur + 1, cur - 1, 0, 1, 2, 3, 4, 5, cur + 2].forEach(push)
    let hit = -1
    for (const c of cand) {
      const pm = await getPageModel(c)
      if (pm.blocks.length) { hit = c; break }
    }
    if (hit < 0) {
      textLayer = false
      api.textLayer = false
      blocksArr = []
      batchStart = cur
      batchEnd = cur
      syncLines()
      return false
    }
    textLayer = true
    api.textLayer = true
    const center = (hit >= cur - 1 && hit <= cur + 1) ? cur : hit
    let n = await buildBatch(Math.max(0, center - 1), Math.min(total - 1, center + 1))
    if (!n) {
      n = await buildBatch(Math.max(0, hit - 1), Math.min(total - 1, hit + 1))
    }
    startWatch()
    refreshRenderedLayers()
    return n > 0
  }

  async function loadMore() {
    if (dead || !textLayer || batchEnd >= total - 1) return false
    let next = batchEnd + 1
    let first = -1, last = -1, scanned = 0
    while (next <= total - 1 && scanned < SCAN_LIMIT) {
      const pm = await getPageModel(next)
      scanned++
      if (pm.blocks.length) {
        if (first < 0) first = next
        last = next
        if (last > first) break
      }
      next++
    }
    if (first < 0) return false
    const n = await buildBatch(first, last)
    if (n > 0) notifyChange()
    return n > 0
  }

  function hasMore() {
    return !dead && textLayer && batchEnd < total - 1
  }

  /* ---------- 模型位置 ↔ 页面坐标 ---------- */
  function findPageEl(x, y) {
    let el = null
    try { el = document.elementFromPoint(x, y) } catch (e) { }
    let pg = el && el.closest ? el.closest('.mb-pdf-page') : null
    if (pg && container.contains(pg)) return pg
    const cur = clamp(st.current | 0, 0, total - 1)
    for (let i = Math.max(0, cur - 3); i <= Math.min(total - 1, cur + 3); i++) {
      const p = pages[i]
      if (!p || !p.offsetHeight) continue
      const r = p.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return p
    }
    return null
  }
  function pageFromNode(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentNode)
    const pg = el && el.closest ? el.closest('.mb-pdf-page') : null
    return pg && container.contains(pg) ? pg : null
  }
  function hitTest(pm, x, y) {
    let best = null, bestDist = 1e9
    for (const bm of pm.blocks) {
      for (const r of bm.runs) {
        const dx = x < r.x ? r.x - x : (x > r.x + r.w ? x - (r.x + r.w) : 0)
        const dy = y < r.y ? r.y - y : (y > r.y + r.h ? y - (r.y + r.h) : 0)
        const dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < bestDist) { bestDist = dist; best = { bm, r } }
      }
    }
    if (!best || bestDist > HIT_TOL) return null
    const r = best.r
    const len = Math.max(1, r.end - r.start)
    let k = pm.vertical ? (y - r.y) / Math.max(1, r.h) : (x - r.x) / Math.max(1, r.w)
    k = clamp(k, 0, 0.999)
    const off = r.start + Math.min(len - 1, Math.floor(k * len))
    return { bm: best.bm, offset: off }
  }
  function baseTextNodes(el) {
    const out = []
    if (!el) return out
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        let p = n.parentNode
        while (p && p !== el) {
          const nm = upper(p.nodeName)
          if (nm === 'RT' || nm === 'RP') return NodeFilter.FILTER_REJECT
          p = p.parentNode
        }
        return NodeFilter.FILTER_ACCEPT
      }
    })
    let n
    while ((n = w.nextNode())) out.push(n)
    return out
  }
  function locateInBlock(bm, offset) {
    if (!bm || !bm.el) return null
    const nodes = baseTextNodes(bm.el)
    if (!nodes.length) return null
    let pos = 0
    for (const n of nodes) {
      const len = n.nodeValue.length
      if (offset <= pos + len) return { node: n, offset: clamp(offset - pos, 0, len) }
      pos += len
    }
    const last = nodes[nodes.length - 1]
    return { node: last, offset: last.nodeValue.length }
  }
  function rangeAtOffset(el, off) {
    const bm = blockOfEl.get(el)
    const loc = locateInBlock(bm, off)
    if (!loc) return null
    const r = document.createRange()
    r.setStart(loc.node, loc.offset)
    r.setEnd(loc.node, loc.offset)
    return r
  }
  function pointSentence(x, y) {
    if (dead || !textLayer) return -1
    const pageEl = findPageEl(x, y)
    if (!pageEl) return -1
    const pi = parseInt(pageEl.getAttribute('data-page'), 10) - 1
    if (isNaN(pi) || pi < batchStart || pi > batchEnd) return -1
    const pm = pageCache.get(pi)
    if (!pm || !pm.blocks.length) return -1
    const rect = pageEl.getBoundingClientRect()
    const scale = pageScale(pi)
    const hit = hitTest(pm, (x - rect.left) / scale, (y - rect.top) / scale)
    if (!hit) return -1
    return rangeAtOffset(hit.bm.el, hit.offset)
  }

  /* ---------- 选区 ---------- */
  function pointToOffset(pageEl, pi, cx, cy, isEnd) {
    const pm = pageCache.get(pi)
    if (!pm) return null
    const rect = pageEl.getBoundingClientRect()
    const scale = pageScale(pi)
    const hit = hitTest(pm, (cx - rect.left) / scale, (cy - rect.top) / scale)
    if (!hit) return null
    const off = isEnd ? Math.min(hit.bm.text.length, hit.offset + 1) : hit.offset
    return { bm: hit.bm, offset: off }
  }
  function fallbackSelection(real) {
    const want = normText(real.toString())
    if (!want) return null
    for (const el of blocksArr) {
      const bm = blockOfEl.get(el)
      if (!bm) continue
      const nt = normText(bm.text)
      const idx = nt.indexOf(want)
      if (idx < 0) continue
      const sOff = normToRaw(bm.text, idx)
      const eOff = normToRaw(bm.text, idx + want.length)
      const s = locateInBlock(bm, sOff), e = locateInBlock(bm, eOff)
      if (s && e) return { start: s, end: e }
    }
    return null
  }
  function selectionPositions(real) {
    const rects = Array.from(real.getClientRects()).filter(r => r.width > 1 && r.height > 1)
    if (!rects.length) return null
    const first = rects[0], last = rects[rects.length - 1]
    const sp = pageFromNode(real.startContainer) || findPageEl((first.left + first.right) / 2, (first.top + first.bottom) / 2)
    const ep = pageFromNode(real.endContainer) || findPageEl((last.left + last.right) / 2, (last.top + last.bottom) / 2)
    if (!sp || !ep) return null
    const spi = parseInt(sp.getAttribute('data-page'), 10) - 1
    const epi = parseInt(ep.getAttribute('data-page'), 10) - 1
    const spm = pageCache.get(spi), epm = pageCache.get(epi)
    if (!spm || !epm || spi < batchStart || spi > batchEnd || epi < batchStart || epi > batchEnd) return null
    const s = spm.vertical
      ? pointToOffset(sp, spi, first.left + first.width / 2, first.top + 1, false)
      : pointToOffset(sp, spi, first.left + 1, first.top + first.height / 2, false)
    const e = epm.vertical
      ? pointToOffset(ep, epi, last.left + last.width / 2, last.bottom - 1, true)
      : pointToOffset(ep, epi, last.right - 1, last.top + last.height / 2, true)
    if (!s || !e) return fallbackSelection(real)
    const start = locateInBlock(s.bm, s.offset)
    const end = locateInBlock(e.bm, e.offset)
    if (!start || !end) return null
    const sr = document.createRange()
    sr.setStart(start.node, start.offset); sr.collapse(true)
    const er = document.createRange()
    er.setStart(end.node, end.offset); er.collapse(true)
    if (sr.compareBoundaryPoints(Range.START_TO_START, er) > 0) return { start: end, end: start }
    return { start, end }
  }
  function selectionRange() {
    if (dead || !textLayer) return null
    const sel = window.getSelection()
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null
    const real = sel.getRangeAt(0)
    const txt = String(real.toString() || '')
    if (!txt.trim()) return null
    const anc = real.commonAncestorContainer
    const ancEl = anc && (anc.nodeType === 1 ? anc : anc.parentNode)
    if (!ancEl || !container.contains(ancEl)) return null
    const pos = selectionPositions(real)
    if (!pos) return null
    const range = document.createRange()
    range.setStart(pos.start.node, pos.start.offset)
    range.setEnd(pos.end.node, pos.end.offset)
    return { range, visual: real, text: txt }
  }

  /* ---------- 高亮层 ---------- */
  function ensureLayer(pageEl, cls) {
    let ly = pageEl.querySelector(':scope > .' + cls)
    if (!ly) {
      ly = document.createElement('div')
      ly.className = 'mb-pdf-layer ' + cls
      pageEl.appendChild(ly)
    }
    return ly
  }
  function rectsForRange(bm, start, end) {
    const out = []
    for (const r of bm.runs) {
      const a = Math.max(start, r.start), b = Math.min(end, r.end)
      if (b <= a) continue
      const len = Math.max(1, r.end - r.start)
      const k0 = (a - r.start) / len, k1 = (b - r.start) / len
      if (bm.vertical) {
        out.push({ x: r.x, y: r.y + r.h * k0, w: r.w, h: Math.max(2, r.h * (k1 - k0)) })
      } else {
        out.push({ x: r.x + r.w * k0, y: r.y, w: Math.max(2, r.w * (k1 - k0)), h: r.h })
      }
    }
    return out
  }
  function unionRect(boxes) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
    for (const r of boxes) {
      x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y)
      x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h)
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
  function scrollBoxIntoView(pageEl, rect, scale) {
    const top = pageEl.offsetTop + rect.y * scale
    const bot = top + rect.h * scale
    const viewTop = container.scrollTop
    const viewBot = viewTop + container.clientHeight
    if (top < viewTop + 40 || bot > viewBot - 96) {
      const target = Math.max(0, top - container.clientHeight * 0.35)
      try { container.scrollTo({ top: target, behavior: 'auto' }) } catch (e) { container.scrollTop = target }
    }
  }
  function placeHighlight(item, doScroll) {
    const bm = item && item.el && blockOfEl.get(item.el)
    if (!bm) return
    const pageEl = pages[bm.page]
    if (!pageEl) return
    const scale = pageScale(bm.page)
    const layer = ensureLayer(pageEl, 'mb-pdf-hl-layer')
    layer.textContent = ''
    hlPages.add(bm.page)
    const boxes = rectsForRange(bm, item.start, item.end)
    let first = null
    for (const r of boxes) {
      const d = document.createElement('div')
      d.className = 'mb-pdf-hl'
      d.style.left = (r.x * scale) + 'px'
      d.style.top = (r.y * scale) + 'px'
      d.style.width = Math.max(2, r.w * scale) + 'px'
      d.style.height = Math.max(2, r.h * scale) + 'px'
      layer.appendChild(d)
      if (!first) first = r
    }
    if (doScroll && first) scrollBoxIntoView(pageEl, first, scale)
  }
  function highlight(item) {
    if (dead || !item || !item.el) return
    clearHighlight()
    curHL = { el: item.el, start: item.start, end: item.end, text: item.text }
    placeHighlight(curHL, true)
    syncLines()
  }
  function clearHighlight() {
    for (const pi of Array.from(hlPages)) {
      const el = pages[pi]
      const ly = el && el.querySelector(':scope > .mb-pdf-hl-layer')
      if (ly) ly.textContent = ''
      hlPages.delete(pi)
    }
    curHL = null
  }
  function hasHighlight() { return !!curHL }
  function scrollTo(item, anchorEl) {
    const el = anchorEl || (item && item.el)
    const bm = el && blockOfEl.get(el)
    if (!bm) return
    const pageEl = pages[bm.page]
    if (!pageEl) return
    const scale = pageScale(bm.page)
    const boxes = rectsForRange(bm, item.start, item.end)
    if (boxes.length) scrollBoxIntoView(pageEl, boxes[0], scale)
  }

  /* ---------- 运行期假名 / 拼音覆盖层 ---------- */
  function rubyEnabled() {
    const rt = window.RUBY_RUNTIME || window.PINYIN
    return !!(rt && typeof rt.isOn === 'function' && rt.isOn())
  }
  function baseTextOf(node) {
    let s = ''
    for (const k of Array.from(node.childNodes)) {
      if (k.nodeType === 3) s += k.nodeValue
      else if (k.nodeType === 1) {
        const nm = upper(k.nodeName)
        if (nm !== 'RT' && nm !== 'RP') s += baseTextOf(k)
      }
    }
    return s
  }
  function rubyEntries(el) {
    const out = []
    let pos = 0
    function walk(node) {
      for (const c of Array.from(node.childNodes)) {
        if (c.nodeType === 3) { pos += c.nodeValue.length; continue }
        if (c.nodeType !== 1) continue
        const nm = upper(c.nodeName)
        if (nm === 'RT' || nm === 'RP') continue
        if (nm === 'RUBY') {
          const rt = c.querySelector('rt')
          const base = baseTextOf(c)
          if (rt && base) out.push({ start: pos, len: base.length, rt: (rt.textContent || '').trim() })
          pos += base.length
          continue
        }
        walk(c)
      }
    }
    walk(el)
    return out
  }
  function removeRubyLayer(pi) {
    const el = pages[pi]
    const ly = el && el.querySelector(':scope > .mb-pdf-ruby-layer')
    if (ly) ly.remove()
    rubyPages.delete(pi)
  }
  function drawRuby(pi) {
    removeRubyLayer(pi)
    if (dead || !textLayer) return
    const pageEl = pages[pi]
    if (!pageEl || !pageEl.querySelector('.textLayer')) return
    if (!rubyEnabled()) return
    const pm = pageCache.get(pi)
    if (!pm || pm.vertical || !pm.blocks.length) return
    const scale = pageScale(pi)
    let layer = null
    for (const bm of pm.blocks) {
      if (!bm.el || !modelRoot.contains(bm.el)) continue
      const entries = rubyEntries(bm.el)
      if (!entries.length) continue
      for (const e of entries) {
        const boxes = rectsForRange(bm, e.start, e.start + e.len)
        if (!boxes.length) continue
        const r = unionRect(boxes)
        if (!layer) {
          layer = document.createElement('div')
          layer.className = 'mb-pdf-layer mb-pdf-ruby-layer'
          pageEl.appendChild(layer)
          rubyPages.add(pi)
        }
        const span = document.createElement('span')
        span.className = 'mb-pdf-rt'
        span.textContent = e.rt
        const fh = Math.min(14, Math.max(9, r.h * scale * 0.52))
        span.style.left = ((r.x + r.w / 2) * scale) + 'px'
        span.style.top = (r.y * scale - fh - 1) + 'px'
        span.style.fontSize = fh.toFixed(1) + 'px'
        layer.appendChild(span)
      }
    }
  }
  function redrawRuby() {
    for (const pi of Array.from(rubyPages)) removeRubyLayer(pi)
    if (dead || !textLayer) return
    for (let pi = batchStart; pi <= batchEnd; pi++) drawRuby(pi)
  }

  /* ---------- 译文条 ---------- */
  function syncLines() {
    const box = document.getElementById('mbPdfTr')
    if (!box) return
    const rows = []
    if (!dead && textLayer) {
      const cur = clamp(st.current | 0, 0, total - 1)
      const pm = pageCache.get(cur)
      if (pm) {
        for (const bm of pm.blocks) {
          if (!bm.el || !modelRoot.contains(bm.el)) continue
          let n = bm.el.nextElementSibling
          while (n && n.classList && n.classList.contains('tr-line')) {
            const t = (n.textContent || '').trim()
            if (!n.hidden && t) {
              const tt = n.querySelector('.tr-text')
              rows.push({ page: cur + 1, text: tt ? tt.textContent : t })
            }
            n = n.nextElementSibling
          }
        }
      }
    }
    if (!rows.length) {
      box.hidden = true
      box.textContent = ''
      return
    }
    box.textContent = ''
    for (const r of rows) {
      const row = document.createElement('div')
      row.className = 'mb-pdf-trline'
      const tag = document.createElement('span')
      tag.className = 'mb-pdf-trtag'
      tag.textContent = T('第 ' + r.page + ' 页', r.page + ' ページ')
      const span = document.createElement('span')
      span.className = 'mb-pdf-trtext'
      span.textContent = r.text
      row.appendChild(tag)
      row.appendChild(span)
      box.appendChild(row)
    }
    box.hidden = false
  }
  function setTranslationMode(mode) {
    trMode = mode === 'zh' ? 'zh' : (mode === 'both' ? 'both' : 'off')
    syncLines()
  }

  /* ---------- 渲染回调与滚动 ---------- */
  function refreshRenderedLayers() {
    if (dead) return
    for (let pi = 0; pi < total; pi++) {
      const el = pages[pi]
      if (el && el.querySelector && el.querySelector('.textLayer')) {
        drawRuby(pi)
        if (curHL) {
          const bm = curHL.el && blockOfEl.get(curHL.el)
          if (bm && bm.page === pi) placeHighlight(curHL, false)
        }
      }
    }
    syncLines()
  }
  function onPageRendered(pi) {
    if (dead) return
    drawRuby(pi)
    if (curHL) {
      const bm = curHL.el && blockOfEl.get(curHL.el)
      if (bm && bm.page === pi) placeHighlight(curHL, false)
    }
    syncLines()
  }
  function onLayout() {
    if (dead) return
    for (const pi of Array.from(hlPages)) {
      const el = pages[pi]
      const ly = el && el.querySelector(':scope > .mb-pdf-hl-layer')
      if (ly) ly.textContent = ''
      hlPages.delete(pi)
    }
    if (curHL) placeHighlight(curHL, false)
  }
  function scheduleRedraw() {
    clearTimeout(redrawTimer)
    redrawTimer = setTimeout(() => {
      redrawRuby()
      syncLines()
    }, 60)
  }
  function startWatch() {
    if (typeof MutationObserver === 'undefined' || !modelRoot) return
    obs = new MutationObserver(scheduleRedraw)
    obs.observe(modelRoot, { childList: true, subtree: true, characterData: true })
  }
  async function rebatch(cur) {
    if (rebatching || dead) return
    rebatching = true
    try {
      const hit = await findNearText(cur)
      if (hit < 0) return
      const start = Math.max(0, hit - 1), end = Math.min(total - 1, hit + 1)
      if (start === batchStart && end === batchEnd) return
      const n = await buildBatch(start, end)
      if (n > 0) notifyChange()
    } finally {
      rebatching = false
    }
  }
  function afterScroll() {
    if (dead || !textLayer) return
    syncLines()
    if (document.body.classList.contains('jp-playing')) return
    const cur = clamp(st.current | 0, 0, total - 1)
    if (cur >= batchStart && cur <= batchEnd && blocksArr.length) return
    rebatch(cur).catch(() => { })
  }
  function onScroll() {
    if (dead) return
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(afterScroll, 180)
  }
  container.addEventListener('scroll', onScroll, { passive: true })

  function viewportBlock() {
    if (dead || !textLayer) return null
    const cur = clamp(st.current | 0, 0, total - 1)
    for (let d = 0; d <= 2; d++) {
      const list = d === 0 ? [cur] : [cur + d, cur - d]
      for (const pi of list) {
        if (pi < batchStart || pi > batchEnd) continue
        const pm = pageCache.get(pi)
        const pageEl = pages[pi]
        if (!pm || !pm.blocks.length || !pageEl) continue
        const scale = pageScale(pi)
        const topInPage = (container.scrollTop - pageEl.offsetTop) / scale
        for (const bm of pm.blocks) {
          let maxY = -1e9
          for (const r of bm.runs) maxY = Math.max(maxY, r.y + r.h)
          if (maxY >= topInPage) return bm.el
        }
        if (pm.blocks[0]) return pm.blocks[0].el
      }
    }
    return null
  }

  function destroy() {
    dead = true
    clearTimeout(scrollTimer)
    clearTimeout(redrawTimer)
    if (obs) { try { obs.disconnect() } catch (e) { } obs = null }
    container.removeEventListener('scroll', onScroll)
    for (const pi of Array.from(hlPages)) {
      const el = pages[pi]
      const ly = el && el.querySelector(':scope > .mb-pdf-hl-layer')
      if (ly) ly.remove()
    }
    hlPages.clear()
    for (const pi of Array.from(rubyPages)) removeRubyLayer(pi)
    if (modelRoot) modelRoot.replaceChildren()
    const box = document.getElementById('mbPdfTr')
    if (box) { box.hidden = true; box.textContent = '' }
  }

  const api = {
    kind: 'pdf',
    lang: document.documentElement.getAttribute('data-reader-lang') === 'zh' ? 'zh' : 'ja',
    textLayer: true,
    blocks: () => blocksArr,
    init,
    hasMore,
    loadMore,
    viewportBlock,
    pointSentence,
    highlight,
    clearHighlight,
    hasHighlight,
    scrollTo,
    selectionRange,
    setTranslationMode,
    setRuby(on) {
      try {
        const rt = window.RUBY_RUNTIME || window.PINYIN
        if (rt && rt.setEnabled) rt.setEnabled(!!on)
      } catch (e) { }
      scheduleRedraw()
    },
    onLayout,
    onPageRendered,
    syncLines,
    destroy,
  }
  return api
}
