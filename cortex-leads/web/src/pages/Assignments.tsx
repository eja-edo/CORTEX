import { ArrowLeft, FileText, Paperclip, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useState } from 'react'
import { explain } from '../api/client'
import { useAiAssignment, useAssignmentDecision, useClassroomOptions, useClassKinds, useKindTemplates, useCreateAssignment, useCreateAndPost } from '../api/hooks'
import type { AssignmentDraft, AssignmentTemplate, Criterion, Material, MaterialIn } from '../api/types'
import { Badge, Button, Card, EqualRow, Field, Label, Notice, type Tone } from '../components/ui'
import { AttachedFiles, DriveAttach, SHARE } from './DriveAttach'
import { EditWork } from './ManageWork'
import { addPicked, AudienceFields, audienceReady, criteriaOf, CriteriaEditor, area, EVERYONE, field, NOW_MODE, rowsOf, toLocal, type Audience, type Row, type When, WhenFields, whenBody, whenReady } from './PostingFields'

const STATUS: Record<AssignmentDraft['status'], [string, Tone]> = { draft: ['Bản nháp', 'warn'], created: ['Đã tạo trên Classroom', 'ok'], rejected: ['Đã bỏ', 'neutral'], failed: ['Lỗi', 'bad'] }
const label = (x: Material) => x.title || (x.kind === 'drive' ? 'Tệp trên Drive' : x.kind === 'youtube' ? 'Video YouTube' : x.kind === 'form' ? 'Google Form' : x.url)

