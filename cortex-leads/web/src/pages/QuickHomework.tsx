import { CheckCircle2, Plus, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { explain } from '../api/client'
import { useAiAssignment, useAssignments, useClasses, useCreateAndPost, useCreateAssignment } from '../api/hooks'
import { Badge, Button, DialogActions, Field, Modal, Notice, fieldCls, textareaCls } from '../components/ui'
import { criteriaOf, toIso } from './PostingFields'

/* Bài tập về nhà the AI found in a recording, made into a piece of work in two clicks: the task is the title and the brief, it is filed under the
   lesson's day, and it is a draft in Cortex like any other (a person approves it before it reaches Classroom). */

type Task = { task: string; due: string | null }
const same = (a: string, b: string) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi')

/** The «Tạo bài tập» button beside one task, or what became of it. */
export function QuickHomework({ classId, sessionId, lessonName, h }: { classId: string; sessionId: string | null; lessonName: string; h: Task }) {
  const classes = useClasses()
  const drafts = useAssignments(classId)
  const [open, setOpen] = useState(false)
  const [made, setMade] = useState(false)
  const cls = classes.data?.items.find((c) => c.id === classId)
  if (!cls) return null
  const done = made || drafts.data?.items.some((d) => same(d.title, h.task))
  if (!cls.can_grade && !done) return <Button size="sm" variant="ghost" disabled title="Lớp chưa nối khoá học Google Classroom để giao bài">Tạo bài tập</Button>
  return (
    <>
      {done ? <Badge tone="ok"><CheckCircle2 className="size-3" aria-hidden />Đã tạo bài tập</Badge>
        : <Button size="sm" onClick={() => setOpen(true)} aria-label={`Tạo bài tập: ${h.task}`}><Plus aria-hidden />Tạo bài tập</Button>}
      {open && <QuickDialog classId={classId} sessionId={sessionId} lessonName={lessonName} h={h} onClose={() => setOpen(false)} onMade={() => { setMade(true); setOpen(false) }} />}
    </>)
}

function QuickDialog({ classId, sessionId, lessonName, h, onClose, onMade }: { classId: string; sessionId: string | null; lessonName: string; h: Task; onClose: () => void; onMade: () => void }) {
  const create = useCreateAssignment()
  const post = useCreateAndPost()
  const ai = useAiAssignment()
  const [title, setTitle] = useState(h.task.slice(0, 200))
  const [description, setDescription] = useState(`${h.task}\n\nBài tập về nhà sau buổi học «${lessonName}».${h.due ? ` Hạn: ${h.due}.` : ''}`)
  const [points, setPoints] = useState('10')
  const [due, setDue] = useState('')
  const n = parseInt(points)
  const ok = title.trim() && description.trim().length >= 10 && n >= 1 && n <= 100
  const where = sessionId ? { session_id: sessionId } : {}
  const body = () => ({ class_id: classId, title: title.trim(), description: description.trim(), max_points: n, criteria: criteriaOf([{ label: 'Hoàn thành bài', points: String(n), descriptor: '' }]),
    answer_key: null, check_prompt: null, language: null, materials: [], publish: true, due: toIso(due), scheduled: null, ...where })
  const save = () => create.mutate(body(), { onSuccess: onMade })
  const err = create.error ?? post.error ?? ai.error
  return (
    <Modal title="Tạo bài tập về nhà" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-footnote text-ink-2">Từ bài tập AI trích trong buổi học. «Đăng» đưa bài lên Google Classroom ngay cho cả lớp; «Lưu bản nháp» giữ ở thẻ Bài tập của buổi để duyệt sau.</p>
        <Field label="Tiêu đề"><input aria-label="Tiêu đề" className={fieldCls} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Đề bài cho học sinh"><textarea aria-label="Đề bài" className={textareaCls} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Hạn nộp (tuỳ chọn)" hint={h.due ? `Trong buổi học: hạn ${h.due}` : undefined}><input type="datetime-local" aria-label="Hạn nộp" className={fieldCls} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <Field label="Điểm" hint="Một tiêu chí «Hoàn thành bài». Cần thang điểm chi tiết thì sửa bản nháp sau."><input type="number" min={1} max={100} aria-label="Điểm" className={fieldCls} value={points} onChange={(e) => setPoints(e.target.value)} /></Field>
        </div>
        {err && <Notice tone="bad">{explain(err)}{(err as { saved?: boolean }).saved && ' Bản nháp đã được lưu ở thẻ Bài tập, mở nó để đăng lại.'}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Huỷ</Button>
          <Button busy={ai.isPending} disabled={title.trim().length < 3} title="AI viết đề đầy đủ và thang điểm từ bài tập này"
            onClick={() => ai.mutate({ class_id: classId, topic: `${title.trim()} (bài tập về nhà sau buổi ${lessonName})`, level: '', minutes: 20, ...where }, { onSuccess: onMade })}><Sparkles aria-hidden />Nhờ AI soạn đề</Button>
          <Button busy={create.isPending} disabled={!ok || post.isPending} onClick={save}>Lưu bản nháp</Button>
          <Button variant="primary" busy={post.isPending} disabled={!ok || create.isPending} onClick={() => post.mutate(body(), { onSuccess: onMade })}>Đăng</Button>
        </DialogActions>
      </div>
    </Modal>)
}
