import { ChevronDown, Pencil, Play, Plus, Scissors, Sparkles, Trash2 } from 'lucide-react'
import { Fragment, useState, type ReactNode, type RefObject } from 'react'
import { explain } from '../api/client'
import { useDecideQuestion, useDropVoice, useDraftQuiz, useLessonQuiz, usePublishQuiz, useQuizResults, useSaveQuestion, useSession } from '../api/hooks'
import type { AskedAs, LessonQuestion, QuestionKind, QuizMode, QuizResults, StudentWatch, VoiceAnswer } from '../api/types'
import { dateTime } from '../components/format'
import { Link } from 'react-router-dom'
import { Perm } from '../api/enums'
import { can } from '../components/can'
import { QUESTION_KIND } from '../components/questionKinds'
import { Shown, SpecEditor } from '../components/QuestionEditor'
import { Badge, Button, Field, Loading, Notice, Segmented, Tabs, fieldCls } from '../components/ui'

/* Câu hỏi trong video bài giảng (WP61). The AI finds where the teacher asked the class and drafts a question for each; the teacher edits, approves and
   lets the students have them. The recording is not changed: the student's player leaves the cut out, and withdrawing brings all of it back. */
export const ASKED_AS: Record<AskedAs, string> = { choose: 'đưa lựa chọn', yes_no: 'đúng hay sai', complete: 'nói dở để điền nốt', recall: 'nhắc lại kiến thức', list: 'kể ra', steps: 'hỏi thứ tự', pair: 'hỏi nghĩa, ghép cặp', explain: 'hỏi vì sao', produce: 'tự đặt câu, làm thử', read_aloud: 'bảo đọc to' }
const MODES: { id: QuizMode; label: string }[] = [{ id: 'auto', label: 'AI tự chọn' }, { id: 'same', label: 'Hỏi lại nguyên câu' }, { id: 'similar', label: 'Câu tương tự' }]

export const clock = (s: number) => {
  const r = Math.round(s * 10) / 10
  const [h, min, sec] = [Math.floor(r / 3600), Math.floor((r % 3600) / 60), Math.round((r % 60) * 10) / 10]
  return `${h ? `${h}:` : ''}${h ? String(min).padStart(2, '0') : min}:${sec < 10 ? '0' : ''}${sec}`
}
/** "1:05", "1:02:03.5" or plain seconds; null: not a time. */
export const seconds = (text: string) => {
  const parts = text.trim().replace(',', '.').split(':')
  if (parts.length > 3 || parts.some((p, i) => !(i === parts.length - 1 ? /^\d+(\.\d+)?$/ : /^\d+$/).test(p))) return null
  return parts.reduce((t, p) => t * 60 + Number(p), 0)
}
function Editor({ lessonId, q, at, onClose }: { lessonId: string; q?: LessonQuestion; at: number; onClose: () => void }) {
  const save = useSaveQuestion(lessonId)
  const [from, setFrom] = useState(clock(q?.at ?? at))
  const [to, setTo] = useState(q ? (q.cut_to != null ? clock(q.cut_to) : '') : '')
  const start = seconds(from)
  const end = to.trim() ? seconds(to) : null
  const badTime = start === null || (to.trim() !== '' && (end === null || end <= start))
  return (
    <SpecEditor title={q ? 'Sửa câu hỏi' : 'Thêm câu hỏi'} initial={q?.spec} video busy={save.isPending} error={save.isError ? save.error : null} blocked={badTime} onClose={onClose}
      top={<div className="grid grid-cols-2 gap-3">
        <Field label="Hỏi tại" hint="phút:giây"><input className={fieldCls} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Bỏ video tới" hint="để trống nếu không cắt"><input className={fieldCls} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>}
      notice={<>{q && q.answered > 0 && <Notice>Đã có {q.answered} em trả lời. Sửa nội dung câu hỏi sẽ xoá các câu trả lời đó; chỉ đổi mốc thời gian hoặc hướng dẫn chấm thì giữ.</Notice>}
        {badTime && <p className="text-footnote text-bad">Mốc thời gian chưa đúng (ví dụ 1:05, điểm hết cắt phải sau điểm hỏi).</p>}</>}
      onSave={(spec) => { if (start === null) return
        save.mutate({ ...(q ? { id: q.id } : {}), at: q && from === clock(q.at) ? q.at : start, cut_to: q?.cut_to != null && to === clock(q.cut_to) ? q.cut_to : end, spec }, { onSuccess: onClose }) }} />)
}


/** The rest, folded: what only the teacher and the AI read, and what is said around the question. */
function Details({ q }: { q: LessonQuestion }) {
  const s = q.spec
  const rows: [string, ReactNode][] = [
    ...(s.sample ? [['Câu trả lời mẫu', s.sample] as [string, ReactNode]] : []),
    ...(s.grade_prompt ? [['Cách chấm cho AI', s.grade_prompt] as [string, ReactNode]] : []),
    ...(s.explanation ? [['Giải thích', s.explanation] as [string, ReactNode]] : []),
    ...(s.follow ? [['Nối về video', s.follow] as [string, ReactNode]] : []),
    ...(q.quote ? [[`Giáo viên hỏi${q.asked_as ? ` (${ASKED_AS[q.asked_as]})` : ''}`, <q key="q" className="italic">{q.quote}</q>] as [string, ReactNode]] : []),
    ...(q.mode ? [['Cách hỏi lại', q.mode === 'same' ? 'Hỏi lại nguyên câu' : 'Câu tương tự'] as [string, ReactNode]] : []),
  ]
  if (!rows.length) return null
  return (
    <details className="group text-subhead">
      <summary className="press-soft inline-flex cursor-pointer list-none items-center gap-1 text-footnote font-semibold text-accent marker:hidden">Chi tiết<ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /></summary>
      <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">{rows.map(([k, v]) => (
        <Fragment key={k}><dt className="text-caption font-semibold text-ink-2 sm:pt-0.5">{k}</dt><dd className="text-footnote whitespace-pre-wrap">{v}</dd></Fragment>))}</dl>
    </details>)
}

