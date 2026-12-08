import clsx from 'clsx'
import { FileUp, Trash2 } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { explain } from '../api/client'
import { Perm } from '../api/enums'
import { useDeleteMaterial, useSession, useUploadMaterial } from '../api/hooks'
import type { ClassDayDetail, ClassItem, DayMaterial } from '../api/types'
import { can } from '../components/can'
import { MATERIAL_ICON, MaterialView, sizeOf } from '../components/Materials'
import { Time } from '../components/Time'
import { Button, Card, Empty, Notice, SidePanel } from '../components/ui'
import { ConfirmDialog } from './Classes'

/* The "Tài liệu" tab of a lesson day (WP62): what the teacher puts here, the class's students read in their own page. */

const SUFFIXES = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.m4a', '.wav', '.mp4']

/** Sends the chosen files one after another; one that is refused does not stop the rest. */
function MaterialUpload({ dayId, maxMb }: { dayId: string; maxMb: number }) {
  const up = useUploadMaterial(dayId)
  const input = useRef<HTMLInputElement>(null)
  const [now, setNow] = useState<{ name: string; at: number; of: number } | null>(null)
  const [percent, setPercent] = useState(0)
  const [problems, setProblems] = useState<string[]>([])
  const [over, setOver] = useState(false)
  const send = async (files: File[]) => {
    const bad: string[] = []
    setProblems([])
    for (const [i, file] of files.entries()) {
      setPercent(0); setNow({ name: file.name, at: i + 1, of: files.length })
      if (!SUFFIXES.some((x) => file.name.toLowerCase().endsWith(x))) bad.push(`${file.name}: loại tệp này chưa hỗ trợ.`)
      else if (file.size > maxMb * 1048576) bad.push(`${file.name}: vượt giới hạn ${maxMb} MB.`)
      else await up.mutateAsync({ file, onProgress: setPercent }).catch((e) => { bad.push(`${file.name}: ${explain(e)}`) })
    }
    setNow(null); setProblems(bad)
    if (input.current) input.current.value = ''
  }
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (!now) void send([...e.dataTransfer.files]) }
  return (
    <div className="flex flex-col gap-2">
      <input ref={input} id="material-file" type="file" multiple accept={SUFFIXES.join(',')} aria-label="Chọn tài liệu" disabled={!!now} onChange={(e) => void send([...(e.target.files ?? [])])} className="peer sr-only" />
      <label htmlFor="material-file" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}
        className={clsx('flex items-center gap-3 rounded-menu border border-dashed p-3 transition-colors peer-focus-visible:border-accent', over ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2', now ? 'opacity-60' : 'cursor-pointer')}>
        <span className="grid size-8 shrink-0 place-items-center rounded-field bg-accent-soft text-accent"><FileUp className="size-4" aria-hidden /></span>
        <span className="min-w-0"><b className="block text-subhead font-semibold">Kéo thả tài liệu vào đây hoặc <span className="text-accent underline">chọn tệp</span></b>
          <span className="block text-caption text-ink-2">PDF, Word, PowerPoint, Excel, ảnh, âm thanh, mp4, txt · tối đa {maxMb} MB mỗi tệp. Học sinh của lớp xem được ngay.</span></span>
      </label>
      {now && (
        <div className="flex flex-col gap-1.5">
          <div role="progressbar" aria-label="Tiến độ tải lên" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-fill"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} /></div>
          <p className="truncate text-caption text-ink-2">{percent < 100 ? `Đang tải ${now.at}/${now.of}: ${now.name}` : `Đang chuẩn bị bản xem: ${now.name}`}</p>
        </div>)}
      {problems.length > 0 && <Notice tone="bad"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
    </div>)
}

export function MaterialsPanel({ d, c, picked, pick }: { d: ClassDayDetail; c: ClassItem; picked: string | null; pick: (id: string | null) => void }) {
  const me = useSession().data
  const del = useDeleteMaterial(d.session.id)
  const [asking, setAsking] = useState<DayMaterial | null>(null)
  const allowed = can(me, Perm.LESSONS_UPLOAD)
  const x = d.materials.find((m) => m.id === picked)
  return (
    <Card className="grid overflow-hidden xl:min-h-[34rem] xl:grid-cols-[23.75rem_minmax(0,1fr)]">
      <section aria-label="Tài liệu của buổi" className="flex min-w-0 flex-col border-line xl:border-r-[0.5px]">
        <div className="flex flex-col gap-3 p-4">
          <h2 className="text-headline">Tài liệu của buổi</h2>
          {allowed && (c.can_upload ? <MaterialUpload dayId={d.session.id} maxMb={d.material_max_mb} />
            : <Notice tone="warn">{c.owned ? 'Chưa tải lên được: lớp đang tắt hoặc tài khoản Google cần kết nối lại.' : 'Lớp dùng thư mục Drive có sẵn (chỉ đọc) nên chưa tải tài liệu lên được.'}</Notice>)}
        </div>
        {d.materials.length === 0 ? <Empty icon={FileUp}>Buổi này chưa có tài liệu nào.</Empty> : (
          <ul aria-label="Danh sách tài liệu" className="border-t-[0.5px] border-line">{d.materials.map((m) => {
            const Icon = MATERIAL_ICON[m.kind]
            return (
              <li key={m.id} className={clsx('flex items-center border-b-[0.5px] border-line pr-2 last:border-b-0', m.id === picked && 'bg-accent-soft')}>
                <button type="button" aria-current={m.id === picked || undefined} onClick={() => pick(m.id)} className="press-soft flex min-h-12 min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left">
                  <Icon className="size-5 shrink-0 text-accent" aria-hidden />
                  <span className="min-w-0 flex-1"><span className="line-clamp-2 text-subhead [overflow-wrap:anywhere]">{m.name}</span>
                    <span className="block text-caption text-ink-2">{sizeOf(m.size)} · <Time iso={m.at} as="when" /></span></span>
                </button>
                {allowed && <Button size="icon" variant="ghost" aria-label={`Xoá ${m.name}`} onClick={() => { del.reset(); setAsking(m) }}><Trash2 aria-hidden /></Button>}
              </li>)
          })}</ul>)}
      </section>
      <SidePanel label="Nội dung tài liệu" open={!!x} onClose={() => pick(null)} className="min-w-0">
        {x ? <div className="p-5 max-xl:pt-0"><MaterialView m={x} src={`/api/v1/sessions/${d.session.id}/materials/${x.id}/file`} /></div> : <Empty icon={FileUp}>Chọn một tài liệu để xem.</Empty>}
      </SidePanel>
      {asking && <ConfirmDialog title={`Xoá ${asking.name}?`} question="Học sinh không còn xem được tài liệu này. Tệp được chuyển vào thùng rác Drive của lớp." busy={del.isPending}
        error={del.isError ? explain(del.error) : null} onClose={() => setAsking(null)} onConfirm={() => del.mutate(asking.id, { onSuccess: () => { if (asking.id === picked) pick(null); setAsking(null) } })} />}
    </Card>)
}
