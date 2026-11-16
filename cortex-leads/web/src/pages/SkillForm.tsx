import { Check, ChevronLeft, Lock, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { explain } from '../api/client'
import { useCreateSkill, useEditSkill, useFormOptions, usePreviewSkill, useSkill } from '../api/hooks'
import type { SkillSpec } from '../api/types'
import { Button, Card, EqualRow, ErrorBox, Field as UiField, Label, Loading, Notice, Page, Segmented, backCls, fieldCls, textareaCls } from '../components/ui'

const BLANK: SkillSpec = { template: 'khach_im', slug: '', description: '', instructions: '', after_hours: 20, intent: null, max_touches: 2, never_say: [], must_handoff: [] }
const valid = (s: SkillSpec) => /^[a-z0-9][a-z0-9-]{2,29}$/.test(s.slug) && s.description.trim().length >= 10 && s.instructions.trim().length >= 20

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <UiField label={label} hint={hint} className="flex-1">{children}</UiField>
const input = fieldCls
/** A group of a grouped page: Footnote heading inset 16, then one white card. */
const Group = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="flex flex-col gap-2"><Label>{title}</Label><Card className="flex flex-col gap-4 p-4">{children}</Card></section>

function Chips({ label, hint, values, onChange }: { label: string; hint: string; values: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => { const t = draft.trim(); if (t && !values.includes(t) && t.length <= 60) onChange([...values, t]); setDraft('') }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-footnote text-ink-2">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {values.map((v) => <span key={v} className="inline-flex h-7 items-center gap-1 rounded-full bg-accent-soft pr-0.5 pl-3 text-footnote font-semibold text-accent">{v}
          <button type="button" aria-label={`Bỏ ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="press grid size-6 place-items-center rounded-full hover:bg-accent/15"><X className="size-3.5" /></button></span>)}
        <input aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} onBlur={add}
          placeholder="Gõ rồi Enter" className={`${fieldCls} min-w-32 flex-1`} />
      </div>
      <span className="text-caption text-ink-2">{hint}</span>
    </div>
  )
}

export function SkillForm() {
  const { id } = useParams()
  const skill = useSkill(id)
  if (id && skill.isPending) return <Loading />
  if (id && (skill.isError || !skill.data?.form || !skill.data.can.edit)) return <div className="p-4 sm:p-8"><Notice tone="warn">Kỹ năng này không sửa được ở đây (không tạo từ form, hoặc đã bị xoá).</Notice></div>
  return <Editor id={id} initial={id ? skill.data!.form! : BLANK} status={skill.data?.status} sandbox={skill.data?.sandbox} />
}

function Editor({ id, initial, status, sandbox }: { id?: string; initial: SkillSpec; status?: string; sandbox?: string }) {
  const opts = useFormOptions()
  const preview = usePreviewSkill()
  const create = useCreateSkill()
  const edit = useEditSkill(id ?? '')
  const nav = useNavigate()
  const [spec, setSpec] = useState<SkillSpec>(initial)
  const set = <K extends keyof SkillSpec>(k: K, v: SkillSpec[K]) => setSpec((s) => ({ ...s, [k]: v }))
  const ok = valid(spec)

  // The right-hand summary is the server's own reading of the form (lint included), refreshed as the person types.
  const { mutate: run } = preview
  useEffect(() => {
    if (!ok) return
    const t = setTimeout(() => run(spec), 400)
    return () => clearTimeout(t)
  }, [spec, ok, run])

  if (opts.isPending) return <Loading />
  if (opts.isError) return <ErrorBox onRetry={() => opts.refetch()} />
  if (!opts.data.has_sandbox) return <div className="p-4 sm:p-8"><Notice tone="warn">Thiếu việc «Chăm sóc khách» của AI. Nhờ người hỗ trợ kỹ thuật thêm.</Notice></div>
  const errors = preview.data?.errors ?? []
  const sum = preview.data?.summary
  const editing = !!id
  const m = editing ? edit : create
  const save = () => (editing ? edit.mutate(spec, { onSuccess: () => nav(`/skills/${id}`) }) : create.mutate(spec, { onSuccess: () => nav('/skills') }))

  const parent = editing ? `/skills/${id}` : '/skills'
  return (
    <Page grouped narrow back={<Link to={parent} aria-label={editing ? 'Về chi tiết kỹ năng' : 'Về Kỹ năng'} className={backCls}><ChevronLeft strokeWidth={2.5} aria-hidden /></Link>}
      title={editing ? `Sửa kỹ năng tuy-chinh-${spec.slug}` : 'Tạo kỹ năng từ mẫu'}>
      {editing && <Notice tone="ai"><span><b>Bạn đang sửa kỹ năng này.</b> {status === 'draft' ? 'Đang là bản nháp nên chưa ảnh hưởng khách.' : 'Lưu sẽ áp dụng ngay.'} Mỗi lần sửa được lưu lại và khôi phục được. {status === 'shadow' ? 'Kỹ năng đang chạy thử: số lượt thử tính lại từ đầu vì nội dung đã đổi. ' : ''}Tên kỹ năng không đổi được.{sandbox ? ` Chạy trong sandbox ${sandbox}.` : ''}</span></Notice>}
      <Group title="Chọn mẫu">
        <div role="radiogroup" aria-label="Mẫu" className="grid auto-cols-fr gap-3 sm:grid-flow-col">{opts.data.templates.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={spec.template === t.id} onClick={() => set('template', t.id)}
            className={`press-soft rounded-field p-3.5 text-left text-subhead font-semibold ${spec.template === t.id ? 'bg-accent-soft text-accent shadow-[inset_0_0_0_2px_var(--color-accent)]' : 'bg-fill text-ink hover:bg-fill-2'}`}>{t.label}</button>))}</div>
      </Group>
      <Group title="Thông tin">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tên ngắn" hint="Chữ thường, số, gạch ngang"><input className={input} value={spec.slug} disabled={editing} onChange={(e) => set('slug', e.target.value)} placeholder="nhac-gia" /></Field>
          <Field label="Mô tả một câu"><input className={input} value={spec.description} onChange={(e) => set('description', e.target.value)} placeholder="Hỏi lại khách đã hỏi giá rồi im quá nửa ngày" /></Field>
        </div>
        {spec.template === 'khach_im' && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Hỏi lại sau khi khách im (giờ)"><input type="number" min={4} max={72} className={input} value={spec.after_hours} onChange={(e) => set('after_hours', Number(e.target.value))} /></Field>
            <Field label="Chỉ với khách có ý định"><select className={input} value={spec.intent ?? ''} onChange={(e) => set('intent', e.target.value || null)}>
              <option value="">Mọi khách</option>{opts.data.intents.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select></Field>
            <div className="flex flex-col gap-1.5"><span className="text-footnote text-ink-2">Số lần nhắn tối đa</span>
              <Segmented radio full label="Số lần nhắn tối đa" value={String(spec.max_touches)} onChange={(v) => set('max_touches', Number(v))}
                options={[1, 2, 3].map((n) => ({ id: String(n), label: String(n) }))} /></div>
          </div>)}
      </Group>
      <Group title="Cách làm">
        <Field label="Cách làm của doanh nghiệp" hint="Viết như dặn một nhân viên mới. Càng cụ thể càng tốt."><textarea rows={4} className={textareaCls} value={spec.instructions} onChange={(e) => set('instructions', e.target.value)} /></Field>
      </Group>
      <Group title="Giới hạn thêm">
        <Chips label="Cụm không được nói thêm" hint="Cộng thêm vào các cụm cấm sẵn của doanh nghiệp, không thay thế." values={spec.never_say} onChange={(v) => set('never_say', v)} />
        <Chips label="Việc phải chuyển cho người thêm" hint="Cộng thêm vào: giảm giá, khiếu nại, ngoài catalog, đòi gặp người." values={spec.must_handoff} onChange={(v) => set('must_handoff', v)} />
      </Group>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-headline">Kỹ năng này sẽ làm gì</h2>
        {!sum ? <p className="text-footnote text-ink-2">{ok ? 'Đang kiểm tra…' : 'Điền tên, mô tả và cách làm để xem.'}</p> : <>
          <Label>Khi nào chạy</Label><p className="text-footnote">{sum.trigger}</p>
          <Label>AI được dùng</Label>{sum.tools.map((t) => <p key={t} className="flex gap-2 text-footnote"><Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />{t}</p>)}</>}
      </Card>
      <Group title="Luôn bị khoá với kỹ năng từ form">
        {opts.data.locked.map((t) => <p key={t} className="flex gap-2 text-footnote"><Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />{t}</p>)}
      </Group>
      <Notice tone="ai"><span><b>Luật chung luôn áp dụng.</b> {opts.data.always}</span></Notice>
      {errors.length > 0 && <Notice tone="bad"><span>{errors.join('; ')}</span></Notice>}
      {m.isError && <Notice tone="bad">{explain(m.error)}</Notice>}
      <EqualRow><Link to={parent} className="block"><Button className="w-full">Huỷ</Button></Link>
        <Button variant="primary" disabled={!ok || errors.length > 0} busy={m.isPending} onClick={save}>{editing ? (status === 'draft' ? 'Lưu thay đổi' : 'Lưu và áp dụng ngay') : 'Lưu bản nháp'}</Button></EqualRow>
      {!editing && <p className="text-caption text-ink-2">Sau khi lưu: chạy thử ít nhất 10 lượt trên tin thật, bạn đọc nháp thử rồi mới bật được.</p>}
    </Page>
  )
}
