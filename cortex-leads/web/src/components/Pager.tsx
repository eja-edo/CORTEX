import clsx from 'clsx'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, fieldSmCls } from './ui'

/** Page sizes a person can choose from, everywhere a list is paged. */
export const SIZES = [10, 20, 50, 100]

/** 1 … 4 [5] 6 … 20: the pages around the current one, always the first and the last. */
export function pageList(page: number, pages: number): (number | '…')[] {
  const keep = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1] > 1 ? ['…' as const, n] : [n]))
}

/** The one pager of the console, under every paged list (outside its box): where we are, how many rows a page holds, and the pages,
 *  1 … 4 [5] 6 … 20 when there are many. `unit` names the rows ("lớp", "buổi", "kết quả"). */
export function Pager({ page, pages, total, size, onPage, onSize, unit = 'kết quả', className }: {
  page: number; pages: number; total: number; size: number; onPage: (p: number) => void; onSize: (s: number) => void; unit?: string; className?: string
}) {
  const from = total ? (page - 1) * size + 1 : 0
  const to = Math.min(page * size, total)
  return (
    <nav aria-label="Phân trang" className={clsx('grid items-center gap-3 text-footnote text-ink-2 sm:grid-cols-[1fr_auto_auto]', className)}>
      <span>{total === 0 ? 'Không có kết quả' : <>Hiển thị <b className="text-ink">{from}–{to}</b> trong tổng <b className="text-ink">{total}</b> {unit}</>}</span>
      <label className="flex items-center gap-2">Số dòng/trang
        <select aria-label="Số dòng mỗi trang" value={size} onChange={(e) => onSize(Number(e.target.value))} className={fieldSmCls}>
          {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" size="sm" aria-label="Trang trước" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft aria-hidden /></Button>
        {pageList(page, pages).map((n, i) => n === '…'
          ? <span key={`g${i}`} aria-hidden className="px-1">…</span>
          : <Button key={n} type="button" size="sm" variant={n === page ? 'primary' : 'ghost'} className="min-w-7" aria-current={n === page ? 'page' : undefined} aria-label={`Trang ${n}`} onClick={() => onPage(n)}>{n}</Button>)}
        <Button type="button" size="sm" aria-label="Trang sau" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight aria-hidden /></Button>
      </div>
    </nav>
  )
}

/** A list the browser already holds, cut into pages. Goes back to page 1 when what is shown changes (a search, a filter). */
export function usePaged<T>(items: T[], first = 10, resetOn: unknown = null) {
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(first)
  useEffect(() => { setPage(1) }, [resetOn])
  const pages = Math.max(1, Math.ceil(items.length / size))
  const at = Math.min(page, pages)  // a page that emptied (rows went away) shows the last one there is
  return {
    rows: items.slice((at - 1) * size, at * size),
    pager: { page: at, pages, total: items.length, size, onPage: setPage, onSize: (s: number) => { setSize(s); setPage(1) } },
  }
}
