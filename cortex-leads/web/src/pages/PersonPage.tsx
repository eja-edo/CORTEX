import clsx from 'clsx'
import { ChevronLeft, ChevronRight, ExternalLink, FileText, PlayCircle, School, UserCog } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useSession, usePerson, useStudentDetail } from '../api/hooks'
import { Perm } from '../api/enums'
import type { NoteKind, PersonClass, PersonWho, StudentDayRow, StudentDetail } from '../api/types'
import { can } from '../components/can'
import { dayFull, num } from '../components/format'
import { Time } from '../components/Time'
import { Avatar, Badge, Card, Empty, ErrorBox, Loading, Meter, Notice, Page, Segmented, TABLE, TD, TH_ROW, TR, Tabs, backCls, type Tone } from '../components/ui'
import { ATTENDANCE } from './Attendance'
import { KIND } from './LessonNotes'
import { FlagBadge } from './People'
import { Aliases, Cell } from './Students'

/* Hồ sơ học sinh (DESIGN 2026-12-07). /students/:id: who the child is and the classes of theirs the caller may see (a teacher: only the classes
   they were given; the others are not shown, not even counted). /students/:id/classes/:classId: the child in one class, lesson day by lesson day.
   `:id` is any of the child's rows; the server finds the rest. Every number is the server's. */

const pct = (n: number | null | undefined) => (n == null ? '–' : `${num(n)}%`)

function PortalLine({ who }: { who: PersonWho }) {
  const [label, tone]: [string, Tone] = who.portal.locked ? ['Đã khoá', 'bad'] : who.portal.signed_in_at ? ['Đang dùng', 'ok'] : who.portal.account ? ['Chưa đăng nhập', 'warn'] : ['Chưa có tài khoản', 'neutral']
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-footnote text-ink-2">Cổng học sinh: <Badge tone={tone}>{label}</Badge>
      {who.portal.signed_in_at && <>· đăng nhập gần nhất <Time iso={who.portal.signed_in_at} as="when" /></>}</span>)
}

