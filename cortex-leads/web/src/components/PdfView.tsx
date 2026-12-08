import { Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { Button, ErrorBox, Loading } from './ui'

/* A PDF drawn in the page. A browser's own viewer in a frame is not enough: Android shows nothing there and an iPhone only the first page.
   Loaded on demand (it is large). The decoders and fonts it may need are ours too (vite.config.ts copies them), so nothing comes from elsewhere. */

GlobalWorkerOptions.workerSrc = worker
const FILES = `${import.meta.env.BASE_URL}pdf/`
const ZOOMS = [1, 1.5, 2, 3]

/** One page: its place is held at once, it is drawn when it comes near the screen and let go when it leaves (a phone runs out of canvas memory). */
function PdfPage({ doc, n, width, ratio }: { doc: PDFDocumentProxy; n: number; width: number; ratio: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [shape, setShape] = useState(ratio)
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '600px' })
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  useEffect(() => {
    if (!near || !width) return
    let off = false
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null
    const canvas = document.createElement('canvas')
    doc.getPage(n).then((page) => {
      if (off) return
      const at1 = page.getViewport({ scale: 1 })
      setShape(at1.height / at1.width)
      const sharp = Math.min(window.devicePixelRatio || 1, 2)
      const wanted = (width * sharp) / at1.width
      const most = Math.sqrt(16_000_000 / (at1.width * at1.height))  // iOS draws nothing on a canvas over 16 million pixels
      const viewport = page.getViewport({ scale: Math.min(wanted, most) })
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height)
      canvas.className = 'block h-full w-full'
      task = page.render({ canvas, viewport })
      task.promise.then(() => { if (!off) box.current?.replaceChildren(canvas) }, () => undefined)
    }, () => undefined)
    return () => { off = true; task?.cancel(); canvas.remove(); canvas.width = 0 }
  }, [doc, n, width, near])
  return <div ref={box} role="img" aria-label={`Trang ${n}`} style={{ width, height: width * shape }} className="mx-auto bg-white shadow-(--shadow-card)" />
}

export default function PdfView({ src, name }: { src: string; name: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [ratio, setRatio] = useState(1.414)
  const [bad, setBad] = useState(false)
  const [again, setAgain] = useState(0)
  const [fit, setFit] = useState(0)
  const [zoom, setZoom] = useState(0)
  useEffect(() => {
    let off = false
    setDoc(null); setBad(false)
    const task = getDocument({ url: src, disableRange: true, useWasm: false,  // the page's CSP does not allow wasm
      cMapUrl: `${FILES}cmaps/`, cMapPacked: true, standardFontDataUrl: `${FILES}standard_fonts/`, wasmUrl: `${FILES}wasm/` })
    task.promise.then(async (d) => {
      const v = (await d.getPage(1)).getViewport({ scale: 1 })
      if (!off) { setRatio(v.height / v.width); setDoc(d) }
    }).catch(() => { if (!off) setBad(true) })
    return () => { off = true; void task.destroy() }
  }, [src, again])
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () => setFit(Math.max(0, Math.min(el.clientWidth - 24, 1100)))
    const ro = new ResizeObserver(measure)
    ro.observe(el); measure()
    return () => ro.disconnect()
  }, [])
  return (
    <div className="overflow-hidden rounded-menu border border-line bg-fill">
      {doc && (
        <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5 text-footnote text-ink-2">
          <span>{doc.numPages} trang</span>
          <span className="flex items-center gap-1">
            <Button size="icon" variant="ghost" aria-label="Thu nhỏ" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><Minus aria-hidden /></Button>
            <span className="w-10 text-center tabular-nums">{ZOOMS[zoom] * 100}%</span>
            <Button size="icon" variant="ghost" aria-label="Phóng to" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}><Plus aria-hidden /></Button>
          </span>
        </div>)}
      <div ref={frame} tabIndex={0} role="region" aria-label={`Nội dung ${name}`} className="h-[75dvh] overflow-auto overscroll-contain [scrollbar-gutter:stable]">
        {bad ? <ErrorBox onRetry={() => setAgain(again + 1)}>Không mở được bản xem. Hãy thử lại hoặc tải tệp về.</ErrorBox> : !doc ? <Loading label="Đang mở tài liệu…" /> : (
          <div className="flex w-fit min-w-full flex-col gap-3 p-3">{Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={fit * ZOOMS[zoom]} ratio={ratio} />)}</div>)}
      </div>
    </div>)
}
