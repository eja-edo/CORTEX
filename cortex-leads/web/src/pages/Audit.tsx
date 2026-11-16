import clsx from 'clsx'
import { Download, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { explain } from '../api/client'
import { auditQueryString, useAudit, useAuditEvent, useAuditVerify, useSession } from '../api/hooks'
import type { AuditItem, AuditQuery } from '../api/types'
import { DateRange, type Range } from '../components/DateRange'
import { Time } from '../components/Time'
import { full } from '../components/format'
import { Badge, Button, Empty, ErrorBox, Loading, Notice, Field, Page, STACK_CELL, STACK_ROW, TABLE, TD, TH_ROW, TR, fieldCls, type Tone, buttonCls, fieldSmCls } from '../components/ui'
import { Role } from '../api/enums'

const RESULT: Record<AuditItem['result'], { label: string; tone: Tone }> = {
  success: { label: 'Thành công', tone: 'ok' },
  denied: { label: 'Bị từ chối', tone: 'warn' },
  failed: { label: 'Thất bại', tone: 'bad' },
}
const SIZES = [10, 20, 50, 100]

/** 1 … 4 [5] 6 … 20: the pages around the current one, always the first and the last. */
export function pageList(page: number, pages: number): (number | '…')[] {
  const keep = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1] > 1 ? ['…' as const, n] : [n]))
}

export function Pager({ page, pages, total, size, onPage, onSize }: { page: number; pages: number; total: number; size: number; onPage: (p: number) => void; onSize: (s: number) => void }) {
  const from = total ? (page - 1) * size + 1 : 0
  const to = Math.min(page * size, total)
  return (
    <nav aria-label="Phân trang" className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t-[0.5px] border-line py-3 text-footnote text-ink-2">
      <span>Hiển thị {from}–{to} / {total} dòng</span>
      <div className="flex items-center gap-1.5">
        <Button type="button" size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Trước</Button>
        {pageList(page, pages).map((n, i) => n === '…'
          ? <span key={`g${i}`} aria-hidden className="px-1 text-ink-2">…</span>
          : <Button key={n} type="button" size="sm" variant={n === page ? 'tinted' : 'ghost'} className="min-w-7" aria-current={n === page ? 'page' : undefined} aria-label={`Trang ${n}`} onClick={() => onPage(n)}>{n}</Button>)}
        <Button type="button" size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau</Button>
      </div>
      <label className="flex items-center gap-2">Số dòng mỗi trang
        <select value={size} onChange={(e) => onSize(Number(e.target.value))} className={fieldSmCls}>
          {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
    </nav>
  )
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: e, isPending, isError } = useAuditEvent(id)
  const row = (k: string, v: string | null | undefined) => v ? <div key={k}><dt className="text-caption text-ink-2">{k}</dt><dd className="break-all">{v}</dd></div> : null
  return (
    <aside aria-label="Chi tiết sự kiện" className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[420px] animate-sheet-x flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-(--shadow-lift) sm:rounded-l-sheet">
      <div className="flex items-start gap-2">
        <h2 className="flex-1 text-title3 [overflow-wrap:anywhere]">{e?.summary ?? 'Chi tiết'}</h2>
        <Button type="button" size="icon" aria-label="Đóng" onClick={onClose}><X aria-hidden /></Button>
      </div>
      {isPending && <Loading />}
      {isError && <ErrorBox>Không mở được sự kiện này.</ErrorBox>}
      {e && <>
        <dl className="grid grid-cols-2 gap-3 rounded-field bg-surface-2 p-4 text-subhead ring-1 ring-line">
          {row('Thời điểm', full(e.at))}{row('Người thực hiện', `${e.actor} (${e.role})`)}{row('Hành động', e.action)}{row('Kết quả', RESULT[e.result].label)}
          {row('Đối tượng', e.object ? `${e.object.type}${e.object.label ? ` · ${e.object.label}` : ''}` : null)}
          {row('Địa chỉ IP', e.ip)}{row('Trình duyệt', e.user_agent)}{row('Mã yêu cầu', e.request_id)}{row('Phiên', e.session_id)}
        </dl>
        <div>
          <h3 className="mb-1.5 text-footnote font-semibold text-ink-2">Dữ liệu đính kèm (metadata)</h3>
          {Object.keys(e.metadata).length
            ? <pre className="max-h-96 overflow-auto rounded-field bg-fill p-3 text-caption">{JSON.stringify(e.metadata, null, 2)}</pre>
            : <p className="text-footnote text-ink-2">Sự kiện này không có dữ liệu đính kèm.</p>}
        </div>
        <p className="break-all text-caption text-ink-2">Dấu vân tay chuỗi: {e.hash}</p>
      </>}
    </aside>
  )
}

