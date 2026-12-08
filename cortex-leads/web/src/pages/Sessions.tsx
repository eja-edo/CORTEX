import clsx from 'clsx'
import { CalendarDays, ChevronLeft, ChevronRight, Film, NotebookPen, Plus, RefreshCw, Trash2, UserCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { explain } from '../api/client'
import { Perm } from '../api/enums'
import { useAddDay, useClassDay, useClassDays, useClasses, useDeleteDay, useEditDay, useEditNote, usePlaceAssignment, usePlaceLesson, useRemoveNote, useSession, useSyncStudents, useWriteNote } from '../api/hooks'
import type { ClassDayDetail, ClassItem, DayNote, DayStudent, NoteKind } from '../api/types'
import { can } from '../components/can'
import { dayFull } from '../components/format'
import { Pager, usePaged } from '../components/Pager'
import { Time } from '../components/Time'
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Notice, Page, Segmented, SidePanel, TABLE, TD, TH_ROW, TR, Tabs, backCls, fieldCls, textareaCls } from '../components/ui'
import { ConfirmDialog } from './Classes'
import { ATTENDANCE, AttendancePanel, rollText } from './Attendance'
import { AssignmentsTab, LessonsPanel } from './ClassPage'
import { KIND } from './LessonNotes'
import { MaterialsPanel } from './Materials'
import { DayPracticePanel } from './Practice'
import { Aliases, Cell, Counts } from './Students'

/* Buổi học (WP56). A teacher makes a lesson day; the day holds that lesson's videos and the work given for it, and shows per student how far
   they got on that work and what the teacher said to them. Inside a day, every tab shows the day's own things only. Nothing is sorted into a
   day by guessing: what came before waits under "Chưa xếp buổi" on the class's page until someone places it. */

const DAY_COLS = 'md:grid-cols-[minmax(0,1fr)_110px_80px_80px_100px_110px_24px]'
const today = () => new Date().toLocaleDateString('sv-SE')  // YYYY-MM-DD in the browser's zone: only the date a person picks

function DayForm({ title: t0 = '', heldOn: d0 = today(), busy, error, onSave, onCancel, saveLabel }: {
  title?: string; heldOn?: string; busy: boolean; error?: string | null; onSave: (title: string, heldOn: string | null) => void; onCancel: () => void; saveLabel: string
}) {
  const [title, setTitle] = useState(t0)
  const [heldOn, setHeldOn] = useState(d0)
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label="Tên buổi học"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ví dụ: Buổi 5 - Thì hiện tại đơn" className={fieldCls} /></Field>
        <Field label="Ngày học"><input type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} className={fieldCls} /></Field>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex gap-2"><Button variant="primary" busy={busy} disabled={title.trim().length < 2} onClick={() => onSave(title.trim(), heldOn || null)}>{saveLabel}</Button>
        <Button variant="ghost" onClick={onCancel}>Huỷ</Button></div>
    </Card>)
}

