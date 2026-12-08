import clsx from 'clsx'
import { FileText, LayoutTemplate, ListChecks, Paperclip, Pencil, Plus, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { explain } from '../api/client'
import { useClassKinds, useCreateKind, useDeleteKind, useDeleteTemplate, useKindTemplates, useRenameKind, useSaveTemplate, useSession } from '../api/hooks'
import type { AssignmentTemplate, AssignmentTemplateIn, ClassKind, MaterialIn } from '../api/types'
import { can } from '../components/can'
import { Badge, Button, Card, DialogActions, ErrorBox, Field, Loading, Menu, Modal, Notice, Page } from '../components/ui'
import { ConfirmDialog } from './Classes'
import { AttachedFiles, DriveAttach } from './DriveAttach'
import { addPicked, area, CriteriaEditor, criteriaOf, field, rowsOf, type Row } from './PostingFields'
import { Perm } from '../api/enums'

const text = (v: string) => v.trim() || null
const SUGGESTED = ['IELTS', 'Thiếu nhi', 'Giao tiếp', 'Luyện thi vào 10']

/** A part of the form under its own heading. */
function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t-[0.5px] border-line pt-4 first:border-t-0 first:pt-0">
      <div><h3 className="text-subhead font-semibold">{title}</h3>{hint && <p className="text-footnote text-ink-2">{hint}</p>}</div>
      {children}
    </section>)
}

/** The form of one template: the same boxes as "Soạn bài tập", every one optional but the name. */
function TemplateForm({ kindId, t, onDone }: { kindId: string; t?: AssignmentTemplate; onDone: () => void }) {
  const save = useSaveTemplate()
  const [name, setName] = useState(t?.name ?? '')
  const [title, setTitle] = useState(t?.title ?? '')
  const [description, setDescription] = useState(t?.description ?? '')
  const [points, setPoints] = useState(t?.max_points ? String(t.max_points) : '')
  const [rows, setRows] = useState<Row[]>(rowsOf(t?.criteria ?? []))
  const [answerKey, setAnswerKey] = useState(t?.answer_key ?? '')
  const [checkPrompt, setCheckPrompt] = useState(t?.check_prompt ?? '')
  const [language, setLanguage] = useState(t?.language ?? '')
  const [topic, setTopic] = useState(t?.topic_name ?? '')
  const [files, setFiles] = useState<MaterialIn[]>(t?.materials ?? [])
  const criteria = criteriaOf(rows)
  const sum = criteria.reduce((a, c) => a + c.points, 0)
  const total = parseInt(points) || null
  const rubricOk = criteria.length === 0 || total === null || Math.abs(sum - total) < 0.01
  const body: AssignmentTemplateIn = { name: name.trim(), title: text(title), description: text(description), max_points: total, criteria: criteria.length ? criteria : null, answer_key: text(answerKey),
    check_prompt: text(checkPrompt), language: language || null, topic_name: text(topic), materials: files.filter((f) => f.url.trim()).map((f) => ({ ...f, url: f.url.trim() })) }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2"><h3 className="text-headline">{t ? `Sửa ${t.name}` : 'Bài tập mẫu mới'}</h3></div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Part title="Thông tin bài tập" hint="Chỉ tên mẫu là bắt buộc; ô nào để trống thì khi dùng mẫu, giáo viên tự điền.">
            <Field label="Tên bài tập mẫu"><input aria-label="Tên bài tập mẫu" placeholder="Ví dụ: Writing task 1 – mô tả biểu đồ" value={name} onChange={(e) => setName(e.target.value)} className={`${field} font-semibold`} /></Field>
            <Field label="Tiêu đề bài tập"><input aria-label="Tiêu đề" placeholder="Tiêu đề học sinh thấy trên Classroom" value={title} onChange={(e) => setTitle(e.target.value)} className={field} /></Field>
            <Field label="Đề bài"><textarea aria-label="Đề bài" placeholder="Đề bài cho học sinh" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} className={area} /></Field>
          </Part>
          <Part title="Thang điểm" hint="Cộng các tiêu chí phải bằng tổng điểm.">
            <CriteriaEditor rows={rows} setRows={setRows} points={points} />
            {!rubricOk && <p className="text-footnote text-bad">Thang điểm cộng lại ({sum}) phải bằng tổng điểm ({total}).</p>}
          </Part>
          <Part title="Tệp đính kèm" hint="Tệp trên Drive của một giáo viên chỉ mở được với người có quyền xem tệp đó.">
            <AttachedFiles files={files} setFiles={setFiles} />
            {files.length < 10 && <DriveAttach onPick={(picked) => setFiles((cur) => addPicked(cur, picked))} />}
          </Part>
        </div>
        <div className="flex flex-col gap-4 rounded-menu bg-fill/60 p-4 xl:sticky xl:top-4">
          <Part title="Điểm và Classroom">
            <Field label="Tổng điểm"><input aria-label="Tổng điểm" inputMode="numeric" placeholder="10" value={points} onChange={(e) => setPoints(e.target.value)} className={field} /></Field>
            <Field label="Chủ đề trong Classroom"><input aria-label="Chủ đề trong Classroom" placeholder="Tuỳ chọn" value={topic} onChange={(e) => setTopic(e.target.value)} className={field} /></Field>
            <Field label="Bài nói của học sinh bằng"><select aria-label="Ngôn ngữ bài nói" value={language} onChange={(e) => setLanguage(e.target.value)} className={field}><option value="">Tự nhận ra</option><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh</option></select></Field>
          </Part>
          <Part title="Đáp án và cách kiểm tra" hint="Giúp AI và giáo viên chấm đúng ý.">
            <Field label="Đáp án"><textarea aria-label="Đáp án" placeholder="Tuỳ chọn" rows={4} value={answerKey} onChange={(e) => setAnswerKey(e.target.value)} className={area} /></Field>
            <Field label="Cách kiểm tra"><textarea aria-label="Cách kiểm tra" placeholder="Tuỳ chọn" rows={3} value={checkPrompt} onChange={(e) => setCheckPrompt(e.target.value)} className={area} /></Field>
          </Part>
        </div>
      </div>
      {save.isError && <Notice tone="bad">{explain(save.error)}</Notice>}
      <div className="glass sticky bottom-3 z-10 flex justify-end gap-2 rounded-menu p-2">
        <Button onClick={onDone}>Huỷ</Button>
        <Button variant="primary" busy={save.isPending} disabled={name.trim().length < 2 || !rubricOk}
          onClick={() => save.mutate({ kindId, id: t?.id, body }, { onSuccess: onDone })}>{t ? 'Lưu thay đổi' : 'Lưu bài tập mẫu'}</Button>
      </div>
    </div>
  )
}