/** What the assignment asks: the brief, the rubric, the attachments and how it is checked. Shared by a draft and by a made assignment's page. */
export function AssignmentBody({ a }: { a: { description: string | null; max_points: number | null; criteria: Criterion[]; materials: Material[]; answer_key: string | null; check_prompt?: string | null; language: string | null } }) {
  const d = a
  const Section = ({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) => (
    <section className="flex flex-col gap-2.5"><div className="flex items-baseline justify-between gap-3"><h3 className="text-subhead font-semibold">{title}</h3>{aside && <span className="text-footnote text-ink-2">{aside}</span>}</div>{children}</section>)
  return (
    <div className="flex flex-col gap-6">
      <Section title="Đề bài">
        {d.description ? <p className="text-body leading-relaxed whitespace-pre-wrap">{d.description}</p> : <p className="text-subhead text-ink-2">Chưa có mô tả đề bài.</p>}
      </Section>
      <Section title="Thang điểm" aside={d.max_points !== null ? `Tổng ${d.max_points} điểm` : undefined}>
        {d.criteria.length === 0 ? <p className="text-subhead text-ink-2">Chưa có thang điểm.</p>
          : <ul className="flex flex-col overflow-hidden rounded-menu bg-fill">{d.criteria.map((c) => (
            <li key={c.id} className="row-sep flex items-start gap-3 px-4 py-3"><div className="min-w-0 flex-1"><div className="text-subhead font-medium">{c.label}</div>{c.descriptor && <div className="mt-0.5 text-footnote text-ink-2">{c.descriptor}</div>}</div>
              <span className="shrink-0 whitespace-nowrap text-subhead font-semibold tabular-nums">{c.points} <span className="font-normal text-ink-2">điểm</span></span></li>))}</ul>}
      </Section>
      {d.materials.length > 0 && <Section title="Tệp đính kèm">
        <ul className="flex flex-col overflow-hidden rounded-menu bg-fill">{d.materials.map((x, i) => <li key={i} className="row-sep flex items-center gap-2.5 px-4 py-3 text-subhead"><Paperclip className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="min-w-0 flex-1 truncate">{label(x)}</span>{x.kind === 'drive' && <span className="shrink-0 text-footnote text-ink-2">{SHARE[x.share]}</span>}</li>)}</ul></Section>}
      {(d.answer_key || d.check_prompt || d.language) && <Section title="Chấm bài" aside="Chỉ giáo viên thấy">
        <dl className="flex flex-col gap-3 rounded-menu bg-fill p-4 text-subhead">
          {d.answer_key && <div><dt className="text-footnote text-ink-2">Đáp án</dt><dd className="mt-0.5 whitespace-pre-wrap">{d.answer_key}</dd></div>}
          {d.check_prompt && <div><dt className="text-footnote text-ink-2">Cách kiểm tra</dt><dd className="mt-0.5 whitespace-pre-wrap">{d.check_prompt}</dd></div>}
          {d.language && <div><dt className="text-footnote text-ink-2">Bài nói</dt><dd className="mt-0.5">{d.language === 'en' ? 'Tiếng Anh' : d.language === 'vi' ? 'Tiếng Việt' : d.language}</dd></div>}
        </dl></Section>}
    </div>
  )
}

export function Draft({ d }: { d: AssignmentDraft }) {
  const decide = useAssignmentDecision()
  // the time and due date saved with the draft come back with it: approving without touching them keeps them
  const [when, setWhen] = useState<When>({ mode: d.scheduled ? 'schedule' : d.publish ? 'now' : 'draft', due: toLocal(d.due), scheduled: toLocal(d.scheduled) })
  const [saved, setSaved] = useState([d.due, d.scheduled])
  if (saved[0] !== d.due || saved[1] !== d.scheduled) {  // changed through Sửa: the boxes follow what is now saved
    setSaved([d.due, d.scheduled])
    setWhen((w) => ({ mode: d.scheduled ? 'schedule' : w.mode === 'schedule' ? (d.publish ? 'now' : 'draft') : w.mode, due: toLocal(d.due), scheduled: toLocal(d.scheduled) }))
  }
  const [editing, setEditing] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      <div><h2 className="text-headline">{d.title}</h2><div className="mt-1.5 flex flex-wrap gap-1.5">{d.course && <Badge tone="accent">Lớp {d.course}</Badge>}<Badge tone={STATUS[d.status][1]}>{STATUS[d.status][0]}</Badge>
        {d.origin === 'ai' && <Badge tone="ai">AI soạn</Badge>}{d.topic?.name && <Badge>Chủ đề: {d.topic.name}</Badge>}{d.assignees && <Badge>{d.assignees.length} học sinh</Badge>}</div></div>
      {editing && d.status === 'draft' ? <EditWork a={d} onDone={() => setEditing(false)} /> : <AssignmentBody a={d} />}
      {d.error && <Notice tone="bad">Lần tạo trước lỗi: {d.error}</Notice>}
      {d.status === 'draft' && !editing && <>
        <Notice tone="ai">Chưa có gì trên Classroom. Khi bạn duyệt, bài được tạo bằng ứng dụng này (nhờ vậy sau này chấm và ghi điểm được) cùng thang điểm trên.</Notice>
        <WhenFields value={{ ...when, due: when.due || '' }} onChange={setWhen} />
        {decide.isError && <Notice tone="bad">{explain(decide.error)}</Notice>}
        {decide.isSuccess && <Notice tone="ok">Đã xử lý.</Notice>}
        <div className="grid grid-cols-2 gap-2 [&>*]:w-full"><Button variant="primary" className="col-span-2" busy={decide.isPending} disabled={!whenReady(when)} onClick={() => decide.mutate({ id: d.id, action: 'approve', ...whenBody(when) })}>Duyệt và tạo trên Classroom</Button>
          <Button onClick={() => setEditing(true)}>Sửa</Button>
          <Button variant="danger" busy={decide.isPending} onClick={() => decide.mutate({ id: d.id, action: 'reject' })}>Bỏ</Button></div></>}
    </div>
  )
}