/** The class's lesson days, and what is not in one yet. `onOpen`: a recording not in any day, opened on the class's page. */
export function SessionsTab({ c, onOpen }: { c: ClassItem; onOpen?: (lessonId: string) => void }) {
  const q = useClassDays(c.id)
  const add = useAddDay(c.id)
  const [adding, setAdding] = useState(false)
  const nav = useNavigate()
  const edit = can(useSession().data, Perm.CLASSES_EDIT)
  const paged = usePaged(q.data?.items ?? [], 10)
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const { items, unsorted, in_classroom } = q.data
  const loose = unsorted.lessons.length + unsorted.assignments.length + unsorted.classroom_works.length
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-headline">Buổi học</h2>
          <p className="text-caption text-ink-2">Mỗi buổi gồm các video bài giảng, bài tập và kết quả của học sinh trong buổi đó.{in_classroom && ' Mỗi buổi là một chủ đề trên Google Classroom.'}</p></div>
        {edit && !adding && <Button variant="primary" onClick={() => setAdding(true)}><Plus aria-hidden />Thêm buổi học</Button>}
      </div>
      {adding && <DayForm saveLabel="Tạo buổi học" busy={add.isPending} error={add.isError ? explain(add.error) : null} onCancel={() => setAdding(false)}
        onSave={(title, held_on) => add.mutate({ title, held_on }, { onSuccess: (d) => nav(`/classes/${c.id}/sessions/${d.id}`) })} />}
      {items.length === 0 && !adding && <Card><Empty icon={CalendarDays}>Chưa có buổi học nào. Thêm buổi học rồi tải video và soạn bài tập ngay trong buổi.</Empty></Card>}
      {items.length > 0 && (
        <Card className="overflow-hidden">
          <div aria-hidden className={clsx('hidden items-center gap-4 border-b-[0.5px] border-line bg-fill/50 px-5 py-2 text-footnote text-ink-2 md:grid', DAY_COLS)}>
            <span>Buổi học</span><span>Ngày học</span><span>Video</span><span>Bài tập</span><span>Điểm danh</span><span>Classroom</span><span />
          </div>
          <ul aria-label="Danh sách buổi học">{paged.rows.map((d) => (
            <li key={d.id} className={clsx('relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b-[0.5px] border-line px-4 py-3 transition-colors last:border-b-0 hover:bg-fill/60 sm:px-5 md:gap-4', DAY_COLS)}>
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2"><Link to={`/classes/${c.id}/sessions/${d.id}`} className="block truncate text-body font-semibold after:absolute after:inset-0 after:content-['']">{d.title}</Link>{!!d.held && <Badge tone="warn">{d.held} chờ duyệt</Badge>}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-footnote text-ink-2 md:hidden">{d.held_on && <span className="tabular-nums">{dayFull(d.held_on)}</span>}<span>· {d.lessons} video · {d.works} bài tập{d.attendance?.marked ? ` · có mặt ${d.attendance.present + d.attendance.late}/${d.attendance.marked}` : ''}</span></span>
              </span>
              <span className="hidden text-footnote tabular-nums text-ink-2 md:block">{d.held_on ? dayFull(d.held_on) : '–'}</span>
              <span className="hidden md:block"><Badge><Film className="size-3" aria-hidden />{d.lessons}</Badge></span>
              <span className="hidden md:block"><Badge><NotebookPen className="size-3" aria-hidden />{d.works}</Badge></span>
              <span className="hidden md:block">{d.attendance?.marked ? <Badge tone={d.attendance.absent ? 'warn' : 'ok'}><UserCheck className="size-3" aria-hidden />{d.attendance.present + d.attendance.late}/{d.attendance.marked}</Badge>
                : <span className="text-footnote text-ink-3">Chưa</span>}</span>
              <span className="hidden md:block">{d.in_classroom ? <Badge tone="accent">Có chủ đề</Badge> : <span className="text-footnote text-ink-3">–</span>}</span>
              <ChevronRight className="size-4 justify-self-end text-ink-3" aria-hidden />
            </li>))}</ul>
        </Card>)}
      {items.length > 0 && <Pager {...paged.pager} unit="buổi" />}
      {loose > 0 && (
        <Card className="flex flex-col gap-2 p-4">
          <h3 className="text-subhead font-semibold">Chưa xếp buổi</h3>
          <p className="text-caption text-ink-2">Video và bài tập chưa thuộc buổi nào. Mở một buổi học rồi thêm chúng vào.</p>
          <ul className="flex flex-col gap-1 text-subhead">
            {unsorted.lessons.map((x) => <li key={x.id}><button onClick={() => onOpen?.(x.id)} disabled={!onOpen} className="press-soft flex w-full items-center gap-2 text-left">
              <Film className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="truncate">{x.name}</span></button></li>)}
            {unsorted.assignments.map((x) => <li key={x.id} className="flex items-center gap-2"><NotebookPen className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="truncate">{x.title}</span>{x.state === 'draft' && <Badge tone="warn">Bản nháp</Badge>}</li>)}
            {unsorted.classroom_works.map((x) => <li key={x.id} className="flex items-center gap-2"><NotebookPen className="size-4 shrink-0 text-ink-3" aria-hidden /><span className="truncate text-ink-2">{x.title}</span><Badge>Tạo trên Classroom</Badge></li>)}
          </ul>
          {unsorted.classroom_works.length > 0 && <p className="text-caption text-ink-3">Bài tạo trên Classroom vào buổi khi được xếp vào chủ đề của buổi đó trên Classroom.</p>}
        </Card>)}
    </div>)
}

function Adder({ label, options, onPick, busy }: { label: string; options: { id: string; label: string }[]; onPick: (id: string) => void; busy: boolean }) {
  if (!options.length) return null
  return (
    <select aria-label={label} value="" disabled={busy} onChange={(e) => e.target.value && onPick(e.target.value)} className={clsx(fieldCls, 'w-auto max-w-full')}>
      <option value="">{label}…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>)
}

