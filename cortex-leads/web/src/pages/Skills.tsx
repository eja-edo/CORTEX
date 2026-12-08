import clsx from 'clsx'
import { CirclePause, ChevronRight, CirclePlay, FileText, FlaskConical, Plus, Sparkles, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { explain } from '../api/client'
import { useSession, useSkill, useSkillTrialRead, useSkillVerb, useSkills } from '../api/hooks'
import type { SkillDetail, SkillItem, SkillStatus } from '../api/types'
import { Badge, Button, Empty, ErrorBox, Label, Loading, Notice, Page, SidePanel, Tabs, type Tone, buttonCls } from '../components/ui'
import { CARE_SKILLS, skillTitle } from '../components/skillName'
import { CARE_PAUSED } from '../components/can'
import { Role } from '../api/enums'

const STATUS: Record<SkillStatus, [string, Tone]> = { live: ['Đang bật', 'ok'], shadow: ['Đang chạy thử', 'warn'], draft: ['Bản nháp', 'neutral'], retired: ['Đã tắt', 'neutral'] }
/** The coloured rounded square at the start of a row, as in iOS Settings: its colour and glyph say the status at a glance. */
const STATUS_ICON: Record<SkillStatus, [LucideIcon, string]> = { live: [CirclePlay, 'bg-ok'], shadow: [FlaskConical, 'bg-warn'], draft: [FileText, 'bg-system-gray'], retired: [CirclePause, 'bg-system-gray'] }
type Tab = 'all' | SkillStatus | 'deleted'

/** Why "Bật" is not available yet and what to do, in the order the server checks it (enough runs, a draft to read, read by the
 * owner). The owner's "I have read them" button lives here: it is the step the server refuses `live` without. */
export function TrialGate({ s, owner }: { s: SkillDetail; owner: boolean }) {
  const read = useSkillTrialRead()
  if (s.status !== 'shadow' || s.deleted) return null
  if (s.ready) return <p className="text-footnote text-ok">Đã đọc {s.drafts} nháp thử. Bạn có thể bật khi yên tâm.</p>
  return (
    <div id={`gate-${s.id}`} className="flex flex-col gap-2 rounded-field bg-warn-soft p-3.5 text-footnote">
      <p>{s.waiting_text}{s.waiting_for === 'read' && ` Có ${s.drafts} nháp thử để đọc.`}</p>
      {owner && s.waiting_for === 'read' && <Button className="self-start" busy={read.isPending} onClick={() => read.mutate(s.id)}>Tôi đã đọc nháp thử</Button>}
      {read.isError && <p role="alert" className="text-caption text-bad">{explain(read.error)}</p>}
    </div>
  )
}

function Detail({ id, owner }: { id: string; owner: boolean }) {
  const q = useSkill(id)
  const verb = useSkillVerb()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const s = q.data
  const need = Math.max(0, s.min_trial_runs - s.runs)
  const go = (v: 'trial' | 'live' | 'off' | 'again' | 'restore') => verb.mutate({ id, verb: v })
  const pct = Math.min(100, Math.round((s.runs / s.min_trial_runs) * 100))
  return (
    <div className="flex flex-col gap-4">
      <div><h2 className="text-headline">{skillTitle(s.name)}</h2><div className="mt-1.5 flex gap-1.5"><Badge tone={STATUS[s.status][1]}>{STATUS[s.status][0]}</Badge>
        {s.source === 'card' && <Badge tone="ai">Từ thẻ chiến lược</Badge>}</div></div>
      <Link to={`/skills/${s.id}`} className="text-footnote font-semibold text-accent">Xem chi tiết{s.can.edit ? ' và sửa' : ''}</Link>
      <p className="text-footnote text-ink-2">{s.trigger}</p>
      {s.status === 'shadow' && (
        <div className="flex flex-col gap-2">
          <div className="flex justify-between text-footnote"><span className="text-ink-2">Lượt chạy thử</span><b>{s.runs} / {s.min_trial_runs}</b></div>
          <div role="progressbar" aria-label="Tiến độ chạy thử" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-fill"><div className="h-2 rounded-full bg-warn" style={{ width: `${pct}%` }} /></div>
          {need > 0 && <p className="text-caption text-ink-2">Cần thêm {need} lượt thử, rồi bạn đọc nháp thử trước khi bật.</p>}
          {need === 0 && <TrialGate s={s} owner={owner} />}
        </div>)}
      {s.trial_drafts.length > 0 && (
        <div className="flex flex-col gap-2"><Label>Nháp thử gần nhất</Label>
          {s.trial_drafts.map((d, i) => (
            <div key={i} className="flex flex-col gap-1.5 rounded-field bg-surface-2 p-3.5">
              {d.asked && <p className="text-caption text-ink-2">Khách: “{d.asked}”</p>}<p className="text-footnote leading-snug">{d.text}</p>
              {d.blocked && <Badge tone="bad">Bị bộ kiểm chặn</Badge>}
            </div>))}
        </div>)}
      <div className="flex flex-col gap-1.5"><Label>Kỹ năng này được dùng</Label>{s.tools.map((t) => <p key={t} className="text-footnote">✓ {t}</p>)}
        <p className="text-caption text-ink-2">{s.sends ? 'Có thể tự gửi khi doanh nghiệp bật chế độ tự gửi.' : 'Chỉ soạn nháp cho nhân viên duyệt.'} Chuyển người: {s.must_handoff.join(', ') || '–'}. {s.never_say_count} cụm cấm.</p></div>
      {verb.isError && <Notice tone="bad">{explain(verb.error)}</Notice>}
      {owner ? (
        <div className="flex flex-col gap-2">
          {s.status === 'shadow' && <Button variant="primary" disabled={!s.can.live} aria-describedby={s.can.live ? undefined : `gate-${s.id}`} busy={verb.isPending} onClick={() => go('live')}>{s.can.live ? 'Bật' : 'Bật (chưa đủ điều kiện)'}</Button>}
          {s.can.trial && <Button variant="primary" busy={verb.isPending} onClick={() => go('trial')}>Chạy thử</Button>}
          {s.can.again && <Button busy={verb.isPending} onClick={() => go('again')}>Bật lại</Button>}
          {s.can.off && <Button busy={verb.isPending} onClick={() => go('off')}>Tắt kỹ năng</Button>}
          {s.can.restore && <Button variant="primary" busy={verb.isPending} onClick={() => go('restore')}>Khôi phục</Button>}
        </div>) : <Notice tone="neutral">Chỉ chủ mới đổi được trạng thái kỹ năng.</Notice>}
    </div>
  )
}

function Row({ s, active, onPick }: { s: SkillItem; active: boolean; onPick: () => void }) {
  const [label, tone] = s.deleted ? (['Đã xoá', 'bad'] as [string, Tone]) : STATUS[s.status]
  const text = s.status === 'shadow' ? `${label} ${s.runs}/10` : label
  const [Icon, bg] = s.deleted ? [FileText, 'bg-bad'] : STATUS_ICON[s.status]
  return (
    <button role="row" aria-selected={active} onClick={onPick}
      className={clsx('press-soft row-sep flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left [--inset:58px] ', active ? 'bg-accent-soft' : 'hover:bg-fill')}>
      <span className={clsx('grid size-[30px] shrink-0 place-items-center rounded-tile text-white', bg)} aria-hidden>{s.source === 'card' ? <Sparkles className="size-4" /> : <Icon className="size-4" />}</span>
      <span className="min-w-0 flex-1"><b className="block truncate text-headline">{skillTitle(s.name)}</b><span className="block truncate text-footnote text-ink-2">{s.description}</span></span>
      <span className="hidden w-44 shrink-0 text-footnote text-ink-2 md:block xl:hidden 2xl:block">{s.trigger}</span>
      <span className="shrink-0 md:w-36"><Badge tone={tone}>{text}</Badge></span>
      <span className="hidden w-20 shrink-0 text-footnote tabular-nums sm:block">{s.runs.toLocaleString('vi-VN')}</span>
      <ChevronRight className="size-[18px] shrink-0 text-ink-3" aria-hidden />
    </button>
  )
}

export function Skills() {
  const { data: me } = useSession()
  const q = useSkills()
  const [tab, setTab] = useState<Tab>('all')
  const [picked, setPicked] = useState<string>()
  const owner = me?.role === Role.OWNER
  const visible = q.data?.items.filter((s) => !(CARE_PAUSED && CARE_SKILLS.has(s.name))) ?? []
  const items = visible.filter((s) => (tab === 'deleted' ? s.deleted : !s.deleted && (tab === 'all' || s.status === tab)))
  const c = q.data && { all: visible.filter((s) => !s.deleted).length, ...Object.fromEntries((['live', 'shadow', 'draft', 'retired'] as const).map((k) => [k, visible.filter((s) => !s.deleted && s.status === k).length])), deleted: visible.filter((s) => s.deleted).length } as typeof q.data.counts
  return (
    <Page fill title="Kỹ năng" subtitle="Mỗi kỹ năng là một cách AI xử lý một tình huống. Kỹ năng mới phải chạy thử trước khi bật."
      actions={<Link to="/skills/new" className={buttonCls()}><Plus aria-hidden />Tạo kỹ năng</Link>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'all', label: 'Tất cả', count: c?.all }, { id: 'live', label: 'Đang bật', count: c?.live }, { id: 'shadow', label: 'Đang chạy thử', count: c?.shadow }, { id: 'draft', label: 'Bản nháp', count: c?.draft }, { id: 'retired', label: 'Đã tắt', count: c?.retired }, { id: 'deleted', label: 'Đã xoá', count: c?.deleted }]} />
      <div className="flex min-h-0 gap-4 xl:flex-1 xl:grid xl:grid-cols-[minmax(0,1.618fr)_minmax(0,1fr)] xl:items-start">
        <div className="card min-w-0 flex-1 self-start overflow-hidden xl:max-h-full xl:overflow-y-auto">
          <div role="row" className="hidden gap-3 border-b-[0.5px] border-line py-2 pr-4 pl-[58px] text-footnote text-ink-2 md:flex">
            <span className="min-w-0 flex-1">Kỹ năng</span><span className="hidden w-44 shrink-0 md:block xl:hidden 2xl:block">Kích hoạt</span><span className="w-36 shrink-0">Trạng thái</span><span className="w-20 shrink-0">Lượt chạy</span><span className="w-[18px] shrink-0" aria-hidden /></div>
          {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : items.length === 0 ? <Empty>Không có kỹ năng nào ở mục này.</Empty>
            : items.map((s) => <Row key={s.id} s={s} active={s.id === picked} onPick={() => setPicked(s.id)} />)}
        </div>
        <SidePanel label="Chi tiết kỹ năng" open={!!picked} onClose={() => setPicked(undefined)} className="xl:self-start xl:overflow-y-auto xl:rounded-card">
          <div className="p-5 max-xl:pt-0">{picked ? <Detail key={picked} id={picked} owner={!!owner} /> : <Empty>Chọn một kỹ năng để xem chi tiết.</Empty>}</div>
        </SidePanel>
      </div>
    </Page>
  )
}
