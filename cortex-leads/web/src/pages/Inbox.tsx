import clsx from 'clsx'
import { ArrowUp, CalendarPlus, ChevronLeft, MessageCircle, Search, Sparkles, UserRound } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { explain, post } from '../api/client'
import { useConversation, useConversations, useInboxAction, useSession } from '../api/hooks'
import type { ConvFilter, ConvItem, Conversation, Draft } from '../api/types'
import { ago, dateTime, dayMonth } from '../components/format'
import { can } from '../components/can'
import { Time } from '../components/Time'
import { CustomerData } from './CustomerData'
import { Avatar, Badge, Button, Empty, ErrorBox, Label, Loading, Menu, Notice, SidePanel, Tabs, textareaCls, type Tone, buttonCls } from '../components/ui'
import { skillTitle } from '../components/skillName'
import { Perm } from '../api/enums'

const BADGES: Record<string, [string, Tone]> = {
  need_human: ['Cần người', 'bad'], waiting: ['Khách đang chờ', 'warn'], silent: ['Khách im', 'neutral'], booked: ['Đã đặt lịch', 'ok'],
}
function badgeOf(code: string): [string, Tone] {
  if (code.startsWith('promised:')) return [`Hẹn ${dayMonth(code.slice(9))}`, 'accent']
  return BADGES[code] ?? [code, 'neutral']
}

