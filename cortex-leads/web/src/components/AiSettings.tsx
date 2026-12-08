import { SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { explain } from '../api/client'
import { Perm } from '../api/enums'
import { useAiSettings, useResetSkill, useSession, useTuneSkill } from '../api/hooks'
import type { AiPage, AiSkillSetting } from '../api/types'
import { can } from './can'
import { KindLevels } from './KindLevels'
import { levelsOf, pickOf } from './questionKinds'
import { Time } from './Time'
import { Badge, Button, Card, DialogActions, ErrorBox, Field, Loading, Modal, Notice, Tabs, fieldCls, textareaCls } from './ui'

const LEAVE = 'Bỏ các thay đổi chưa lưu?'

const PAGES: { page: AiPage; title: string; desc: string }[] = [
  { page: 'lessons', title: 'Bài giảng', desc: 'Tổng kết buổi học, nhận xét từng học sinh, câu hỏi trong video.' },
  { page: 'assignments', title: 'Bài tập', desc: 'Chấm bài nộp trên Google Classroom, soạn bài tập mới.' },
]

/** Cài đặt → AI: how the AI does each job, for every class of the business. Only the owner sees it (`skills.manage`): a change is every class's,
 *  from the AI's next run. One row per skill; «Chỉnh» opens it. */
export function AiSkillsSection() {
  const me = useSession().data
  if (!can(me, Perm.SKILLS_MANAGE)) return null
  return (
    <section aria-label="Cách AI làm việc" className="flex flex-col gap-3">
      <div><h2 className="text-headline">Cách AI làm việc</h2><p className="mt-0.5 text-footnote text-ink-2">Hướng dẫn, model và các thông số của từng việc. Áp dụng cho mọi lớp của trung tâm, từ lần AI chạy kế tiếp; kết quả AI vẫn theo cách duyệt của từng việc.</p></div>
      {PAGES.map((x) => <PageSkills key={x.page} {...x} />)}
    </section>)
}

function PageSkills({ page, title, desc }: { page: AiPage; title: string; desc: string }) {
  const q = useAiSettings(page, true)
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Card className="overflow-hidden">
      <header className="border-b-[0.5px] border-line px-4 pt-4 pb-3"><h3 className="text-headline">{title}</h3><p className="mt-0.5 text-footnote text-ink-2">{desc}</p></header>
      {q.isPending ? <div className="p-4"><Loading /></div> : q.isError ? <div className="p-4"><ErrorBox onRetry={() => q.refetch()} /></div>
        : q.data.items.length === 0 ? <p className="px-4 py-3 text-subhead text-ink-2">Chưa có kỹ năng AI nào cho việc này.</p> : (
          <ul aria-label={`Kỹ năng AI: ${title}`}>{q.data.items.map((x) => (
            <li key={x.name} className="row-sep flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1"><span className="text-body">{x.title}</span>
                <span className="flex flex-wrap items-center gap-1.5"><Badge tone={x.status === 'live' ? 'ok' : 'neutral'}>{x.status_label}</Badge>
                  {x.changed ? <Badge tone="accent">Đã chỉnh riêng</Badge> : <Badge>Bản gốc</Badge>}{x.shipped_newer && <Badge tone="warn">Bản gốc có cập nhật</Badge>}</span></div>
              <Button size="sm" onClick={() => setOpen(x.name)} aria-label={`Chỉnh ${x.title}`}><SlidersHorizontal aria-hidden />Chỉnh</Button>
            </li>))}</ul>)}
      {open && <AiSettingsDialog page={page} focus={open} onClose={() => setOpen(null)} />}
    </Card>)
}

