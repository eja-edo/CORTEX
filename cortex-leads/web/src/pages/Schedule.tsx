import clsx from 'clsx'
import { CalendarClock, CalendarDays, CalendarOff, ChevronLeft, ChevronRight, Clock, MapPin, MessageSquare, Plus, RotateCcw } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { explain } from '../api/client'
import { useAddMakeup, useChangeLesson, useOpenLesson, useSession, useSetPlace, useTimetable, useUndoChange } from '../api/hooks'
import type { LessonStatus, TimetableLesson } from '../api/types'
import { Perm } from '../api/enums'
import { can } from '../components/can'
import { Place } from '../components/Place'
import { WeekCalendar, hueOf } from '../components/WeekCalendar'
import { WEEKDAYS, addDays, businessDay, dayFull, dayMonth, lessonTime, minuteOfDay, timeOfDay, weekdayOf } from '../components/format'
import { Badge, Button, Card, DialogActions, Empty, ErrorBox, Field, Loading, Modal, Notice, Page, type Tone, buttonCls, fieldCls } from '../components/ui'

/* Lịch học (Q3). The server works out the lessons from each class's weekly slots; this page shows them and asks for changes. */

export const LESSON_STATUS: Record<LessonStatus, [string, Tone] | null> = { regular: null, moved: ['Đổi lịch', 'warn'], cancelled: ['Nghỉ', 'bad'], makeup: ['Học bù', 'accent'] }

interface When { date: string; start: string; minutes: string; place: string; note: string }

/** Date, start, length, place and (for one lesson) the word to the students. Checks only that a date and a time were given. */
function LessonForm({ initial, saveLabel, busy, error, onSave, onCancel }: { initial: When; saveLabel: string; busy: boolean; error: string | null; onSave: (v: When & { startMin: number }) => void; onCancel: () => void }) {
  const [v, set] = useState(initial)
  const startMin = minuteOfDay(v.start)
  const ok = v.date !== '' && startMin !== null && +v.minutes >= 15 && +v.minutes <= 480
  const field = (key: keyof When) => ({ value: v[key], onChange: (e: { target: { value: string } }) => set({ ...v, [key]: e.target.value }), className: fieldCls })
  const submit = (e: FormEvent) => { e.preventDefault(); if (ok) onSave({ ...v, startMin }) }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
        <Field label="Ngày"><input type="date" required {...field('date')} /></Field>
        <Field label="Giờ bắt đầu"><input type="time" required {...field('start')} /></Field>
        <Field label="Số phút"><input type="number" min={15} max={480} step={5} required {...field('minutes')} /></Field>
      </div>
      <Field label="Phòng hoặc link học"><input maxLength={300} {...field('place')} /></Field>
      <Field label="Lời nhắn cho học sinh"><input maxLength={200} {...field('note')} /></Field>
      {error && <Notice tone="bad">{error}</Notice>}
      <DialogActions><Button type="button" onClick={onCancel}>Thôi</Button><Button type="submit" variant="primary" busy={busy} disabled={!ok}>{saveLabel}</Button></DialogActions>
    </form>)
}

/** Only the room or link, and only of the lesson picked: the weekly timetable stays as it is. */
function PlaceForm({ x, onSaved, onCancel }: { x: TimetableLesson; onSaved: () => void; onCancel: () => void }) {
  const save = useSetPlace()
  const [place, setPlace] = useState(x.place ?? '')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const where = x.slot_id ? { slot_id: x.slot_id, date: x.slot_date! } : { change_id: x.change_id! }
    save.mutate({ classId: x.class_id, ...where, place: place.trim() || null }, { onSuccess: onSaved })
  }
  return (
    <form onSubmit={submit} aria-label="Sửa phòng hoặc link học" className="flex flex-col gap-3">
      <Field label="Phòng hoặc link học"><input autoFocus maxLength={300} value={place} onChange={(e) => setPlace(e.target.value)} className={fieldCls} /></Field>
      <p className="text-caption text-ink-2">Chỉ đổi cho buổi này. Học sinh bấm được vào link khi link bắt đầu bằng https://</p>
      {save.isError && <Notice tone="bad">{explain(save.error)}</Notice>}
      <DialogActions><Button type="button" onClick={onCancel}>Thôi</Button><Button type="submit" variant="primary" busy={save.isPending}>Lưu</Button></DialogActions>
    </form>)
}

/** One fact about a lesson: its icon, what it is, and what can be done to that fact alone at the far end. */
const Fact = ({ icon: Icon, action, children }: { icon: typeof Clock; action?: ReactNode; children: ReactNode }) => (
  <li className="flex min-h-11 items-center gap-3 px-3 py-2">
    <Icon className="size-4 shrink-0 text-ink-2" aria-hidden />
    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
    {action}
  </li>)