/** One ready-made assignment, as a card: what it holds at a glance, and what can be done with it. */
function TemplateCard({ t, manage, onEdit, onDelete }: { t: AssignmentTemplate; manage: boolean; onEdit: () => void; onDelete: () => void }) {
  const facts: [ReactNode, string][] = [
    ...(t.max_points !== null ? [[<ListChecks key="p" className="size-3" aria-hidden />, `${t.max_points} điểm`] as [ReactNode, string]] : []),
    ...(t.criteria.length ? [[<ListChecks key="c" className="size-3" aria-hidden />, `${t.criteria.length} tiêu chí`] as [ReactNode, string]] : []),
    ...(t.materials.length ? [[<Paperclip key="m" className="size-3" aria-hidden />, `${t.materials.length} tệp`] as [ReactNode, string]] : []),
  ]
  return (
    <li className="card flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-field bg-accent-soft text-accent"><FileText className="size-[18px]" /></span>
        <div className="min-w-0 flex-1"><b className="block truncate text-body font-semibold">{t.name}</b>
          <p className="line-clamp-2 text-footnote text-ink-2">{t.title || t.description || 'Chưa có tiêu đề'}</p></div>
      </div>
      <div className="flex flex-wrap gap-1.5">{facts.length ? facts.map(([icon, label]) => <Badge key={label}>{icon}{label}</Badge>) : <span className="text-footnote text-ink-3">Chưa có thang điểm</span>}
        {t.topic_name && <Badge tone="accent">{t.topic_name}</Badge>}</div>
      {manage && <div className="mt-auto flex gap-2 border-t-[0.5px] border-line pt-3">
        <Button size="sm" onClick={onEdit}><Pencil aria-hidden />Sửa</Button>
        <Button size="sm" variant="ghost" aria-label={`Xoá ${t.name}`} onClick={onDelete} className="text-bad"><Trash2 aria-hidden />Xoá</Button></div>}
    </li>)
}

