import { Copy, Link2, Pencil, Plus, Search, Trash2, Unlink } from 'lucide-react'
import { useState } from 'react'
import { explain } from '../api/client'
import { Perm } from '../api/enums'
import { useCopySet, useDayPractice, useDropSetQuestion, useNewSet, useQuestionSets, useSaveSetQuestion, useSession, useTieSet, useUntieSet } from '../api/hooks'
import type { DayPractice, PracticeQuestion, QuestionSetRow, Rate } from '../api/types'
import { can } from '../components/can'
import { QUESTION_KIND } from '../components/questionKinds'
import { Shown, SpecEditor } from '../components/QuestionEditor'
import { Badge, Button, DialogActions, Empty, ErrorBox, Field, Loading, Modal, Notice, fieldCls } from '../components/ui'
import { ConfirmDialog } from './Classes'

/* WP69 — the practice of one lesson day (docs/PHIEU-ontap.md). The day's questions live in sets, which belong to the business: the same set
   can be tied to the matching day of many classes, so a teacher writes it once. Every day each student gets a short round, more from the days
   they get wrong, mixed with the others; the published questions of the day's recordings count too. */

type DaySetView = DayPractice['sets'][number]
const ORIGIN: Record<PracticeQuestion['origin'], string> = { teacher: 'Giáo viên soạn', video: 'Từ video', import: 'Nhập', ai: 'AI soạn' }

/** How this class answers a question the first time it is asked: what tells a teacher which question to look at again. */
export function RateBadge({ r }: { r: Rate }) {
  if (!r.asked || r.pct === null) return <Badge>Chưa có em nào làm</Badge>
  return <Badge tone={r.pct >= 80 ? 'ok' : r.pct >= 50 ? 'warn' : 'bad'}>Đúng ngay {r.pct}% · {r.asked} lượt</Badge>
}

