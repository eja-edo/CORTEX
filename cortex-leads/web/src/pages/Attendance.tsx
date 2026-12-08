import clsx from 'clsx'
import { CheckCheck, UserCheck, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { explain } from '../api/client'
import { useAttendance, useMarkAttendance } from '../api/hooks'
import type { AttendanceRow, AttendanceStatus, AttendanceTally } from '../api/types'
import { num } from '../components/format'
import { Badge, Button, Card, Empty, ErrorBox, Loading, Notice, Segmented, fieldCls, type Tone } from '../components/ui'

/* Điểm danh tay (Q2). A teacher marks, for one lesson day, who was there: one row per student, nothing marked until a person marks it.
   "Có mặt tất cả" fills only the ones not marked yet, so a teacher marks the few who were away and saves once. Every count comes from the server. */

export const ATTENDANCE: Record<AttendanceStatus, [string, Tone]> = { present: ['Có mặt', 'ok'], late: ['Đi muộn', 'warn'], absent: ['Vắng', 'bad'], excused: ['Có phép', 'accent'] }
const ORDER: AttendanceStatus[] = ['present', 'late', 'absent', 'excused']
type Draft = Record<string, { status: AttendanceStatus | null; note: string }>

const fromRows = (rows: AttendanceRow[]): Draft => Object.fromEntries(rows.map((r) => [r.id, { status: r.status, note: r.note ?? '' }]))
const same = (a: Draft[string] | undefined, b: Draft[string] | undefined) => (a?.status ?? null) === (b?.status ?? null) && (a?.note ?? '').trim() === (b?.note ?? '').trim()

/** A student's roll across the class's days, in a few words: "8/10 buổi (80%)". */
export function rollText(t: AttendanceTally | undefined) {
  if (!t || !t.marked) return '–'
  return `${t.present + t.late}/${t.marked} buổi (${num(t.rate ?? 0)}%)`
}

export function AttendancePanel({ sessionId, canEdit }: { sessionId: string; canEdit: boolean }) {
  const q = useAttendance(sessionId)
  const save = useMarkAttendance(sessionId)
  const saved = useMemo(() => fromRows(q.data?.students ?? []), [q.data])
  const [draft, setDraft] = useState<Draft>({})
  useEffect(() => setDraft(saved), [saved])
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const rows = q.data.students
  const changed = rows.filter((r) => !same(draft[r.id], saved[r.id]))
  const unmarked = rows.filter((r) => !draft[r.id]?.status).length
  const set = (id: string, next: Partial<Draft[string]>) => setDraft((d) => ({ ...d, [id]: { ...(d[id] ?? { status: null, note: '' }), ...next } }))
  const allHere = () => setDraft((d) => Object.fromEntries(rows.map((r) => [r.id, d[r.id]?.status ? d[r.id] : { note: d[r.id]?.note ?? '', status: 'present' as const }])))
  const counts = ORDER.map((k) => [k, rows.filter((r) => draft[r.id]?.status === k).length] as const)
  if (rows.length === 0) return <Card><Empty icon={UserCheck}>Lớp chưa có danh sách học sinh. Cập nhật từ Classroom hoặc thêm học sinh cho lớp rồi điểm danh.</Empty></Card>
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-label="Tóm tắt điểm danh" className="flex flex-wrap items-center gap-1.5 text-caption text-ink-2">
          {counts.map(([k, n]) => <Badge key={k} tone={n ? ATTENDANCE[k][1] : undefined}>{ATTENDANCE[k][0]} {n}</Badge>)}
          <Badge>Chưa điểm danh {unmarked}</Badge>
        </p>
        {canEdit && <div className="flex gap-2">
          <Button disabled={unmarked === 0} onClick={allHere}><CheckCheck aria-hidden />Có mặt tất cả</Button>
          <Button variant="primary" disabled={changed.length === 0} busy={save.isPending}
            onClick={() => save.mutate(changed.map((r) => ({ student_id: r.id, status: draft[r.id]?.status ?? null, note: draft[r.id]?.note.trim() || null })))}>
            Lưu điểm danh{changed.length > 0 && ` (${changed.length})`}</Button></div>}
      </div>
      {save.isError && <Notice tone="bad">{explain(save.error)}</Notice>}
      {save.isSuccess && changed.length === 0 && <Notice tone="ok">Đã lưu điểm danh.</Notice>}
      <Card className="overflow-hidden">
        <ul aria-label="Danh sách điểm danh">{rows.map((r) => {
          const d = draft[r.id] ?? { status: null, note: '' }
          return (
            <li key={r.id} className={clsx('flex flex-wrap items-center gap-x-4 gap-y-2 border-b-[0.5px] border-line px-4 py-2.5 last:border-b-0 sm:px-5', !same(d, saved[r.id]) && 'bg-accent-soft/40')}>
              <span className={clsx('min-w-40 flex-1 truncate text-body font-medium', !r.active && 'text-ink-3')}>{r.name}{!r.active && <span className="ml-1.5 text-caption font-normal">(đã rời lớp)</span>}</span>
              {canEdit ? <>
                <Segmented radio label={`Điểm danh ${r.name}`} value={d.status ?? ('' as AttendanceStatus)} onChange={(s) => set(r.id, { status: s })}
                  options={ORDER.map((k) => ({ id: k, label: ATTENDANCE[k][0] }))} />
                <input aria-label={`Ghi chú cho ${r.name}`} value={d.note} maxLength={200} onChange={(e) => set(r.id, { note: e.target.value })}
                  placeholder="Ghi chú (lý do vắng…)" className={clsx(fieldCls, 'w-full sm:w-56')} />
                <Button size="sm" variant="ghost" aria-label={`Bỏ điểm danh ${r.name}`} disabled={!d.status} onClick={() => set(r.id, { status: null })}><X aria-hidden /></Button>
              </> : <>
                {d.status ? <Badge tone={ATTENDANCE[d.status][1]}>{ATTENDANCE[d.status][0]}</Badge> : <span className="text-footnote text-ink-3">Chưa điểm danh</span>}
                {d.note && <span className="text-footnote text-ink-2">{d.note}</span>}
              </>}
            </li>)
        })}</ul>
      </Card>
      <p className="text-caption text-ink-3">Điểm danh chỉ lưu trong Cortex, không gửi lên Google Classroom. Ghi chú chỉ người phụ trách lớp xem được.</p>
    </div>)
}
