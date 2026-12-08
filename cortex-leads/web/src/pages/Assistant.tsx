import clsx from 'clsx'
import { ArrowUp, Bot, Lock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { explain } from '../api/client'
import { useChat, useProposalVerb, useProposals, useSession } from '../api/hooks'
import type { ChatTurn, Proposal } from '../api/types'
import { Badge, Button, Empty, EqualRow, ErrorBox, Loading, Notice, SidePanel, fieldCls, buttonCls } from '../components/ui'
import { skillTitle } from '../components/skillName'
import { Role } from '../api/enums'
import { CARE_PAUSED, homeOf } from '../components/can'

const SUGGESTIONS = CARE_PAUSED ? ['Kỹ năng nào bị chặn nhiều nhất?', 'Kỹ năng nào nên tắt?', 'Kỹ năng nào chạy nhiều nhất?'] : ['Kỹ năng nào bị chặn nhiều nhất?', 'Có bao nhiêu khách đang bị bỏ rơi?', 'Nhân viên bỏ bao nhiêu nháp?', 'Kỹ năng nào nên tắt?']
type Line = ChatTurn & { refused?: boolean; verified?: boolean }

function Card({ p }: { p: Proposal }) {
  const verb = useProposalVerb()
  return (
    <article className="flex flex-col gap-2.5 rounded-menu bg-surface-2 p-4">
      <Badge tone={p.kind === 'tune_skill' ? 'ai' : 'bad'} className="self-start">{p.kind === 'tune_skill' ? 'Thẻ chiến lược' : 'Cần chú ý'}</Badge>
      <b className="text-body">{p.signal}{p.skill ? ` · ${skillTitle(p.skill)}` : ''}</b>
      <p className="text-footnote text-ink-2">{p.evidence.join(' · ')}</p>
      {p.change && <div className="rounded-field bg-fill p-3"><span className="block text-caption font-semibold text-ink-2">Thay đổi đề xuất</span>
        <b className="text-subhead">{p.change.field}: {String(p.change.from)} → {String(p.change.to)}</b></div>}
      {p.change && <p className="text-caption text-ink-2">Chỉ tạo bản thử; bản đang chạy giữ nguyên cho tới khi bạn bật.</p>}
      {verb.isError && <Notice tone="bad">{explain(verb.error)}</Notice>}
      <EqualRow>
        <Button size="sm" variant={p.danger ? 'dangerSolid' : 'primary'} busy={verb.isPending} onClick={() => verb.mutate({ id: p.id, verb: 'accept' })}>{p.action}</Button>
        <Button size="sm" busy={verb.isPending} onClick={() => verb.mutate({ id: p.id, verb: 'dismiss' })}>Bỏ qua</Button>
      </EqualRow>
    </article>
  )
}

export function Assistant() {
  const { data: me } = useSession()
  const owner = me?.role === Role.OWNER
  const proposals = useProposals(!!owner)
  const chat = useChat()
  const [lines, setLines] = useState<Line[]>([])
  const [panel, setPanel] = useState(false)
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [lines.length, chat.isPending])
  if (me && !owner) return <Navigate to={homeOf(me)} replace />

  const ask = (q: string) => {
    const question = q.trim()
    if (!question || chat.isPending) return
    const history: Line[] = [...lines, { role: 'user', content: question }]
    setLines(history)
    setText('')
    chat.mutate(history.slice(-8).map(({ role, content }) => ({ role, content })), {
      onSuccess: (r) => setLines((l) => [...l, { role: 'assistant', content: r.reply, refused: r.refused, verified: r.verified }]),
    })
  }

  return (
    <div className="flex h-full bg-surface xl:grid xl:grid-cols-[minmax(0,1.618fr)_minmax(0,1fr)]">
      <section aria-label="Trò chuyện với AI tổng" className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-3 pb-3 sm:px-7">
        <header className="glass sticky top-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card p-2 pr-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-ai-soft text-ai" aria-hidden><Bot className="size-5" /></span>
          <div className="min-w-0 flex-1 basis-40"><h1 className="text-headline">AI tổng</h1><p className="text-caption text-ink-2">Giám sát mọi việc của AI · chỉ đề xuất, người quyết định</p></div>
          <Badge tone="ai" className="h-auto min-h-6 py-1 max-sm:whitespace-normal"><Lock className="mr-1 size-3.5 shrink-0" aria-hidden />Chỉ đọc số liệu · không đọc nội dung tin nhắn</Badge>
          <Button type="button" className="xl:hidden" onClick={() => setPanel(true)}>Đề xuất{!!proposals.data?.items.length && <Badge tone="solid">{proposals.data.items.length}</Badge>}</Button>
        </header>
          {lines.length === 0 && <Empty icon={Bot}>Hỏi AI tổng về số liệu, kỹ năng hoặc việc của AI. Ví dụ: “Kỹ năng nào bị chặn nhiều nhất?”</Empty>}
          {lines.map((l, i) => l.role === 'user'
            /* chat bubbles: iMessage shape, radius 20 with a small 6 corner at the tail (not a control or a frame) */
            ? <div key={i} className="flex justify-end"><p className="max-w-[85%] rounded-[13px] rounded-br-[4px] bg-accent px-3.5 py-2 text-body text-white [overflow-wrap:anywhere] sm:max-w-[60%]">{l.content}</p></div>
            : (
              <div key={i} className="flex items-end gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-ai-soft text-ai" aria-hidden><Bot className="size-3.5" /></span>
                <div className={clsx('flex max-w-[85%] min-w-0 flex-col gap-2 rounded-[13px] rounded-bl-[4px] px-3.5 py-2.5 text-body leading-relaxed sm:max-w-[70%]', l.refused ? 'bg-warn-soft text-warn' : 'bg-surface shadow-(--shadow-card)')}>
                  <p>{l.refused && <Lock className="mr-1.5 inline size-3.5" aria-hidden />}{l.content}</p>
                  {l.refused && <Link to="/inbox" className={buttonCls('secondary', 'sm')}>Mở trong Hộp thư</Link>}
                  {l.verified === false && <p className="text-caption text-ink-2">Câu này chưa có số liệu để kiểm chứng.</p>}
                </div>
              </div>))}
          {chat.isPending && <Loading label="AI tổng đang xem số liệu…" />}
          {chat.isError && <Notice tone="bad">{explain(chat.error)}</Notice>}
          <div ref={end} />
        <div className="glass sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-10 mt-auto flex flex-col gap-2 rounded-card p-2">
          <div className="flex gap-1.5 px-1 pt-1 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:flex-wrap">{SUGGESTIONS.map((s) => <Button key={s} type="button" size="sm" onClick={() => ask(s)} disabled={chat.isPending}>{s}</Button>)}</div>
          <form onSubmit={(e) => { e.preventDefault(); ask(text) }} className="flex items-center gap-2">
            <input aria-label="Hỏi AI tổng" value={text} maxLength={600} onChange={(e) => setText(e.target.value)} placeholder="Hỏi AI tổng về số liệu, kỹ năng, việc của AI…" className={`${fieldCls} min-w-0 flex-1`} />
            <Button variant="primary" size="bar" aria-label="Gửi" type="submit" disabled={!text.trim() || chat.isPending}><ArrowUp aria-hidden /></Button>
          </form>
        </div>
        </div>
      </section>
      <SidePanel label="Đề xuất đang chờ" open={panel} onClose={() => setPanel(false)} className="xl:min-w-0 xl:overflow-y-auto xl:border-l-[0.5px] xl:border-line">
        <div className="flex flex-col gap-4 p-5 max-xl:pt-0">
        <div className="flex items-center justify-between"><h2 className="text-headline">Đề xuất đang chờ</h2>{!!proposals.data?.items.length && <Badge tone="solid">{proposals.data.items.length}</Badge>}</div>
        {proposals.isPending ? <Loading /> : proposals.isError ? <ErrorBox onRetry={() => proposals.refetch()} /> : proposals.data.items.length === 0
          ? <Empty>Không có đề xuất nào đang chờ.</Empty> : proposals.data.items.map((p) => <Card key={p.id} p={p} />)}
        </div>
      </SidePanel>
    </div>
  )
}