/** Two steps: choose a kind of class, then one of its ready-made assignments. Choosing one hands it to the form, which fills its boxes. */
function TemplatePicker({ onPick }: { onPick: (t: AssignmentTemplate) => void }) {
  const kinds = useClassKinds()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState('')
  const [done, setDone] = useState<{ name: string; kind: string } | null>(null)
  const list = kinds.data?.items ?? []
  const current = list.find((k) => k.id === kind) ?? list.find((k) => k.templates > 0) ?? list[0]
  const templates = useKindTemplates(current?.id ?? '')
  const items = templates.data?.items ?? []
  const any = list.some((k) => k.templates > 0)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={kinds.isPending || !any} onClick={() => setOpen(!open)} aria-expanded={open}><FileText aria-hidden />Chọn bài tập mẫu</Button>
        {done && <span className="text-footnote text-ok">Đã điền từ {done.name} ({done.kind}). Xem lại rồi sửa tiếp.</span>}
        {kinds.data && !any && <span className="text-footnote text-ink-2">Chưa có bài tập mẫu nào. <Link to="/templates" className="font-semibold text-accent">Tạo bài tập mẫu</Link></span>}
        {kinds.isError && <span className="text-footnote text-bad">Chưa lấy được danh sách bài tập mẫu.</span>}
      </div>
      {open && current && <div className="flex flex-col gap-3 rounded-menu bg-surface-2 p-4">
        <div className="flex flex-col gap-1.5"><Label>1. Chọn loại lớp</Label>
          <EqualRow wrap className="[&>*]:truncate sm:!grid-flow-row sm:!grid-cols-3"><span role="radiogroup" aria-label="Loại lớp" className="contents">{list.map((k) => (
            <Button key={k.id} type="button" role="radio" size="sm" variant={k.id === current.id ? 'tinted' : 'secondary'} aria-checked={k.id === current.id} onClick={() => setKind(k.id)}>{k.name}</Button>))}</span></EqualRow></div>
        <div className="flex flex-col gap-1.5"><Label>2. Chọn bài tập · {current.name} ({current.templates} bài)</Label>
          {templates.isPending && <p className="text-footnote text-ink-2">Đang tải…</p>}
          {templates.isError && <p className="text-footnote text-bad">Chưa lấy được bài tập của loại này.</p>}
          {templates.data && items.length === 0 && <p className="text-footnote text-ink-2">Loại lớp này chưa có bài tập mẫu.</p>}
          {items.length > 0 && <ul aria-label="Bài tập mẫu" className="card flex max-h-64 flex-col overflow-y-auto">
            {items.map((t) => <li key={t.id} className="row-sep"><button onClick={() => { onPick(t); setDone({ name: t.name, kind: current.name }); setOpen(false) }} className="press-soft flex min-h-12 w-full flex-col items-start justify-center gap-0.5 px-4 py-2.5 text-left text-subhead hover:bg-fill/60">
              <b className="font-semibold">{t.name}</b><span className="text-footnote text-ink-2">{[t.title, t.max_points !== null && `${t.max_points} điểm`].filter(Boolean).join(' · ')}</span></button></li>)}</ul>}</div>
      </div>}
    </div>
  )
}


/** A full page for a new assignment: what students see on the left, how and to whom it goes out on the right. */
/** What «Đăng» does, in the words of the «Đăng khi nào» choice. */
const POST_LABEL: Record<When['mode'], string> = { now: 'Đăng', draft: 'Tạo trên Classroom (chưa đăng)', schedule: 'Hẹn giờ đăng' }