function Item({ q, lessonId, canEdit, onEdit, seek }: { q: LessonQuestion; lessonId: string; canEdit: boolean; onEdit: () => void; seek: (s: number) => void }) {
  const decide = useDecideQuestion(lessonId)
  return (
    <li className="flex flex-col gap-2.5 rounded-menu bg-surface-2 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => seek(Math.max(0, q.at - 5))} aria-label={`Xem từ ${clock(q.at)}`}><Play aria-hidden />{clock(q.at)}</Button>
        {q.cut_to != null && <Badge tone="warn"><Scissors className="size-3" aria-hidden />bỏ tới {clock(q.cut_to)}</Badge>}
        <Badge tone="accent">{QUESTION_KIND[q.spec.kind]}</Badge>
        {q.status === 'approved' ? <Badge tone="ok">Đã duyệt</Badge> : <Badge tone="ai">AI soạn, chờ duyệt</Badge>}
        {q.answered > 0 && <span className="text-caption text-ink-2">{q.answered} em đã trả lời</span>}
        {canEdit && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {q.status === 'draft' && <Button size="sm" variant="primary" busy={decide.isPending && decide.variables?.action === 'approve'} onClick={() => decide.mutate({ id: q.id, action: 'approve' })}>Duyệt</Button>}
            <Button size="sm" onClick={onEdit}><Pencil aria-hidden />Sửa</Button>
            <Button size="sm" variant="ghost" busy={decide.isPending && decide.variables?.action === 'reject'} onClick={() => decide.mutate({ id: q.id, action: 'reject' })}><Trash2 aria-hidden />Bỏ</Button>
          </div>)}
      </div>
      {decide.isError && <span className="text-caption text-bad">{explain(decide.error)}</span>}
      <Shown s={q.spec} />
      <Details q={q} />
    </li>)
}

