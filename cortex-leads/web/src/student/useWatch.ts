import { useEffect, useRef, type RefObject } from 'react'
import { sendWatch, type LessonWatch } from './api'

/* WP65: what of the recording this student really played. Only time that moves on by itself while playing counts: a seek, the jump over a
   part cut for a question, or a pause ends the current part. Reported every 20 seconds and whenever the page may be left (paused, ended,
   hidden, closed); the server merges the parts and decides what counts. */

const EVERY_MS = 20_000
const NATURAL_S = 2.5  // the furthest playing moves between two timeupdate events (about 4 a second, at up to 2×); more is a seek

export function useWatch(lessonId: string, el: RefObject<HTMLMediaElement | null>, onReport?: (r: LessonWatch) => void) {
  const parts = useRef<[number, number][]>([])
  const open = useRef<[number, number] | null>(null)
  const last = useRef<number | null>(null)
  const played = useRef(0)
  const opened = useRef(true)

  const close = () => { if (open.current && open.current[1] > open.current[0]) parts.current.push(open.current); open.current = null }
  const flush = () => {
    const v = el.current
    close()
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return
    if (!parts.current.length && !opened.current && played.current === 0) return
    const report = { ranges: parts.current, position: v.currentTime, duration: v.duration, played: Math.round(played.current * 10) / 10, opened: opened.current }
    parts.current = []; played.current = 0; opened.current = false
    if (!v.paused) last.current = v.currentTime  // keep counting from here
    void sendWatch(lessonId, report).then((r) => { if (r) onReport?.(r) })
  }
  const tick = () => {
    const v = el.current
    if (!v) return
    const t = v.currentTime
    const step = last.current === null ? -1 : t - last.current
    if (!v.paused && step > 0 && step <= NATURAL_S) {
      if (open.current) open.current[1] = t
      else open.current = [last.current!, t]
      played.current += step
    } else close()
    last.current = t
  }
  const stop = () => { tick(); close(); last.current = null }

  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => {
    const every = setInterval(() => flushRef.current(), EVERY_MS)
    const hide = () => { if (document.visibilityState === 'hidden') flushRef.current() }
    const leave = () => flushRef.current()
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leave)
    return () => { clearInterval(every); document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', leave); flushRef.current() }
  }, [lessonId])

  return {
    onTimeUpdate: tick,
    onSeeking: () => { close(); last.current = null },
    onSeeked: () => { last.current = el.current?.currentTime ?? null },
    onPlay: () => { last.current = el.current?.currentTime ?? null },
    onPause: () => { stop(); flush() },
    onEnded: () => { stop(); flush() },
    onLoadedMetadata: () => flush(),  // the lesson was opened: counted once the length is known
  }
}
