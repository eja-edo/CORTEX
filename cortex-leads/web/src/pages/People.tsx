import clsx from 'clsx'
import { Users } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { usePeople } from '../api/hooks'
import type { FlagCode, PersonRow, StudentFlag } from '../api/types'
import { Pager, usePaged } from '../components/Pager'
import { Time } from '../components/Time'
import { Badge, Card, Empty, ErrorBox, Field, Loading, Page, SearchField, STACK_CELL, STACK_ROW, TABLE, TD, TH_ROW, TR, Toggle, fieldCls, type Tone } from '../components/ui'

/* Hồ sơ học sinh (DESIGN 2026-12-07): every student of the caller's classes, one row per child however many classes they are in. A teacher gets
   only their own classes from the server, and only those classes of a child; the email is the owner's alone. Every number and every "cần chú ý"
   is counted by the server; this page only filters what it was sent. Not sorted by grade: the list must not read as a ranking. */

export const FLAG: Record<FlagCode, { label: (n: number) => string; filter: string; tone: Tone }> = {
  missing: { label: (n) => `Thiếu ${n} bài`, filter: 'Có bài thiếu', tone: 'bad' },
  often_late: { label: (n) => `Nộp muộn ${n}/5 bài gần nhất`, filter: 'Hay nộp muộn', tone: 'warn' },
  away: { label: (n) => `Vắng ${n} buổi`, filter: 'Vắng từ 2 buổi', tone: 'warn' },
  owes_video: { label: (n) => `Chưa xem bù ${n} video`, filter: 'Vắng mà chưa xem bù video', tone: 'warn' },
  needs_work: { label: (n) => `${n} nhận xét cần cố gắng`, filter: 'Có nhận xét cần cố gắng (30 ngày)', tone: 'accent' },
}
type Filter = FlagCode | 'no_portal' | 'locked'
const PORTAL: Record<'no_portal' | 'locked', string> = { no_portal: 'Chưa vào cổng học sinh', locked: 'Bị khoá cổng học sinh' }

/** Without accents and case: "an" finds "Ân", "dung" finds "Dũng". */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

export function FlagBadge({ f, place }: { f: StudentFlag; place?: string }) {
  const x = FLAG[f.code]
  return <Badge tone={x.tone}>{x.label(f.count)}{place && <span className="font-normal opacity-80"> · {place}</span>}</Badge>
}

function matches(p: PersonRow, q: string, cls: string, flag: string, all: boolean) {
  if (!all && !p.active) return false
  if (cls && !p.classes.some((c) => c.id === cls && (all || c.current))) return false
  if (flag === 'no_portal' && p.portal.signed_in_at) return false
  if (flag === 'locked' && !p.portal.locked) return false
  if (flag in FLAG && !p.flags.some((f) => f.code === flag && (!cls || f.class_id === cls))) return false
  if (!q) return true
  return [p.name, ...p.aliases, p.email ?? ''].some((x) => fold(x).includes(q))
}