function ConversationList({ filter, setFilter, activeId, onOpen }: { filter: ConvFilter; setFilter: (f: ConvFilter) => void; activeId?: string; onOpen: (id: string) => void }) {
  const q = useConversations(filter)
  const c = q.data?.counts
  return (
    <section aria-label="Danh sách hội thoại" className={clsx('flex w-full shrink-0 flex-col bg-surface md:w-[340px] md:overflow-hidden md:rounded-pane xl:w-90', activeId && 'max-md:hidden')}>
      <div className="flex flex-col gap-3 px-4 pt-5 pb-2">
        <div className="flex items-center justify-between"><h1 className="text-large-title max-sm:text-title">Hộp thư</h1><Search className="size-[18px] text-ink-2" aria-hidden /></div>
        <Tabs tight full value={filter} onChange={setFilter} tabs={[
          { id: 'need_human', label: 'Cần người', count: c?.need_human }, { id: 'waiting', label: 'Đang chờ', count: c?.waiting },
          { id: 'silent', label: 'Khách im', count: c?.silent }, { id: 'all', label: 'Tất cả' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? (
          <Empty icon={MessageCircle}>{filter === 'need_human' ? 'Không có khách nào cần người. Tốt lắm.' : 'Không có hội thoại nào ở mục này.'}</Empty>
        ) : q.data.items.map((it) => <Row key={it.id} it={it} active={it.id === activeId} onOpen={onOpen} />)}
      </div>
    </section>
  )
}

function Row({ it, active, onOpen }: { it: ConvItem; active: boolean; onOpen: (id: string) => void }) {
  return (
    // iPadOS Messages: the chosen conversation is an inset rounded row filled with the accent, its text turned white; the others are plain rows
    // with a hairline that starts after the avatar.
    <div style={{ '--inset': '68px' } as CSSProperties} className={clsx('row-sep', active && 'after:hidden')}>
      <button onClick={() => onOpen(it.id)} aria-current={active} className={clsx('flex w-full gap-3 rounded-field px-3 py-2.5 text-left transition-colors duration-150', active ? 'bg-accent text-white' : 'press-soft hover:bg-fill')}>
        <Avatar name={it.name} size={44} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline justify-between gap-2"><b className="truncate text-headline">{it.name}</b><Time iso={it.at} as="when" className={clsx('shrink-0 text-footnote', active ? 'text-white/80' : 'text-ink-2')} /></span>
          <span className={clsx('line-clamp-2 text-subhead', active ? 'text-white/85' : 'text-ink-2')}>{it.snippet}</span>
          {it.badges.length > 0 && <span className="mt-1.5 flex flex-wrap gap-1">{it.badges.map((b) => { const [l, t] = badgeOf(b); return <Badge key={b} tone={t} className={active ? '!bg-white/22 !text-white' : undefined}>{l}</Badge> })}</span>}
        </span>
      </button>
    </div>
  )
}

function DraftCard({ d, conv }: { d: Draft; conv: Conversation }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(d.text)
  const act = useInboxAction((v: { action: string; edited_text?: string }) => post(`/drafts/${d.id}/action`, v))
  const offchannel = d.route === 'offchannel'
  const canSend = conv.window.open && !offchannel && !d.needs_human
  const run = (action: string, edited?: string) => act.mutate({ action, edited_text: edited })
  return (
    <article aria-label="Nháp của AI" className="my-2 self-stretch rounded-card bg-ai-soft">
     <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2 text-footnote font-semibold text-ai">
        <Sparkles className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 basis-44">{d.needs_human ? 'AI chuyển cho bạn · gợi ý' : 'Nháp AI · chờ nhân viên duyệt'}</span>
        {d.turn && <Badge tone="warn">Khách đang chờ</Badge>}{d.reason && <Badge tone="ai" className="bg-surface">{d.reason}</Badge>}
      </div>
      {editing ? <textarea aria-label="Sửa nháp" value={text} onChange={(e) => setText(e.target.value)} rows={4} className={clsx(textareaCls, '!bg-surface')} />
        : <p className="text-body whitespace-pre-wrap">{d.text}</p>}
      {d.claims.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-caption text-ink-2">Nguồn catalog:{d.claims.map((c, i) => <Badge key={i} tone="ai" className="!bg-surface max-w-full overflow-hidden text-ellipsis"><span className="truncate">{c.source_id} · {String(c.value)}</span></Badge>)}</div>}
      {offchannel && <Notice tone="warn">Cửa sổ nhắn đã đóng: nội dung này là gợi ý để bạn gọi điện hoặc nhắn Zalo, không gửi qua kênh được.</Notice>}
      {d.needs_human && <Notice tone="bad">Hệ thống không tự gửi nháp này. Bạn quyết định và tự liên hệ khách.</Notice>}
      {act.isError && <Notice tone="bad">{explain(act.error)}</Notice>}
      {/* the one or two things done every time are buttons; the rarer answers wait in "⋯" */}
      <div className={clsx('grid items-center gap-2 [&>button]:w-full', canSend ? 'grid-cols-[1fr_1fr_auto]' : 'grid-cols-[1fr_auto]')}>
        {canSend ? <>
          <Button variant="primary" busy={act.isPending} onClick={() => run('approved', editing ? text : undefined)}>Duyệt &amp; gửi</Button>
          <Button onClick={() => setEditing((v) => !v)}>{editing ? 'Dùng nháp gốc' : 'Sửa nháp'}</Button>
        </> : <Button variant="primary" busy={act.isPending} onClick={() => run('sent')}>{offchannel ? 'Đã liên hệ' : 'Tôi đã gửi tay'}</Button>}
        <Menu label="Cách xử lý khác" items={[
          ...(canSend ? [{ label: 'Tôi đã gửi tay', onClick: () => run('sent') }] : []),
          { label: 'Tôi tự làm', onClick: () => run('self') }, { label: 'Bỏ nháp này', onClick: () => run('skipped') }]} />
      </div>
     </div>
    </article>
  )
}

function Composer({ conv }: { conv: Conversation }) {
  const [text, setText] = useState('')
  const send = useInboxAction((t: string) => post(`/conversations/${conv.id}/reply`, { text: t }))
  const submit = () => { const t = text.trim(); if (t) send.mutate(t, { onSuccess: () => setText('') }) }
  const w = conv.window
  return (
    <div className="sticky bottom-0 z-10 mt-auto flex flex-col gap-1.5 bg-linear-to-t from-surface from-60% to-transparent pt-4 pb-[max(12px,env(safe-area-inset-bottom))]">
      {send.isError && <Notice tone="bad">{explain(send.error)}</Notice>}
      <div className="glass relative flex items-end rounded-[22px]">
        <textarea aria-label="Nhập tin nhắn trả lời khách" rows={1} value={text} disabled={!w.open} placeholder={w.open ? 'Nhập tin nhắn trả lời khách…' : 'Cửa sổ nhắn đã đóng'}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
          className="max-h-32 min-h-11 min-w-0 flex-1 resize-none bg-transparent py-[11px] pr-12 pl-4 text-body outline-none placeholder:text-ink-3 disabled:opacity-60" />
        <Button variant="primary" size="icon" aria-label="Gửi" className="absolute right-[5px] bottom-[5px] !size-[34px]" onClick={submit} disabled={!w.open || !text.trim() || send.isPending}><ArrowUp strokeWidth={2.75} aria-hidden /></Button>
      </div>
      <p className="px-4 text-center text-caption text-ink-2">{w.open
        ? `${w.basis === 'human_agent' ? 'Quá cửa sổ tự do: chỉ người gõ tay được gửi' : 'Cửa sổ nhắn tự do'}${w.expires_at ? ` · mở đến ${dateTime(w.expires_at)}` : ''} · tin gửi tay không kèm dòng xưng AI`
        : 'Hãy gọi điện hoặc nhắn Zalo cho khách.'}</p>
    </div>
  )
}

function Center({ conv, onProfile }: { conv: Conversation; onProfile: () => void }) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [conv.id, conv.messages.length, conv.drafts.length])
  const last = [...conv.messages].reverse().find((m) => m.role === 'customer')
  const waiting = conv.messages.at(-1)?.role === 'customer'
  return (
    <section aria-label="Hội thoại" className="flex min-w-0 flex-1 flex-col bg-surface md:overflow-hidden md:rounded-pane">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 sm:px-6">
        {/* iOS 26 Messages: no bar across the top — the person sits in a small glass capsule in the middle, round glass buttons at the sides */}
        <header className="sticky top-0 z-10 -mx-3 mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-linear-to-b from-surface from-55% to-transparent px-3 pt-3 pb-4 sm:-mx-6 sm:px-6">
          <span className="flex">{<Link to="/inbox" aria-label="Về danh sách hội thoại" className={clsx(buttonCls('glass', 'bar'), 'md:hidden')}><ChevronLeft strokeWidth={2.5} aria-hidden /></Link>}</span>
          <div className="glass flex h-field min-w-0 items-center gap-2 rounded-full pr-4 pl-1.5">
            <Avatar name={conv.name} size={32} />
            <h2 className="truncate text-headline">{conv.name}</h2>
            {waiting && last && <Badge tone="warn" className="max-sm:hidden">Chờ {ago(last.at)}</Badge>}
          </div>
          <span className="flex justify-end"><Button variant="glass" size="bar" aria-label="Hồ sơ" className="xl:hidden" onClick={onProfile}><UserRound aria-hidden /></Button></span>
        </header>
        <p className="mb-3 text-center text-caption text-ink-2">{conv.channel === 'messenger' ? 'Messenger' : conv.channel}</p>
        {conv.messages.map((m, i) => {
          const mine = m.role !== 'customer'
          const prev = conv.messages[i - 1]
          const next = conv.messages[i + 1]
          const tail = next?.role !== m.role
          // a centred time over a message that starts the thread or comes an hour after the one before, as Messages does
          const gap = !prev || new Date(m.at).getTime() - new Date(prev.at).getTime() > 3_600_000
          return (
            <div key={m.id} className="flex flex-col">
              {gap && <Time iso={m.at} as="dateTime" className="my-2 text-center text-caption text-ink-2" />}
              {/* chat bubble: iMessage shape — radius 18, a 4 corner on the last bubble of a run; theirs grey, ours accent */}
              <div className={clsx('max-w-[78%] min-w-0 rounded-[18px] px-3 py-[7px] text-body whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-w-[65%]',
                mine ? 'self-end bg-accent text-white' : 'self-start bg-bubble text-ink', tail ? (mine ? 'mb-0.5 rounded-br-[4px]' : 'mb-2 rounded-bl-[4px]') : 'mb-0.5')}>{m.text}</div>
              {mine && tail && <span className="mr-1 mb-2 self-end text-caption text-ink-2">{m.role === 'bot' ? 'Hệ thống' : m.role === 'staff' ? 'Nhân viên' : 'Đã gửi'} · <Time iso={m.at} /></span>}
            </div>
          )
        })}
        {conv.drafts.map((d) => <DraftCard key={d.id} d={d} conv={conv} />)}
        <div ref={end} />
        <Composer conv={conv} />
      </div>
    </section>
  )
}

const OUTCOMES: [string, string][] = [['booked', 'Đã đặt lịch'], ['won', 'Đã chốt'], ['lost', 'Mất khách'], ['reopen', 'Mở lại']]

function Profile({ conv, open, onClose }: { conv: Conversation; open: boolean; onClose: () => void }) {
  const fact = useInboxAction(({ id, verb }: { id: string; verb: 'confirm' | 'reject' }) => post(`/facts/${id}/${verb}`))
  const book = useInboxAction((code: string) => post(`/conversations/${conv.id}/booking`, { slot_code: code }))
  const cancel = useInboxAction((id: string) => post(`/bookings/${id}/cancel`))
  const outcome = useInboxAction((status: string) => post(`/conversations/${conv.id}/outcome`, { status }))
  const err = book.error ?? cancel.error ?? outcome.error ?? fact.error
  const { data: me } = useSession()
  return (
    <SidePanel label="Hồ sơ khách" open={open} onClose={onClose} className="!bg-app xl:w-80 xl:shrink-0 xl:overflow-y-auto xl:rounded-pane">
      <div className="flex flex-col gap-6 p-4 max-xl:pt-0">
      <div className="flex flex-col items-center gap-2 pt-2 text-center"><Avatar name={conv.name} size={72} /><b className="text-title3">{conv.name}</b></div>
      <div className="flex flex-col gap-2"><Label>Khách</Label>
       <div className="card overflow-hidden">
        {([['Ý định', conv.intent], ['Người quyết định', conv.decision_maker], ['Khách hẹn', conv.promised_date && dayMonth(conv.promised_date)], ['Phụ trách', conv.owner ?? 'Chưa gán']] as const).map(([k, v]) =>
          v ? <div key={k} className="row-sep flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-subhead"><span>{k}</span><span className="text-right text-ink-2">{v}</span></div> : null)}
       </div>
      </div>
      {err && <Notice tone="bad">{explain(err)}</Notice>}
      <div className="flex flex-col gap-2.5"><Label>AI đã ghi nhớ</Label>
        {conv.facts.length === 0 ? <p className="px-4 text-footnote text-ink-2">Chưa có gì.</p> : conv.facts.map((f) => (
          <div key={f.id} className="card flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2 text-caption"><span className="text-ink-2">{f.kind}</span>{f.status === 'candidate' ? <Badge tone="warn">Cần xác nhận</Badge> : <span className="text-accent">{f.evidence ? `bằng chứng ×${f.evidence}` : 'nhân viên ghi'}</span>}</div>
            <span className="text-subhead">{f.text}</span>
            {f.status === 'candidate' && <div className="flex gap-2 pt-1"><Button size="sm" variant="primary" onClick={() => fact.mutate({ id: f.id, verb: 'confirm' })}>Xác nhận</Button><Button size="sm" onClick={() => fact.mutate({ id: f.id, verb: 'reject' })}>Bác</Button></div>}
          </div>))}
      </div>
      <div className="flex flex-col gap-2.5"><Label>Lịch học thử</Label>
        {conv.bookings.map((b) => (
          <div key={b.id} className="card flex items-center justify-between gap-2 px-4 py-3 text-subhead">
            <span className="min-w-0"><b><Time iso={b.at} as="dateTime" /></b><br /><span className="text-caption text-ink-2">{b.slot}{b.by_ai ? ' · AI giữ chỗ' : ''}</span></span>
            <Button size="sm" onClick={() => cancel.mutate(b.id)} busy={cancel.isPending}>Huỷ lịch</Button>
          </div>))}
        {conv.bookings.length === 0 && (conv.open_slots.length === 0 ? <p className="px-4 text-footnote text-ink-2">Hiện không có buổi nào còn chỗ.</p> : (
          <div className="card overflow-hidden">
            <b className="row-sep block px-4 pt-3 pb-2 text-subhead font-semibold">Chưa đặt lịch</b>
            {conv.open_slots.map((s) => (
              <div key={s.code} className="row-sep flex min-h-11 items-center justify-between gap-2 px-4 py-1.5 text-subhead">
                <span>{s.ngay} {s.gio} · còn {s.con_cho} chỗ</span>
                <Button size="sm" onClick={() => book.mutate(s.code)} busy={book.isPending}><CalendarPlus aria-hidden />Đặt</Button>
              </div>))}
          </div>))}
      </div>
      <div className="flex flex-col gap-2.5"><Label>Kết quả</Label>
        <div className="grid grid-cols-2 gap-2">{OUTCOMES.map(([k, l]) => <Button size="field" key={k} busy={outcome.isPending} onClick={() => outcome.mutate(k)}>{l}</Button>)}</div></div>
      <div className="flex flex-col gap-2.5"><Label>AI đã làm gì</Label>
        {conv.log.length === 0 ? <p className="px-4 text-footnote text-ink-2">Chưa có gì.</p> : <div className="card overflow-hidden">{conv.log.map((l, i) => (
          <div key={i} className="row-sep flex gap-3 px-4 py-2.5 text-footnote"><Time iso={l.at} className="shrink-0 text-ink-2 tabular-nums" /><span>{l.label}{l.skill ? <span className="text-ink-2"> · {skillTitle(l.skill)}</span> : ''}</span></div>))}</div>}
      </div>
      {can(me, Perm.SETTINGS_MANAGE) && <CustomerData conversationId={conv.id} />}
      </div>
    </SidePanel>
  )
}

function Detail({ id }: { id: string }) {
  const q = useConversation(id)
  const [profile, setProfile] = useState(false)
  if (q.isPending) return <div className="flex-1"><Loading /></div>
  if (q.isError) return <div className="flex-1"><ErrorBox onRetry={() => q.refetch()}>Không mở được hội thoại này.</ErrorBox></div>
  return <><Center conv={q.data} onProfile={() => setProfile(true)} /><Profile conv={q.data} open={profile} onClose={() => setProfile(false)} /></>
}

function Welcome({ counts, name, paused, settings }: { counts?: Record<ConvFilter, number>; name: string; paused: boolean; settings: boolean }) {
  const stat = (n: number | undefined, label: string, tone: string) => (
    <div className="flex min-w-0 flex-col gap-1 rounded-field bg-surface-2 px-5 py-4">
      <b className={clsx('text-title tabular-nums', tone)}>{n ?? '–'}</b><span className="text-footnote text-ink-2">{label}</span>
    </div>
  )
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto rounded-pane bg-surface p-8 max-md:hidden">
      <div className="text-center"><h2 className="text-title">Chào {name}</h2>
        <p className="mt-1 max-w-md text-subhead text-ink-2">{counts && counts.need_human + counts.waiting + counts.silent === 0
          ? 'Hiện không có khách nào đang chờ. Khi có khách nhắn hoặc AI cần bạn quyết, hội thoại sẽ hiện ở bên trái.'
          : 'Đây là tình hình hộp thư. Chọn một mục ở bên trái để bắt đầu.'}</p></div>
      <div className="grid w-full max-w-2xl grid-cols-3 gap-3">{stat(counts?.need_human, 'Cần bạn quyết', 'text-bad')}{stat(counts?.waiting, 'Khách đang chờ', 'text-warn')}{stat(counts?.silent, 'Khách im, chưa ai nhắn lại', 'text-ink')}</div>
      {paused && <Notice tone="bad">AI đang tạm dừng: khách nhắn sẽ không có nháp cho tới khi bạn bật lại.</Notice>}
      <div className="flex gap-2"><Link to="/skills" className={buttonCls('ghost')}>Xem kỹ năng của AI</Link>{settings && <Link to="/settings?tab=ai" className={buttonCls('ghost')}>Cài đặt AI</Link>}</div>
    </div>
  )
}