function Tile({ k, v, tone }: { k: string; v: string; tone?: Tone }) {
  return (
    <div className="rounded-field bg-fill px-3 py-2"><dt className="text-caption text-ink-2">{k}</dt>
      <dd className={clsx('text-headline tabular-nums', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}>{v}</dd></div>)
}

function ClassCard({ id, c }: { id: string; c: PersonClass }) {
  const s = c.summary
  return (
    <li className="card overflow-hidden">
      <Link to={`/students/${id}/classes/${c.class.id}`} className="press-soft flex h-full flex-col gap-3 p-4 hover:bg-fill">
        <span className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-field bg-accent-soft text-accent" aria-hidden><School className="size-4" /></span>
          <b className="min-w-0 flex-1 truncate text-headline">{c.class.name}</b><ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden /></span>
        <dl className="grid grid-cols-2 gap-2">
          <Tile k="Đã nộp" v={s.given ? `${s.done}/${s.given}` : '–'} tone={s.missing ? 'bad' : undefined} />
          <Tile k="Điểm trung bình" v={pct(s.average)} />
          <Tile k="Có mặt" v={c.attendance.marked ? `${c.attendance.present + c.attendance.late}/${c.attendance.marked}` : '–'} />
          <Tile k="Video đã xem hết" v={c.videos.total ? `${c.videos.watched}/${c.videos.total}` : '–'} />
        </dl>
        {c.flags.length > 0 && <span className="flex flex-wrap gap-1">{c.flags.map((f) => <FlagBadge key={f.code} f={f} />)}</span>}
      </Link>
    </li>)
}

export function PersonPage() {
  const { id = '' } = useParams()
  const { state } = useLocation() as { state: { back?: string } | null }
  const { data, isPending, isError, refetch } = usePerson(id)
  const owner = can(useSession().data, Perm.TEAM_MANAGE)
  const back = <Link to={`/students${state?.back ?? ''}`} aria-label="Về Học sinh" className={backCls}><ChevronLeft strokeWidth={2} aria-hidden /></Link>
  if (isPending) return <Loading />
  if (isError) return <Page title="Học sinh" back={back}><ErrorBox onRetry={() => refetch()}>Không mở được hồ sơ này.</ErrorBox></Page>
  const who = data.student
  const now = data.classes.filter((c) => c.current)
  const past = data.classes.filter((c) => !c.current)
  return (
    <Page title="Hồ sơ học sinh" back={back}>
      <Card className="flex flex-wrap items-start gap-4 p-5">
        <Avatar name={who.name} size={56} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-title3 font-semibold">{who.name}</h2>
          {who.aliases.length > 0 && <span className="text-footnote text-ink-2">Tên gọi khác: {who.aliases.join(', ')}</span>}
          {who.email && <span className="text-footnote text-ink-2">Gmail: <b className="font-medium text-ink">{who.email}</b></span>}
          <PortalLine who={who} />
        </div>
        {owner && who.account_id && <Link to="/team" className="inline-flex items-center gap-1.5 text-footnote font-semibold text-accent hover:underline"><UserCog className="size-4" aria-hidden />Quản lý tài khoản</Link>}
      </Card>
      <section aria-label="Các lớp đang học" className="flex flex-col gap-3">
        <h2 className="text-headline">Các lớp đang học ({now.length})</h2>
        {now.length === 0 ? <Card><Empty>Em không còn học lớp nào bạn phụ trách.</Empty></Card>
          : <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{now.map((c) => <ClassCard key={c.class.id} id={id} c={c} />)}</ul>}
      </section>
      {past.length > 0 && (
        <details className="flex flex-col gap-3">
          <summary className="cursor-pointer text-headline">Lớp đã rời hoặc đã kết thúc ({past.length})</summary>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{past.map((c) => <ClassCard key={c.class.id} id={id} c={c} />)}</ul>
        </details>)}
    </Page>)
}

// --- the child in one class -------------------------------------------------------------------------------------------------------------------
type Tab = 'days' | 'notes' | 'works' | 'attendance'
const TABS: Tab[] = ['days', 'notes', 'works', 'attendance']

const rowLink = 'press-soft -mx-2 flex min-w-0 items-center gap-3 rounded-field px-2 py-1.5 hover:bg-fill'

/** One lesson day of the student's. The whole card leads to the day's page with this student's panel open; a recording opens in its player,
 *  a piece of work on its grading page (Cortex's) or on Classroom. */
function DayCard({ d, x, classId }: { d: StudentDayRow; x: StudentDetail; classId: string }) {
  const navigate = useNavigate()
  const notes = x.lesson_notes.filter((n) => d.notes.includes(n.id))
  const works = x.works.filter((w) => d.works.includes(w.id))
  const day = d.id ? `/classes/${classId}/sessions/${d.id}` : null
  const open = day ? `${day}?tab=students&student=${x.student.id}` : null
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  return (
    <li className={clsx('card flex flex-col gap-2 p-4', open && 'press-soft cursor-pointer hover:bg-fill/50')} onClick={open ? () => navigate(open) : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-headline">{open ? <Link to={open} onClick={stop} className="hover:underline">{d.title}</Link> : 'Chưa xếp buổi'}
          {d.held_on && <span className="ml-2 text-footnote font-normal text-ink-2">{dayFull(d.held_on)}</span>}</h3>
        {d.attendance ? <Badge tone={ATTENDANCE[d.attendance.status][1]}>{ATTENDANCE[d.attendance.status][0]}</Badge> : d.id && <span className="text-footnote text-ink-3">Chưa điểm danh</span>}
        {open && <span className="inline-flex items-center gap-0.5 text-footnote font-semibold text-accent">Xem buổi học<ChevronRight className="size-4" aria-hidden /></span>}
      </div>
      {d.lessons.length > 0 && (
        <ul aria-label="Bài giảng" className="flex flex-col">{d.lessons.map((l) => (
          <li key={l.id}><Link to={`${day}?file=${l.id}`} onClick={stop} className={clsx(rowLink, 'flex-wrap text-subhead')}>
            <PlayCircle className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="min-w-0 flex-1 truncate">{l.name}</span>
            {l.must_watch && <Badge tone={l.met ? 'ok' : 'warn'}>{l.met ? 'Đã xem bù đủ' : 'Phải xem bù 85%'}</Badge>}
            <span className="text-footnote text-ink-2 tabular-nums">{l.view ? `Đã xem ${l.view.pct}%` : 'Chưa xem'}</span>
            {l.quiz.asked > 0 && <span className="text-footnote text-ink-2 tabular-nums">Câu hỏi: trả lời {l.quiz.answered}/{l.quiz.asked}, đúng ngay {l.quiz.right_first}</span>}
            <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden /></Link></li>))}</ul>)}
      {works.length > 0 && (
        <ul aria-label="Bài tập" className="flex flex-col">{works.map((w) => {
          const inner = <><FileText className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="min-w-0 flex-1 truncate text-subhead">{w.title}</span><Cell mark={w.mark} work={{ ...w, given: 0, done: 0 }} /></>
          return (
            <li key={w.id}>{w.assignment_id ? <Link to={`/classes/${classId}/assignments/${w.assignment_id}${w.item_id ? `?item=${w.item_id}` : ''}`} onClick={stop} className={rowLink}>{inner}<ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden /></Link>
              : w.link ? <a href={w.link} target="_blank" rel="noreferrer" onClick={stop} className={rowLink}>{inner}<ExternalLink className="size-4 shrink-0 text-ink-3" aria-label="Mở trên Classroom" /></a>
                : <div className="flex items-center gap-3 py-1.5">{inner}</div>}</li>)
        })}</ul>)}
      {notes.length > 0 && (
        <ul aria-label="Nhận xét" className="flex flex-col gap-1 pt-1">{notes.map((n) => (
          <li key={n.id} className="flex items-start gap-1.5 text-footnote"><Badge tone={KIND[n.kind][1]}>{KIND[n.kind][0]}</Badge><span>{n.note}</span></li>))}</ul>)}
      {d.waiting > 0 && day && <Link to={`${day}?tab=students&student=${x.student.id}`} onClick={stop} className="text-footnote font-semibold text-accent hover:underline">{d.waiting} nhận xét đang chờ duyệt</Link>}
    </li>)
}

function Days({ x, classId }: { x: StudentDetail; classId: string }) {
  const shown = x.days.filter((d) => !d.empty)
  const quiet = x.days.length - shown.length
  return (
    <div className="flex flex-col gap-3">
      {shown.length === 0 ? <Card><Empty>Chưa có buổi học nào có điểm danh, bài giảng, bài tập hay nhận xét của em.</Empty></Card>
        : <ul className="flex flex-col gap-3">{shown.map((d) => <DayCard key={d.id ?? 'loose'} d={d} x={x} classId={classId} />)}</ul>}
      {quiet > 0 && <p className="text-footnote text-ink-2">{quiet} buổi khác chưa có gì của em.</p>}
    </div>)
}

function Notes({ x, classId }: { x: StudentDetail; classId: string }) {
  const [kind, setKind] = useState<NoteKind | 'all'>('all')
  const count = (k: NoteKind) => x.lesson_notes.filter((n) => n.kind === k).length
  const shown = x.lesson_notes.filter((n) => kind === 'all' || n.kind === kind)
  return (
    <div className="flex flex-col gap-3">
      {x.notes_waiting.map((w) => (
        <Notice key={w.day_id ?? 'loose'} tone="accent" action={w.day_id ? <Link to={`/classes/${classId}/sessions/${w.day_id}?tab=students`} className="font-semibold text-accent hover:underline">Duyệt</Link> : undefined}>
          {w.count} nhận xét về em đang chờ duyệt{w.day ? ` ở ${w.day}` : ''}.</Notice>))}
      <Segmented label="Loại nhận xét" value={kind} onChange={setKind} options={[{ id: 'all', label: `Tất cả ${x.lesson_notes.length}` },
        ...(Object.keys(KIND) as NoteKind[]).map((k) => ({ id: k, label: `${KIND[k][0]} ${count(k)}` }))]} />
      {shown.length === 0 ? <Card><Empty>Chưa có nhận xét nào đã duyệt.</Empty></Card> : (
        <ul className="card overflow-hidden">{shown.map((n) => (
          <li key={n.id} className="row-sep flex flex-col gap-1 px-4 py-3">
            <span className="flex flex-wrap items-center gap-2"><Badge tone={KIND[n.kind][1]}>{KIND[n.kind][0]}</Badge>
              <span className="text-footnote text-ink-2">{n.day ?? n.lesson} · <Time iso={n.at} as="when" />{n.own ? ' · giáo viên tự viết' : ''}</span></span>
            <span className="text-body">{n.note}</span>
            {n.quote && <q className="text-footnote text-ink-2 italic">{n.quote}</q>}
          </li>))}</ul>)}
    </div>)
}

function Works({ x }: { x: StudentDetail }) {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      {x.works.length === 0 ? <Card><Empty>Em chưa được giao bài nào trong lớp này.</Empty></Card> : (
        <div className="overflow-x-auto"><table className={clsx(TABLE, 'min-w-[520px]')}>
          <thead><tr className={TH_ROW}><th>Bài</th><th>Hạn nộp</th><th>Kết quả</th><th /></tr></thead>
          <tbody>{x.works.map((w) => (
            <tr key={w.id} className={TR}><td className={clsx(TD, 'font-medium')}>{w.title}</td>
              <td className={clsx(TD, 'text-ink-2')}>{w.due ? <Time iso={w.due} as="when" /> : '–'}</td>
              <td className={TD}><Cell mark={w.mark} work={{ ...w, given: 0, done: 0 }} /></td>
              <td className={clsx(TD, 'text-right')}>{w.link && <a href={w.link} target="_blank" rel="noreferrer" aria-label={`Mở ${w.title} trên Classroom`} className="text-ink-3 hover:text-ink"><ExternalLink className="size-4" aria-hidden /></a>}</td>
            </tr>))}</tbody></table></div>)}
      <Card className="flex flex-col gap-3 p-4"><h3 className="text-subhead font-semibold">Điểm theo tiêu chí</h3>
        {x.criteria.length === 0 ? <p className="text-footnote text-ink-2">Chưa có bài nào chấm theo tiêu chí trong Cortex.</p>
          : x.criteria.map((c) => <Meter key={c.label} label={`${c.label} (${c.works} bài)`} value={c.score} total={c.points} />)}</Card>
    </div>)
}

function Roll({ x }: { x: StudentDetail }) {
  const t = x.attendance
  const days = x.days.filter((d) => d.attendance)
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5"><Tile k="Tỉ lệ có mặt" v={pct(t.rate)} /><Tile k="Có mặt" v={String(t.present)} />
        <Tile k="Đi muộn" v={String(t.late)} tone={t.late ? 'warn' : undefined} /><Tile k="Vắng" v={String(t.absent)} tone={t.absent ? 'bad' : undefined} /><Tile k="Có phép" v={String(t.excused)} /></dl>
      {days.length === 0 ? <Card><Empty>Chưa có buổi nào điểm danh em.</Empty></Card> : (
        <ul className="card overflow-hidden">{days.map((d) => (
          <li key={d.id} className="row-sep flex flex-wrap items-center gap-2 px-4 py-2.5">
            <span className="min-w-0 flex-1 text-subhead">{d.title}{d.held_on && <span className="ml-2 text-footnote text-ink-2">{dayFull(d.held_on)}</span>}</span>
            {d.attendance!.note && <span className="text-footnote text-ink-2">{d.attendance!.note}</span>}
            <Badge tone={ATTENDANCE[d.attendance!.status][1]}>{ATTENDANCE[d.attendance!.status][0]}</Badge>
          </li>))}</ul>)}
    </div>)
}

