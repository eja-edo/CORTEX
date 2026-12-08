import clsx from 'clsx'
import { Download, ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { explain } from '../api/client'
import { useAskGrading, useGradeByHand, useGradeDecision, useGradeItem, useReadSubmission } from '../api/hooks'
import type { GradeDetail, GradeStatus, SubmissionFile } from '../api/types'
import { Time } from '../components/Time'
import { Badge, Button, EqualRow, ErrorBox, Label, Loading, Notice, textareaCls, type Tone } from '../components/ui'
import { field } from './PostingFields'

export const TONE: Record<GradeStatus, Tone> = { pending: 'neutral', queued: 'neutral', working: 'accent', proposed: 'warn', approved: 'ok', rejected: 'neutral', skipped: 'neutral', failed: 'bad' }
const KIND: Record<string, string> = { text: 'Văn bản', pdf: 'PDF', docx: 'Word', audio: 'Âm thanh (bản chép lời)', video: 'Video (chỉ lấy tiếng)', image: 'Ảnh chụp (chữ do máy đọc)' }
export const num = (x: number) => String(Math.round(x * 100) / 100)

function Decide({ d }: { d: GradeDetail }) {
  const decision = useGradeDecision(d.id)
  const p = d.proposal!
  const [scores, setScores] = useState<Record<string, string>>(Object.fromEntries(p.criteria.map((c) => [c.id, num(c.score)])))
  const [feedback, setFeedback] = useState(p.feedback)
    const total = p.criteria.reduce((a, c) => a + (parseFloat(scores[c.id]) || 0), 0)
  const bad = p.criteria.some((c) => { const v = parseFloat(scores[c.id]); return Number.isNaN(v) || v < 0 || v > c.points })
  const send = (action: 'approve' | 'reject') => decision.mutate(action === 'reject' ? { action } : { action, feedback, scores: Object.fromEntries(p.criteria.map((c) => [c.id, parseFloat(scores[c.id])])) })
  return (
    <div className="flex flex-col gap-3">
      <Label>Chấm theo thang điểm</Label>
      <div className="flex flex-col gap-2">
        {p.criteria.map((c) => (
          <div key={c.id} className="rounded-menu bg-surface-2 p-4 text-subhead">
            <div className="flex items-center gap-2"><b className="flex-1 font-semibold">{c.label}</b>
              <div className="w-24 shrink-0"><input aria-label={`Điểm ${c.label}`} inputMode="decimal" value={scores[c.id]} onChange={(e) => setScores({ ...scores, [c.id]: e.target.value })} className={`${field} text-right`} /></div>
              <span className="text-ink-2">/ {num(c.points)}</span></div>
            {c.proposed !== null && c.proposed !== c.score && <p className="mt-1.5 text-footnote text-bad">AI đề xuất {num(c.proposed)} nhưng dẫn chứng không có trong bài nên đặt lại {num(c.score)}.</p>}
            {c.quote && <p className="mt-1.5 text-footnote text-ink-2">“{c.quote}” {c.verified ? <Badge tone="ok">Có trong bài</Badge> : <Badge tone="bad">Không có trong bài</Badge>}</p>}
          </div>))}
      </div>
      <p className="text-headline">Tổng: {num(total)} / {num(p.max_points)}</p>
      <Label>Nhận xét cho học sinh</Label>
      <textarea aria-label="Nhận xét" value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} className={textareaCls} />
      <Notice tone={d.ours ? 'ai' : 'warn'}>{d.ours
        ? 'Duyệt là ghi điểm này lên Classroom và trả bài cho học sinh. Nhận xét chỉ lưu ở Cortex để giáo viên xem, học sinh không nhận được nhận xét qua Classroom.'
        : 'Bài này không do ứng dụng tạo nên Google không cho ghi điểm: điểm chỉ lưu ở đây, bạn tự nhập vào Classroom.'}</Notice>
      {decision.isError && <Notice tone="bad">{explain(decision.error)}</Notice>}
      <EqualRow className="glass sticky bottom-3 z-10 rounded-menu p-2">
        <Button variant="primary" busy={decision.isPending} disabled={bad} onClick={() => send('approve')}>Duyệt điểm</Button>
        <Button variant="danger" busy={decision.isPending} onClick={() => send('reject')}>Bỏ đề xuất</Button>
      </EqualRow>
    </div>
  )
}