export function Inbox() {
  const { id } = useParams()
  const nav = useNavigate()
  const { data: me } = useSession()
  const [filter, setFilter] = useState<ConvFilter>('need_human')
  const list = useConversations(filter)
  // Open the first customer of a list instead of an empty pane: on arrival with no conversation chosen, and when the tab
  // changes. A conversation reached by its own link is never replaced.
  const pick = useRef(!id)
  useEffect(() => {
    if (!pick.current || !list.data) return
    pick.current = false
    const first = list.data.items[0]
    // On a phone the list is the page: opening a customer here would hide it.
    if (first && !window.matchMedia?.('(max-width: 767.98px)').matches) nav(`/inbox/${first.id}`, { replace: true })
  }, [list.data, nav])
  const changeTab = (f: ConvFilter) => { pick.current = true; setFilter(f) }
  return (
    // iPadOS 26: each column is its own rounded pane floating on the wallpaper, 8 apart, like the sidebar beside them
    <div className="flex h-full md:gap-2 md:p-2 lg:pl-0">
      <ConversationList filter={filter} setFilter={changeTab} activeId={id} onOpen={(i) => nav(`/inbox/${i}`)} />
      {id ? <Detail key={id} id={id} /> : (
        <Welcome counts={list.data?.counts} name={me?.name.split(' ').slice(-1)[0] ?? 'bạn'} paused={me?.ai === 'paused'} settings={can(me, Perm.SETTINGS_MANAGE)} />)}
    </div>
  )
}