/** One lesson: where it is, its lesson day, and calling it off, moving it or taking a change back. */
function LessonDialog({ x, onClose }: { x: TimetableLesson; onClose: () => void }) {
  const edit = can(useSession().data, Perm.CLASSES_EDIT)
  const nav = useNavigate()
  const open = useOpenLesson()
  const change = useChangeLesson()
  const undo = useUndoChange()
  const [doing, setDoing] = useState<'move' | 'off' | 'place' | null>(null)
  const [note, setNote] = useState('')
  const go = (id: string) => nav(`/classes/${x.class_id}/sessions/${id}`)
  const openDay = () => open.mutate(x.slot_id ? { classId: x.class_id, slot_id: x.slot_id, date: x.slot_date! } : { classId: x.class_id, change_id: x.change_id! }, { onSuccess: (r) => go(r.session_id) })
  const target = { classId: x.class_id, slot_id: x.slot_id!, date: x.slot_date! }
  const status = LESSON_STATUS[x.status]
  const problem = open.error ?? undo.error
  const canChange = edit && !!x.slot_id && x.status !== 'cancelled'
  const canUndo = edit && !!x.change_id
  const canOpen = edit && x.status !== 'cancelled'
  return (
    <Modal title={x.class_name} onClose={onClose}>
      <ul aria-label="Thông tin buổi học" className="flex flex-col divide-y divide-line rounded-card border border-line text-subhead">
        <Fact icon={CalendarDays} action={status && <Badge tone={status[1]}>{status[0]}</Badge>}>
          <b>{WEEKDAYS[weekdayOf(x.date)]}, {dayFull(x.date)}</b>
          {x.status === 'moved' && x.slot_date && x.slot_date !== x.date && <span className="block text-footnote text-ink-2">Theo lịch tuần: ngày {dayFull(x.slot_date)}</span>}
        </Fact>
        <Fact icon={Clock}><span className="tabular-nums">{lessonTime(x.start_min, x.minutes)}</span></Fact>
        {doing !== 'place' && (x.place || canOpen) && (  /* being edited, the box below is the place */
          <Fact icon={MapPin} action={canOpen && doing === null && (
            <Button size="sm" variant="ghost" aria-label={x.place ? 'Sửa phòng/link' : 'Thêm phòng/link'} onClick={() => setDoing('place')}>{x.place ? 'Sửa' : 'Thêm'}</Button>)}>
            {x.place ? <Place value={x.place} /> : <span className="text-ink-2">Chưa có phòng hoặc link học</span>}
          </Fact>)}
        {x.note && <Fact icon={MessageSquare}>{x.note}</Fact>}
      </ul>
      {doing === 'place' ? <PlaceForm x={x} onSaved={() => setDoing(null)} onCancel={() => setDoing(null)} /> : doing === 'move' ? (
        <LessonForm initial={{ date: x.date, start: timeOfDay(x.start_min), minutes: String(x.minutes), place: x.place ?? '', note: x.note ?? '' }} saveLabel="Lưu lịch mới" busy={change.isPending}
          error={change.isError ? explain(change.error) : null} onCancel={() => setDoing(null)}
          onSave={(v) => change.mutate({ ...target, new_date: v.date, start_min: v.startMin, minutes: +v.minutes, place: v.place || null, note: v.note || null }, { onSuccess: onClose })} />
      ) : doing === 'off' ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); change.mutate({ ...target, cancelled: true, note: note || null }, { onSuccess: onClose }) }}>
          <Field label="Lời nhắn cho học sinh"><input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={fieldCls} /></Field>
          <p className="text-caption text-ink-2">Học sinh thấy buổi này nghỉ trên trang của các em. Cortex không gửi tin cho ai.</p>
          {change.isError && <Notice tone="bad">{explain(change.error)}</Notice>}
          <DialogActions><Button type="button" onClick={() => setDoing(null)}>Thôi</Button><Button type="submit" variant="primary" busy={change.isPending}>Cho nghỉ buổi này</Button></DialogActions>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          {problem && <Notice tone="bad">{explain(problem)}</Notice>}
          {/* changing the timetable on one row, equal widths; the way into the lesson on its own below */}
          {(canChange || canUndo) && (
            <div role="group" aria-label="Đổi lịch buổi này" className="grid auto-cols-fr grid-flow-col gap-2">
              {canChange && <><Button size="field" onClick={() => setDoing('move')}><CalendarClock aria-hidden />Dời lịch</Button>
                <Button size="field" onClick={() => setDoing('off')}><CalendarOff aria-hidden />Cho nghỉ</Button></>}
              {canUndo && <Button size="field" busy={undo.isPending} onClick={() => undo.mutate({ classId: x.class_id, id: x.change_id! }, { onSuccess: onClose })}>
                <RotateCcw aria-hidden />{x.slot_id ? 'Về lịch cũ' : 'Bỏ buổi học bù'}</Button>}
            </div>)}
          {x.session_id ? <Link to={`/classes/${x.class_id}/sessions/${x.session_id}`} className={buttonCls('primary', 'field', 'w-full')}>Vào buổi học</Link>
            : canOpen && <Button variant="primary" size="field" className="w-full" busy={open.isPending} onClick={openDay}>Mở buổi học</Button>}
        </div>)}
    </Modal>)
}

