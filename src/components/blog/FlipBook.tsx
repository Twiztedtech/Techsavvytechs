import {useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref} from 'react'
import {ChevronLeft, ChevronRight, Maximize2, Minimize2} from 'lucide-react'
import {PageFlip} from 'page-flip'

// One page of a flip book. Pages are built with DOM calls (text only, never
// HTML strings) because page-flip moves the nodes around, which React can't own.
export type FlipPage =
  | {kind: 'cover'; kicker: string; title: string; subtitle?: string; image?: string; alt?: string}
  | {kind: 'section'; kicker: string; title: string; meta?: string; summary?: string; image?: string; alt?: string}
  | {kind: 'photo'; image: string; alt: string; caption?: string; label?: string}
  | {kind: 'back'; title: string; text: string}
  | {kind: 'blank'}

export type FlipBookHandle = {turnTo: (pageIndex: number) => void}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

function photo(src: string, alt: string, className: string) {
  const img = el('img', className)
  img.src = src
  img.alt = alt
  img.loading = 'lazy'
  img.decoding = 'async'
  img.draggable = false
  return img
}

function buildPage(page: FlipPage, number: number) {
  const root = el('div', 'flipbook-page relative overflow-hidden bg-brand-slate text-brand-white select-none')
  const hard = page.kind === 'cover' || page.kind === 'back'
  if (hard) root.dataset.density = 'hard'

  if (page.kind === 'cover' || page.kind === 'section') {
    if (page.image) root.append(photo(page.image, page.alt || '', 'absolute inset-0 h-full w-full object-cover'))
    root.append(el('div', 'absolute inset-0 bg-gradient-to-t from-brand-black via-brand-black/70 to-brand-black/10'))
    const body = el('div', 'absolute inset-x-0 bottom-0 p-[8%]')
    body.append(el('p', 'font-mono text-[10px] uppercase tracking-[0.3em] text-tech-green', page.kicker))
    body.append(el('h3', `mt-3 font-display font-extrabold leading-[0.95] ${page.kind === 'cover' ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'}`, page.title))
    if (page.kind === 'cover' && page.subtitle) body.append(el('p', 'mt-4 text-sm leading-6 text-slate-300', page.subtitle))
    if (page.kind === 'section' && page.meta) body.append(el('p', 'mt-3 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400', page.meta))
    if (page.kind === 'section' && page.summary) body.append(el('p', 'mt-4 text-sm leading-6 text-slate-300', page.summary))
    root.append(body)
    if (page.kind === 'cover') root.append(el('div', 'absolute left-0 top-0 h-full w-1.5 bg-tech-green'))
  } else if (page.kind === 'photo') {
    root.append(photo(page.image, page.alt, 'absolute inset-0 h-full w-full object-cover'))
    if (page.caption || page.label) {
      const bar = el('div', 'absolute inset-x-0 bottom-0 bg-gradient-to-t from-brand-black/90 to-transparent px-[6%] pb-[5%] pt-12')
      if (page.label) bar.append(el('p', 'font-mono text-[9px] uppercase tracking-[0.25em] text-tech-green', page.label))
      if (page.caption) bar.append(el('p', 'mt-1 text-sm font-semibold leading-5 text-brand-white', page.caption))
      root.append(bar)
    }
    root.append(el('span', 'absolute right-3 top-3 rounded-sm bg-brand-black/70 px-2 py-1 font-mono text-[9px] tracking-[0.2em] text-slate-300', String(number).padStart(2, '0')))
  } else if (page.kind === 'back') {
    root.classList.add('grid', 'place-items-center', 'text-center')
    const body = el('div', 'px-[10%]')
    body.append(el('p', 'font-mono text-[10px] uppercase tracking-[0.3em] text-tech-green', 'TechSavvy LLC'))
    body.append(el('h3', 'mt-4 font-display text-2xl font-extrabold leading-tight', page.title))
    body.append(el('p', 'mt-4 text-sm leading-6 text-slate-400', page.text))
    body.append(el('p', 'mt-8 font-mono text-[10px] uppercase tracking-[0.25em] text-slate-500', 'techsavvytechs.com'))
    root.append(body)
  } else {
    root.append(el('div', 'absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(141,198,63,0.06),transparent_70%)]'))
  }
  return root
}

/** Pads the page list so the back cover lands on its own on the right. */
export function padForCovers(pages: FlipPage[]) {
  const last = pages[pages.length - 1]
  if (last?.kind !== 'back' || pages.length % 2 === 0) return pages
  return [...pages.slice(0, -1), {kind: 'blank'} as FlipPage, last]
}

