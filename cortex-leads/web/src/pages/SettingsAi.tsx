import { Bot, OctagonAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { explain } from '../api/client'
import { useAiOverview, useKillSwitch, useReplyWait, useSendMode } from '../api/hooks'
import type { AiOverview } from '../api/types'
import { SCard, SHead, SRow, fieldCls } from '../components/settingsUi'
import { Badge, Button, DialogActions, EqualRow, ErrorBox, Loading, Modal, Notice, Segmented } from '../components/ui'
import { skillTitle } from '../components/skillName'
import { AiJobs } from './Sandboxes'
import { AI_OPS_PAUSED } from '../components/can'
import { AiSkillsSection } from '../components/AiSettings'

type Box = AiOverview['sandboxes'][number]
const SHOWN = 6
const WAITS = [15, 30, 45, 60, 120, 180, 300, 600]  // seconds; the server takes 10 to 900

const waitLabel = (s: number) => s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút${s % 60 ? ` ${s % 60} giây` : ''}`

/** How long a customer must stay quiet before the AI answers. "" = follow the skill (what the skill says is shown beside it). */
function ReplyWait({ sb }: { sb: Box }) {
  const set = useReplyWait(sb.id)
  const id = `wait-${sb.id}`
  const choices = sb.reply_after_s && !WAITS.includes(sb.reply_after_s) ? [...WAITS, sb.reply_after_s].sort((a, b) => a - b) : WAITS
  return (
    <SRow label="Chờ khách nhắn xong" htmlFor={id} desc="Khách im bao lâu thì AI mới trả lời. Ngắn quá AI dễ chen ngang khi khách còn đang gõ; dài quá khách phải đợi.">
      <select id={id} className={fieldCls} value={sb.reply_after_s ?? ''} disabled={set.isPending}
        onChange={(e) => set.mutate(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Theo kỹ năng{sb.skill_reply_after_s ? ` (${waitLabel(sb.skill_reply_after_s)})` : ''}</option>
        {choices.map((s) => <option key={s} value={s}>{waitLabel(s)}</option>)}
      </select>
      <p className="text-footnote text-ink-2">{sb.skill_reply_after_s === null
        ? 'Chưa có kỹ năng nào trả lời khách vừa nhắn, nên AI chưa tự trả lời ở đây.'
        : 'Áp dụng từ tin nhắn tiếp theo của khách.'}</p>
      {set.isError && <p role="alert" className="text-footnote text-bad">{explain(set.error)}</p>}
    </SRow>
  )
}

/** A long list is cut to the first few with "+ N more", so one sandbox's banned phrases do not push everything else off the screen. */
function Chips({ items, tone, none }: { items: string[]; tone: 'bad' | 'warn'; none: string }) {
  const [all, setAll] = useState(false)
  if (items.length === 0) return <p className="text-footnote text-ink-2">{none}</p>
  const shown = all ? items : items.slice(0, SHOWN)
  return (
    <p className="flex flex-wrap gap-1.5">
      {shown.map((x) => <Badge key={x} tone={tone}>{x}</Badge>)}
      {items.length > SHOWN && <Button type="button" size="sm" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `+ ${items.length - SHOWN} cụm khác`}</Button>}
    </p>
  )
}

function SandboxCard({ sb }: { sb: Box }) {
  const mode = useSendMode(sb.id)
  const [ask, setAsk] = useState(false)
  const auto = sb.send_mode === 'auto'
  return (
    <SCard>
      <SHead title={sb.title} right={<><Badge tone={sb.status === 'paused' ? 'bad' : 'ok'}>{sb.status === 'paused' ? 'Đang tạm dừng' : 'Đang chạy'}</Badge>
        <Link to={`/sandboxes/${sb.id}`} className="text-footnote font-semibold text-accent hover:underline">Chi tiết →</Link></>} />
      <SRow label="Chế độ gửi tin" desc="Quyết định ai bấm gửi cho khách.">
        <Segmented full label="Chế độ gửi tin" value={auto ? 'auto' : 'manual'} disabled={mode.isPending}
          options={[{ id: 'manual', label: 'Duyệt tay' }, { id: 'auto', label: 'Tự gửi' }]}
          onChange={(id) => { if (id === 'manual') { if (auto) mode.mutate('manual') } else if (!auto) setAsk(true) }} />
        {ask && (
          <div role="group" aria-label="Xác nhận bật tự gửi" className="flex flex-col gap-2 rounded-field bg-warn-soft p-4">
            <p className="text-footnote font-semibold text-warn">Bật tự gửi cho {sb.title}?</p>
            <p className="text-footnote text-ink-2">Từ giờ, khi khách nhắn, các kỹ năng được phép tự gửi có thể trả lời khách ngay mà không ai duyệt. Bạn tắt lại bất cứ lúc nào ở đây, hoặc bấm Dừng khẩn cấp ở cuối trang.</p>
            <EqualRow><Button variant="primary" busy={mode.isPending} onClick={() => mode.mutate('auto', { onSettled: () => setAsk(false) })}>Bật tự gửi</Button><Button onClick={() => setAsk(false)}>Không</Button></EqualRow>
          </div>)}
        <p className="text-footnote text-ink-2">{auto
          ? 'Chỉ các kỹ năng được phép tự gửi mới gửi khi khách vừa nhắn, qua cùng bộ chặn như khi nhân viên bấm gửi (cửa sổ nhắn, khách từ chối, giờ làm việc). Kỹ năng khác vẫn chỉ soạn nháp.'
          : 'Mọi tin gửi cho khách đều chờ nhân viên bấm gửi. AI chỉ soạn nháp.'}</p>
        {mode.isError && <p role="alert" className="text-footnote text-bad">{explain(mode.error)}</p>}
      </SRow>
      <ReplyWait sb={sb} />
      <SRow label={`Kỹ năng đang chạy (${sb.skills.length})`} desc={<>Quản lý ở trang <Link to="/skills" className="font-semibold text-accent hover:underline">Kỹ năng</Link>.</>}>
        {sb.skills.length === 0 ? <p className="text-footnote text-ink-2">Chưa có kỹ năng nào chạy.</p> : sb.skills.map((k) => (
          <p key={k.name} className="flex flex-wrap items-center gap-2 text-footnote"><b className="font-semibold">{skillTitle(k.name)}</b>
            <Badge tone={k.sends ? 'ai' : 'ok'}>{k.status === 'live' ? 'chạy thật' : 'chạy thử'}{k.sends ? ' · có thể tự gửi' : ''}</Badge></p>))}
      </SRow>
      <SRow label="Giới hạn của AI" desc="Chốt chặn do bạn cấu hình ở kỹ năng.">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="flex flex-col gap-2"><b className="text-footnote">Cụm AI không bao giờ được nói</b><Chips items={sb.never_say} tone="bad" none="Chưa có." /></div>
          <div className="flex flex-col gap-2"><b className="text-footnote">Việc luôn chuyển cho người</b><Chips items={sb.must_handoff} tone="warn" none="Chưa có." /></div>
        </div>
      </SRow>
    </SCard>
  )
}

/** Stopping is not undone by resuming: the queued messages are gone. So it asks first, and says exactly that; resuming is one click. */
function StopDialog({ queued, busy, error, onConfirm, onClose }: { queued: number; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title="Dừng AI ở mọi việc?" onClose={onClose}>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-footnote leading-relaxed text-ink-2">
        <li>AI ngừng đọc tin và soạn nháp ở mọi việc, cho tới khi bạn bấm Cho AI chạy lại.</li>
        <li>{queued > 0 ? <><b className="text-bad">{queued} tin đang chờ gửi sẽ bị huỷ</b>, kể cả tin nhân viên đã duyệt nhưng chưa kịp gửi. Cho AI chạy lại cũng không khôi phục các tin này.</> : 'Hiện không có tin nào đang chờ gửi.'}</li>
        <li>Trong lúc dừng, không tin nào được gửi cho khách từ đây. Nhân viên trả lời khách trực tiếp trên kênh (ví dụ trang Messenger).</li>
      </ul>
      {error && <p role="alert" className="text-footnote text-bad">{error}</p>}
      <DialogActions><Button onClick={onClose}>Hủy</Button><Button variant="dangerSolid" busy={busy} onClick={onConfirm}>Dừng AI</Button></DialogActions>
    </Modal>
  )
}

export function SettingsAi() {
  const q = useAiOverview()
  const kill = useKillSwitch()
  const [asking, setAsking] = useState(false)
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const boxes = q.data.sandboxes
  const paused = boxes.length > 0 && boxes.every((s) => s.status === 'paused')
  return (
    <>
      <SCard>
        <div className="flex items-center gap-3.5 px-4 py-4 sm:px-6">
          <span className={`grid size-8 shrink-0 place-items-center rounded-field ${paused ? 'bg-bad-soft' : 'bg-ok-soft'}`}><span className={`size-2.5 rounded-full ${paused ? 'bg-bad' : 'bg-ok'}`} aria-hidden /></span>
          <div className="min-w-0"><b className={`block text-headline ${paused ? 'text-bad' : 'text-ok'}`}>{paused ? 'AI đang tạm dừng' : 'AI đang chạy'}</b>
            <span className="text-footnote text-ink-2">AI chỉ soạn nháp. Mọi con số phải trùng bảng giá, và mọi tin gửi đi đều qua cùng một đường kiểm.</span></div>
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-ai-soft px-4 py-3 text-footnote text-ink-2 sm:px-6"><Bot className="size-5 shrink-0 text-ai" aria-hidden />Khách luôn được báo đây là AI: <b className="font-semibold text-ai">{q.data.disclosure}</b>
          <span>· đổi tên ở <Link to="/settings?tab=business" className="font-semibold text-accent hover:underline">Doanh nghiệp</Link></span></p>
      </SCard>
      <SCard className={paused ? 'ring-1 ring-bad' : undefined}>
        <div className="flex flex-wrap items-center gap-6 px-4 py-4 sm:px-6">
          <span className="min-w-0 flex-1 basis-64"><b className="flex items-center gap-2 text-headline text-bad"><OctagonAlert className="size-5" aria-hidden />Dừng khẩn cấp</b>
            <span className="mt-1 block text-footnote text-ink-2">{paused ? 'AI đang dừng ở mọi việc. Không tin nào được gửi cho khách từ đây; nhân viên trả lời trực tiếp trên kênh.' : 'Dừng AI ngay ở mọi việc. Tin đang chờ gửi bị huỷ; nhân viên trả lời khách trực tiếp trên kênh.'}</span></span>
          {paused
            ? <Button variant="primary" busy={kill.isPending} onClick={() => kill.mutate(false, { onSuccess: () => q.refetch() })}>Cho AI chạy lại</Button>
            : <Button variant="dangerSolid" onClick={() => { kill.reset(); setAsking(true) }}>Dừng AI</Button>}
          {kill.isError && !asking && <p role="alert" className="w-full text-footnote text-bad">{explain(kill.error)}</p>}
        </div>
      </SCard>
      {asking && <StopDialog queued={q.data.queued} busy={kill.isPending} error={kill.isError ? explain(kill.error) : null} onClose={() => setAsking(false)}
        onConfirm={() => kill.mutate(true, { onSuccess: () => { setAsking(false); q.refetch() } })} />}
      {/* the customer-care jobs' cards and the list of jobs call the paused "Vận hành AI" API (DESIGN 2026-12-07): only the skills stay here */}
      {!AI_OPS_PAUSED && (boxes.length === 0 ? <Notice tone="warn">Thiếu việc Chăm sóc khách của AI. Nhờ người hỗ trợ kỹ thuật thêm.</Notice> : boxes.map((sb) => <SandboxCard key={sb.id} sb={sb} />))}
      <AiSkillsSection />
      {!AI_OPS_PAUSED && <AiJobs />}
    </>
  )
}