function MakeupDialog({ classes, today, onClose }: { classes: { id: string; name: string }[]; today: string; onClose: () => void }) {
  const add = useAddMakeup()
  const [classId, setClassId] = useState(classes[0]?.id ?? '')
  return (
    <Modal title="Thêm buổi học bù" onClose={onClose}>
      <Field label="Lớp"><select value={classId} onChange={(e) => setClassId(e.target.value)} className={fieldCls}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <LessonForm initial={{ date: today, start: '', minutes: '90', place: '', note: '' }} saveLabel="Thêm buổi" busy={add.isPending} error={add.isError ? explain(add.error) : null} onCancel={onClose}
        onSave={(v) => add.mutate({ classId, date: v.date, start_min: v.startMin, minutes: +v.minutes, place: v.place || null, note: v.note || null }, { onSuccess: onClose })} />
    </Modal>)
}

const lessonKey = (x: TimetableLesson) => `${x.class_id}:${x.slot_id ?? x.change_id}:${x.slot_date ?? x.date}`

/** Lịch: one week of every class this person may see. */
export function SchedulePage() {
  const edit = can(useSession().data, Perm.CLASSES_EDIT)
  const today = businessDay()
  const [monday, setMonday] = useState(() => addDays(today, -weekdayOf(today)))
  const [classId, setClassId] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [makeup, setMakeup] = useState(false)
  const q = useTimetable(monday, addDays(monday, 6), classId)
  const chosen = q.data?.items.find((x) => lessonKey(x) === picked)
  return (
    <Page title="Lịch học" subtitle="Lịch tuần của các lớp. Khung giờ hằng tuần đặt khi thêm hoặc sửa lớp."
      actions={edit && !!q.data?.classes.length && <Button variant="primary" onClick={() => setMakeup(true)}><Plus aria-hidden />Học bù</Button>}>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" aria-label="Tuần trước" onClick={() => setMonday(addDays(monday, -7))}><ChevronLeft aria-hidden /></Button>
        <Button onClick={() => setMonday(addDays(today, -weekdayOf(today)))}>Tuần này</Button>
        <Button size="icon" aria-label="Tuần sau" onClick={() => setMonday(addDays(monday, 7))}><ChevronRight aria-hidden /></Button>
        <b className="text-subhead tabular-nums">{dayMonth(monday)} – {dayMonth(addDays(monday, 6))}</b>
        <select aria-label="Lọc theo lớp" value={classId} onChange={(e) => setClassId(e.target.value)} className={clsx(fieldCls, 'ml-auto w-auto max-w-full')}>
          <option value="">Tất cả lớp</option>{q.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? (
        <Card><Empty icon={CalendarDays}>Tuần này không có buổi học nào theo lịch.</Empty></Card>
      ) : (
        <div className="flex min-h-[28rem] flex-1 flex-col">
        <WeekCalendar label="Lịch tuần" fill days={WEEKDAYS.map((name, i) => ({ name, sub: dayMonth(addDays(monday, i)), today: addDays(monday, i) === today }))}
          events={q.data.items.map((x) => {
            const status = LESSON_STATUS[x.status]
            const day = weekdayOf(x.date)
            return { id: lessonKey(x), day, start: x.start_min, minutes: x.minutes, title: x.class_name, hue: hueOf(q.data.classes.findIndex((c) => c.id === x.class_id)),
              detail: x.place && !x.place.startsWith('https://') ? x.place : undefined, tag: status?.[0], look: x.status === 'cancelled' ? 'struck' as const : 'solid' as const,
              label: `${x.class_name}, ${WEEKDAYS[day]} ${lessonTime(x.start_min, x.minutes)}${status ? `, ${status[0]}` : ''}`, onClick: () => setPicked(lessonKey(x)) }
          })} />
        </div>)}
      {chosen && <LessonDialog x={chosen} onClose={() => setPicked(null)} />}
      {makeup && q.data && <MakeupDialog classes={q.data.classes} today={today} onClose={() => setMakeup(false)} />}
    </Page>)
}