/** One student's open or spoken answer as the AI graded it: final and already shown to the student (no teacher step since 2026-12-01). */
function Voice({ v, lessonId, canEdit }: { v: VoiceAnswer; lessonId: string; canEdit: boolean }) {
  const drop = useDropVoice(lessonId)
  const busy = v.status === 'queued' || v.status === 'working'
  const passed = v.final?.passed ?? (v.final ? v.final.score >= v.pass_at : null)
  return (
    <div className="mt-1 flex flex-col gap-2 rounded-field border border-line bg-surface p-3">
      {!v.written && (v.has_audio ? <audio controls preload="none" src={`/api/v1/lessons/${lessonId}/quiz/voices/${v.id}/audio`} aria-label="Bản ghi âm của học sinh" className="w-full" /> : <p className="text-caption text-ink-2">Bản ghi âm đã xoá.</p>)}
      {v.transcript && !v.written && <p className="text-caption text-ink-2">Máy nghe được: <q className="italic">{v.transcript}</q></p>}
      {busy && <p role="status" className="text-caption text-ink-2">{v.written ? 'AI đang chấm…' : 'AI đang nghe và chấm…'}</p>}
      {v.error && <Notice tone="bad">{v.error}</Notice>}
      {v.final && <p className="flex flex-wrap items-center gap-1.5 text-subhead"><Badge tone="ai">AI chấm {v.final.score}/{v.points}</Badge><Badge tone={passed ? 'ok' : 'warn'}>{passed ? 'Đạt' : `Chưa đạt (cần ${v.pass_at})`}</Badge>
        {v.proposal?.match != null && <span className="text-caption text-ink-2">đọc khớp {v.proposal.match}% số từ</span>}</p>}
      {v.final?.feedback && <p className="text-footnote">Nhận xét học sinh thấy: {v.final.feedback}</p>}
      {v.proposal?.concerns.map((c) => <p key={c} className="text-caption text-ink-2">Lưu ý: {c}</p>)}
      {canEdit && v.has_audio && <Button size="sm" variant="ghost" className="self-start" busy={drop.isPending} onClick={() => drop.mutate(v.id)}><Trash2 aria-hidden />Xoá ghi âm</Button>}
      {drop.error && <span className="text-caption text-bad">{explain(drop.error)}</span>}
    </div>)
}

const triesOf = (k: QuestionKind) => (k === 'open' || k === 'speak' ? 3 : k === 'true_false' ? 1 : 2)  // as the server counts them (`questions.max_tries`)
type Answer = QuizResults['students'][number]['answers'][number]
type Cell = { mark: string; label: string; tone: string }

/** One question, one student: what the teacher needs at a glance. */
function cellOf(kind: QuestionKind, a: Answer | undefined): Cell {
  if (!a) return { mark: '–', label: 'Chưa làm', tone: 'text-ink-3' }
  if (a.voice && (a.voice.status === 'queued' || a.voice.status === 'working')) return { mark: '…', label: 'AI đang chấm', tone: 'text-ink-2' }
  const score = a.voice?.final ? ` ${a.voice.final.score}/${a.voice.final.points}` : ''
  if (a.correct === true) return { mark: `✓${score}`, label: a.tries > 1 ? `Đúng ở lần ${a.tries}${score && `, ${score.trim()}`}` : `Đúng${score && `, ${score.trim()}`}`, tone: 'text-ok' }
  if (a.correct === false) return a.tries >= triesOf(kind) ? { mark: `✗${score}`, label: `Sai, hết lượt${score && `, ${score.trim()}`}`, tone: 'text-bad' }
    : { mark: `↻${score}`, label: `Chưa đúng, còn ${triesOf(kind) - a.tries} lượt`, tone: 'text-warn' }
  return { mark: '·', label: 'Đã gửi, chưa có điểm', tone: 'text-ink-2' }
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** How much of the recording one student played, as a bar and a number. */
function Watched({ v, name }: { v: StudentWatch | null; name: string }) {
  if (!v) return <span aria-label={`${name}: chưa mở bài`} className="text-caption whitespace-nowrap text-ink-3">Chưa mở</span>
  return (
    <span aria-label={`${name}: đã xem ${v.pct}%`} className="flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-full bg-fill-2"><span className={`block h-full rounded-full ${v.done ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${v.pct}%` }} /></span>
      <span className={`text-caption font-semibold tabular-nums ${v.done ? 'text-ok' : ''}`}>{v.pct}%</span>
    </span>)
}

const finished = (kind: QuestionKind, a: Answer | undefined) => !!a && (a.correct === true || (a.correct === false && a.tries >= triesOf(kind)))

/** «Theo dõi học sinh»: every student of the class against this lesson's questions, one row each, one cell per question. A row opens to what
 *  the student answered and, for an open or spoken answer, the AI's grade. */