const NOTE_KINDS: { id: NoteKind; label: string }[] = (Object.keys(KIND) as NoteKind[]).map((k) => ({ id: k, label: KIND[k][0] }))

/** Writing one note: its kind and its words. Used to change an approved note and to write a new one. */
function NoteForm({ start, busy, error, saveLabel, onSave, onCancel }:
  { start?: { kind: NoteKind; note: string }; busy: boolean; error: string | null; saveLabel: string; onSave: (kind: NoteKind, note: string) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<NoteKind>(start?.kind ?? 'praise')
  const [text, setText] = useState(start?.note ?? '')
  const ok = text.trim().length >= 3 && text.trim().length <= 400
  return (
    <form className="flex flex-col gap-2 rounded-field bg-fill px-3 py-3" onSubmit={(e) => { e.preventDefault(); if (ok) onSave(kind, text.trim()) }}>
      <Segmented full label="Loại nhận xét" options={NOTE_KINDS} value={kind} onChange={setKind} disabled={busy} />
      <textarea autoFocus aria-label="Nội dung nhận xét" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className={`${textareaCls} min-h-20 bg-surface`} placeholder="Ví dụ: Em phát âm tốt hơn, cần luyện thêm âm cuối." />
      {error && <p role="alert" className="text-caption text-bad">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={onCancel}>Huỷ</Button>
        <Button type="submit" size="sm" variant="primary" busy={busy} disabled={!ok}>{saveLabel}</Button></div>
    </form>)
}

/** The teacher's notes to one student for the day (DESIGN 2026-12-07): the approved notes from the day's videos and the teacher's own,
 *  each changed or taken back here, and a new one written for the day. */
function DayNotes({ dayId, student, titles, canWrite }: { dayId: string; student: DayStudent; titles: Record<string, string>; canWrite: boolean }) {
  const edit = useEditNote()
  const remove = useRemoveNote()
  const write = useWriteNote(dayId)
  const [editing, setEditing] = useState<string | null>(null)  // a note's id, or 'new'
  const [removing, setRemoving] = useState<DayNote | null>(null)
  const open = (id: string | null) => { edit.reset(); write.reset(); setEditing(id) }
  return (
    <section aria-label="Nhận xét trong buổi" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2"><h3 className="text-subhead font-semibold">Giáo viên nhận xét</h3>
        {canWrite && editing !== 'new' && <Button size="sm" variant="ghost" onClick={() => open('new')}><Plus aria-hidden />Thêm nhận xét</Button>}</div>
      {student.notes.length === 0 && editing !== 'new' && <p className="text-caption text-ink-2">Chưa có nhận xét nào trong buổi này.</p>}
      {student.notes.length > 0 && (
        <ul className="flex flex-col gap-2">{student.notes.map((n) => editing === n.id
          ? <li key={n.id}><NoteForm start={n} saveLabel="Lưu" busy={edit.isPending} error={edit.isError ? explain(edit.error) : null} onCancel={() => open(null)}
              onSave={(kind, note) => edit.mutate({ id: n.id, kind, note }, { onSuccess: () => setEditing(null) })} /></li>
          : (
            <li key={n.id} className="flex flex-col gap-1 rounded-field bg-fill px-3 py-2">
              <span className="flex items-center gap-1.5 text-caption text-ink-2"><Badge tone={KIND[n.kind][1]}>{KIND[n.kind][0]}</Badge>
                <span className="min-w-0 flex-1 truncate">{n.lesson_id ? titles[n.lesson_id] : 'Giáo viên viết'}</span>
                {canWrite && <span className="flex shrink-0 gap-1">
                  <button type="button" className="press-soft font-semibold text-accent" aria-label={`Sửa nhận xét: ${n.note}`} onClick={() => open(n.id)}>Sửa</button>
                  <span aria-hidden>·</span>
                  <button type="button" className="press-soft font-semibold text-bad" aria-label={`Bỏ nhận xét: ${n.note}`} onClick={() => { remove.reset(); setRemoving(n) }}>Bỏ</button></span>}</span>
              <p className="text-subhead whitespace-pre-line">{n.note}</p></li>))}</ul>)}
      {editing === 'new' && <NoteForm saveLabel="Thêm" busy={write.isPending} error={write.isError ? explain(write.error) : null} onCancel={() => open(null)}
        onSave={(kind, note) => write.mutate({ student_id: student.id, kind, note }, { onSuccess: () => setEditing(null) })} />}
      {removing && <ConfirmDialog title="Bỏ nhận xét này?" busy={remove.isPending} error={remove.isError ? explain(remove.error) : null} onClose={() => setRemoving(null)}
        question={removing.own ? 'Nhận xét sẽ bị xoá khỏi hồ sơ của em.' : 'Nhận xét sẽ rời hồ sơ của em. AI đọc lại video cũng không đề xuất lại câu này.'}
        onConfirm={() => remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })} />}
    </section>)
}

