import clsx from 'clsx'
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { explain } from '../api/client'
import { Badge, Button, ErrorBox, Loading, fieldCls, textareaCls } from '../components/ui'
import { PlayerBar, mmss } from './PlayerBar'
import { Recorder } from './Recorder'
import { useAnswer, useSpeak, useStudentQuiz, type LessonWatch, type MustWatch, type QuizAnswer, type QuizItem } from './api'
import { useWatch } from './useWatch'

const SEEK_SLACK_S = 1.5  // a seek this far past the furthest point played is a click on the bar's end, not a skip
const GRADING_WAIT_MS = 15_000  // the AI usually grades within this; past it the student goes on and the grade comes later
const NONE: ReadonlySet<string> = new Set()

/* A lesson's recording with its questions in it (WP61). The file is whole: where a teacher cut the part in which they asked the class, the player
   stops, asks the student instead, and goes on after the cut. Every answer is marked by the server; this page does not hold the right one. */

/** Where playing on from a question goes. Never back: the cut ends after it starts. */
const after = (q: QuizItem) => q.cut_to ?? q.at

/** The question that must be answered now: the first unanswered one at or before `t`. Dragging past it comes back to it. `later`: the ones
 *  the student could not answer just then (no microphone, the grading not back, a send refused) and put off. */
export const dueAt = (items: QuizItem[], t: number, later = NONE) => items.find((q) => !q.state?.done && !later.has(q.id) && t >= q.at)
/** Where `t` moves to when it is inside a part that was cut and answered (or put off); null: it may play. */
export const skipTo = (items: QuizItem[], t: number, later = NONE) => {
  const q = items.find((x) => (x.state?.done || later.has(x.id)) && x.cut_to != null && t >= x.at && t < x.cut_to - 0.05)
  return q ? q.cut_to! : null
}

const START: QuizAnswer = { choice: [], truth: null, text: '' }
const begin = (q: QuizItem): QuizAnswer => ({ ...START, ...(q.kind === 'order' ? { choice: q.options.map((_, i) => i) } : {}), ...(q.kind === 'match' ? { choice: q.left.map(() => -1) } : {}) })

function ready(q: QuizItem, a: QuizAnswer) {
  if (q.kind === 'true_false') return a.truth !== null
  if (q.kind === 'fill' || q.kind === 'open') return a.text.trim() !== ''
  if (q.kind === 'speak') return false
  if (q.kind === 'match') return a.choice.every((p) => p >= 0) && new Set(a.choice).size === a.choice.length
  return a.choice.length > 0
}

function Choice({ q, a, set, locked }: { q: QuizItem; a: QuizAnswer; set: (a: QuizAnswer) => void; locked: boolean }) {
  const right = q.state?.solution?.choice
  return (
    <div role={q.kind === 'single' ? 'radiogroup' : 'group'} aria-label="Các lựa chọn" className="flex flex-col gap-2">
      {q.options.map((o, i) => {
        const on = a.choice.includes(i)
        return (
          <label key={i} className={clsx('flex min-h-11 items-center gap-3 rounded-field border px-3 py-2 text-body', right?.includes(i) ? 'border-ok' : on ? 'border-accent bg-accent-soft' : 'border-line')}>
            <input type={q.kind === 'single' ? 'radio' : 'checkbox'} name={q.id} checked={on} disabled={locked}
              onChange={() => set({ ...a, choice: q.kind === 'single' ? [i] : on ? a.choice.filter((x) => x !== i) : [...a.choice, i] })} />
            <span className="min-w-0 flex-1">{o}</span>{right?.includes(i) && <Check className="size-4 text-ok" aria-label="Đáp án đúng" />}
          </label>)
      })}
    </div>)
}

