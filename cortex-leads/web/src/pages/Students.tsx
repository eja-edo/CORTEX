import clsx from 'clsx'
import { useState } from 'react'
import { explain } from '../api/client'
import { useSetAliases } from '../api/hooks'
import type { BoardWork, StudentSummary, WorkMark } from '../api/types'
import { num } from '../components/format'
import { Badge, Button, fieldCls, type Tone } from '../components/ui'

/* Pieces of the students' results, used inside a lesson day (WP48, WP56). Every number is counted by the server from Classroom and from grades a
   teacher approved; nothing here is computed beyond formatting, so the page and the API cannot disagree. */
const STATE: Record<WorkMark['state'], [string, Tone]> = { graded: ['Đã chấm', 'ok'], turned_in: ['Đã nộp', 'accent'], missing: ['Thiếu', 'bad'], open: ['Chưa tới hạn', 'neutral'] }
const pct = (n: number | null) => (n == null ? '–' : `${num(n)}%`)

export function Cell({ mark, work }: { mark: WorkMark | null | undefined; work: BoardWork }) {
  if (!mark) return <span className="text-ink-3" title="Không được giao bài này">·</span>
  const [label, tone] = STATE[mark.state]
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {mark.score != null ? <b className="font-semibold tabular-nums">{num(mark.score)}{work.max_points != null && <span className="font-normal text-ink-2">/{num(work.max_points)}</span>}</b>
        : <Badge tone={tone}>{label}</Badge>}
      {mark.late && <Badge tone="warn">muộn</Badge>}
    </span>)
}

export function Counts({ s }: { s: StudentSummary }) {
  const items: [string, string, Tone?][] = [['Đã nộp', `${s.done}/${s.given}`], ['Thiếu', String(s.missing), s.missing ? 'bad' : undefined],
    ['Nộp muộn', String(s.late), s.late ? 'warn' : undefined], ['Điểm trung bình', pct(s.average)]]
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([k, v, tone]) => (
        <div key={k} className="rounded-field bg-fill px-3 py-2"><dt className="text-caption text-ink-2">{k}</dt>
          <dd className={clsx('text-headline tabular-nums', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}>{v}</dd></div>))}
    </dl>)
}

/** What the teacher calls the student in class: masked like the name, and how a remark in a lesson finds them. */
export function Aliases({ classId, studentId, saved }: { classId: string; studentId: string; saved: string[] }) {
  const set = useSetAliases(classId, studentId)
  const [text, setText] = useState(saved.join(', '))
  const parsed = text.split(',').map((x) => x.trim()).filter(Boolean)
  const changed = parsed.join('|') !== saved.join('|')
  return (
    <section aria-label="Tên gọi khác" className="flex flex-col gap-1.5">
      <h3 className="text-subhead font-semibold">Tên gọi khác</h3>
      <p className="text-caption text-ink-2">Tên ở nhà hay tên ngắn giáo viên hay gọi trong lớp, cách nhau bằng dấu phẩy. Giúp AI nhận ra em trong bản ghi và che tên trước khi đọc.</p>
      <div className="flex gap-2"><input value={text} onChange={(e) => setText(e.target.value)} aria-label="Tên gọi khác" placeholder="Ví dụ: Bin, Bống" className={fieldCls} />
        <Button disabled={!changed} busy={set.isPending} onClick={() => set.mutate(parsed, { onSuccess: (r) => setText(r.aliases.join(', ')) })}>Lưu</Button></div>
      {set.isError && <span className="text-caption text-bad">{explain(set.error)}</span>}
    </section>)
}
