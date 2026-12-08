import clsx from 'clsx'
import { Plus, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useClassSchedule, useWeeklySlots, type NewSlot, type ScheduleSave } from '../api/hooks'
import type { ScheduleSlot, WeeklySlot } from '../api/types'
import { WeekCalendar, hueOf, type CalendarEvent } from '../components/WeekCalendar'
import { WEEKDAYS, dayFull, lessonTime, minuteOfDay, timeOfDay } from '../components/format'
import { Button, Field, Loading, Notice, fieldCls } from '../components/ui'

/* The weekly timetable of one class, set inside "Thêm lớp" and "Sửa lớp": click the calendar or add a row; the other classes' slots are drawn
   beside it and a time that falls on one of them is marked. Nothing is saved until the dialog is. A clash is said, not refused: two classes with
   different teachers and rooms may well meet at the same hour. */

export interface ScheduleDraft { added: NewSlot[]; ended: string[]; from: string; to: string }
export const EMPTY_SCHEDULE: ScheduleDraft = { added: [], ended: [], from: '', to: '' }

const complete = (x: NewSlot) => minuteOfDay(x.start) !== null && +x.minutes >= 15 && +x.minutes <= 480
export const scheduleReady = (d: ScheduleDraft) => d.added.every(complete) && !(d.to && d.from && d.to < d.from)
export const scheduleChanged = (d: ScheduleDraft) => d.added.length > 0 || d.ended.length > 0
export const toSave = (d: ScheduleDraft, classId: string): ScheduleSave => ({ classId, ended: d.ended, added: d.added, from: d.from, to: d.to })

let serial = 0
const SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

interface Span { weekday: number; start: number; minutes: number; from: string; to: string | null }
const overlaps = (a: Span, b: Span) => a.weekday === b.weekday && a.start < b.start + b.minutes && b.start < a.start + a.minutes
  && (a.to === null || b.from <= a.to) && (b.to === null || a.from <= b.to)
const spanOf = (x: ScheduleSlot): Span => ({ weekday: x.weekday, start: x.start_min, minutes: x.minutes, from: x.valid_from, to: x.valid_to })
const sameRoom = (a: string, b: string | null) => !!a.trim() && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

