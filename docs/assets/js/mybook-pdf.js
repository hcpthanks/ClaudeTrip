/* 我的书：PDF 原样阅读器。
   用内置的 PDF.js（v5.5.207）逐页渲染 canvas + 透明文字层，连续滚动；
   按可见范围懒渲染并回收远处的画布，大书也不会一次占满内存。
   每页按自己的原始尺寸等比缩放：100% = 每页都适应容器宽度（竖版、横排双页拼版混在一起也能看全）；
   缩放只改显示宽度，横竖朝向不变。只负责显示与翻页/缩放/目录。 */
import * as pdfjsLib from '../pdf/vendor/pdf.mjs'
import { createPdfSource } from './mybook-pdf-source.js'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../pdf/vendor/pdf.worker.mjs', import.meta.url).href
const CMAP_URL = new URL('../pdf/cmaps/', import.meta.url).href
const FONT_DATA_URL = new URL('../pdf/standard_fonts/', import.meta.url).href
const MIN_ZOOM = 10
const MAX_ZOOM = 600
const SIDE_PAD = 12

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)) }
function T(zh, ja) {
  try { if (window.UI && UI.t) return UI.t(zh, ja); } catch (e) { }
  return zh;
}

function makeTransport(file) {
  const transport = new pdfjsLib.PDFDataRangeTransport(file.size, [])
  transport.requestDataRange = (begin, end) => {
    file.slice(begin, end).arrayBuffer().then(chunk => {
      transport.onDataRange(begin, chunk)
    }, () => {
      transport.onDataRange(begin, new Uint8Array(0))
    })
  }
  return transport
}

function setScaleVars(el, scale) {
  el.style.setProperty('--scale-factor', String(scale))
  el.style.setProperty('--user-unit', '1')
  el.style.setProperty('--total-scale-factor', String(scale))
  el.style.setProperty('--scale-round-x', '1px')
  el.style.setProperty('--scale-round-y', '1px')
}