export function FlipBook({pages, label, ref, onPageChange}: {pages: FlipPage[]; label: string; ref?: Ref<FlipBookHandle>; onPageChange?: (index: number, portrait: boolean) => void}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const flipRef = useRef<PageFlip | null>(null)
  const [state, setState] = useState({index: 0, total: 0, portrait: false})
  const [fullscreen, setFullscreen] = useState<'off' | 'native' | 'overlay'>('off')
  const onPageChangeRef = useRef(onPageChange)
  onPageChangeRef.current = onPageChange
  const pagesKey = JSON.stringify(pages)

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const list: FlipPage[] = JSON.parse(pagesKey)
    // page-flip removes its own element on destroy, so give it one React doesn't render.
    const block = document.createElement('div')
    mount.append(block)
    let photoNumber = 0
    const nodes = list.map((page) => buildPage(page, page.kind === 'photo' ? ++photoNumber : 0))
    const flip = new PageFlip(block, {
      width: 480, height: 640, size: 'stretch',
      minWidth: 220, maxWidth: 640, minHeight: 293, maxHeight: 853,
      showCover: true, usePortrait: true, mobileScrollSupport: true,
      maxShadowOpacity: 0.45, flippingTime: 750, showPageCorners: true, drawShadow: true,
    })
    flip.loadFromHTML(nodes)
    flipRef.current = flip
    const sync = () => {
      const index = flip.getCurrentPageIndex()
      const portrait = flip.getOrientation() === 'portrait'
      setState({index, total: flip.getPageCount(), portrait})
      onPageChangeRef.current?.(index, portrait)
    }
    flip.on('init', sync)
    flip.on('flip', sync)
    flip.on('changeOrientation', sync)
    sync()
    return () => {
      flipRef.current = null
      try { flip.destroy() } catch { block.remove() }
    }
  }, [pagesKey])

  useImperativeHandle(ref, () => ({turnTo: (pageIndex: number) => flipRef.current?.flip(pageIndex, 'top')}), [])

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current ? 'native' : (mode) => (mode === 'native' ? 'off' : mode))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // page-flip sizes itself on window resize, so nudge it once the new layout is painted.
  useEffect(() => {
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
    if (fullscreen !== 'overlay') return () => cancelAnimationFrame(frame)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // A layered ancestor (e.g. <main class="z-10">) would keep the sticky header on top; lift it while open.
    const lifted: Array<[HTMLElement, string]> = []
    for (let node = frameRef.current?.parentElement; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).zIndex !== 'auto') { lifted.push([node, node.style.zIndex]); node.style.zIndex = '1000' }
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setFullscreen('off') }
    window.addEventListener('keydown', onKey)
    frameRef.current?.focus()
    return () => {
      cancelAnimationFrame(frame)
      document.body.style.overflow = overflow
      for (const [node, zIndex] of lifted) node.style.zIndex = zIndex
      window.removeEventListener('keydown', onKey)
    }
  }, [fullscreen])

  const prev = useCallback(() => flipRef.current?.flipPrev('top'), [])
  const next = useCallback(() => flipRef.current?.flipNext('top'), [])
  const toggleFullscreen = () => {
    if (fullscreen === 'native') { void document.exitFullscreen(); return }
    if (fullscreen === 'overlay') { setFullscreen('off'); return }
    // Element fullscreen is missing on iPhone and can be refused (embedded views, policies): fall back to an in-page overlay.
    const frame = frameRef.current
    if (!frame?.requestFullscreen || !document.fullscreenEnabled) { setFullscreen('overlay'); return }
    // Some embedded browsers leave the request pending forever, so give up after a moment.
    const fallback = window.setTimeout(() => { if (!document.fullscreenElement) setFullscreen('overlay') }, 700)
    frame.requestFullscreen().then(() => window.clearTimeout(fallback), () => { window.clearTimeout(fallback); setFullscreen('overlay') })
  }
  const isFull = fullscreen !== 'off'

  const {index, total, portrait} = state
  const atStart = index <= 0
  const atEnd = total === 0 || index >= total - (portrait || index === 0 ? 1 : 2)
  const spread = !portrait && index > 0 && index < total - 1
  const counter = total === 0 ? '' : index === 0 ? `Cover · ${total} pages` : spread ? `Pages ${index + 1}–${index + 2} of ${total}` : `Page ${index + 1} of ${total}`

  return (
    <div
      ref={frameRef}
      role="region"
      aria-roledescription="flip book"
      aria-label={label}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') { event.preventDefault(); next() }
        if (event.key === 'ArrowLeft') { event.preventDefault(); prev() }
      }}
      className={`flipbook border-white/10 bg-[#0b0e0c] outline-none focus-visible:border-tech-green/60 ${isFull ? 'flex h-full flex-col justify-center overflow-auto p-4 sm:p-6' : 'rounded-sm border px-4 py-8 sm:px-10'} ${fullscreen === 'overlay' ? 'fixed inset-0 z-[1000] h-[100dvh]' : ''}`}
    >
      <div ref={mountRef} className="mx-auto w-full" style={{maxWidth: isFull ? 'min(1280px, calc((100dvh - 9rem) * 1.5))' : '960px'}} />
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 font-mono text-[10px] uppercase tracking-[0.2em]">
        <button type="button" onClick={prev} disabled={atStart} className="inline-flex items-center gap-1 rounded-full border border-white/15 px-4 py-2 text-slate-300 transition-colors hover:border-tech-green hover:text-tech-green disabled:opacity-30">
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden /> Prev
        </button>
        <span className="min-w-[11rem] text-center text-slate-500" aria-live="polite">{counter}</span>
        <button type="button" onClick={next} disabled={atEnd} className="inline-flex items-center gap-1 rounded-full border border-white/15 px-4 py-2 text-slate-300 transition-colors hover:border-tech-green hover:text-tech-green disabled:opacity-30">
          Next <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>
        <button type="button" onClick={toggleFullscreen} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-slate-300 transition-colors hover:border-tech-green hover:text-tech-green">
          {isFull ? <Minimize2 className="h-3.5 w-3.5" aria-hidden /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden />} {isFull ? 'Exit' : 'Full screen'}
        </button>
      </div>
      <p className="mt-3 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-slate-600">Drag a page corner, click a page, or use the arrow keys</p>
    </div>
  )
}