export function PersonClassPage() {
  const { id = '', classId = '' } = useParams()
  const person = usePerson(id)
  const place = person.data?.classes.find((c) => c.class.id === classId)
  const detail = useStudentDetail(classId, place?.student_id ?? null)
  const [params, setParams] = useSearchParams()
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'days'
  const back = <Link to={`/students/${id}`} aria-label="Về hồ sơ học sinh" className={backCls}><ChevronLeft strokeWidth={2} aria-hidden /></Link>
  if (person.isPending || (place && detail.isPending)) return <Loading />
  if (person.isError || detail.isError || !place) return <Page title="Học sinh" back={back}><ErrorBox onRetry={() => { void person.refetch(); void detail.refetch() }}>Không mở được lớp này của học sinh.</ErrorBox></Page>
  const x = detail.data!
  return (
    <Page title={person.data!.student.name} subtitle={<>{x.class.name}{x.synced_at && <> · số liệu Classroom cập nhật lúc <Time iso={x.synced_at} as="when" /></>}</>} back={back}>
      {!place.active && <Notice tone="neutral">Em đã rời lớp này. Kết quả cũ vẫn được giữ.</Notice>}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        <Tile k="Đã nộp" v={x.summary.given ? `${x.summary.done}/${x.summary.given}` : '–'} /><Tile k="Thiếu" v={String(x.summary.missing)} tone={x.summary.missing ? 'bad' : undefined} />
        <Tile k="Nộp muộn" v={String(x.summary.late)} tone={x.summary.late ? 'warn' : undefined} /><Tile k="Điểm trung bình" v={pct(x.summary.average)} />
        <Tile k="Có mặt" v={x.attendance.marked ? `${x.attendance.present + x.attendance.late}/${x.attendance.marked}` : '–'} />
        <Tile k="Video đã xem hết" v={x.videos.total ? `${x.videos.watched}/${x.videos.total}` : '–'} />
        <Tile k="Câu hỏi đúng ngay" v={x.quiz.asked ? `${x.quiz.right_first}/${x.quiz.asked}` : '–'} />
      </dl>
      {x.flags.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="text-footnote text-ink-2">Cần chú ý:</span>{x.flags.map((f) => <FlagBadge key={f.code} f={f} />)}</div>}
      <Tabs value={tab} onChange={(t) => setParams((old) => { const n = new URLSearchParams(old); n.set('tab', t); return n }, { replace: true })}
        tabs={[{ id: 'days', label: 'Theo buổi' }, { id: 'notes', label: 'Nhận xét', count: x.lesson_notes.length }, { id: 'works', label: 'Bài tập', count: x.works.length }, { id: 'attendance', label: 'Điểm danh' }]} />
      {tab === 'days' && <Days x={x} classId={classId} />}
      {tab === 'notes' && <Notes x={x} classId={classId} />}
      {tab === 'works' && <Works x={x} />}
      {tab === 'attendance' && <Roll x={x} />}
      <Card className="p-4"><Aliases key={place.student_id} classId={classId} studentId={place.student_id} saved={x.student.aliases} /></Card>
    </Page>)
}