export function People() {
  const { data, isPending, isError, refetch } = usePeople()
  const [params, setParams] = useSearchParams()  // the filters are in the address: back from a profile, the list is as it was left
  const navigate = useNavigate()
  const { search } = useLocation()
  const q = params.get('q') ?? ''
  const cls = params.get('class') ?? ''
  const flag = (params.get('flag') ?? '') as Filter | ''
  const all = params.get('all') === '1'
  const put = (k: string, v: string) => setParams((old) => { const n = new URLSearchParams(old); if (v) n.set(k, v); else n.delete(k); return n }, { replace: true })
  const rows = useMemo(() => (data?.people ?? []).filter((p) => matches(p, fold(q.trim()), cls, flag, all))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'vi')), [data, q, cls, flag, all])  // Vietnamese order: Đ after D, not after Y
  const paged = usePaged(rows, 20, `${q}|${cls}|${flag}|${all}`)
  const owner = data?.people.some((p) => p.email != null)
  const open = (p: PersonRow) => navigate(`/students/${p.id}`, { state: { back: search } })
  return (
    <Page title="Học sinh" subtitle={data?.synced_at ? <>Số liệu Classroom cập nhật lúc <Time iso={data.synced_at} as="when" /></> : 'Học sinh của các lớp bạn phụ trách'}>
      {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()} /> : data.people.length === 0 ? (
        <Card><Empty icon={Users}>Chưa có học sinh nào. Học sinh xuất hiện khi lớp cập nhật danh sách từ Classroom hoặc khi chủ trung tâm thêm học sinh.</Empty></Card>
      ) : <>
        <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(16rem,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]">
          <Field label="Tìm kiếm"><SearchField label="Tìm học sinh" placeholder={owner ? 'Tên, tên gọi khác hoặc Gmail' : 'Tên hoặc tên gọi khác'} value={q} onChange={(v) => put('q', v)} /></Field>
          <Field label="Lớp">
            <select className={fieldCls} value={cls} onChange={(e) => put('class', e.target.value)}><option value="">Tất cả các lớp</option>
              {data.classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (đã kết thúc)'}</option>)}</select></Field>
          <Field label="Tình trạng">
            <select className={fieldCls} value={flag} onChange={(e) => put('flag', e.target.value)}><option value="">Tất cả</option>
              <optgroup label="Cần chú ý">{(Object.keys(FLAG) as FlagCode[]).map((k) => <option key={k} value={k}>{FLAG[k].filter}</option>)}</optgroup>
              <optgroup label="Cổng học sinh">{(Object.keys(PORTAL) as (keyof typeof PORTAL)[]).map((k) => <option key={k} value={k}>{PORTAL[k]}</option>)}</optgroup></select></Field>
          <span className="flex h-field items-center gap-2 text-footnote whitespace-nowrap text-ink"><Toggle label="Hiện em đã rời lớp" checked={all} onChange={(on) => put('all', on ? '1' : '')} />
            <span aria-hidden>Hiện em đã rời lớp</span></span>
        </div>
        <div className="overflow-x-auto max-md:overflow-visible">
          <table className={`${TABLE} max-md:block md:min-w-[900px]`}>
            <thead className="max-md:hidden"><tr className={TH_ROW}>{['Học sinh', 'Lớp', 'Nộp bài', 'Có mặt', 'Nhận xét', 'Cần chú ý'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody className="max-md:block">{paged.rows.map((p) => {
              const places = p.classes.filter((c) => all || c.current)
              return (
                <tr key={p.id} onClick={() => open(p)} className={clsx(TR, STACK_ROW, 'press-soft cursor-pointer')}>
                  <td data-label="Học sinh" className={`${TD} ${STACK_CELL}`}>
                    <Link to={`/students/${p.id}`} state={{ back: search }} onClick={(e) => e.stopPropagation()} className={clsx('font-medium hover:underline', !p.active && 'text-ink-3')}>{p.name}</Link>
                    {p.aliases.length > 0 && <span className="block text-footnote text-ink-2">{p.aliases.join(', ')}</span>}</td>
                  <td data-label="Lớp" className={`${TD} ${STACK_CELL}`}><span className="flex flex-wrap gap-1">{places.map((c) => <Badge key={c.id}>{c.name}{!c.current && ' (đã rời)'}</Badge>)}</span></td>
                  <td data-label="Nộp bài" className={clsx(TD, STACK_CELL, 'tabular-nums', p.summary.missing > 0 && 'font-semibold text-bad')}>{p.summary.given ? `${p.summary.done}/${p.summary.given}` : '–'}</td>
                  <td data-label="Có mặt" className={`${TD} ${STACK_CELL} tabular-nums`}>{p.attendance.marked ? `${p.attendance.present + p.attendance.late}/${p.attendance.marked}` : '–'}</td>
                  <td data-label="Nhận xét" className={`${TD} ${STACK_CELL} text-footnote whitespace-nowrap`}>{p.notes.praise + p.notes.needs_work + p.notes.reminder === 0 ? <span className="text-ink-3">–</span>
                    : <>Khen {p.notes.praise} · Cần cố gắng {p.notes.needs_work}</>}</td>
                  <td data-label="Cần chú ý" className={`${TD} ${STACK_CELL}`}>{p.flags.length === 0 ? <span className="text-ink-3">–</span> : (
                    <span className="flex flex-wrap gap-1">{p.flags.map((f, i) => <FlagBadge key={i} f={f} place={places.length > 1 ? f.class_name : undefined} />)}</span>)}</td>
                </tr>)
            })}
              {rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-ink-2">Không có học sinh nào khớp bộ lọc.</td></tr>}</tbody>
          </table>
        </div>
        {rows.length > 0 && <Pager {...paged.pager} unit="học sinh" />}
      </>}
    </Page>)
}