function Tracking({ lessonId, canEdit }: { lessonId: string; canEdit: boolean }) {
  const r = useQuizResults(lessonId, true)
  const [openId, setOpenId] = useState<string | null>(null)
  if (r.isPending) return <Loading />
  if (r.isError) return <Notice tone="bad">{explain(r.error)}</Notice>
  const { questions, students } = r.data
  if (students.length === 0) return <p className="text-subhead text-ink-2">Lớp chưa có học sinh.</p>
  const rows = students.map((s) => {
    const mine = new Map(s.answers.map((a) => [a.question_id, a]))
    const done = questions.filter((q) => finished(q.kind, mine.get(q.id))).length
    return { s, mine, done, right: questions.filter((q) => mine.get(q.id)?.correct === true).length }
  })
  const all = rows.filter((x) => x.done === questions.length).length
  const started = rows.filter((x) => x.s.answered > 0).length
  const watched = students.filter((x) => x.view?.done).length
  const tiles: [string, string][] = [[`${watched}/${students.length}`, 'em đã xem hết bài'], [`${students.filter((x) => !x.view).length}`, 'em chưa mở bài'],
    ...(questions.length ? [[`${all}/${students.length}`, 'em làm xong câu hỏi'], [`${started - all}`, 'em đang làm']] as [string, string][] : [])]
  return (
    <div className="flex flex-col gap-3">
      {!questions.length && <p className="text-footnote text-ink-2">Bài này chưa có câu hỏi nào được duyệt cho học sinh; bảng chỉ có phần đã xem.</p>}
      <div aria-label="Tổng quan" className="grid grid-cols-2 gap-2 sm:grid-cols-4">{tiles.map(([n, l]) => (
        <div key={l} className="flex flex-col rounded-menu bg-surface-2 px-3.5 py-2.5"><b className="text-title3 font-semibold tabular-nums">{n}</b><span className="text-caption text-ink-2">{l}</span></div>))}</div>
      <div className="overflow-x-auto rounded-menu border-[0.5px] border-line">
        <table aria-label="Theo dõi học sinh" className="w-full text-subhead">
          <thead><tr className="border-b-[0.5px] border-line bg-surface-2 text-left text-caption text-ink-2">
            <th scope="col" className="px-3 py-2 font-semibold">Học sinh</th>
            <th scope="col" className="px-3 py-2 font-semibold">Đã xem</th>
            {questions.map((q, i) => <th key={q.id} scope="col" title={q.prompt} className="px-2 py-2 text-center font-semibold whitespace-nowrap">Câu {i + 1}<span className="block font-normal">{clock(q.at)}</span></th>)}
            <th scope="col" className="px-3 py-2 text-right font-semibold">Tiến độ</th>
          </tr></thead>
          <tbody>{rows.map(({ s, mine, done, right }) => (
            <Fragment key={s.id}>
              <tr className="border-b-[0.5px] border-line last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <button type="button" aria-expanded={openId === s.id} onClick={() => setOpenId(openId === s.id ? null : s.id)} className="press-soft inline-flex items-center gap-1 font-semibold text-accent">
                    {s.name}<ChevronDown className={`size-4 transition-transform ${openId === s.id ? 'rotate-180' : ''}`} aria-hidden /></button></th>
                <td className="px-3 py-2"><Watched v={s.view} name={s.name} /></td>
                {questions.map((q) => { const c = cellOf(q.kind, mine.get(q.id)); return <td key={q.id} aria-label={`${s.name}, câu ${questions.indexOf(q) + 1}: ${c.label}`} title={c.label} className={`px-2 py-2 text-center font-semibold whitespace-nowrap tabular-nums ${c.tone}`}>{c.mark}</td> })}
                <td className="px-3 py-2 text-right whitespace-nowrap text-ink-2 tabular-nums">{done}/{questions.length} xong · {right} đúng</td>
              </tr>
              {openId === s.id && <tr><td colSpan={questions.length + 3} className="bg-surface-2 px-3 py-3">
                {s.view && <p className="mb-2 text-caption text-ink-2">Đã xem {mmss(s.view.watched_s)} / {mmss(s.view.to_watch_s)} · mở {s.view.opens} lần · tổng thời gian phát {mmss(s.view.spent_s)} · dừng ở {clock(s.view.position)} · lần cuối {dateTime(s.view.last_at)}</p>}
                {s.answers.length === 0 ? <p className="text-caption text-ink-2">Em chưa trả lời câu nào.</p> : (
                  <ul aria-label={`Câu trả lời của ${s.name}`} className="flex flex-col gap-3">{questions.filter((q) => mine.has(q.id)).map((q) => { const a = mine.get(q.id)!; return (
                    <li key={q.id} className="flex flex-col gap-0.5"><span className="text-caption text-ink-2">Câu {questions.indexOf(q) + 1} · {q.prompt}</span>
                      <span className={a.correct === true ? 'text-ok' : a.correct === false ? 'text-bad' : ''}>{a.text}{a.tries > 1 && <span className="text-ink-2"> · {a.tries} lần</span>}</span>
                      {a.voice && <Voice key={`${a.voice.id}-${a.voice.status}`} v={a.voice} lessonId={lessonId} canEdit={canEdit} />}</li>) })}</ul>)}
              </td></tr>}
            </Fragment>))}</tbody>
        </table>
      </div>
      <p className="text-caption text-ink-2">Đã xem: phần bài giảng em đã thật sự phát, không tính đoạn tua qua và đoạn cắt cho câu hỏi; đo việc phát, không đo được em có chú ý hay không. ✓ đúng · ↻ chưa đúng, còn lượt · ✗ sai, hết lượt · … AI đang chấm · – chưa làm. Câu tự luận và ghi âm kèm điểm AI chấm.</p>
    </div>)
}

