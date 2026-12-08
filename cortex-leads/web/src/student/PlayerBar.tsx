import clsx from 'clsx'
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'

/* The control bar of a lesson's video (WP61). The browser's own bar cannot take a button or a mark, so this one is ours: play, time, a seek bar
   with a mark where each question stops the video, speed, sound and full screen. It sits inside the player's box, so it stays on screen in full
   screen (where the browser's full screen of the <video> alone would show nothing else). The seeking rules (never past what was played, for a
   student who must watch it) stay in the player; this only moves the video's time and the player answers. */

const SPEEDS = [1, 1.25, 1.5, 2]
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export interface Mark { at: number; done: boolean; label: string }

const icon = 'size-4.5'
const btn = 'press grid size-9 shrink-0 place-items-center rounded-full text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white'

export function PlayerBar({ el, marks, limit, noSpeed, full, onFull }: { el: RefObject<HTMLMediaElement | null>; marks: Mark[]; limit: number | null; noSpeed: boolean; full: boolean; onFull: () => void }) {
  const [t, setT] = useState(0)
  const [dur, setDur] = useState(0)
  const [paused, setPaused] = useState(true)
  const [muted, setMuted] = useState(false)
  const [rate, setRate] = useState(1)
  useEffect(() => {
    const v = el.current
    if (!v) return
    const sync = () => { setT(v.currentTime); setDur(Number.isFinite(v.duration) ? v.duration : 0); setPaused(v.paused); setMuted(v.muted); setRate(v.playbackRate) }
    const names = ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause', 'ended', 'seeked', 'volumechange', 'ratechange']
    names.forEach((n) => v.addEventListener(n, sync))
    sync()
    return () => names.forEach((n) => v.removeEventListener(n, sync))
  }, [el])
  const v = el.current
  const pct = (s: number) => (dur > 0 ? Math.min(100, Math.max(0, (s / dur) * 100)) : 0)
  const toggle = () => { if (!v) return; if (v.paused) void v.play()?.catch(() => undefined); else v.pause() }
  const nextRate = () => { if (v) v.playbackRate = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length] }
  return (
    <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-0.5 rounded-b-field bg-gradient-to-t from-black/75 to-transparent px-3 pt-8 pb-1.5 text-white">
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/30">
          {limit != null && <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${pct(limit)}%` }} aria-hidden />}
          <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${pct(t)}%` }} aria-hidden />
        </div>
        {marks.map((m, i) => (
          <span key={i} title={m.label} aria-hidden className={clsx('absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] ring-1 ring-black/40', m.done ? 'bg-ok' : 'bg-warn')} style={{ left: `${pct(m.at)}%` }} />))}
        <span aria-hidden className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${pct(t)}%` }} />
        <input type="range" min={0} max={dur || 1} step={1} value={Math.min(t, dur || 1)} aria-label="Thanh tua" aria-valuetext={`${mmss(t)} trên ${mmss(dur)}`}
          onChange={(e) => { if (v) v.currentTime = Number(e.target.value) }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={toggle} aria-label={paused ? 'Phát' : 'Tạm dừng'} className={btn}>{paused ? <Play className={icon} aria-hidden /> : <Pause className={icon} aria-hidden />}</button>
        <span className="px-1 text-footnote tabular-nums">{mmss(t)} / {mmss(dur)}</span>
        {marks.length > 0 && <span className="ml-2 hidden items-center gap-1 text-caption2 text-white/80 sm:flex"><span className="size-2 rotate-45 rounded-[2px] bg-warn" aria-hidden />câu hỏi</span>}
        <span className="flex-1" />
        {!noSpeed && <button type="button" onClick={nextRate} aria-label={`Tốc độ ${rate}×, bấm để đổi`} className={clsx(btn, 'w-auto px-2 text-footnote font-semibold tabular-nums')}>{rate}×</button>}
        <button type="button" onClick={() => { if (v) v.muted = !v.muted }} aria-label={muted ? 'Bật tiếng' : 'Tắt tiếng'} className={btn}>{muted ? <VolumeX className={icon} aria-hidden /> : <Volume2 className={icon} aria-hidden />}</button>
        <button type="button" onClick={onFull} aria-label={full ? 'Thoát toàn màn hình' : 'Toàn màn hình'} className={btn}>{full ? <Minimize className={icon} aria-hidden /> : <Maximize className={icon} aria-hidden />}</button>
      </div>
    </div>)
}