export function Audit() {
  const { data: me } = useSession()
  const owner = me?.role === Role.OWNER
  const [q, setQ] = useState<AuditQuery>({ page: 1, page_size: 20 })
  const [range, setRange] = useState<Range>({})
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const { data, isPending, isError, refetch } = useAudit(q)
  const verify = useAuditVerify()
  const set = (patch: Partial<AuditQuery>) => setQ((p) => ({ ...p, page: 1, ...patch }))
  const field = fieldCls
  return (
    <Page title="Nhật ký hoạt động" subtitle={owner ? 'Ai làm gì, lúc nào, từ đâu. Không ghi nội dung tin nhắn hay khoá truy cập.' : 'Các việc bạn đã làm trong hệ thống.'}
      actions={owner ? <>
          <Button type="button" busy={verify.isPending} onClick={() => verify.mutate()}><ShieldCheck aria-hidden />Kiểm tra toàn vẹn</Button>
          <a href={`/api/v1/audit/export?${auditQueryString({ ...q, page: undefined, page_size: undefined })}`} className={buttonCls()}><Download aria-hidden />Xuất CSV</a>
        </> : undefined}>
      {verify.data && (verify.data.ok
        ? <Notice tone="ok">Nhật ký nguyên vẹn: {verify.data.checked} dòng liên kết đúng.</Notice>
        : <Notice tone="bad">Phát hiện dòng bị sửa hoặc mất, bắt đầu từ lúc {verify.data.first_bad ? full(verify.data.first_bad) : '?'}.</Notice>)}
      {verify.isError && <Notice tone="bad">{explain(verify.error)}</Notice>}
      {/* Filters: time and the selects share one width, search takes the room left, the button is as wide as its word */}
      <form className={clsx('grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3', owner ? 'xl:grid-cols-[minmax(15rem,1.2fr)_repeat(3,minmax(0,1fr))_minmax(0,1.9fr)]' : 'xl:grid-cols-[minmax(15rem,1.2fr)_repeat(2,minmax(0,1fr))_minmax(0,1.9fr)]')} onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || undefined }) }}>
        <DateRange value={range} onChange={(r) => { setRange(r); set({ date_from: r.from, date_to: r.to }) }} />
        {owner && <Field label="Người thực hiện">
          <select className={field} value={q.actor ?? ''} onChange={(e) => set({ actor: e.target.value || undefined })}><option value="">Tất cả</option>{data?.actors.map((a) => <option key={a}>{a}</option>)}</select></Field>}
        <Field label="Nhóm">
          <select className={field} value={q.category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })}><option value="">Tất cả</option>{Object.entries(data?.categories ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Kết quả">
          <select className={field} value={q.result ?? ''} onChange={(e) => set({ result: e.target.value || undefined })}><option value="">Tất cả</option>{Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        {/* search and its button are one cell, so the button stays as wide as its word wherever the row wraps */}
        <div className={clsx('flex min-w-0 items-end gap-2 max-lg:col-span-full', owner ? 'lg:col-span-2 xl:col-span-1' : 'lg:col-span-full xl:col-span-1')}>
          <Field label="Tìm" className="min-w-0 flex-1">
            <input className={`${field} min-w-0`} placeholder="Tóm tắt, IP, mã yêu cầu…" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <Button type="submit" variant="primary" size="field">Tìm</Button>
        </div>
      </form>
      <div className="flex flex-col md:min-h-80 md:flex-1">
        {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()}>Không tải được nhật ký.</ErrorBox> : !data.items.length ? <Empty>Không có sự kiện nào khớp bộ lọc.</Empty> : (
          <div className="min-h-0 flex-1 overflow-auto"><table className={`${TABLE} max-md:block`}>
            <thead className="max-md:hidden">
              <tr className={TH_ROW}><th>Thời điểm</th><th>Người thực hiện</th><th>Việc đã làm</th><th>Kết quả</th><th>IP</th></tr>
            </thead>
            <tbody className="max-md:block">
              {data.items.map((e) => (
                <tr key={e.id} tabIndex={0} onClick={() => setOpen(e.id)} onKeyDown={(k) => k.key === 'Enter' && setOpen(e.id)} className={`press-soft cursor-pointer ${TR} ${STACK_ROW}`}>
                  <td data-label="Thời điểm" className={`whitespace-nowrap ${TD} ${STACK_CELL}`}><Time iso={e.at} as="dateTime" /></td>
                  <td data-label="Người thực hiện" className={`${TD} ${STACK_CELL}`}>{e.actor}</td>
                  <td data-label="Việc đã làm" className={`${TD} max-md:col-span-2 ${STACK_CELL}`}>{e.summary}{e.has_metadata && <Badge className="ml-2">metadata</Badge>}</td>
                  <td data-label="Kết quả" className={`${TD} ${STACK_CELL}`}><Badge tone={RESULT[e.result].tone}>{RESULT[e.result].label}</Badge></td>
                  <td data-label="IP" className={`whitespace-nowrap text-ink-2 ${TD} ${STACK_CELL}`}>{e.ip ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {data && <Pager page={data.page} pages={data.pages} total={data.total} size={data.page_size} onPage={(page) => setQ((p) => ({ ...p, page }))} onSize={(page_size) => setQ((p) => ({ ...p, page: 1, page_size }))} />}
      </div>
      {open && <Detail id={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}