export function LessonQuizPanel({ lessonId, canEdit, media }: { lessonId: string; canEdit: boolean; media: RefObject<HTMLMediaElement | null> }) {
  const q = useLessonQuiz(lessonId)
  const draft = useDraftQuiz(lessonId)
  const publish = usePublishQuiz(lessonId)
  // null until changed: the box starts from what the server offers (this lesson's last drafting, else the class's)
  const [modeSet, setMode] = useState<QuizMode | null>(null)
  const [maxSet, setMax] = useState<number | null>(null)
  const [editing, setEditing] = useState<LessonQuestion | 'new' | null>(null)
  const [part, setPart] = useState<'questions' | 'students'>('questions')
  const owner = can(useSession().data, Perm.SKILLS_MANAGE)
  if (!q.data) return <Loading />
  const d = q.data
  if (!canEdit && d.items.length === 0) return <section aria-label="Câu hỏi trong video"><p className="text-subhead text-ink-2">Bài này chưa có câu hỏi nào.</p></section>
  const busy = d.status === 'queued' || d.status === 'working'
  const approved = d.items.filter((x) => x.status === 'approved').length
  const waiting = d.items.length - approved
  const seek = (s: number, play = true) => { const m = media.current; if (m) { m.currentTime = s; m.scrollIntoView?.({ block: 'nearest' }); if (play) void m.play()?.catch(() => undefined) } }
  const setup = d.setup
  const named = (ks: QuestionKind[]) => ks.map((k) => QUESTION_KIND[k]).join(', ')
  const mode = modeSet ?? setup.mode
  const max = maxSet ?? setup.max_items
  return (
    <section aria-label="Câu hỏi trong video" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs tight value={part} onChange={setPart} tabs={[{ id: 'questions', label: 'Câu hỏi', count: d.items.length }, { id: 'students', label: 'Theo dõi học sinh' }]} />
        {canEdit && part === 'questions' && <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEditing('new')}><Plus aria-hidden />Thêm câu hỏi</Button>
          {d.published_at ? <Button busy={publish.isPending} onClick={() => publish.mutate(false)}>Thu hồi</Button>
            : <Button variant="primary" busy={publish.isPending} disabled={approved === 0} onClick={() => publish.mutate(true)}>Phát hành cho học sinh</Button>}
        </div>}</div>
      {part === 'students' ? <Tracking lessonId={lessonId} canEdit={canEdit} /> : <>
      <p className="text-caption text-ink-2">Đoạn thầy cô hỏi cả lớp được bỏ khi học sinh xem; thay vào đó câu hỏi hiện lên để em tự trả lời. Bản ghi gốc giữ nguyên.</p>
      {canEdit && d.ai && (
        <div className="flex flex-col gap-2.5 rounded-menu bg-surface-2 p-3.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <span className="flex items-center gap-1.5 text-subhead font-semibold"><Sparkles className="size-4 text-ai" aria-hidden />Soạn bằng AI</span>
            <Segmented label="Cách hỏi lại" options={MODES} value={mode} onChange={setMode} disabled={busy} />
            <label className="flex items-center gap-2 text-subhead whitespace-nowrap text-ink-2">Tối đa<input type="number" min={1} max={30} value={max} disabled={busy} onChange={(e) => setMax(Number(e.target.value))} className={`${fieldCls} w-16 text-center`} />câu</label>
            <Button className="sm:ml-auto" variant="primary" busy={busy || draft.isPending} disabled={!(max >= 1 && max <= 30)} onClick={() => draft.mutate({ max_items: max, mode })}><Sparkles aria-hidden />{d.drafted ? 'Soạn lại' : 'AI tìm đoạn hỏi và soạn'}</Button>
          </div>
          <p aria-label="Dạng câu hỏi AI dùng" className="text-caption text-ink-2">Dạng câu hỏi AI dùng: {named(setup.kinds)}{setup.prefer.length > 0 && <> · ưu tiên {named(setup.prefer)}</>}. {owner ? <> Đổi ở <Link to="/settings?tab=ai" className="font-semibold text-accent hover:underline">Cài đặt → AI</Link>, áp dụng cho mọi lớp.</> : ' Chủ trung tâm đổi trong Cài đặt → AI, áp dụng cho mọi lớp.'}{d.drafted && !busy && ' Soạn lại thay các câu chờ duyệt; câu đã duyệt hoặc tự thêm được giữ.'}</p>
          {busy && <p role="status" className="text-caption text-ink-2">AI đang tìm đoạn hỏi và soạn câu hỏi{!d.has_times && '. Bài này cần nghe lại để lấy mốc thời gian, có thể mất vài phút'}…</p>}
        </div>)}
      {d.error && <Notice tone="bad">{d.error}</Notice>}
      {(draft.isError || publish.isError) && <Notice tone="bad">{explain(draft.error ?? publish.error)}</Notice>}
      {d.published_at && <Notice tone="ok">Học sinh đang thấy {approved} câu hỏi.{waiting > 0 && ` ${waiting} câu chờ duyệt chưa hiện.`}</Notice>}
      {!d.published_at && approved > 0 && <Notice tone="warn">Đã duyệt {approved} câu nhưng học sinh chưa thấy: bấm «Phát hành cho học sinh» để câu hỏi hiện lên khi các em xem tới đoạn đó.</Notice>}
      {d.drafted && !busy && !d.error && !d.items.some((x) => x.origin === 'ai') && (d.seen.length === 0
        ? <p className="text-caption text-ink-2">AI không thấy chỗ nào thầy cô hỏi cả lớp trong bài này.</p>
        : <Notice>AI thấy thầy cô hỏi {d.seen.length} câu nhưng chưa soạn được câu nào. Xem lý do từng câu bên dưới; thầy cô có thể bấm Soạn lại, hoặc Thêm câu hỏi tại đúng chỗ đó.</Notice>)}
      {d.items.length > 0 && <ul aria-label="Danh sách câu hỏi" className="flex flex-col gap-2">{d.items.map((x) => <Item key={x.id} q={x} lessonId={lessonId} canEdit={canEdit} onEdit={() => setEditing(x)} seek={seek} />)}</ul>}
      {d.seen.length > 0 && (
        <details open={!d.items.length} className="rounded-menu bg-surface-2 px-3.5 py-2.5 text-subhead"><summary className="cursor-pointer">Thầy cô đã hỏi {d.seen.length} câu trong buổi, AI soạn được {d.seen.filter((x) => !x.why).length}</summary>
          <ul aria-label="Câu thầy cô đã hỏi" className="mt-2 flex flex-col gap-2">{d.seen.map((x, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2"><Button size="sm" variant="ghost" onClick={() => seek(x.at)} aria-label={`Nghe câu hỏi lúc ${clock(x.at)}`}><Play aria-hidden />{clock(x.at)}</Button>
              <q className="italic">{x.quote}</q><Badge>{ASKED_AS[x.asked_as]}</Badge>{x.why && <span className="text-caption text-ink-2">Bỏ qua: {x.why}</span>}
              {x.why && canEdit && <Button size="sm" onClick={() => { seek(x.at, false); setEditing('new') }}><Plus aria-hidden />Tự soạn tại đây</Button>}</li>))}</ul></details>)}
      </>}
      {editing && <Editor lessonId={lessonId} q={editing === 'new' ? undefined : editing} at={media.current?.currentTime ?? 0} onClose={() => setEditing(null)} />}
    </section>)
}