function Order({ q, a, set, locked }: { q: QuizItem; a: QuizAnswer; set: (a: QuizAnswer) => void; locked: boolean }) {
  const move = (i: number, by: number) => { const c = [...a.choice]; [c[i], c[i + by]] = [c[i + by], c[i]]; set({ ...a, choice: c }) }
  return (
    <ol aria-label="Sắp xếp theo thứ tự" className="flex flex-col gap-2">
      {a.choice.map((p, i) => (
        <li key={p} className="flex min-h-11 items-center gap-2 rounded-field border border-line px-3 py-1.5 text-body">
          <b className="w-5 tabular-nums">{i + 1}</b><span className="min-w-0 flex-1">{q.options[p]}</span>
          <Button type="button" size="bar" variant="glass" aria-label={`Đưa «${q.options[p]}» lên`} disabled={locked || i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
          <Button type="button" size="bar" variant="glass" aria-label={`Đưa «${q.options[p]}» xuống`} disabled={locked || i === a.choice.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
        </li>))}
    </ol>)
}

function Match({ q, a, set, locked }: { q: QuizItem; a: QuizAnswer; set: (a: QuizAnswer) => void; locked: boolean }) {
  return (
    <ul aria-label="Nối cặp" className="flex flex-col gap-2">
      {q.left.map((l, i) => (
        <li key={i} className="grid items-center gap-2 sm:grid-cols-2"><span className="text-body">{l}</span>
          <select aria-label={`Nối với ${l}`} className={fieldCls} disabled={locked} value={a.choice[i]} onChange={(e) => set({ ...a, choice: a.choice.map((x, k) => (k === i ? Number(e.target.value) : x)) })}>
            <option value={-1}>Chọn</option>{q.options.map((o, p) => <option key={p} value={p} disabled={a.choice.includes(p) && a.choice[i] !== p}>{o}</option>)}
          </select></li>))}
    </ul>)
}

/** The right answer in words, for the kinds that do not mark it in place. */
function Solution({ q }: { q: QuizItem }) {
  const s = q.state!.solution!
  const text = q.kind === 'order' ? s.choice.map((p) => q.options[p]).join(' → ') : q.kind === 'match' ? s.choice.map((p, i) => `${q.left[i]} – ${q.options[p]}`).join('; ')
    : q.kind === 'true_false' ? (s.truth ? 'Đúng' : 'Sai') : q.kind === 'fill' || q.kind === 'open' || q.kind === 'speak' ? s.text : ''
  return (
    <div className="flex flex-col gap-1 rounded-field bg-surface-2 p-3 text-body">
      {text && <p><b className="font-semibold">{q.kind === 'open' || q.kind === 'speak' ? 'Câu trả lời mẫu: ' : 'Đáp án: '}</b>{text}</p>}
      {s.explanation && <p className="text-ink-2">{s.explanation}</p>}
    </div>)
}

export function Ask({ q, n, total, busy, error, onAnswer, onSpeak, onNext, onLater, full }: { full?: boolean; q: QuizItem; n: number; total: number; busy: boolean; error: unknown; onAnswer: (a: QuizAnswer) => void; onSpeak: (audio: Blob) => void; onNext: () => void; onLater: () => void }) {
  const [a, setA] = useState<QuizAnswer>(q.state?.answer ?? begin(q))
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => head.current?.focus(), [])
  const st = q.state
  const over = !!st?.done
  const graded = q.kind === 'open' || q.kind === 'speak'
  const grading = !!st?.grading
  const locked = over || grading
  const [slow, setSlow] = useState(false)
  const [noMic, setNoMic] = useState(false)
  useEffect(() => {
    if (!grading) return
    const t = setTimeout(() => setSlow(true), GRADING_WAIT_MS)
    return () => { clearTimeout(t); setSlow(false) }
  }, [grading])
  // A way on only when the student is stuck: a question that can be answered is not one to be passed over.
  const stuck = !over && ((grading && slow) || (q.kind === 'speak' && noMic) || !!error)
  const left = q.max_tries - (st?.tries ?? 0)
  const send = (e: FormEvent) => { e.preventDefault(); if (!locked && ready(q, a)) onAnswer(a) }
  return (
    <form onSubmit={send} aria-label="Câu hỏi" className={clsx('z-10 flex flex-col gap-3 rounded-field border border-line bg-surface p-4', full && 'max-h-full w-full max-w-2xl overflow-auto')}>
      <div className="flex items-center gap-2"><Badge tone="accent">Câu {n}/{total}</Badge>{q.points != null && <Badge tone="ai">{q.points} điểm · AI chấm{q.pass_at != null && `, đạt từ ${q.pass_at}`}</Badge>}{q.max_tries > 1 && !locked && <span className="text-footnote text-ink-2">Còn {left} lượt trả lời</span>}</div>
      {q.lead && <p className="text-body text-ink-2">{q.lead}</p>}
      <h3 ref={head} tabIndex={-1} className="text-title3 outline-none">{q.prompt}</h3>
      {(q.kind === 'single' || q.kind === 'multi') && <Choice q={q} a={a} set={setA} locked={over} />}
      {q.kind === 'order' && <Order q={q} a={a} set={setA} locked={over} />}
      {q.kind === 'match' && <Match q={q} a={a} set={setA} locked={over} />}
      {q.kind === 'true_false' && (
        <div role="radiogroup" aria-label="Đúng hay sai" className="grid grid-cols-2 gap-2">{([[true, 'Đúng'], [false, 'Sai']] as const).map(([v, label]) => (
          <button key={label} type="button" role="radio" aria-checked={a.truth === v} disabled={over} onClick={() => setA({ ...a, truth: v })}
            className={clsx('press min-h-11 rounded-field border text-body', a.truth === v ? 'border-accent bg-accent-soft font-semibold' : 'border-line')}>{label}</button>))}</div>)}
      {q.kind === 'fill' && <input aria-label="Điền vào chỗ trống" autoComplete="off" className={fieldCls} value={a.text} maxLength={200} disabled={over} onChange={(e) => setA({ ...a, text: e.target.value })} />}
      {q.kind === 'open' && <textarea aria-label="Câu trả lời của em" className={textareaCls} value={a.text} maxLength={2000} disabled={locked} onChange={(e) => setA({ ...a, text: e.target.value })} />}
      {q.kind === 'speak' && q.passage && <blockquote className="rounded-field bg-surface-2 p-3 text-body whitespace-pre-wrap">{q.passage}</blockquote>}
      {q.kind === 'speak' && !locked && <Recorder key={st?.tries ?? 0} maxS={q.max_s ?? 60} busy={busy} onSend={onSpeak} onNoMic={() => setNoMic(true)} />}
      <div role="status" aria-live="polite">
        {grading && <p className="font-semibold">AI đang chấm câu trả lời của em…<span className="block font-normal text-ink-2">{slow ? 'Chấm lâu hơn bình thường. Em cứ đi tiếp, điểm sẽ có sau.' : 'Điểm hiện ở đây sau ít giây.'}</span></p>}
        {st?.problem && !grading && <p className="font-semibold text-bad">{st.problem}</p>}
        {st && !grading && st.correct === true && <p className="flex items-center gap-1.5 font-semibold text-ok"><Check className="size-4" aria-hidden />{graded ? 'Đạt rồi!' : 'Đúng rồi!'}</p>}
        {st && !grading && st.correct === false && <p className="flex items-center gap-1.5 font-semibold text-bad"><X className="size-4" aria-hidden />{graded
          ? (over ? 'Chưa đạt. Em xem câu trả lời mẫu nhé.' : `Chưa đạt${q.pass_at != null ? ` (cần ${q.pass_at} điểm)` : ''}, em làm lại nhé.`)
          : (over ? 'Chưa đúng. Em xem đáp án nhé.' : 'Chưa đúng, em thử lại nhé.')}</p>}
        {st?.grade && !grading && <p><b className="font-semibold">Điểm AI chấm: {st.grade.score}/{st.grade.points}</b>{st.grade.feedback && <span className="block">{st.grade.feedback}</span>}</p>}
      </div>
      {st?.solution && <Solution q={q} />}
      {st?.solution?.follow && <p className="text-body">{st.solution.follow}</p>}
      {!!error && <p role="alert" className="text-footnote text-bad">{explain(error)}</p>}
      {over ? <Button key="next" type="button" variant="primary" size="lg" onClick={onNext}>Xem tiếp</Button>
        : q.kind !== 'speak' && !grading && <Button key="send" type="submit" variant="primary" size="lg" busy={busy} disabled={!ready(q, a)}>{graded && st?.correct === false ? 'Gửi lại' : 'Trả lời'}</Button>}
      {stuck && <Button key="later" type="button" size="lg" onClick={onLater}>{grading ? 'Xem tiếp, điểm có sau' : 'Để sau'}</Button>}
    </form>)
}

export function QuizPlayer({ lessonId, name, src, media, asked, view, mustWatch }: { lessonId: string; name: string; src: string; media: 'video' | 'audio'; asked: boolean; view?: LessonWatch | null; mustWatch?: MustWatch | null }) {
  const q = useStudentQuiz(lessonId, asked)
  const send = useAnswer(lessonId)
  const speak = useSpeak(lessonId)
  const el = useRef<HTMLMediaElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [live, setLive] = useState<LessonWatch | null>(view ?? null)
  const onReport = (r: LessonWatch) => { setLive(r); if (r.reach != null) reach.current = Math.max(reach.current, r.reach) }
  const must = mustWatch ?? null
  const owes = !!must && !(live?.met ?? must.met)  // missed the day and not yet at 85%: no skipping ahead, no fast speed
  const locked = !!must  // the lock stays on after: the recording is still the one they had to watch
  const reach = useRef(Math.max(mustWatch?.reach ?? 0, view?.position ?? 0))  // the furthest second played, kept by the server: seeking anywhere before it is fine, past it (plus a little) is put back
  const watch = useWatch(lessonId, el, onReport)  // WP65: what was really played, for the teacher and for «Xem tiếp»
  const [resumed, setResumed] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [later, setLater] = useState(NONE)  // put off, in this viewing only
  // Full screen is the whole player (the video and the question over it), not the browser's own full screen of the <video> alone, where
  // nothing else can show: a question would be hidden behind it.
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(!!box.current && document.fullscreenElement === box.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const toggleFull = () => {
    if (document.fullscreenElement) { void document.exitFullscreen?.().catch(() => undefined); return }
    const b = box.current
    if (b?.requestFullscreen) void b.requestFullscreen().catch(() => undefined)
    else (el.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.()  // iPhone: only the video can; a question takes it out (below)
  }
  const items = q.data?.items ?? []
  const open = items.find((x) => x.id === openId) ?? null

  const check = () => {
    const v = el.current
    if (!v) return
    const t = v.currentTime
    const due = dueAt(items, t, later)
    if (due || openId) {  // asked now, or still on screen: the recording waits
      v.pause()
      const want = due && !openId ? due : items.find((x) => x.id === openId)
      if (want && Math.abs(t - want.at) > 0.5 && t > want.at) v.currentTime = want.at
      if (due && !openId) {
        // the player's own full screen keeps going: the question shows in it. The browser's full screen of the video alone (Firefox's own
        // button, an iPhone) cannot show it, so that one is left.
        if (document.fullscreenElement && document.fullscreenElement !== box.current) void document.exitFullscreen?.().catch(() => undefined)
        ;(v as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean; webkitExitFullscreen?: () => void }).webkitExitFullscreen?.()
        setOpenId(due.id)
      }
      return
    }
    const to = skipTo(items, t, later)
    if (to != null) { v.currentTime = Math.min(to, Number.isFinite(v.duration) ? v.duration : to); reach.current = Math.max(reach.current, v.currentTime) }
  }
  const next = (aside = later) => {
    const v = el.current
    if (!open) return
    send.reset()
    speak.reset()
    setOpenId(null)
    if (!v) return
    const to = after(open)
    v.currentTime = Math.min(to, Number.isFinite(v.duration) ? v.duration : to)
    reach.current = Math.max(reach.current, v.currentTime)
    const more = dueAt(items, to, aside)  // another question at the very same place
    if (more) setOpenId(more.id)
    else void v.play()?.catch(() => undefined)
  }
  const putOff = () => { if (!open) return; const aside = new Set(later).add(open.id); setLater(aside); next(aside) }
  const comeBack = (x: QuizItem) => {
    setLater(new Set([...later].filter((id) => id !== x.id)))
    send.reset()
    speak.reset()
    const v = el.current
    if (v) { v.pause(); v.currentTime = x.at }
    setOpenId(x.id)
  }

  if (asked && q.isPending) return <Loading />
  if (asked && q.isError) return <ErrorBox onRetry={() => q.refetch()}>Chưa tải được câu hỏi của bài giảng.</ErrorBox>
  const tooFar = () => { const v = el.current; if (locked && v && v.currentTime > reach.current + SEEK_SLACK_S) v.currentTime = reach.current }
  const common = { controls: media === 'audio', preload: 'metadata', src, onRateChange: () => { const v = el.current; if (locked && v && v.playbackRate > 1) v.playbackRate = 1 },
    onTimeUpdate: () => { const v = el.current; if (v && !v.seeking && !v.paused && v.currentTime > reach.current && v.currentTime - reach.current < 2.5) reach.current = v.currentTime; watch.onTimeUpdate(); check() },
    onSeeking: () => { tooFar(); watch.onSeeking(); check() },
    onSeeked: watch.onSeeked, onPlay: () => { watch.onPlay(); check() }, onPause: watch.onPause, onEnded: () => { watch.onEnded(); check() }, onLoadedMetadata: watch.onLoadedMetadata } as const
  const resume = view && !view.done && view.position > 10 && !resumed ? view.position : null
  const goOn = () => { const v = el.current; setResumed(true); if (!v || resume === null) return; v.currentTime = resume; void v.play()?.catch(() => undefined) }
  const answered = items.filter((x) => x.state?.done).length
  const putAside = open ? [] : items.filter((x) => later.has(x.id) && !x.state?.done)
  return (
    <div className="flex flex-col gap-2">
      <div ref={box} aria-label={full ? 'Bài giảng toàn màn hình' : undefined}
        className={clsx('relative grid [&>*:not(button)]:col-start-1 [&>*:not(button)]:row-start-1', full ? 'h-full w-full place-items-center overflow-auto bg-black p-4' : 'items-start')}>
        <div inert={!!open} className={clsx('relative', open && 'invisible', full && 'flex h-full w-full items-center justify-center')}>
          {media === 'video' ? <video ref={(v) => { el.current = v }} playsInline disablePictureInPicture {...common} aria-label={`Video ${name}`}
            onClick={() => { const v = el.current; if (v) { if (v.paused) void v.play()?.catch(() => undefined); else v.pause() } }}
            onDoubleClick={toggleFull} className={clsx('w-full cursor-pointer bg-ink', full ? 'h-full object-contain' : 'aspect-video rounded-field')} />
            : <audio ref={(v) => { el.current = v }} controlsList={locked ? 'noplaybackrate' : undefined} {...common} aria-label={`Ghi âm ${name}`} className="w-full" />}
          {media === 'video' && <PlayerBar el={el} full={full} onFull={toggleFull} noSpeed={locked}
            limit={owes ? Math.max(reach.current, 0) : null} marks={items.map((x, i) => ({ at: x.at, done: !!x.state?.done, label: `Câu hỏi ${i + 1}${x.state?.done ? ' (đã trả lời)' : ''} · ${mmss(x.at)}` }))} />}
        </div>
        {open && <Ask key={open.id} full={full} q={open} n={items.indexOf(open) + 1} total={items.length} busy={send.isPending || speak.isPending} error={send.error ?? speak.error} onSpeak={(audio) => speak.mutate({ id: open.id, audio })}
          onAnswer={(answer) => send.mutate({ id: open.id, answer })} onNext={() => next()} onLater={putOff} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {items.length > 0 ? <p className="text-footnote text-ink-2">Đã trả lời {answered}/{items.length} câu hỏi trong bài giảng.</p> : <span />}
        <span className="flex flex-wrap items-center gap-2">{resume !== null && <Button type="button" size="sm" variant="secondary" onClick={goOn}>Xem tiếp từ {mmss(resume)}</Button>}</span>
      </div>
      {putAside.length > 0 && (
        <ul aria-label="Câu để sau" className="flex flex-wrap items-center gap-2">{putAside.map((x) => (
          <li key={x.id}><Button type="button" size="sm" variant="secondary" onClick={() => comeBack(x)}>Mở lại câu {items.indexOf(x) + 1}{x.state?.grading ? ' (đang chấm)' : ''}</Button></li>))}</ul>)}
      {must && <p role="status" className={clsx('rounded-field px-3 py-2 text-footnote', owes ? 'bg-warn-soft text-ink' : 'bg-ok-soft text-ink')}>{owes
        ? `Em vắng buổi này nên cần xem lại ít nhất ${must.at}% bài giảng, xem liền mạch, không tua nhanh. Em đã xem ${live?.pct ?? 0}%.`
        : `Em đã xem đủ ${must.at}% bài giảng của buổi em vắng.`}</p>}
      {!must && live && <p className="text-caption text-ink-2">{live.done ? 'Em đã xem hết bài giảng này.' : `Em đã xem ${live.pct}% bài giảng.`}</p>}
      {items.some((x) => x.state?.grade) && (
        <ul aria-label="Điểm AI chấm" className="flex flex-col gap-1 text-footnote">{items.filter((x) => x.state?.grade).map((x) => (
          <li key={x.id}>{x.prompt}: <b className="font-semibold">{x.state!.grade!.score}/{x.state!.grade!.points}</b>{x.state!.grade!.feedback && ` · ${x.state!.grade!.feedback}`}</li>))}</ul>)}
    </div>)
}