export function ScheduleEditor({ classId, className, value, onChange }: { classId?: string; className: string; value: ScheduleDraft; onChange: (next: ScheduleDraft) => void }) {
  const all = useWeeklySlots()
  const own = useClassSchedule(classId ?? '')
  const [minutes, setMinutes] = useState('90')
  if (all.isPending || (classId && own.isPending)) return <Loading label="Đang tải lịch…" />
  if (all.isError || (classId && own.isError)) return <Notice tone="warn" action={<Button type="button" onClick={() => { void all.refetch(); if (classId) void own.refetch() }}>Thử lại</Button>}>Không tải được lịch học. Có thể đặt lịch sau ở Sửa lớp.</Notice>

  const today = all.data.today
  const others = all.data.slots.filter((x) => x.class_id !== classId)
  const kept = classId ? own.data!.slots : []
  const ids = [...new Set(others.map((x) => x.class_id))]
  const hue = (id: string) => hueOf(ids.indexOf(id) + 1)  // the class being set keeps the first colour
  const span = (x: NewSlot): Span => ({ weekday: x.weekday, start: minuteOfDay(x.start) ?? 0, minutes: +x.minutes || 0, from: x.from || value.from || today, to: x.to || value.to || null })
  const clashesOf = (x: NewSlot) => complete(x) ? others.filter((o) => overlaps(span(x), spanOf(o))) : []
  const clashing = new Set(value.added.flatMap((x) => clashesOf(x).map((o) => o.id)))

  const set = (patch: Partial<ScheduleDraft>) => onChange({ ...value, ...patch })
  const add = (weekday: number, start: string, length?: number) => {  // `length`: drawn on the calendar; else the same as the last one
    const last = value.added.at(-1)
    set({ added: [...value.added, { key: ++serial, weekday, start, minutes: length ? String(length) : last?.minutes ?? minutes, place: last?.place ?? kept[0]?.place ?? '' }] })
  }
  const edit = (key: number, patch: Partial<NewSlot>) => { if (patch.minutes) setMinutes(patch.minutes); set({ added: value.added.map((x) => (x.key === key ? { ...x, ...patch } : x)) }) }
  const name = className.trim() || 'Lớp này'

  const drop = (key: number) => set({ added: value.added.filter((y) => y.key !== key) })
  const stop = (id: string) => set({ ended: [...value.ended, id] })
  const keep = (id: string) => set({ ended: value.ended.filter((y) => y !== id), added: value.added.filter((y) => y.replaces !== id) })
  /** A saved slot stretched on the calendar: it stops, and a new one of the new length takes its place, so what already happened keeps its own. */
  const resize = (x: ScheduleSlot, length: number) => set({ ended: [...value.ended, x.id], added: [...value.added, {
    key: ++serial, weekday: x.weekday, start: timeOfDay(x.start_min), minutes: String(length), place: x.place ?? '', replaces: x.id,
    from: x.valid_from > today ? x.valid_from : '', to: x.valid_to ?? '' }] })

  const otherEvent = (o: WeeklySlot): CalendarEvent => ({ id: o.id, day: o.weekday, start: o.start_min, minutes: o.minutes, title: o.class_name, detail: o.place ?? undefined, hue: hue(o.class_id),
    look: clashing.has(o.id) ? 'solid' : 'faded', clash: clashing.has(o.id), label: `${o.class_name}, ${WEEKDAYS[o.weekday]} ${lessonTime(o.start_min, o.minutes)}` })
  const events: CalendarEvent[] = [
    ...others.map(otherEvent),
    ...kept.filter((x) => !value.ended.includes(x.id)).map((x): CalendarEvent => ({ id: x.id, day: x.weekday, start: x.start_min, minutes: x.minutes, title: name, detail: x.place ?? undefined, hue: hueOf(0), look: 'solid',
      label: `${name}, ${WEEKDAYS[x.weekday]} ${lessonTime(x.start_min, x.minutes)}`, onRemove: () => stop(x.id), onResize: (length) => resize(x, length) })),
    ...value.added.filter(complete).map((x): CalendarEvent => ({ id: `new-${x.key}`, day: x.weekday, start: minuteOfDay(x.start)!, minutes: +x.minutes, title: name, detail: x.place || undefined, hue: hueOf(0), look: 'draft',
      clash: clashesOf(x).length > 0, tag: clashesOf(x).length ? 'Trùng giờ' : 'Mới', label: `${name} (mới), ${WEEKDAYS[x.weekday]} ${timeOfDay(minuteOfDay(x.start)!)}`,
      onRemove: () => drop(x.key), onResize: (length) => edit(x.key, { minutes: String(length) }) })),
  ]

  return (
    <div className="flex flex-col gap-3">
      <p className="text-footnote text-ink-2">Nhấn giữ trên ô trống rồi kéo lên hoặc xuống để tạo khung giờ (bấm một cái: dài như khung trước). Kéo mép dưới để đổi thời lượng, bấm × để xoá. Các ô mờ là lịch của lớp khác{classId ? '' : ' đang chạy'}.</p>
      <WeekCalendar label="Lịch tuần để xếp giờ" height={380} days={WEEKDAYS.map((_, i) => ({ name: SHORT[i] }))} events={events} onPick={(day, start, length) => add(day, timeOfDay(start), length)} />

      {kept.length > 0 && (
        <ul aria-label="Khung giờ đang có" className="flex flex-col divide-y divide-line rounded-card px-3 ring-1 ring-line">{kept.map((x) => {
          const gone = value.ended.includes(x.id)
          return (
            <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-subhead">
              <span className={clsx('flex flex-wrap items-center gap-x-3', gone && 'text-ink-3 line-through')}><b>{WEEKDAYS[x.weekday]}</b><span className="tabular-nums">{lessonTime(x.start_min, x.minutes)}</span>
                {x.place && <span className="max-w-56 truncate text-ink-2">{x.place}</span>}{x.valid_to && <span className="text-caption text-ink-2">đến {dayFull(x.valid_to)}</span>}</span>
              {gone && <span className="text-caption text-bad">Sẽ dừng khi lưu</span>}
              <Button type="button" size="sm" className="ml-auto" aria-label={`${gone ? 'Giữ lại' : 'Dừng'} ${WEEKDAYS[x.weekday]} ${timeOfDay(x.start_min)}`}
                onClick={() => (gone ? keep(x.id) : stop(x.id))}>{gone ? <><Undo2 aria-hidden />Giữ lại</> : 'Dừng'}</Button>
            </li>)
        })}</ul>)}

      {value.added.map((x, i) => {
        const clashes = clashesOf(x)
        const n = i + 1
        return (
          <fieldset key={x.key} aria-label={`Khung giờ mới ${n}`} className={clsx('flex flex-col gap-2 rounded-card p-3 ring-1', clashes.length ? 'bg-bad-soft ring-bad' : 'bg-surface-2 ring-line')}>
            <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_6rem_1.5fr_auto]">
              <Field label="Thứ"><select className={fieldCls} value={x.weekday} onChange={(e) => edit(x.key, { weekday: +e.target.value })}>{WEEKDAYS.map((d, w) => <option key={d} value={w}>{d}</option>)}</select></Field>
              <Field label="Giờ bắt đầu"><input type="time" className={fieldCls} value={x.start} onChange={(e) => edit(x.key, { start: e.target.value })} /></Field>
              <Field label="Số phút"><input type="number" min={15} max={480} step={5} className={fieldCls} value={x.minutes} onChange={(e) => edit(x.key, { minutes: e.target.value })} /></Field>
              <Field label="Phòng hoặc link học"><input maxLength={300} className={fieldCls} value={x.place} onChange={(e) => edit(x.key, { place: e.target.value })} /></Field>
              <Button type="button" size="icon" variant="ghost" aria-label={`Bỏ khung giờ mới ${n}`} onClick={() => drop(x.key)}><Trash2 aria-hidden /></Button>
            </div>
            {clashes.map((o) => <p key={o.id} role="alert" className="flex items-center gap-1.5 text-footnote text-bad"><TriangleAlert className="size-3.5 shrink-0" aria-hidden />
              Trùng giờ với {o.class_name} ({WEEKDAYS[o.weekday]} {lessonTime(o.start_min, o.minutes)}{o.place ? `, ${o.place}` : ''}){sameRoom(x.place, o.place) && ' · cùng phòng'}</p>)}
          </fieldset>)
      })}

      <button type="button" onClick={() => add(value.added.at(-1)?.weekday ?? 0, value.added.at(-1)?.start ?? '18:00')}
        className="press-soft flex min-h-20 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-line-strong text-subhead font-semibold text-ink-2 hover:border-accent hover:bg-accent-soft hover:text-accent">
        <Plus className="size-4" aria-hidden />Thêm khung giờ</button>
    </div>)
}

/** The dates the new slots run between, set beside the "Lịch học" heading. Empty "from": today. */
export function ScheduleDates({ value, onChange }: { value: ScheduleDraft; onChange: (next: ScheduleDraft) => void }) {
  const today = useWeeklySlots().data?.today ?? ''
  const box = 'flex items-center gap-1.5 text-footnote whitespace-nowrap text-ink-2'
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className={box}>Áp dụng từ ngày<input type="date" className={clsx(fieldCls, 'w-36')} value={value.from || today} onChange={(e) => onChange({ ...value, from: e.target.value })} /></label>
      <label className={box}>Đến ngày (không bắt buộc)<input type="date" className={clsx(fieldCls, 'w-36')} value={value.to} min={value.from || today} onChange={(e) => onChange({ ...value, to: e.target.value })} /></label>
    </div>)
}