function KindPanel({ kind, manage, onRename, onDelete }: { kind: ClassKind; manage: boolean; onRename: () => void; onDelete: () => void }) {
  const list = useKindTemplates(kind.id)
  const del = useDeleteTemplate()
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [asking, setAsking] = useState<AssignmentTemplate | null>(null)
  useEffect(() => setEditing(null), [kind.id])
  const items = list.data?.items ?? []
  const open = items.find((t) => t.id === editing)
  return (
    <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 className="truncate text-title3 font-semibold">{kind.name}</h2>
          <p className="text-footnote text-ink-2">{items.length ? `${items.length} bài tập mẫu` : 'Chưa có bài tập mẫu'}</p></div>
        {manage && !editing && <div className="flex items-center gap-2">
          <Menu label={`Thao tác với loại lớp ${kind.name}`} items={[{ label: 'Đổi tên loại lớp', icon: <Pencil className="size-4" />, onClick: onRename },
            { label: 'Xoá loại lớp', icon: <Trash2 className="size-4" />, danger: true, onClick: onDelete }]} />
          <Button variant="primary" onClick={() => setEditing('new')}><Plus aria-hidden />Thêm bài tập mẫu</Button></div>}
      </div>
      {list.isPending ? <Loading /> : list.isError ? <ErrorBox onRetry={() => list.refetch()} />
        : editing === 'new' ? <TemplateForm kindId={kind.id} onDone={() => setEditing(null)} />
        : open ? <TemplateForm key={open.id} kindId={kind.id} t={open} onDone={() => setEditing(null)} />
        : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-menu border border-dashed border-line-strong px-6 py-12 text-center">
            <span aria-hidden className="grid size-11 place-items-center rounded-field bg-accent-soft text-accent"><LayoutTemplate className="size-5" /></span>
            <div><p className="text-subhead font-semibold">Loại lớp này chưa có bài tập mẫu</p>
              <p className="mx-auto max-w-sm text-footnote text-ink-2">Lưu những bài hay giao (đề, thang điểm, đáp án, tệp) để lần sau chỉ cần chọn mẫu là form soạn bài được điền sẵn.</p></div>
            {manage && <Button variant="primary" onClick={() => setEditing('new')}><Plus aria-hidden />Thêm bài tập mẫu</Button>}
          </div>)
        : <ul aria-label="Bài tập mẫu" className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">{items.map((t) => (
          <TemplateCard key={t.id} t={t} manage={manage} onEdit={() => setEditing(t.id)} onDelete={() => setAsking(t)} />))}</ul>}
      {asking && <ConfirmDialog title={`Xoá bài tập mẫu ${asking.name}?`} question="Các bài đã đăng từ mẫu này không bị ảnh hưởng." busy={del.isPending}
        error={del.isError ? explain(del.error) : null} onClose={() => setAsking(null)} onConfirm={() => del.mutate(asking.id, { onSuccess: () => setAsking(null) })} />}
    </Card>)
}

function RenameDialog({ kind, onClose }: { kind: ClassKind; onClose: () => void }) {
  const rename = useRenameKind()
  const [name, setName] = useState(kind.name)
  return (
    <Modal title="Đổi tên loại lớp" onClose={onClose}>
      <Field label="Tên loại lớp"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={field} /></Field>
      {rename.isError && <p role="alert" className="text-footnote text-bad">{explain(rename.error)}</p>}
      <DialogActions><Button onClick={onClose}>Huỷ</Button>
        <Button variant="primary" busy={rename.isPending} disabled={name.trim().length < 2 || name.trim() === kind.name} onClick={() => rename.mutate({ id: kind.id, name: name.trim() }, { onSuccess: onClose })}>Lưu</Button></DialogActions>
    </Modal>)
}