export function AiSettingsDialog({ page, focus, onClose }: { page: AiPage; focus?: string; onClose: () => void }) {
  const q = useAiSettings(page, true)
  const [picked, setPicked] = useState<string | undefined>(focus)
  const [dirty, setDirty] = useState(false)
  const leave = (then: () => void) => { if (!dirty || window.confirm(LEAVE)) { setDirty(false); then() } }
  const items = q.data?.items ?? []
  const item = items.find((x) => x.name === picked) ?? items[0]
  return (
    <Modal wide="xl" title={page === 'lessons' ? 'Cài đặt AI cho bài giảng' : 'Cài đặt AI cho bài tập'} onClose={() => leave(onClose)}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : !item ? <p className="text-subhead text-ink-2">Chưa có kỹ năng AI nào cho trang này.</p> : <>
        <p className="text-footnote text-ink-2">Thay đổi ở đây áp dụng cho mọi lớp của trung tâm, từ lần AI chạy kế tiếp. Kết quả AI vẫn chờ giáo viên duyệt như cũ.</p>
        {items.length > 1 && <Tabs tight value={item.name} onChange={(n) => leave(() => setPicked(n))} tabs={items.map((x) => ({ id: x.name, label: x.changed ? `${x.title} •` : x.title }))} />}
        <SkillEditor key={`${item.name}-${item.changed_at ?? 'shipped'}`} page={page} item={item} onDirty={setDirty} onClose={() => leave(onClose)} />
      </>}
    </Modal>)
}