function SetCard({ x, dayId, canWrite }: { x: DaySetView; dayId: string; canWrite: boolean }) {
  const [editing, setEditing] = useState<PracticeQuestion | 'new' | null>(null)
  const [dropping, setDropping] = useState<PracticeQuestion | null>(null)
  const [leaving, setLeaving] = useState(false)
  const save = useSaveSetQuestion()
  const drop = useDropSetQuestion()
  const untie = useUntieSet(dayId)
  const copy = useCopySet()
  const tie = useTieSet(dayId)
  const mayEdit = canWrite && x.editable
  // A set another class also uses, and this person may not change for them: the day swaps to their own copy of it.
  const own = () => copy.mutate(x.id, { onSuccess: (c) => tie.mutate(c.id, { onSuccess: () => untie.mutate(x.id) }) })
  return (
    <section aria-label={`Bộ câu ${x.name}`} className="card flex flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-callout font-semibold">{x.name}</h3>
        <Badge>{x.questions.length} câu</Badge>
        {!x.editable && <Badge tone="accent">Dùng chung</Badge>}
        {mayEdit && <Button size="sm" onClick={() => setEditing('new')}><Plus aria-hidden />Thêm câu</Button>}
        {canWrite && !x.editable && <Button size="sm" busy={copy.isPending || tie.isPending} onClick={own}><Copy aria-hidden />Tạo bản riêng</Button>}
        {canWrite && <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}><Unlink aria-hidden />Gỡ khỏi buổi</Button>}
      </header>
      {x.topic && <p className="text-footnote text-ink-2">{x.topic}</p>}
      {canWrite && !x.editable && <p className="text-footnote text-ink-2">Bộ này có lớp khác ngoài lớp của bạn đang dùng, nên chỉ quản lý mới sửa được. Tạo bản riêng để sửa cho buổi này.</p>}
      {(copy.isError || tie.isError) && <Notice tone="bad">{explain(copy.error ?? tie.error)}</Notice>}
      {x.questions.length === 0 ? <p className="text-subhead text-ink-2">Bộ chưa có câu nào.</p> : (
        <ol className="flex flex-col gap-3">{x.questions.map((q, i) => (
          <li key={q.id} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5 text-caption text-ink-2">
              <span className="font-semibold tabular-nums">Câu {i + 1}</span><Badge tone="accent">{QUESTION_KIND[q.spec.kind]}</Badge>
              <span>{ORIGIN[q.origin]}</span><RateBadge r={q.rate} />
              {mayEdit && <span className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" aria-label={`Sửa câu ${i + 1}`} onClick={() => setEditing(q)}><Pencil aria-hidden /></Button>
                <Button size="sm" variant="ghost" aria-label={`Bỏ câu ${i + 1}`} onClick={() => setDropping(q)}><Trash2 aria-hidden /></Button></span>}
            </div>
            <Shown s={q.spec} />
          </li>))}</ol>)}
      {editing && <SpecEditor title={editing === 'new' ? `Thêm câu vào ${x.name}` : 'Sửa câu ôn tập'} initial={editing === 'new' ? undefined : editing.spec}
        busy={save.isPending} error={save.isError ? save.error : null} onClose={() => { save.reset(); setEditing(null) }}
        notice={x.classes > 1 ? <Notice>Bộ này đang gắn với {x.classes} lớp; câu sửa ở đây đổi cho cả các lớp đó.</Notice> : undefined}
        onSave={(spec) => save.mutate({ id: editing === 'new' ? undefined : editing.id, setId: x.id, spec }, { onSuccess: () => setEditing(null) })} />}
      {dropping && <ConfirmDialog title="Bỏ câu này khỏi bộ?" question="Học sinh không được hỏi câu này nữa. Kết quả các em đã làm vẫn được giữ."
        busy={drop.isPending} error={drop.isError ? explain(drop.error) : null} onClose={() => setDropping(null)} onConfirm={() => drop.mutate(dropping.id, { onSuccess: () => setDropping(null) })} />}
      {leaving && <ConfirmDialog title={`Gỡ bộ ${x.name} khỏi buổi?`} question="Bộ câu vẫn còn trong thư viện và ở các buổi khác. Học sinh lớp này thôi ôn các câu đó cho buổi này."
        busy={untie.isPending} error={untie.isError ? explain(untie.error) : null} onClose={() => setLeaving(false)} onConfirm={() => untie.mutate(x.id, { onSuccess: () => setLeaving(false) })} />}
    </section>)
}

function SetRow({ x, busy, onTie }: { x: QuestionSetRow; busy: boolean; onTie: () => void }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <span className="min-w-0 flex-1"><span className="block truncate text-subhead font-medium">{x.name}</span>
        <span className="text-caption text-ink-2">{x.questions} câu{x.classes ? ` · ${x.classes} lớp đang dùng` : ''}{x.topic ? ` · ${x.topic}` : ''}</span></span>
      <Button size="sm" busy={busy} onClick={onTie}><Link2 aria-hidden />Gắn</Button>
    </li>)
}

