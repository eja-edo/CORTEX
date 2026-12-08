import clsx from 'clsx'
import { X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { timeOfDay } from './format'

/* A week as a calendar draws it: seven columns, the hours down the side, each lesson a block as tall as it is long. Lessons that share a
   time sit side by side. It only draws; what a block means is the caller's. */

export interface CalendarEvent {
  id: string; day: number; start: number; minutes: number; title: string; detail?: string; label: string; hue: number
  look?: 'solid' | 'draft' | 'faded' | 'struck'; clash?: boolean; tag?: string; onClick?: () => void
  onRemove?: () => void; onResize?: (minutes: number) => void  // not with onClick: a button holds no buttons
}
export interface CalendarDay { name: string; sub?: string; today?: boolean }

const HOUR = 48  // px an hour takes; a calendar that fills its page stretches it, never below this
const STEP = 15  // minutes a drag snaps to
const clampLength = (start: number, minutes: number) => Math.max(STEP, Math.min(480, 1440 - start, minutes))
const HUES = [212, 152, 272, 28, 336, 186, 46, 100]
export const hueOf = (index: number) => HUES[((index % HUES.length) + HUES.length) % HUES.length]

/** Where each block of one day goes across its column: blocks that overlap, directly or through others, share the width. */
function lanes(events: CalendarEvent[]) {
  const out = new Map<string, { lane: number; of: number }>()
  let group: { e: CalendarEvent; lane: number }[] = []
  let ends: number[] = []
  const close = () => { for (const x of group) out.set(x.e.id, { lane: x.lane, of: ends.length }); group = []; ends = [] }
  for (const e of [...events].sort((a, b) => a.start - b.start || b.minutes - a.minutes)) {
    if (ends.length && e.start >= Math.max(...ends)) close()
    const free = ends.findIndex((end) => end <= e.start)
    const lane = free < 0 ? ends.length : free
    ends[lane] = e.start + e.minutes
    group.push({ e, lane })
  }
  close()
  return out
}

export function WeekCalendar({ days, events, label, onPick, height = 560, fill }: { days: CalendarDay[]; events: CalendarEvent[]; label: string; onPick?: (day: number, start: number, minutes?: number) => void; height?: number; fill?: boolean }) {  // `fill`: as tall as the room it is given, in place of `height`
  const [drag, setDrag] = useState<{ id: string; minutes: number } | null>(null)
  const dragged = useRef(false)  // the click that ends a drag lands on the column: it must not add a block
  const [drawn, setDrawn] = useState<{ day: number; start: number; minutes: number } | null>(null)  // the block being drawn on empty space
  const box = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)  // height left for the hours when filling
  const stretch = (e: CalendarEvent) => (down: PointerEvent) => {
    down.preventDefault()
    const y = down.clientY
    let minutes = e.minutes
    dragged.current = true
    const move = (ev: globalThis.PointerEvent) => {
      minutes = clampLength(e.start, Math.round((e.minutes + ((ev.clientY - y) / hour) * 60) / STEP) * STEP)
      setDrag({ id: e.id, minutes })
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      setDrag(null)
      if (minutes !== e.minutes) e.onResize!(minutes)
      setTimeout(() => { dragged.current = false })
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }
  const nudge = (e: CalendarEvent) => (k: KeyboardEvent) => {
    if (k.key !== 'ArrowUp' && k.key !== 'ArrowDown') return
    k.preventDefault()
    e.onResize!(clampLength(e.start, e.minutes + (k.key === 'ArrowDown' ? STEP : -STEP)))
  }
  const shown = events.map((e) => (drag?.id === e.id ? { ...e, minutes: drag.minutes } : e))
  // 07:00–22:00, stretched only when a lesson falls outside it
  const from = Math.min(7, ...events.map((e) => Math.floor(e.start / 60)))
  const to = Math.min(24, Math.max(22, ...events.map((e) => Math.ceil((e.start + e.minutes) / 60))))
  const hours = Array.from({ length: to - from }, (_, i) => from + i)
  const hour = fill ? Math.max(HOUR, Math.floor(room / hours.length)) : HOUR
  useEffect(() => {
    if (!fill || !box.current || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => setRoom((box.current?.clientHeight ?? 0) - (head.current?.offsetHeight ?? 0)))
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [fill])
  const minuteAt = (y: number) => Math.max(0, Math.min(1440, from * 60 + (y / hour) * 60))
  /** Press on empty space and move down or up: a block from where the button went down to where it is let go. A finger scrolls instead. */
  const draw = (day: number) => (down: PointerEvent<HTMLDivElement>) => {
    if (!onPick || down.target !== down.currentTarget || down.button !== 0 || down.pointerType === 'touch') return
    down.preventDefault()  // no text gets selected on the way
    const column = down.currentTarget
    const y0 = down.clientY
    const anchor = Math.min(1440 - STEP, Math.floor(minuteAt(y0 - column.getBoundingClientRect().top) / STEP) * STEP)
    let block: { day: number; start: number; minutes: number } | null = null
    const move = (ev: globalThis.PointerEvent) => {
      if (!block && Math.abs(ev.clientY - y0) < 4) return  // still a click
      const view = box.current?.getBoundingClientRect()
      if (view && view.height) {  // near an edge of the calendar: bring the next hours into view
        if (ev.clientY > view.bottom - 24) box.current!.scrollTop += 12
        else if (ev.clientY < view.top + 64) box.current!.scrollTop -= 12
      }
      const at = minuteAt(ev.clientY - column.getBoundingClientRect().top)
      const down_ = at >= anchor
      const edge = down_ ? Math.ceil(at / STEP) * STEP : Math.floor(at / STEP) * STEP
      const minutes = Math.max(STEP, Math.min(480, down_ ? edge - anchor : anchor + STEP - edge))
      block = { day, start: down_ ? anchor : anchor + STEP - minutes, minutes }
      dragged.current = true
      setDrawn(block)
    }
    const end = (ev: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
      setDrawn(null)
      if (block && ev.type === 'pointerup') onPick(block.day, block.start, block.minutes)
      setTimeout(() => { dragged.current = false })
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
  }
  const pick = (day: number) => (ev: MouseEvent<HTMLDivElement>) => {
    if (!onPick || dragged.current || ev.target !== ev.currentTarget) return
    const y = ev.clientY - ev.currentTarget.getBoundingClientRect().top
    onPick(day, Math.max(0, Math.min(1410, from * 60 + Math.floor(y / (hour / 2)) * 30)))
  }
  return (
    <div ref={box} role="group" aria-label={label} className={clsx('overflow-auto rounded-card bg-surface ring-1 ring-line', fill && 'min-h-0 flex-1 basis-0')} style={fill ? undefined : { maxHeight: height }}>
      <div className="grid min-w-[720px] grid-cols-[3rem_repeat(7,minmax(0,1fr))]">
        <div ref={head} className="sticky top-0 z-20 border-b border-line bg-surface" />
        {days.map((d) => (
          <div key={d.name} className="sticky top-0 z-20 flex flex-col items-center gap-0.5 border-b border-l border-line bg-surface py-1.5">
            <span className={clsx('text-caption font-semibold', d.today ? 'text-accent' : 'text-ink-2')}>{d.name}</span>
            {d.sub && <span className={clsx('rounded-full px-2 text-subhead font-semibold tabular-nums', d.today ? 'bg-accent text-white' : 'text-ink')}>{d.sub}</span>}
          </div>))}
        <div aria-hidden className="relative" style={{ height: hours.length * hour }}>
          {hours.map((h, i) => <span key={h} className="absolute right-1.5 -translate-y-1/2 text-caption2 tabular-nums text-ink-2" style={{ top: i * hour || 7 }}>{timeOfDay(h * 60)}</span>)}
        </div>
        {days.map((d, day) => {
          const mine = shown.filter((e) => e.day === day)
          const place = lanes(mine)
          return (
            <div key={d.name} data-day={day} onClick={pick(day)} onPointerDown={draw(day)} className={clsx('relative border-l border-line', onPick && 'cursor-copy', d.today && 'bg-accent-soft/30')}
              style={{ height: hours.length * hour, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${hour - 1}px, var(--color-line) ${hour - 1}px ${hour}px)` }}>
              {drawn?.day === day && (
                <div data-drawn className="pointer-events-none absolute inset-x-0.5 z-30 overflow-hidden rounded-field bg-accent-soft px-1 py-0.5 text-caption font-semibold tabular-nums text-accent ring-2 ring-accent ring-inset"
                  style={{ top: ((drawn.start - from * 60) / 60) * hour + 1, height: Math.max(12, (drawn.minutes / 60) * hour - 2) }}>
                  {timeOfDay(drawn.start)}–{timeOfDay(drawn.start + drawn.minutes)}</div>)}
              {mine.map((e) => {
                const { lane, of } = place.get(e.id)!
                const color = e.clash ? 'var(--color-bad)' : `hsl(${e.hue} 70% 46%)`
                const body = (
                  <>
                    <b className={clsx('block truncate text-caption font-semibold', e.onRemove && 'pr-4', e.look === 'struck' && 'line-through')}>{e.title}</b>
                    <span className="block truncate text-caption2 tabular-nums opacity-70">{timeOfDay(e.start)}–{timeOfDay(e.start + e.minutes)}</span>
                    {e.detail && <span className="block truncate text-caption2 opacity-70">{e.detail}</span>}
                    {e.tag && <span className="block truncate text-caption2 font-semibold" style={{ color }}>{e.tag}</span>}
                  </>)
                const cls = clsx('absolute z-10 flex flex-col justify-start overflow-hidden rounded-field border-l-[3px] px-1 py-0.5 text-left text-ink', e.look === 'faded' && 'opacity-60',
                  e.look === 'struck' && 'opacity-50', e.look === 'draft' && 'ring-2 ring-inset', e.onClick && 'press-soft hover:brightness-95')
                const style = {
                  top: ((e.start - from * 60) / 60) * hour + 1, height: Math.max(20, (e.minutes / 60) * hour - 2),
                  left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)`, borderLeftColor: color, ['--tw-ring-color' as string]: color,
                  background: e.clash ? 'var(--color-bad-soft)' : `color-mix(in srgb, hsl(${e.hue} 80% 55%) ${e.look === 'draft' ? 30 : 18}%, var(--color-surface))`,
                }
                return e.onClick
                  ? <button key={e.id} type="button" aria-label={e.label} title={e.label} onClick={e.onClick} className={cls} style={style}>{body}</button>
                  : (
                    <div key={e.id} aria-label={e.label} title={e.label} role="note" className={cls} style={style}>
                      {body}
                      {e.onRemove && <button type="button" aria-label={`Xoá ${e.label}`} title="Xoá khung giờ" onClick={e.onRemove}
                        className="press absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-field bg-surface/80 text-ink-2 hover:bg-bad-soft hover:text-bad pointer-coarse:size-6"><X className="size-3" aria-hidden /></button>}
                      {e.onResize && <div role="slider" tabIndex={0} aria-label={`Kéo để đổi thời lượng ${e.label}`} aria-valuemin={STEP} aria-valuemax={480} aria-valuenow={e.minutes} aria-valuetext={`${e.minutes} phút`}
                        onPointerDown={stretch(events.find((x) => x.id === e.id)!)} onKeyDown={nudge(e)} className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize touch-none items-center justify-center pointer-coarse:h-4">
                        <span aria-hidden className="h-0.5 w-6 rounded-full" style={{ background: color }} /></div>}
                    </div>)
              })}
            </div>)
        })}
      </div>
    </div>)
}
