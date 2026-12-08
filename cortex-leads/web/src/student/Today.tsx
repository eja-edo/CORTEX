import { CalendarDays, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { WEEKDAYS, dateTime, dayMonth, lessonTime, timeOfDay, weekdayOf } from '../components/format'
import { Place } from '../components/Place'
import { LESSON_STATUS } from '../pages/Schedule'
import { Badge, Card } from '../components/ui'
import { useMyPractice, useMySchedule, type StudentClass } from './api'

/* What a student opens the page for: what is on today, and what is still to hand in, across their classes. Every line is the server's; a part
   that did not load is left out and the pages it stands for are still in the menu. */

const SHOWN = 4
const day = (ymd: string) => `${WEEKDAYS[weekdayOf(ymd)]} ${dayMonth(ymd)}`

/** `practice`: also today's practice; a class page leaves it out, it has its own banner. `compact`: one line that opens, so the lesson under
 *  it is not pushed off a phone's screen. */
export function Today({ classes, practice, compact }: { classes: StudentClass[]; practice?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const schedule = useMySchedule().data
  const rounds = useMyPractice().data
  const on = schedule?.items.filter((x) => x.date === schedule.today) ?? []
  const next = schedule && on.every((x) => x.status === 'cancelled')
    ? schedule.items.filter((x) => x.date > schedule.today && x.status !== 'cancelled').sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min)[0] : undefined
  // overdue first, then the nearest due date
  const todo = classes.flatMap((c) => (c.todo ?? []).map((w) => ({ ...w, c })))
    .sort((a, b) => Number(b.state === 'missing') - Number(a.state === 'missing') || Date.parse(a.due ?? '') - Date.parse(b.due ?? ''))
  const questions = practice ? rounds?.classes.reduce((n, c) => n + (c.round ? c.round.total - c.round.done : 0), 0) ?? 0 : 0
  if (!schedule && todo.length === 0 && questions === 0) return null
  const held = on.filter((x) => x.status !== 'cancelled')
  const line = [schedule && (held.length ? `Hôm nay học lúc ${held.map((x) => timeOfDay(x.start_min)).join(', ')}` : 'Hôm nay không có buổi học'),
    todo.length > 0 && `${todo.length} bài cần nộp`].filter(Boolean).join(' · ')
  return (
    <section aria-label="Hôm nay" className="flex flex-col gap-2">
      {compact && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="card press-soft flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left hover:bg-fill">
          <CalendarDays className="size-4 shrink-0 text-accent" aria-hidden />
          <span className="min-w-0 flex-1 text-subhead">{line}</span>
          <ChevronDown className={open ? 'size-4 shrink-0 rotate-180 text-ink-2' : 'size-4 shrink-0 text-ink-2'} aria-hidden />
        </button>)}
      {(!compact || open) && <Card className="flex flex-col divide-y divide-line">
        {schedule && (
          <div className="flex flex-col gap-0.5 px-4 pt-4 pb-2">
            <h2 className="text-headline">Hôm nay, {day(schedule.today)}</h2>
            {on.map((x) => {
              const status = LESSON_STATUS[x.status]
              return (
                <p key={`${x.class_id}:${x.start_min}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-subhead">
                  <b className={x.status === 'cancelled' ? 'text-ink-2 tabular-nums line-through' : 'tabular-nums'}>{lessonTime(x.start_min, x.minutes)}</b>
                  <Link to={`/student/classes/${x.class_id}`} className="-my-1 min-w-0 truncate py-3.5 hover:underline">{x.class_name}</Link>
                  {status && <Badge tone={status[1]}>{status[0]}</Badge>}
                  {x.place && x.status !== 'cancelled' && <span className="text-footnote text-ink-2"><Place value={x.place} /></span>}
                </p>)
            })}
            {on.length === 0 && <p className="text-subhead">Hôm nay em không có buổi học.</p>}
            {next && <p className="text-footnote text-ink-2">Buổi kế: {day(next.date)}, {lessonTime(next.start_min, next.minutes)} · {next.class_name}</p>}
            <Link to="/student/schedule" className="w-fit py-3.5 text-footnote font-semibold text-accent">Xem lịch học</Link>
          </div>)}
        {todo.length > 0 && (
          <div className="flex flex-col py-2">
            <h2 className="px-4 py-1 text-headline">Bài cần nộp</h2>
            <ul aria-label="Bài cần nộp">{todo.slice(0, SHOWN).map((w) => (
              <li key={`${w.c.id}:${w.id}`}>
                <Link to={`/student/classes/${w.c.id}?tab=works`} className="press-soft flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-fill">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="line-clamp-2 text-body [overflow-wrap:anywhere]">{w.title}</span>
                    {w.due && <span className="text-footnote text-ink tabular-nums">Hạn {dateTime(w.due)}</span>}
                    {classes.length > 1 && <span className="truncate text-footnote text-ink-2">{w.c.name}</span>}
                  </span>
                  {w.state === 'missing' ? <Badge tone="bad">Quá hạn</Badge> : <Badge tone="warn">Sắp tới hạn</Badge>}
                  <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
                </Link>
              </li>))}</ul>
            {todo.length > SHOWN && <p className="px-4 py-1 text-footnote text-ink-2">Còn {todo.length - SHOWN} bài nữa, em xem ở tab Bài tập của từng lớp.</p>}
          </div>)}
        {questions > 0 && (
          <Link to="/student/practice" className="press-soft flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-fill">
            <RotateCcw className="size-4 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 flex-1 text-subhead">Ôn tập hôm nay còn {questions} câu</span>
            <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
          </Link>)}
      </Card>}
    </section>)
}