const FILE_KIND: Record<SubmissionFile['kind'], string> = { text: 'Văn bản', pdf: 'PDF', docx: 'Word', image: 'Ảnh', audio: 'Ghi âm', video: 'Video', google: 'Slides / Sheets', link: 'Đường link', other: 'Tệp khác' }

/** One attachment, shown where the browser can show it; what it cannot is downloaded (and never run). */
function FileView({ f }: { f: SubmissionFile }) {
  if (!f.url) return <p className="text-footnote text-ink-2">Tệp này chưa mở được trong Cortex, hãy mở bài trên Classroom.</p>
  if (f.kind === 'link') return <a href={f.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-subhead text-accent">{f.url}<ExternalLink className="size-4" aria-hidden /></a>
  if (f.kind === 'image') return <img src={f.url} alt={`Ảnh bài làm: ${f.title}`} className="max-h-[32rem] w-full rounded-menu bg-fill object-contain" />
  if (f.kind === 'audio') return <audio controls preload="metadata" src={f.url} aria-label={`Nghe ${f.title}`} className="w-full" />
  if (f.kind === 'video') return <video controls preload="metadata" src={f.url} aria-label={`Xem ${f.title}`} className="aspect-video w-full rounded-menu bg-ink" />
  if (f.kind === 'pdf' || f.kind === 'google') return <iframe src={f.url} title={`Xem ${f.title}`} className="h-[32rem] w-full rounded-menu border-[0.5px] border-line bg-fill" />
  return <a href={f.url} download className="inline-flex items-center gap-1 text-subhead text-accent"><Download className="size-4" aria-hidden />Tải tệp về để xem</a>
}

/** What the student handed in, for a teacher's eyes: read with no model when the page opens it; every file can be opened here. */
function SubmissionWork({ d }: { d: GradeDetail }) {
  const read = useReadSubmission(d.id)
  const [open, setOpen] = useState(0)
  const unread = d.content === null && d.attachments.length === 0
  useEffect(() => { if (unread && d.status !== 'working') read.mutate() }, [d.id])  // eslint-disable-line react-hooks/exhaustive-deps
  const files = d.attachments
  const shown = files[Math.min(open, files.length - 1)]
  return (
    <section aria-label="Bài làm của học sinh" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><Label>Bài làm của học sinh</Label>
        <span className="flex items-center gap-2">
          <Button size="sm" variant="ghost" busy={read.isPending} onClick={() => read.mutate()}><RefreshCw aria-hidden />Đọc lại từ Classroom</Button>
          {d.link && <a href={d.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-footnote text-accent">Mở trên Classroom<ExternalLink className="size-3.5" aria-hidden /></a>}</span></div>
      {read.isError && <Notice tone="bad">{explain(read.error)}</Notice>}
      {read.data?.notes.map((x, i) => <Notice key={i} tone="warn">{x}</Notice>)}
      {read.isPending && unread ? <Loading /> : <p className="max-h-72 overflow-y-auto rounded-menu bg-fill p-4 text-subhead whitespace-pre-wrap">{d.content ?? (files.length ? '(bài nộp là tệp: xem bên dưới)' : '(chưa đọc được)')}</p>}
      {files.length > 0 && (
        <div className="flex flex-col gap-2">
          <div role="tablist" aria-label="Tệp đính kèm" className="flex flex-wrap gap-1.5">{files.map((f, i) => (
            <button key={`${f.title}-${i}`} role="tab" aria-selected={i === open} onClick={() => setOpen(i)}
              className={clsx('press-soft flex max-w-full items-center gap-1.5 rounded-field px-2.5 py-1 text-footnote', i === open ? 'bg-accent-soft text-accent' : 'bg-fill text-ink-2')}>
              <span className="truncate">{f.title}</span><span className="shrink-0 opacity-70">· {FILE_KIND[f.kind]}</span></button>))}</div>
          {shown && <FileView key={shown.url ?? shown.title} f={shown} />}
        </div>)}
    </section>)
}

/** The teacher grades it themselves (WP57): their marks per criterion and their words, no model. A suggestion, if there is one, fills the boxes. */
function ByHand({ d }: { d: GradeDetail }) {
  const save = useGradeByHand(d.id)
  const g = d.guide!
  const start = Object.fromEntries(g.criteria.map((c) => [c.id, d.proposal?.criteria.find((x) => x.id === c.id) ? num(d.proposal.criteria.find((x) => x.id === c.id)!.score) : '']))
  const [scores, setScores] = useState<Record<string, string>>(start)
  const [feedback, setFeedback] = useState(d.proposal?.feedback ?? '')
  const [write, setWrite] = useState<'none' | 'draft' | 'return'>(d.ours ? 'return' : 'none')
  const total = g.criteria.reduce((a, c) => a + (parseFloat(scores[c.id]) || 0), 0)
  const bad = g.criteria.some((c) => { const v = parseFloat(scores[c.id]); return Number.isNaN(v) || v < 0 || v > c.points })
  return (
    <section aria-label="Tự chấm" className="flex flex-col gap-3">
      <Label>Giáo viên tự chấm</Label>
      {g.answer_key && <div className="rounded-menu bg-surface-2 p-3 text-footnote"><b className="font-semibold">Đáp án:</b> <span className="whitespace-pre-wrap">{g.answer_key}</span></div>}
      <div className="flex flex-col gap-2">{g.criteria.map((c) => (
        <div key={c.id} className="rounded-menu bg-surface-2 p-3 text-subhead">
          <div className="flex items-center gap-2"><b className="flex-1 font-semibold">{c.label}</b>
            <div className="w-24 shrink-0"><input aria-label={`Điểm ${c.label}`} inputMode="decimal" placeholder="0" value={scores[c.id]} onChange={(e) => setScores({ ...scores, [c.id]: e.target.value })}
              aria-invalid={scores[c.id] !== '' && (Number.isNaN(parseFloat(scores[c.id])) || parseFloat(scores[c.id]) < 0 || parseFloat(scores[c.id]) > c.points)} className={`${field} text-right`} /></div>
            <span className="text-ink-2">/ {num(c.points)}</span></div>
          {c.descriptor && <p className="mt-1 text-footnote text-ink-2">{c.descriptor}</p>}
        </div>))}</div>
      <p className="text-headline">Tổng: {num(total)} / {num(g.max_points)}</p>
      <Label>Nhận xét</Label>
      <textarea aria-label="Nhận xét của giáo viên" value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} className={textareaCls} placeholder="Nhận xét cho học sinh (lưu ở Cortex)" />
      {d.ours ? (
        <div role="radiogroup" aria-label="Ghi điểm lên Classroom" className="flex flex-col gap-1.5 text-subhead">
          {([['return', 'Ghi điểm và trả bài cho học sinh'], ['draft', 'Ghi điểm nháp (học sinh chưa thấy)'], ['none', 'Chỉ lưu ở Cortex']] as const).map(([v, l]) => (
            <label key={v} className="flex items-center gap-2"><input type="radio" name={`write-${d.id}`} checked={write === v} onChange={() => setWrite(v)} />{l}</label>))}
        </div>) : <Notice tone="warn">Bài này tạo trên Classroom nên Google không cho Cortex ghi điểm: điểm chỉ lưu ở đây, bạn nhập vào Classroom.</Notice>}
      <p className="text-footnote text-ink-2">Classroom không nhận nhận xét qua ứng dụng: nhận xét chỉ lưu ở Cortex.</p>
      {save.isError && <Notice tone="bad">{explain(save.error)}</Notice>}
      <EqualRow className="glass sticky bottom-3 z-10 rounded-menu p-2">
        <Button variant="primary" busy={save.isPending} disabled={bad}
          onClick={() => save.mutate({ scores: Object.fromEntries(g.criteria.map((c) => [c.id, parseFloat(scores[c.id])])), feedback, write })}>Lưu điểm</Button>
      </EqualRow>
    </section>)
}

export function SubmissionDetail({ id }: { id: string }) {
  const q = useGradeItem(id)
  const ask = useAskGrading()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const d = q.data
  const p = d.proposal
  const before = d.previous?.at(-1)
  return (
    <div className="flex flex-col gap-4">
      <div><h2 className="text-headline">{d.student}</h2><p className="text-footnote text-ink-2">{d.work_title}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5"><Badge tone={TONE[d.status]}>{d.status_label}</Badge>{d.written && <Badge tone="ok">{d.decided_by === 'auto' ? 'Tự động ghi lên Classroom' : 'Đã ghi lên Classroom'}</Badge>}{!d.ours && <Badge>Chỉ gợi ý điểm</Badge>}{d.content_kind.map((k) => <Badge key={k} tone={k === 'audio' || k === 'video' || k === 'image' ? 'warn' : 'neutral'}>{KIND[k] ?? k}</Badge>)}</div></div>
      {d.reason && <Notice tone={d.status === 'failed' ? 'bad' : 'warn'}>{d.reason}</Notice>}
      {before && <Notice tone="warn">Học sinh đã nộp lại. Lần trước: {before.final ? <>đã duyệt {num(before.final.total)} / {num(before.final.max_points)}{before.written && ' (đã ghi lên Classroom)'}</> : 'đã bỏ đề xuất'}{before.decided_at && <> · <Time iso={before.decided_at} as="when" /></>}. Điểm cho bài mới chỉ có hiệu lực khi bạn quyết định.</Notice>}
      {d.status === 'pending' && <Notice tone="warn" action={<Button variant="primary" busy={ask.one.isPending} onClick={() => ask.one.mutate(d.id)}>Chấm bằng AI</Button>}>Lớp này để chế độ thủ công: AI chưa đọc bài này. Tự chấm bên dưới, hoặc bấm để nhờ AI chấm.</Notice>}
      {ask.one.isSuccess && <Notice tone="ok">Đã gửi cho AI, đề xuất điểm sẽ hiện sau ít phút.</Notice>}
      {ask.one.isError && <Notice tone="bad">{explain(ask.one.error)}</Notice>}
      {p && d.status === 'proposed' && <Notice tone="ai">Đề xuất của AI, chưa có hiệu lực. Chỉ khi bạn duyệt thì điểm mới được lưu.</Notice>}
      {p?.problems.map((x, i) => <Notice key={i} tone="warn">{x}</Notice>)}
      {p?.concerns.map((x, i) => <Notice key={`c${i}`} tone="warn">Lưu ý của AI: {x}</Notice>)}
      <SubmissionWork d={d} />
      {d.status === 'proposed' && p && <Decide key={d.id} d={d} />}
      {d.by_hand && d.status !== 'proposed' && <ByHand key={d.id} d={d} />}
      {d.final && <section><Label>Điểm đã duyệt</Label><p className="text-subhead"><b className="font-semibold">{num(d.final.total)} / {num(d.final.max_points)}</b>{d.final.manual && <> · <Badge>Giáo viên tự chấm</Badge></>} · {d.decided_by} · {d.decided_at && <Time iso={d.decided_at} as="when" />}</p><p className="text-subhead text-ink-2">{d.final.feedback}</p></section>}
    </div>
  )
}

/** A link in a team message names one submission: send the reader to its assignment with that submission open. */
export function GradingLink() {
  const { id } = useParams()
  const q = useGradeItem(id ?? null)
  if (!id) return <Navigate to="/classes" replace />
  if (q.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (q.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => q.refetch()} /></div>
  return <Navigate to={`/classes/${q.data.class_id}/assignments/${q.data.assignment_id}?item=${id}`} replace />
}