export function Compose({ sources, onDone, onCancel, day }: { sources: { id: string; label: string }[]; onDone: () => void; onCancel?: () => void; day?: { id: string; title: string } }) {
  const create = useCreateAssignment()
  const post = useCreateAndPost()
  const ai = useAiAssignment()
  const [source, setSource] = useState(sources[0]?.id ?? '')
  const options = useClassroomOptions(source, Boolean(source))
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [points, setPoints] = useState('10')
  const [language, setLanguage] = useState('')
  const [answerKey, setAnswerKey] = useState('')
  const [checkPrompt, setCheckPrompt] = useState('')
  const [rows, setRows] = useState<Row[]>([{ label: '', points: '', descriptor: '' }])
  const [files, setFiles] = useState<MaterialIn[]>([])
  const [when, setWhen] = useState<When>(NOW_MODE)
  const [aud, setAud] = useState<Audience>(day ? { ...EVERYONE, topic: day.title } : EVERYONE)  // a day's work is filed under the day's topic
  const [topic, setTopic] = useState('')
  const [level, setLevel] = useState('')
  const [minutes, setMinutes] = useState('20')
  const criteria: Criterion[] = criteriaOf(rows)
  const sum = criteria.reduce((a, c) => a + c.points, 0)
  const ok = source && title.trim() && description.trim().length >= 10 && criteria.length > 0 && Math.abs(sum - (parseFloat(points) || 0)) < 0.01 && whenReady(when) && audienceReady(aud)
  /** Only the boxes the template has a value for change, so what was typed already is not wiped by an empty one. */
  const fill = (t: AssignmentTemplate) => {
    if (t.title) setTitle(t.title)
    if (t.description) setDescription(t.description)
    if (t.max_points !== null) setPoints(String(t.max_points))
    if (t.criteria.length) setRows(rowsOf(t.criteria))
    if (t.answer_key) setAnswerKey(t.answer_key)
    if (t.check_prompt) setCheckPrompt(t.check_prompt)
    if (t.language) setLanguage(t.language)
    if (t.topic_name && !day) setAud((a) => ({ ...a, topic: t.topic_name! }))  // inside a lesson day the topic is the day's
    if (t.materials.length) setFiles(t.materials.map((x) => ({ url: x.url, title: x.title ?? '', share: x.share })))
  }
  const body = () => ({ class_id: source, title: title.trim(), description: description.trim(), max_points: parseInt(points), criteria, answer_key: answerKey.trim() || null, check_prompt: checkPrompt.trim() || null, language: language || null, materials: files.filter((f) => f.url.trim()).map((f) => ({ ...f, url: f.url.trim() })), ...whenBody(when), topic_name: aud.topic.trim() || null, assignees: aud.some ? aud.students : [], ...(day ? { session_id: day.id } : {}) })
  const save = () => create.mutate(body(), { onSuccess: onDone })
  const postNow = () => post.mutate(body(), { onSuccess: onDone })
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        {onCancel && <Button variant="ghost" onClick={onCancel}><ArrowLeft aria-hidden />Bài tập</Button>}
        <h2 className="text-title2">Soạn bài tập mới{day && <span className="text-ink-2"> · {day.title}</span>}</h2></div>
      <Card className="flex flex-col gap-3 p-4 ring-1 ring-ai/25 sm:p-5">
        <div className="flex flex-wrap items-center gap-2"><Sparkles className="size-4 text-ai" aria-hidden /><Label>Nhờ AI soạn bản nháp</Label><span className="min-w-0 flex-1 text-footnote text-ink-2">· tuỳ chọn: AI viết đề và thang điểm, bạn sửa lại rồi mới duyệt</span></div>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto_auto] sm:items-center">
          <input aria-label="Chủ đề" placeholder="Chủ đề hoặc mục tiêu, ví dụ: thì hiện tại hoàn thành" value={topic} onChange={(e) => setTopic(e.target.value)} className={field} />
          <div><input aria-label="Trình độ" placeholder="Trình độ (A1, lớp 6…)" value={level} onChange={(e) => setLevel(e.target.value)} className={field} /></div>
          <span className="flex items-center gap-1.5"><div className="w-20"><input aria-label="Số phút" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={field} /></div><span className="text-footnote text-ink-2">phút</span></span>
          <Button busy={ai.isPending} disabled={!source || topic.trim().length < 3} onClick={() => ai.mutate({ class_id: source, topic: topic.trim(), level, minutes: parseInt(minutes) || 20, ...(day ? { session_id: day.id } : {}) }, { onSuccess: onDone })}>Soạn bản nháp</Button></div>
        {ai.isError && <Notice tone="bad">{explain(ai.error)}</Notice>}
      </Card>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-4 p-4 sm:p-5"><h3 className="text-headline">Hoặc tự soạn</h3>
          {sources.length > 1 && <select aria-label="Lớp" value={source} onChange={(e) => setSource(e.target.value)} className={field}>{sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}
          <TemplatePicker onPick={fill} />
          <input aria-label="Tiêu đề" placeholder="Tiêu đề" value={title} onChange={(e) => setTitle(e.target.value)} className={`${field} font-semibold`} />
          <textarea aria-label="Đề bài" placeholder="Đề bài cho học sinh" rows={6} value={description} onChange={(e) => setDescription(e.target.value)} className={area} />
          <hr className="border-line" />
          <Label>Tệp đính kèm</Label>
          <p className="-mt-2 text-footnote text-ink-2">Chọn tệp từ Google Drive của giáo viên.</p>
          <AttachedFiles files={files} setFiles={setFiles} />
          {files.length < 10 && <DriveAttach key={source} classId={source} onPick={(picked) => setFiles((cur) => addPicked(cur, picked))} />}
          <hr className="border-line" />
          <Label>Thang điểm</Label>
          <CriteriaEditor rows={rows} setRows={setRows} points={points} />
          <hr className="border-line" />
          <Label>Đáp án và cách kiểm tra</Label>
          <textarea aria-label="Đáp án" placeholder="Đáp án (tuỳ chọn): đáp án đúng, hoặc nội dung bài mẫu để so với bài học sinh nộp" rows={4} value={answerKey} onChange={(e) => setAnswerKey(e.target.value)} className={area} />
          <textarea aria-label="Cách kiểm tra" placeholder="Cách kiểm tra (tuỳ chọn): bảo AI so bài học sinh với đáp án thế nào, ví dụ: phải chép đủ các đoạn, đúng từng từ, bỏ qua dấu câu; ảnh chữ viết tay thì đọc kỹ rồi so" rows={3} value={checkPrompt} onChange={(e) => setCheckPrompt(e.target.value)} className={area} />
          <p className="-mt-2 text-footnote text-ink-2">Bài nộp là ảnh chụp thì AI nhìn thẳng vào ảnh và làm theo cách kiểm tra này.</p>
        </Card>
        <div className="flex flex-col gap-4 lg:sticky lg:top-4">
          <Card className="flex flex-col gap-4 p-4 sm:p-5">
            <label className="flex items-center justify-between gap-3 text-footnote text-ink-2"><span className="px-4">Tổng điểm</span><div className="w-24"><input aria-label="Tổng điểm" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} className={`${field} text-right`} /></div></label>
            <hr className="border-line" />
            <WhenFields value={when} onChange={setWhen} />
            <hr className="border-line" />
            <AudienceFields options={options.data} value={aud} onChange={setAud} fixedTopic={day?.title} />
            <hr className="border-line" />
            <Field label="Nếu học sinh nộp bài nói, các em nói bằng">
              <select aria-label="Ngôn ngữ bài nói" value={language} onChange={(e) => setLanguage(e.target.value)} className={field}><option value="">Tự nhận ra</option><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh</option></select></Field>
          </Card>
        </div>
      </div>
      <div className="glass sticky bottom-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-card p-3">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5 px-1">
          {create.isError && <Notice tone="bad">{explain(create.error)}</Notice>}
          {post.isError && <Notice tone="bad">{explain(post.error)}{(post.error as { saved?: boolean }).saved && ' Bản nháp đã được lưu: mở nó ở danh sách bài tập để đăng lại.'}</Notice>}
          {!ok && <p className="text-footnote text-ink-2">Cần có tiêu đề, đề bài (ít nhất 10 ký tự) và thang điểm cộng đúng bằng tổng điểm.</p>}
          <p className="text-footnote text-ink-2">«Lưu bản nháp»: giữ ở Cortex, duyệt sau. «{POST_LABEL[when.mode]}»: tạo trên Google Classroom ngay, theo mục Đăng khi nào.</p>
        </div>
        <EqualRow className="shrink-0 max-sm:w-full sm:min-w-64">{onCancel && <Button onClick={onCancel}>Huỷ</Button>}<Button busy={create.isPending} disabled={!ok || post.isPending} onClick={save}>Lưu bản nháp</Button><Button variant="primary" busy={post.isPending} disabled={!ok || create.isPending} onClick={postNow}>{POST_LABEL[when.mode]}</Button></EqualRow>
      </div>
    </div>
  )
}