function SkillEditor({ page, item, onDirty, onClose }: { page: AiPage; item: AiSkillSetting; onDirty: (d: boolean) => void; onClose: () => void }) {
  const [text, setText] = useState(item.body)
  const [nums, setNums] = useState<Record<string, number>>(() => Object.fromEntries(item.params.map((p) => [p.key, p.value])))
  const [model, setModel] = useState(item.model.value ?? '')
  const [levels, setLevels] = useState(() => item.kinds ? levelsOf(item.kinds) : null)
  const [showShipped, setShowShipped] = useState(false)
  const [asking, setAsking] = useState(false)
  const tune = useTuneSkill(page)
  const reset = useResetSkill(page)
  const bad = item.params.filter((p) => !(Number.isInteger(nums[p.key]) && nums[p.key] >= p.min && nums[p.key] <= p.max))
  const pick = levels ? pickOf(levels) : null
  const kindsChanged = !!(pick && item.kinds && (pick.kinds.join() !== item.kinds.kinds.join() || pick.prefer.join() !== item.kinds.prefer.join()))
  const dirty = text !== item.body || item.params.some((p) => nums[p.key] !== p.value) || model !== (item.model.value ?? '') || kindsChanged
  const change = (f: () => void) => { f(); onDirty(true) }
  const save = () => tune.mutate({ name: item.name, body: text.trim() === item.shipped_body.trim() ? null : text, limits: nums, model: model || null, ...(pick ?? {}) },
    { onSuccess: () => onDirty(false) })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-subhead">{item.description}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={item.status === 'live' ? 'ok' : 'neutral'}>{item.status_label}</Badge>
          <Badge>Chạy khi: {item.trigger}</Badge>
          {item.changed ? <Badge tone="accent">Đã chỉnh riêng</Badge> : <Badge>Bản gốc · phiên bản {item.version}</Badge>}
        </div>
        {item.changed && item.changed_at && <p className="text-caption text-ink-2">Chỉnh lần cuối bởi {item.changed_by} · <Time iso={item.changed_at} as="when" /></p>}
      </div>
      {item.shipped_newer && <Notice tone="warn">Bản gốc đã được cập nhật lên phiên bản {item.version} sau khi hướng dẫn này được chỉnh. AI vẫn dùng hướng dẫn riêng của trung tâm; bấm «Xem bản gốc» để so.</Notice>}
      {item.model.dropped && <Notice tone="warn">Model «{item.model.dropped}» đã bị đơn vị vận hành gỡ khỏi danh sách, nên kỹ năng này đang chạy bằng model mặc định.</Notice>}
      <Field label="Model AI" hint={item.model.choices.length > 0
        ? 'Chỉ có những model đơn vị vận hành đã duyệt cho dữ liệu của trung tâm. Model lớn hơn thường soạn tốt hơn nhưng chậm và tốn hơn.'
        : 'Đơn vị vận hành chưa duyệt model nào khác ngoài model mặc định.'}>
        <select className={`${fieldCls} sm:w-80`} value={model} disabled={item.model.choices.length === 0} onChange={(e) => change(() => setModel(e.target.value))}>
          <option value="">Mặc định{item.model.default ? ` (${item.model.default})` : ''}</option>
          {item.model.choices.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      {levels && (
        <fieldset className="flex flex-col gap-2"><legend className="mb-1 text-subhead font-semibold">Dạng câu hỏi</legend>
          <p className="text-caption text-ink-2">AI giữ cách thầy cô đã hỏi trong buổi; khi nhiều dạng cùng hợp, dạng «Ưu tiên» được chọn trước. Áp dụng cho mọi lớp.</p>
          <KindLevels value={levels} onChange={(v) => change(() => setLevels(v))} />
          {pick && pick.kinds.length === 0 && <p role="alert" className="text-caption text-bad">Cần bật ít nhất một dạng câu hỏi.</p>}
        </fieldset>)}
      {item.params.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">{item.params.map((p) => (
          <Field key={p.key} label={p.label} hint={<>{p.hint} Gốc: {p.shipped} {p.unit}, cho phép {p.min}–{p.max}.</>}
            error={bad.includes(p) ? `Từ ${p.min} tới ${p.max} ${p.unit}` : undefined}>
            <span className="flex items-center gap-2">
              <input type="number" inputMode="numeric" min={p.min} max={p.max} step={p.step} className={`${fieldCls} w-32`} aria-label={p.label}
                value={Number.isNaN(nums[p.key]) ? '' : nums[p.key]} onChange={(e) => change(() => setNums({ ...nums, [p.key]: e.target.value === '' ? NaN : Number(e.target.value) }))} />
              <span className="text-subhead text-ink-2">{p.unit}</span>
            </span>
          </Field>))}
        </div>)}
      <Field label="Hướng dẫn cho AI" hint={<>AI đọc nguyên văn phần này. Lớp chặn an toàn và khuôn trả lời do hệ thống tự thêm phía sau, không sửa ở đây. {text.length.toLocaleString('vi-VN')} ký tự.</>}>
        <textarea className={`${textareaCls} min-h-80 font-mono text-footnote leading-relaxed`} spellCheck={false} maxLength={20000} value={text}
          onChange={(e) => change(() => setText(e.target.value))} />
      </Field>
      {(item.body_changed || text !== item.shipped_body) && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setShowShipped(!showShipped)}>{showShipped ? 'Ẩn bản gốc' : 'Xem bản gốc'}</Button>
            {showShipped && <Button size="sm" onClick={() => change(() => setText(item.shipped_body))}>Chép bản gốc vào ô sửa</Button>}
          </div>
          {showShipped && <pre aria-label="Bản gốc" className="max-h-64 overflow-auto rounded-menu bg-surface-2 p-3 font-mono text-caption whitespace-pre-wrap text-ink-2">{item.shipped_body}</pre>}
        </div>)}
      {tune.isError && <Notice tone="bad">{explain(tune.error)}</Notice>}
      {reset.isError && <Notice tone="bad">{explain(reset.error)}</Notice>}
      {tune.isSuccess && !dirty && <Notice tone="ok">Đã lưu. AI dùng cài đặt này từ lần chạy kế tiếp, cho mọi lớp.</Notice>}
      {asking && <Notice tone="warn" action={<span className="flex gap-2"><Button size="sm" onClick={() => setAsking(false)}>Thôi</Button>
        <Button size="sm" variant="dangerSolid" busy={reset.isPending} onClick={() => reset.mutate(item.name, { onSuccess: () => { setAsking(false); onDirty(false) } })}>Về bản gốc</Button></span>}>
        Bỏ hướng dẫn và thông số riêng của «{item.title}», dùng lại bản gốc?</Notice>}
      <DialogActions>
        {item.changed && !asking && <Button onClick={() => setAsking(true)}>Về bản gốc</Button>}
        <Button onClick={onClose}>Đóng</Button>
        <Button variant="primary" busy={tune.isPending} disabled={!dirty || bad.length > 0 || text.trim().length < 40 || pick?.kinds.length === 0} onClick={save}>Lưu</Button>
      </DialogActions>
    </div>)
}