export async function openPdf(opts) {
  const { container, file, initial, zoom, view, onState, onToc } = opts
  const transport = makeTransport(file)
  const pdf = await pdfjsLib.getDocument({
    range: transport,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: FONT_DATA_URL,
    isEvalSupported: false,
  }).promise
  const total = pdf.numPages
  if (!total) throw new Error('PDF 里没有页面')

  /* 先拿每页原始尺寸（只读页字典，不解码图片；1397 页约 1.7 秒）。
     混排 PDF（封面竖版 + 内页双页横版）必须按页各自定比例，不能拿第一页套全本。 */
  const sizes = new Array(total)
  for (let start = 0; start < total; start += 32) {
    const end = Math.min(total, start + 32)
    const jobs = []
    for (let i = start; i < end; i++) {
      jobs.push(pdf.getPage(i + 1).then(page => {
        const vp = page.getViewport({ scale: 1 })
        sizes[i] = { w: vp.width, h: vp.height }
      }, () => { }))
    }
    await Promise.all(jobs)
  }
  /* 个别 PDF 有坏掉的页索引（Bad (uncompressed) XRef entry）：
     不因为几页读不出来就整本打不开，坏页用相邻页的比例占位，渲染时显示提示。 */
  for (let i = 0; i < total; i++) {
    if (!sizes[i]) sizes[i] = sizes[i - 1] || sizes[i + 1] || { w: 595, h: 842 }
  }

  const inner = document.createElement('div')
  inner.className = 'mb-pdf-inner'
  container.replaceChildren(inner)
  const pages = []
  for (let i = 0; i < total; i++) {
    const el = document.createElement('div')
    el.className = 'mb-pdf-page'
    el.setAttribute('data-page', String(i + 1))
    pages.push(el)
  }

  const st = {
    zoom: clamp(Number(zoom) || 100, MIN_ZOOM, MAX_ZOOM),
    view: view === 'spread' && total > 1 ? 'spread' : 'single',
    dispW: 1,
    baseW: 1,
    gen: 0,
    current: clamp((Number(initial) || 1) - 1, 0, total - 1),
    rendered: new Map(),
    queue: [],
    pending: new Set(),
    pumping: false,
    dead: false,
  }

  const source = createPdfSource({
    pdf, lib: pdfjsLib, container, pages, sizes, st, total,
  })

  /* 单页：每页一行；双页：封面单独一行，之后 (2,3)(4,5)… 两页并排 */
  function buildRows() {
    for (const r of Array.from(inner.querySelectorAll('.mb-pdf-row'))) r.remove()
    const rows = []
    if (st.view === 'spread') {
      rows.push([0])
      for (let i = 1; i < total; i += 2) rows.push(i + 1 < total ? [i, i + 1] : [i])
    } else {
      for (let i = 0; i < total; i++) rows.push([i])
    }
    for (const idxs of rows) {
      const row = document.createElement('div')
      row.className = 'mb-pdf-row'
      for (const i of idxs) row.appendChild(pages[i])
      inner.appendChild(row)
    }
  }

  function emit() {
    if (onState) onState({ page: st.current + 1, total, zoom: st.zoom, view: st.view })
  }

  function clearRendered() {
    for (const i of Array.from(st.rendered.keys())) disposePage(i)
    st.queue.length = 0
    st.pending.clear()
  }

  function disposePage(i) {
    const rec = st.rendered.get(i)
    st.rendered.delete(i)
    const el = pages[i]
    if (el) el.replaceChildren()
    if (rec && rec.page && rec.page.cleanup) { try { rec.page.cleanup() } catch (e) { } }
  }

  function availWidth() {
    return Math.max(200, container.clientWidth - SIDE_PAD * 2)
  }

  function pageBaseWidth() {
    const availW = availWidth()
    return st.view === 'spread' ? Math.max(120, (availW - 12) / 2) : availW
  }

  function layout(keepPage, keepFrac) {
    const baseW = pageBaseWidth()
    const dispW = baseW * st.zoom / 100
    st.baseW = baseW
    st.dispW = dispW
    st.gen++
    clearRendered()
    for (let i = 0; i < total; i++) {
      const el = pages[i]
      const sz = sizes[i]
      const h = dispW * sz.h / sz.w
      el.style.width = Math.round(dispW) + 'px'
      el.style.height = Math.round(h) + 'px'
      el._dispScale = dispW / sz.w
      setScaleVars(el, el._dispScale)
    }
    if (typeof keepPage === 'number' && pages[keepPage]) {
      const el = pages[keepPage]
      container.scrollTop = Math.max(0, el.offsetTop + (keepFrac || 0) * el.offsetHeight)
    }
    updateVisible()
    emit()
    if (source && source.onLayout) { try { source.onLayout() } catch (e) { } }
  }

  function currentAnchor() {
    const el = pages[st.current]
    if (!el || !el.offsetHeight) return { page: st.current, frac: 0 }
    const top = container.scrollTop - el.offsetTop
    return { page: st.current, frac: clamp(top / el.offsetHeight, 0, 1) }
  }

  async function renderPage(i, gen) {
    if (st.dead || st.rendered.has(i)) return
    const el = pages[i]
    function showBroken() {
      const box = document.createElement('div')
      box.className = 'mb-pdf-broken'
      box.textContent = T('这一页读不出来（文件索引损坏）。', 'このページは読めません（ファイルの索引が壊れています）。')
      el.replaceChildren(box)
      st.rendered.set(i, { gen, page: null })
    }
    let page
    try {
      page = await pdf.getPage(i + 1)
    } catch (e) {
      if (st.dead || gen !== st.gen) return
      showBroken()
      return
    }
    if (st.dead || gen !== st.gen) return
    try {
      const cssScale = el._dispScale || (st.dispW / sizes[i].w)
      const vpCss = page.getViewport({ scale: cssScale })
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const vpRender = page.getViewport({ scale: cssScale * dpr })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(vpRender.width))
      canvas.height = Math.max(1, Math.floor(vpRender.height))
      canvas.style.width = Math.round(vpCss.width) + 'px'
      canvas.style.height = Math.round(vpCss.height) + 'px'
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vpRender }).promise
      if (st.dead || gen !== st.gen) return

      const tlDiv = document.createElement('div')
      tlDiv.className = 'textLayer'
      el.replaceChildren(canvas, tlDiv)
      try {
        const tl = new pdfjsLib.TextLayer({
          textContentSource: await page.streamTextContent(),
          container: tlDiv,
          viewport: vpCss,
        })
        await tl.render()
        const end = document.createElement('div')
        end.className = 'endOfContent'
        tlDiv.append(end)
        tlDiv.onpointerdown = () => tlDiv.classList.add('selecting')
        tlDiv.onpointerup = () => tlDiv.classList.remove('selecting')
      } catch (e) {
        try { console.error('文字层渲染失败（不影响看图）', e) } catch (_) { }
      }
      if (st.dead || gen !== st.gen) return
      st.rendered.set(i, { gen, page })
      if (source && source.onPageRendered) { try { source.onPageRendered(i) } catch (e) { } }
    } catch (e) {
      try { console.error('PDF 页渲染失败', i + 1, e) } catch (_) { }
      if (st.dead || gen !== st.gen) return
      showBroken()
    }
  }

  function pump() {
    if (st.pumping) return
    st.pumping = true
    function next() {
      if (st.dead) { st.pumping = false; return }
      while (st.queue.length) {
        const job = st.queue.shift()
        st.pending.delete(job.i + ':' + job.gen)
        if (job.gen !== st.gen || st.rendered.has(job.i)) continue
        renderPage(job.i, job.gen).catch(e => {
          try { console.error('PDF 页渲染失败', job.i + 1, e) } catch (_) { }
        }).then(next)
        return
      }
      st.pumping = false
    }
    next()
  }

  function enqueue(i, gen) {
    const key = i + ':' + gen
    if (st.pending.has(key) || st.rendered.has(i)) return
    st.pending.add(key)
    st.queue.push({ i, gen })
  }

  function updateVisible() {
    if (st.dead) return
    const top = container.scrollTop - 700
    const bottom = container.scrollTop + container.clientHeight + 700
    const near = new Set()
    for (let i = 0; i < total; i++) {
      const el = pages[i]
      const t = el.offsetTop
      const b = t + el.offsetHeight
      if (b < top || t > bottom) continue
      near.add(i)
      enqueue(i, st.gen)
    }
    for (const i of Array.from(st.rendered.keys())) {
      if (!near.has(i)) disposePage(i)
    }
    pump()
  }

  let raf = 0
  function onScroll() {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      if (st.dead) return
      const anchorPos = container.scrollTop + container.clientHeight * 0.35
      let cur = 0
      for (let i = 0; i < total; i++) {
        if (pages[i].offsetTop <= anchorPos) cur = i; else break
      }
      const changed = cur !== st.current
      st.current = cur
      updateVisible()
      if (changed) emit()
    })
  }
  container.addEventListener('scroll', onScroll, { passive: true })

  let resizeTimer = 0
  let lastW = container.clientWidth
  function onResize() {
    if (st.dead || container.clientWidth === lastW) return
    lastW = container.clientWidth
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      const a = currentAnchor()
      container.scrollLeft = 0
      layout(a.page, a.frac)
    }, 120)
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null
  if (ro) ro.observe(container)

  async function loadOutline() {
    let outline = null
    try { outline = await pdf.getOutline() } catch (e) { outline = null }
    if (!outline || !outline.length) { if (onToc) onToc([]); return }
    const items = []
    async function resolve(dest) {
      let d = dest
      if (typeof d === 'string') {
        try { d = await pdf.getDestination(d) } catch (e) { d = null }
      }
      if (!Array.isArray(d) || !d.length) return 0
      try { return (await pdf.getPageIndex(d[0])) + 1 } catch (e) { return 0 }
    }
    async function walk(list, depth) {
      for (const it of list || []) {
        items.push({ label: it.title || '', page: await resolve(it.dest), depth })
        if (it.items && it.items.length) await walk(it.items, depth + 1)
      }
    }
    try { await walk(outline, 0) } catch (e) { }
    if (onToc) onToc(items)
  }

  buildRows()
  layout(st.current, 0)
  if (st.current > 0 && pages[st.current]) {
    container.scrollTop = Math.max(0, pages[st.current].offsetTop - 6)
    updateVisible()
  }
  loadOutline()
  try { await source.init() } catch (e) { }

  return {
    kind: 'pdf',
    source: source,
    getState: () => ({ page: st.current + 1, total, zoom: st.zoom, view: st.view }),
    next: () => goToPage(st.current + 2),
    prev: () => goToPage(st.current),
    goToPage: goToPage,
    setView: v => {
      const nv = v === 'spread' && total > 1 ? 'spread' : 'single'
      if (nv === st.view) return
      const a = currentAnchor()
      st.view = nv
      buildRows()
      container.scrollLeft = 0
      layout(a.page, a.frac)
    },
    setZoom: z => {
      const a = currentAnchor()
      st.zoom = clamp(Number(z) || 100, MIN_ZOOM, MAX_ZOOM)
      container.scrollLeft = 0
      layout(a.page, a.frac)
    },
    zoomBy: f => {
      const a = currentAnchor()
      st.zoom = clamp(st.zoom * f, MIN_ZOOM, MAX_ZOOM)
      container.scrollLeft = 0
      layout(a.page, a.frac)
    },
    fitPage: () => {
      const baseW = pageBaseWidth()
      const availH = Math.max(200, container.clientHeight - 24)
      const sz = sizes[st.current] || sizes[0]
      const z = clamp(availH * 100 / (baseW * sz.h / sz.w), MIN_ZOOM, 100)
      const a = currentAnchor()
      st.zoom = z
      container.scrollLeft = 0
      layout(a.page, a.frac)
    },
    destroy: () => {
      st.dead = true
      try { source.destroy() } catch (e) { }
      if (raf) cancelAnimationFrame(raf)
      clearTimeout(resizeTimer)
      container.removeEventListener('scroll', onScroll)
      if (ro) ro.disconnect()
      clearRendered()
      try { transport.abort() } catch (e) { }
      try { pdf.destroy() } catch (e) { }
    },
  }

  function goToPage(n) {
    const idx = clamp((Number(n) || 1) - 1, 0, total - 1)
    const el = pages[idx]
    if (!el) return
    container.scrollTop = Math.max(0, el.offsetTop - 6)
    st.current = idx
    updateVisible()
    emit()
  }
}
