import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { explain } from '../api/client'
import { useDecideNote, useLessonNotes, useRedoNotes } from '../api/hooks'
import type { LessonNoteItem, LessonNotes, NoteKind } from '../api/types'
import { Badge, Button, Label, Notice, textareaCls, fieldCls, type Tone } from '../components/ui'

/* Nhận xét riêng từng học sinh (WP55). What the AI read out of the lesson about one student; each is a draft until a teacher approves it,
   and only an approved one goes into the student's record. Nothing here is sent to the team channel or to Classroom. */
export const KIND: Record<NoteKind, [string, Tone]> = { praise: ['Khen', 'ok'], needs_work: ['Cần cố gắng', 'warn'], reminder: ['Nhắc nhở', 'accent'] }

function NoteCard({ n, lessonId, students, canDecide }: { n: LessonNoteItem; lessonId: string; students: LessonNotes['students']; canDecide: boolean }) {
  const decide = useDecideNote(lessonId)
  const [text, setText] = useState(n.note)
  const [who, setWho] = useState(n.student?.id ?? '')
  const draft = n.status === 'draft'
  const choices = n.candidates.length ? n.candidates : students
  const [label, tone] = KIND[n.kind]
  return (
    <li className="flex flex-col gap-2 rounded-menu bg-surface-2 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        {draft && canDecide && !n.student ? (
          <label className="flex items-center gap-2 text-subhead"><span className="text-ink-2">{n.candidates.length ? 'Tên này của hai bạn, chọn:' : 'Học sinh:'}</span>
            <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Nhận xét này nói về học sinh nào" className={`${fieldCls} w-auto`}>
              <option value="">Chọn học sinh</option>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>)
          : <b className="text-subhead font-semibold">{n.student?.name ?? n.candidates.map((c) => c.name).join(' hoặc ')}</b>}
        <Badge tone={tone}>{label}</Badge>
        {n.status === 'approved' && <Badge tone="ok">Đã duyệt</Badge>}
        {n.status === 'rejected' && <Badge>Đã bỏ</Badge>}
      </div>
      {draft && canDecide ? <textarea aria-label="Nội dung nhận xét" value={text} onChange={(e) => setText(e.target.value)} className={`${textareaCls} min-h-16`} />
        : <p className="text-subhead">{n.note}</p>}
      <p className="text-caption text-ink-2">Giáo viên nói: <q className="italic">{n.quote}</q></p>
      {draft && canDecide && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" busy={decide.isPending && decide.variables?.action === 'approve'} disabled={!who || text.trim().length < 3}
            onClick={() => decide.mutate({ id: n.id, action: 'approve', student_id: who, ...(text.trim() !== n.note ? { note: text.trim() } : {}) })}>Duyệt</Button>
          <Button size="sm" busy={decide.isPending && decide.variables?.action === 'reject'} onClick={() => decide.mutate({ id: n.id, action: 'reject' })}>Bỏ</Button>
          {decide.isError && <span className="text-caption text-bad">{explain(decide.error)}</span>}
        </div>)}
    </li>)
}

export function LessonStudentNotes({ lessonId, canDecide }: { lessonId: string; canDecide: boolean }) {
  const q = useLessonNotes(lessonId)
  const redo = useRedoNotes(lessonId)
  if (!q.data || q.data.state === 'off') return null  // no skill for it: the lesson page stays as it was
  const d = q.data
  const again = canDecide && (d.state === 'done' || d.state === 'failed') &&
    <Button size="sm" variant="ghost" busy={redo.isPending} onClick={() => redo.mutate()}><RotateCcw aria-hidden />Đọc lại</Button>
  return (
    <section aria-label="Nhận xét riêng từng học sinh" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2"><Label>Nhận xét riêng từng học sinh</Label>{again}</div>
      {d.state === 'no_students' && <p className="text-caption text-ink-2">Lớp chưa có danh sách học sinh. Vào tab Học sinh, bấm Cập nhật từ Classroom để AI gán được nhận xét cho từng em.</p>}
      {d.state === 'waiting' && <p className="text-caption text-ink-2">Đang đọc lại bản ghi để tìm nhận xét riêng từng học sinh…</p>}
      {d.state === 'failed' && <Notice tone="bad">Chưa đọc được nhận xét: {d.error}</Notice>}
      {d.state === 'done' && d.items.length === 0 && <p className="text-caption text-ink-2">Buổi này giáo viên không nhận xét riêng học sinh nào.</p>}
      {d.items.length > 0 && <>
        <p className="text-caption text-ink-2">AI chép từ lời giáo viên trong bản ghi. Chỉ nhận xét đã duyệt mới vào hồ sơ của em; không gửi đi đâu.</p>
        <ul className="flex flex-col gap-2">{d.items.map((n) => <NoteCard key={`${n.id}-${n.status}`} n={n} lessonId={lessonId} students={d.students} canDecide={canDecide} />)}</ul>
      </>}
    </section>)
}