/** Kinds of class on the left, the ready-made assignments of the chosen kind on the right; a first-time page that says what this is for. */
export function Templates() {
  const manage = can(useSession().data, Perm.TEMPLATES_MANAGE)  // a teacher reads what the business keeps, and posts from it
  const kinds = useClassKinds()
  const create = useCreateKind()
  const remove = useDeleteKind()
  const [picked, setPicked] = useState('')
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const items = kinds.data?.items ?? []
  const current = items.find((k) => k.id === picked) ?? items[0]
  if (kinds.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (kinds.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => kinds.refetch()} /></div>
  const add = (n = name) => n.trim().length >= 2 && create.mutate(n.trim(), { onSuccess: (k) => { setName(''); setPicked(k.id) } })
  const adder = manage && (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2"><input aria-label="Tên loại lớp mới" placeholder="Tên loại lớp mới" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} className={`${field} min-w-0`} />
        <Button size="field" variant={items.length ? 'secondary' : 'primary'} busy={create.isPending} disabled={name.trim().length < 2} onClick={() => add()}><Plus aria-hidden />Thêm</Button></div>
      {create.isError && <Notice tone="bad">{explain(create.error)}</Notice>}
    </div>)
  return (
    <Page className="animate-page-in" title="Bài tập mẫu" subtitle="Mỗi loại lớp có những bài tập riêng. Khi soạn bài, chọn một bài tập mẫu để điền sẵn các ô.">
      {items.length === 0 ? (
        <Card className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5 px-6 py-10 text-center">
          <span aria-hidden className="grid size-12 place-items-center rounded-field bg-accent-soft text-accent"><LayoutTemplate className="size-6" /></span>
          <div><h2 className="text-title3 font-semibold">{manage ? 'Tạo loại lớp đầu tiên' : 'Chưa có loại lớp nào'}</h2>
            <p className="mx-auto mt-1 max-w-md text-subhead text-ink-2">Bài tập mẫu được nhóm theo loại lớp. Lưu những bài hay giao một lần, lần sau soạn bài chỉ cần chọn mẫu.</p></div>
          <ol className="grid w-full gap-2 text-left sm:grid-cols-3">{['Tạo loại lớp, ví dụ IELTS', 'Thêm bài tập mẫu: đề, thang điểm, đáp án', 'Khi soạn bài, chọn mẫu để điền sẵn'].map((s, i) => (
            <li key={s} className="flex items-start gap-2 rounded-menu bg-fill/60 p-3 text-footnote"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-white">{i + 1}</span><span>{s}</span></li>))}</ol>
          {manage && <div className="flex w-full max-w-md flex-col gap-3">
            {adder}
            <div className="flex flex-wrap justify-center gap-1.5"><span className="text-footnote text-ink-2">Gợi ý:</span>{SUGGESTED.map((s) => (
              <button key={s} type="button" onClick={() => setName(s)} className="press-soft rounded-full bg-fill px-2.5 py-0.5 text-footnote text-ink-2 hover:bg-fill-2">{s}</button>))}</div>
          </div>}
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <Card className="flex flex-col gap-3 p-3 lg:sticky lg:top-4">
            <div className="flex items-center justify-between px-1.5 pt-1"><h2 className="text-subhead font-semibold">Loại lớp</h2><span className="text-footnote text-ink-2">{items.length}</span></div>
            <ul className="flex flex-col gap-0.5">{items.map((k) => (
              <li key={k.id}><button aria-pressed={current?.id === k.id} onClick={() => setPicked(k.id)}
                className={clsx('press-soft flex min-h-10 w-full items-center justify-between gap-2 rounded-field px-3 py-2 text-left text-subhead', current?.id === k.id ? 'bg-accent-soft font-semibold text-accent' : 'hover:bg-fill')}>
                <span className="truncate">{k.name}</span><span className={clsx('shrink-0 text-footnote tabular-nums', current?.id === k.id ? 'text-accent' : 'text-ink-3')}>{k.templates}</span></button></li>))}</ul>
            {manage && <div className="border-t-[0.5px] border-line pt-3">{adder}</div>}
          </Card>
          {current && <KindPanel kind={current} manage={manage} onRename={() => setRenaming(true)} onDelete={() => setDeleting(true)} />}
        </div>)}
      {renaming && current && <RenameDialog kind={current} onClose={() => setRenaming(false)} />}
      {deleting && current && <ConfirmDialog title={`Xoá loại lớp ${current.name}?`} question={`Xoá cùng ${current.templates} bài tập mẫu của loại này. Các bài đã đăng không bị ảnh hưởng.`}
        busy={remove.isPending} error={remove.isError ? explain(remove.error) : null} onClose={() => setDeleting(false)}
        onConfirm={() => remove.mutate(current.id, { onSuccess: () => { setDeleting(false); setPicked('') } })} />}
    </Page>
  )
}