/** The day's students: how far each got on the day's work, and what the teacher said to them in the day's videos. */
function DayStudents({ d, c }: { d: ClassDayDetail; c: ClassItem }) {
  const sync = useSyncStudents(c.id)
  const [params] = useSearchParams()
  const [picked, setPicked] = useState<string | null>(params.get('student'))  // from a student's record: their panel opens at once
  const canSync = c.can_grade && can(useSession().data, Perm.GRADING_USE)
  const st = d.students.find((x) => x.id === picked)
  const paged = usePaged(d.students, 20)
  const titles = Object.fromEntries(d.lessons.map((l) => [l.id, l.name]))
  const canWrite = can(useSession().data, Perm.LESSONS_RELEASE)  // the same call as approving the AI's notes
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-caption text-ink-2">Bài tập của buổi và nhận xét của giáo viên: nhận xét đã duyệt từ video của buổi và nhận xét giáo viên tự viết. Điểm AI mới đề xuất chưa được tính.</p>
        {canSync && <Button busy={sync.isPending} onClick={() => sync.mutate()}><RefreshCw aria-hidden />Cập nhật từ Classroom</Button>}
      </div>
      {sync.isError && <Notice tone="bad">{explain(sync.error)}</Notice>}
      {d.students.length === 0 ? <Card><Empty>{canSync ? 'Chưa có danh sách học sinh. Bấm Cập nhật từ Classroom để lấy danh sách lớp và tình trạng nộp bài.' : 'Lớp chưa nối khoá học Classroom nên chưa có danh sách học sinh.'}</Empty></Card> : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 overflow-x-auto rounded-card">
            <table className={clsx(TABLE, 'min-w-max')}>
              <thead><tr className={TH_ROW}><th className="sticky left-0 z-10 bg-surface">Học sinh</th><th>Buổi này</th><th>Chuyên cần</th><th>Đã nộp</th>
                {d.works.map((w) => <th key={w.id} title={w.title} className="max-w-40 truncate">{w.title}</th>)}<th>Giáo viên nhận xét</th></tr></thead>
              <tbody>{paged.rows.map((s) => (
                <tr key={s.id} tabIndex={0} aria-selected={picked === s.id} onClick={() => setPicked(s.id)} onKeyDown={(k) => k.key === 'Enter' && setPicked(s.id)}
                  className={clsx('press-soft cursor-pointer', TR, picked === s.id && 'bg-accent-soft')}>
                  <td className={clsx(TD, 'sticky left-0 z-10 bg-surface font-medium whitespace-nowrap', !s.active && 'text-ink-3')}>{s.name}</td>
                  <td className={TD}>{s.present ? <Badge tone={ATTENDANCE[s.present][1]}>{ATTENDANCE[s.present][0]}</Badge> : <span className="text-ink-3">–</span>}</td>
                  <td className={clsx(TD, 'tabular-nums whitespace-nowrap')}>{rollText(s.attendance)}</td>
                  <td className={clsx(TD, 'tabular-nums', s.summary.missing > 0 && 'font-semibold text-bad')}>{s.summary.given ? `${s.summary.done}/${s.summary.given}` : '–'}</td>
                  {d.works.map((w) => <td key={w.id} className={TD}><Cell mark={s.marks[w.id]} work={w} /></td>)}
                  <td className={clsx(TD, 'min-w-64')}>{s.notes.length === 0 ? <span className="text-ink-3">–</span> : (
                    <ul className="flex flex-col gap-1">{s.notes.map((n) => <li key={n.id} className="flex items-start gap-1.5 text-footnote"><Badge tone={KIND[n.kind][1]}>{KIND[n.kind][0]}</Badge><span className="whitespace-normal">{n.note}</span></li>)}</ul>)}</td>
                </tr>))}</tbody>
            </table>
            <Pager {...paged.pager} unit="học sinh" className="pt-3" />
          </div>
          <SidePanel label="Kết quả trong buổi" open={!!st} onClose={() => setPicked(null)} className="xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:self-start xl:overflow-y-auto xl:rounded-card xl:ring-1 xl:ring-line"><div className="p-5 max-xl:pt-0">
            {st ? (
              <div key={st.id} className="flex flex-col gap-4">
                <div><h2 className="text-headline">{st.name}</h2><p className="mt-1 text-caption text-ink-2">Trong buổi {d.session.title}</p>
                  <Link to={`/students/${st.id}/classes/${c.id}`} className="mt-1 inline-block text-footnote font-semibold text-accent hover:underline">Xem hồ sơ đầy đủ</Link></div>
                <Counts s={st.summary} />
                <section aria-label="Chuyên cần" className="flex flex-col gap-1"><h3 className="text-subhead font-semibold">Chuyên cần</h3>
                  <p className="text-subhead">Buổi này: {st.present ? <Badge tone={ATTENDANCE[st.present][1]}>{ATTENDANCE[st.present][0]}</Badge> : <span className="text-ink-2">chưa điểm danh</span>}</p>
                  <p className="text-caption text-ink-2">{st.attendance?.marked ? `Có mặt ${rollText(st.attendance)} đã điểm danh của lớp; đi muộn ${st.attendance.late}, vắng ${st.attendance.absent}, có phép ${st.attendance.excused}.` : 'Chưa có buổi nào điểm danh em.'}</p>
                </section>
                <section aria-label="Bài tập trong buổi" className="flex flex-col gap-2"><h3 className="text-subhead font-semibold">Bài tập</h3>
                  {d.works.length === 0 ? <p className="text-caption text-ink-2">Buổi này chưa có bài tập trên Classroom.</p> : (
                    <ul className="flex flex-col divide-y divide-line">{d.works.map((w) => (
                      <li key={w.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 truncate text-subhead">{w.title}</span><Cell mark={st.marks[w.id]} work={w} /></li>))}</ul>)}
                </section>
                <DayNotes key={`notes-${st.id}`} dayId={d.session.id} student={st} titles={titles} canWrite={canWrite} />
                <Aliases classId={c.id} studentId={st.id} saved={st.aliases} />
              </div>) : <Empty>Chọn một học sinh để xem kết quả của em trong buổi.</Empty>}
          </div></SidePanel>
        </div>)}
    </div>)
}

type DayTab = 'lessons' | 'materials' | 'assignments' | 'practice' | 'attendance' | 'students'
const DAY_TABS: DayTab[] = ['lessons', 'materials', 'assignments', 'practice', 'attendance', 'students']

/** One lesson day: its videos, its work and its students, each tab showing only what is the day's. */
export function DayPage() {
  const { classId = '', sessionId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const me = useSession().data
  const q = useClassDay(sessionId)
  const days = useClassDays(classId)
  const classes = useClasses()
  const placeLesson = usePlaceLesson()
  const placeWork = usePlaceAssignment()
  const editDay = useEditDay()
  const del = useDeleteDay()
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState(false)
  const tab: DayTab = DAY_TABS.find((t) => t === params.get('tab')) ?? 'lessons'
  const picked = params.get('file')
  const doc = params.get('doc')
  if (q.isPending || classes.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (q.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => q.refetch()} /></div>
  const c = classes.data?.items.find((x) => x.id === classId)
  const d = q.data
  const back = <Link to={`/classes/${classId}`} aria-label="Về lớp học" className={backCls}><ChevronLeft aria-hidden /></Link>
  if (!c) return <Page back={back} title={d.session.title}><Notice tone="warn">Không mở được lớp của buổi này.</Notice></Page>
  const canEdit = can(me, Perm.CLASSES_EDIT)
  const loose = days.data?.unsorted
  const lessonIds = new Set(d.lessons.map((l) => l.id))
  const workIds = new Set([...d.works.flatMap((w) => (w.assignment_id ? [w.assignment_id] : [])), ...d.drafts.map((a) => a.id)])
  const classroomOnly = d.works.filter((w) => !w.assignment_id)
  const go = (next: Record<string, string>) => setParams(next, { replace: true })
  return (
    <Page grouped back={back} title={d.session.title}
      subtitle={<span className="flex flex-wrap items-center gap-1.5">{d.class.name}{d.session.held_on && <> · <span className="tabular-nums">{dayFull(d.session.held_on)}</span></>}{d.session.in_classroom && <Badge tone="accent">Chủ đề trên Classroom</Badge>}</span>}
      actions={canEdit && <>
        <Button onClick={() => setEditing(true)}>Sửa</Button>
        <Button variant="danger" onClick={() => setAsking(true)}><Trash2 aria-hidden />Xoá buổi</Button></>}>
      {editing && <DayForm title={d.session.title} heldOn={d.session.held_on ?? ''} saveLabel="Lưu" busy={editDay.isPending} error={editDay.isError ? explain(editDay.error) : null}
        onCancel={() => setEditing(false)} onSave={(title, held_on) => editDay.mutate({ id: d.session.id, title, held_on }, { onSuccess: () => setEditing(false) })} />}
      {asking && <ConfirmDialog title={`Xoá buổi ${d.session.title}?`} question="Video và bài tập của buổi vẫn được giữ, chuyển về mục Chưa xếp buổi. Tài liệu của buổi gỡ khỏi Cortex, tệp vẫn còn trong Drive. Chủ đề trên Classroom không bị xoá."
        busy={del.isPending} error={del.isError ? explain(del.error) : null} onClose={() => setAsking(false)} onConfirm={() => del.mutate(d.session.id, { onSuccess: () => nav(`/classes/${classId}`, { replace: true }) })} />}
      <div className="w-full sm:max-w-3xl"><Tabs full value={tab} onChange={(t) => go(t === 'lessons' ? {} : { tab: t })} tabs={[
        { id: 'lessons', label: 'Bài giảng', count: d.lessons.length },
        { id: 'materials', label: 'Tài liệu', count: d.materials.length },
        { id: 'assignments', label: 'Bài tập', count: workIds.size + classroomOnly.length },
        { id: 'practice', label: 'Luyện tập' },
        { id: 'attendance', label: 'Điểm danh', count: d.session.attendance?.marked || undefined },
        { id: 'students', label: 'Học sinh', count: d.students.length || undefined }]} /></div>

      {tab === 'lessons' && <>
        {c.can_upload && can(me, Perm.LESSONS_UPLOAD) && (loose?.lessons.length ?? 0) > 0 && (
          <div className="flex justify-end"><Adder label="Thêm video có sẵn" busy={placeLesson.isPending} options={(loose?.lessons ?? []).map((x) => ({ id: x.id, label: x.name }))} onPick={(id) => placeLesson.mutate({ id, session_id: d.session.id })} /></div>)}
        <LessonsPanel c={c} only={lessonIds} sessionId={d.session.id} picked={picked} pick={(id) => go(id ? { file: id } : {})} />
      </>}

      {tab === 'materials' && <MaterialsPanel d={d} c={c} picked={doc} pick={(id) => go(id ? { tab: 'materials', doc: id } : { tab: 'materials' })} />}

      {tab === 'assignments' && <>
        {c.can_grade && can(me, Perm.GRADING_USE) && (loose?.assignments.length ?? 0) > 0 && (
          <div className="flex justify-end"><Adder label="Thêm bài có sẵn" busy={placeWork.isPending} options={(loose?.assignments ?? []).map((x) => ({ id: x.id, label: x.title }))} onPick={(id) => placeWork.mutate({ id, session_id: d.session.id })} /></div>)}
        <AssignmentsTab c={c} only={workIds} day={{ id: d.session.id, title: d.session.title }} />
        {classroomOnly.length > 0 && (
          <section aria-label="Bài tạo trên Classroom trong buổi" className="flex flex-col gap-2">
            <h3 className="text-subhead font-semibold">Bài giáo viên tạo trên Classroom trong chủ đề của buổi</h3>
            <ul className="flex flex-col gap-2">{classroomOnly.map((w) => (
              <li key={w.id} className="card flex items-center gap-3 p-3.5"><NotebookPen className="size-5 shrink-0 text-ink-3" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-subhead">{w.title}</span>
                {w.due && <span className="shrink-0 text-caption text-ink-2">Hạn <Time iso={w.due} as="when" /></span>}
                <span className="shrink-0 text-caption text-ink-2 tabular-nums">{w.done}/{w.given} đã nộp</span></li>))}</ul>
          </section>)}
      </>}

      {tab === 'practice' && <DayPracticePanel dayId={d.session.id} />}

      {tab === 'attendance' && <AttendancePanel sessionId={d.session.id} canEdit={canEdit} />}

      {tab === 'students' && <DayStudents d={d} c={c} />}
    </Page>)
}
