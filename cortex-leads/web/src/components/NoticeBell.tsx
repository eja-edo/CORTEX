/** The bell (WP72), the same on the console and on the student page: each gives it its own way of asking the server. */
import clsx from 'clsx'
import { Bell, ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { when } from './format'
import { pushDisable, pushEnable, pushOn, pushSupported, type Side, type Subscribe } from './push'
import { Button, Empty, ErrorBox, Loading, Modal, buttonCls } from './ui'

export interface NoticeItem { id: string; kind: 'schedule' | 'reminder'; title: string; body: string; at: string; read: boolean; link: string; join: string | null }
export interface NoticeFeed { items: NoticeItem[]; unread: number; push_key: string | null }
export interface NoticeSource {
  side: Side
  /** who is signed in: what this device remembers push under */
  person: string
  data: NoticeFeed | undefined
  isError: boolean
  refetch: () => void
  read: (ids: string[] | null) => void
  save: Subscribe
  remove: (endpoint: string) => Promise<unknown>
}

export function BellButton({ unread, onClick, className }: { unread: number; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-label={unread ? `Thông báo, ${unread} chưa đọc` : 'Thông báo'} onClick={onClick}
      className={clsx('press relative grid size-8 shrink-0 place-items-center rounded-field text-ink hover:bg-fill pointer-coarse:size-10', className)}>
      <Bell className="size-4.5" strokeWidth={1.75} aria-hidden />
      {unread > 0 && <span aria-hidden className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-system-red px-1 text-caption2 leading-none font-semibold text-white">{unread > 9 ? '9+' : unread}</span>}
    </button>
  )
}

/** A device that had push on tells the server again at each visit: the subscription is only good with the sign-in that made it. */
export function usePushKeptOn({ side, person, data, save }: NoticeSource) {
  const key = data?.push_key
  useEffect(() => {
    if (key && pushOn(side, person)) pushEnable(side, person, key, save).catch(() => {})
    // once per sign-in and key: `save` is a new function at every render
  }, [side, person, key]) // eslint-disable-line react-hooks/exhaustive-deps
}

function Device({ src, pushKey }: { src: NoticeSource; pushKey: string }) {
  const [on, setOn] = useState(() => pushOn(src.side, src.person))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  if (!pushSupported()) return <p className="text-footnote text-ink-2">Trình duyệt này không nhận được thông báo đẩy. Trên iPhone, thêm trang vào màn hình chính rồi mở từ đó.</p>
  const change = async () => {
    setBusy(true); setProblem('')
    try {
      if (on) { await pushDisable(src.side, src.remove); setOn(false) }
      else if (await pushEnable(src.side, src.person, pushKey, src.save)) setOn(true)
      else setProblem('Trình duyệt đang chặn thông báo của trang này. Mở cài đặt trang để cho phép rồi thử lại.')
    } catch {
      setProblem('Chưa bật được trên thiết bị này. Thử lại sau.')
    } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-footnote text-ink-2">{on ? 'Thiết bị này nhận thông báo cả khi không mở trang.' : 'Nhận thông báo cả khi không mở trang.'}</span>
        <Button variant={on ? 'secondary' : 'primary'} size="sm" busy={busy} onClick={change}>{on ? 'Tắt trên thiết bị này' : 'Bật trên thiết bị này'}</Button>
      </div>
      {problem && <p role="alert" className="text-footnote text-bad">{problem}</p>}
    </div>
  )
}

export function NoticePanel({ src, onClose }: { src: NoticeSource; onClose: () => void }) {
  const go = useNavigate()
  const { data } = src
  const open = (n: NoticeItem) => { if (!n.read) src.read([n.id]); onClose(); go(n.link) }
  return (
    <Modal title="Thông báo" onClose={onClose}>
      {data?.push_key && <Device src={src} pushKey={data.push_key} />}
      {!data ? (src.isError ? <ErrorBox onRetry={src.refetch}>Không tải được thông báo.</ErrorBox> : <Loading />)
        : data.items.length === 0 ? <Empty icon={Bell}>Chưa có thông báo nào. Đổi lịch học và nhắc trước giờ học sẽ hiện ở đây.</Empty>
          : (
            <>
              {data.unread > 0 && <Button variant="secondary" size="sm" className="self-end" onClick={() => src.read(null)}>Đánh dấu đã đọc hết</Button>}
              <ul aria-label="Danh sách thông báo" className="flex max-h-[55dvh] flex-col divide-y divide-line overflow-y-auto rounded-card border border-line">
                {data.items.map((n) => (
                  <li key={n.id} className={clsx('flex flex-col', !n.read && 'bg-accent-soft')}>
                    <button type="button" onClick={() => open(n)} className="press-soft flex flex-col gap-0.5 px-3 py-2.5 text-left hover:bg-fill">
                      <span className="flex items-baseline gap-2"><b className="min-w-0 flex-1 text-subhead [overflow-wrap:anywhere]">{n.title}</b><span className="shrink-0 text-caption2 text-ink-2">{when(n.at)}</span></span>
                      <span className="text-footnote text-ink-2 [overflow-wrap:anywhere]">{n.body}</span>
                      {!n.read && <span className="sr-only">Chưa đọc</span>}
                    </button>
                    {n.join && <a href={n.join} target="_blank" rel="noreferrer" onClick={() => { if (!n.read) src.read([n.id]) }} className={buttonCls('secondary', 'sm', 'mx-3 mb-2.5 w-fit')}><ExternalLink aria-hidden />Mở link học</a>}
                  </li>))}
              </ul>
            </>)}
    </Modal>
  )
}
