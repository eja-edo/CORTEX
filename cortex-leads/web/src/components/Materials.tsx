import { Download, FileImage, FileMusic, FileText, FileVideo, File as FileIcon, type LucideIcon } from 'lucide-react'
import { Suspense, lazy, useEffect, useState } from 'react'
import type { DayMaterial } from '../api/types'
import { ErrorBox, Loading, buttonCls } from './ui'

/* A lesson day's documents (WP62): how one is shown, the same for a teacher and a student. Everything is read from our own address. */

const PdfView = lazy(() => import('./PdfView'))
export const MATERIAL_ICON: Record<DayMaterial['kind'], LucideIcon> = { pdf: FileText, text: FileText, image: FileImage, audio: FileMusic, video: FileVideo, file: FileIcon }
export const sizeOf = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

function TextView({ src }: { src: string }) {
  const [text, setText] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    const stop = new AbortController()
    fetch(src, { credentials: 'same-origin', signal: stop.signal }).then((r) => (r.ok ? r.text() : Promise.reject(new Error()))).then(setText)
      .catch(() => { if (!stop.signal.aborted) setBad(true) })
    return () => stop.abort()
  }, [src])
  if (bad) return <ErrorBox>Không mở được tài liệu. Hãy thử lại sau.</ErrorBox>
  return text === null ? <Loading /> : <pre className="max-h-[75dvh] overflow-auto rounded-menu bg-fill p-4 font-sans text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
}

function Shown({ m, src }: { m: DayMaterial; src: string }) {
  const [bad, setBad] = useState(false)
  const fail = () => setBad(true)
  if (bad) return <ErrorBox onRetry={() => setBad(false)}>Không mở được tài liệu. Hãy thử lại sau.</ErrorBox>
  if (m.kind === 'pdf') return <Suspense fallback={<Loading label="Đang mở tài liệu…" />}><PdfView src={src} name={m.name} /></Suspense>
  if (m.kind === 'image') return <img src={src} alt={m.name} onError={fail} className="max-h-[75dvh] w-full rounded-menu bg-fill object-contain" />
  if (m.kind === 'audio') return <audio controls preload="metadata" src={src} onError={fail} aria-label={`Nghe ${m.name}`} className="w-full" />
  if (m.kind === 'video') return <video controls playsInline preload="metadata" src={src} onError={fail} aria-label={`Xem ${m.name}`} className="aspect-video w-full rounded-menu bg-ink" />
  if (m.kind === 'text') return <TextView src={src} />
  if (m.preparing) return <p className="rounded-menu bg-fill p-4 text-subhead text-ink-2">Đang tạo bản xem trước cho tài liệu này, vài phút nữa mở lại nhé. Trong lúc chờ có thể tải tệp về để xem.</p>
  return <p className="rounded-menu bg-fill p-4 text-subhead text-ink-2">Chưa tạo được bản xem trước cho tệp này. Hãy tải tệp về để xem.</p>
}

export function MaterialView({ m, src }: { m: DayMaterial; src: string }) {
  return (
    <article aria-label="Tài liệu đang xem" className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 basis-48 text-headline [overflow-wrap:anywhere]">{m.name}</h2>
        <a href={`${src}?download=true`} download={m.name} className={buttonCls('secondary')}><Download aria-hidden />Tải về</a>
      </header>
      <Shown key={src} m={m} src={src} />
    </article>)
}