/** Ties a set to the day: a new one, one of the library, or one used for a day of the same name in another class. */
function TieDialog({ dayId, title, tied, onClose }: { dayId: string; title: string; tied: Set<string>; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [name, setName] = useState(`Ôn tập ${title}`)
  const sets = useQuestionSets(q.trim())
  const make = useNewSet()
  const tie = useTieSet(dayId)
  const shown = (sets.data?.sets ?? []).filter((x) => !tied.has(x.id))
  return (
    <Modal title="Gắn bộ câu cho buổi" onClose={onClose} wide>
      <section aria-label="Tạo bộ mới" className="flex flex-col gap-2">
        <Field label="Tạo bộ mới" hint="Bộ thuộc về doanh nghiệp: lớp khác cùng nội dung gắn lại được, không phải soạn lại">
          <div className="flex gap-2"><input className={fieldCls} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            <Button variant="primary" busy={make.isPending || tie.isPending} disabled={!name.trim()}
              onClick={() => make.mutate({ name: name.trim() }, { onSuccess: (x) => tie.mutate(x.id, { onSuccess: onClose }) })}><Plus aria-hidden />Tạo và gắn</Button></div>
        </Field>
      </section>
      <section aria-label="Thư viện bộ câu" className="flex flex-col gap-2">
        <Field label="Hoặc chọn bộ có sẵn">
          <div className="relative"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <input aria-label="Tìm bộ câu" placeholder="Tìm theo tên" className={`${fieldCls} pl-8`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </Field>
        {sets.isPending ? <Loading /> : sets.isError ? <ErrorBox onRetry={() => sets.refetch()} /> : shown.length === 0
          ? <p className="text-subhead text-ink-2">{q ? 'Không có bộ nào khớp.' : 'Thư viện chưa có bộ nào khác.'}</p>
          : <ul className="flex max-h-72 flex-col divide-y-[0.5px] divide-line overflow-y-auto">{shown.map((x) => <SetRow key={x.id} x={x} busy={tie.isPending && tie.variables === x.id} onTie={() => tie.mutate(x.id, { onSuccess: onClose })} />)}</ul>}
      </section>
      {(make.isError || tie.isError) && <Notice tone="bad">{explain(make.error ?? tie.error)}</Notice>}
      <DialogActions><Button onClick={onClose}>Đóng</Button></DialogActions>
    </Modal>)
}

/** The "Luyện tập" tab of a lesson day. */
export function DayPracticePanel({ dayId }: { dayId: string }) {
  const me = useSession().data
  const p = useDayPractice(dayId)
  const tie = useTieSet(dayId)
  const [adding, setAdding] = useState(false)
  if (p.isPending) return <Loading />
  if (p.isError) return <ErrorBox onRetry={() => p.refetch()} />
  const d = p.data
  const canWrite = can(me, Perm.LESSONS_RELEASE)
  const total = d.sets.reduce((n, x) => n + x.questions.length, 0) + d.video_questions
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="accent" action={canWrite && <Button size="sm" variant="primary" onClick={() => setAdding(true)}><Plus aria-hidden />Gắn bộ câu</Button>}>
        Mỗi ngày học sinh có một lượt ôn khoảng 7 phút: câu của các buổi đã học, buổi nào các em sai nhiều thì hỏi nhiều hơn, câu sai được hỏi lại sau 1, 3, 7 ngày.
        {d.video_questions > 0 && <> {d.video_questions} câu hỏi trong video đã công bố của buổi cũng được dùng.</>}
      </Notice>
      {d.suggested.length > 0 && canWrite && (
        <section aria-label="Gợi ý" className="card flex flex-col gap-1 p-4">
          <h3 className="text-subhead font-semibold">Buổi cùng tên ở lớp khác đang dùng</h3>
          <ul className="flex flex-col divide-y-[0.5px] divide-line">{d.suggested.map((x) => <SetRow key={x.id} x={x} busy={tie.isPending && tie.variables === x.id} onTie={() => tie.mutate(x.id)} />)}</ul>
          {tie.isError && <Notice tone="bad">{explain(tie.error)}</Notice>}
        </section>)}
      {d.sets.length === 0
        ? <Empty>{total ? 'Buổi chưa có bộ câu riêng. ' : 'Buổi chưa có câu ôn tập. '}{canWrite ? 'Gắn một bộ câu để học sinh ôn lại nội dung buổi này.' : 'Giáo viên chưa gắn bộ câu nào cho buổi này.'}</Empty>
        : d.sets.map((x) => <SetCard key={x.id} x={x} dayId={dayId} canWrite={canWrite} />)}
      {adding && <TieDialog dayId={dayId} title={d.session.title} tied={new Set(d.sets.map((x) => x.id))} onClose={() => setAdding(false)} />}
    </div>)
}
