import { BookOpen, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, ExternalLink, Film, GraduationCap, House, LogOut, Menu, Mic, RotateCcw, School, UserCheck, X } from 'lucide-react'
import { onlineManager, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { explain } from '../api/client'
import { WEEKDAYS, addDays, dateOnly, dateTime, dayFull, dayMonth, lessonTime, num, weekdayOf } from '../components/format'
import { WeekCalendar, hueOf } from '../components/WeekCalendar'
import { Place } from '../components/Place'
import { LESSON_STATUS } from '../pages/Schedule'
import { MATERIAL_ICON, MaterialView, sizeOf } from '../components/Materials'
import { Avatar, Badge, Button, Card, Empty, ErrorBox, List, ListRow, Loading, Notice, Page, Tabs, backCls, type Tone, DialogActions, Modal, buttonCls } from '../components/ui'
import { ATTENDANCE } from '../pages/Attendance'
import { KIND } from '../pages/LessonNotes'
import { Counts } from '../pages/Students'
import { QuizPlayer } from './QuizPlayer'
import { Today } from './Today'
import { PracticeBanner, PracticeList, PracticePage } from './Practice'
import { AuthFrame } from '../pages/Recovery'
import { BellButton, NoticePanel, usePushKeptOn } from '../components/NoticeBell'
import {
  useStudentNotices, SIGN_IN_PROBLEM, SIGN_IN_URL, backTo, onStudentSignedOut, useChoices, useChoose, useMyAttendance, useMyClass, useMySchedule, useMyClasses, useStudentLogout, useStudentSession,
  type ClassDetail, type MyLesson, type StudentMaterial, type StudentClass, type StudentDay, type StudentLesson, type StudentMe, type StudentWork, type WorkState,
} from './api'

/* Cổng học sinh (WP58). Mounted at /student/* by App: its own sign-in (Google), its own layout, nothing of the console's shell or session.
   Made for a phone first: one column, big rows. Every number comes from the server; nothing is worked out here beyond formatting. */

const STATE: Record<WorkState, [string, Tone]> = { graded: ['Đã có điểm', 'ok'], turned_in: ['Đã nộp', 'accent'], missing: ['Chưa nộp, quá hạn', 'bad'], open: ['Chưa nộp', 'neutral'], given: ['Đã giao', 'accent'] }

function GoogleButton({ back }: { back: string }) {
  return <a href={back ? `${SIGN_IN_URL}?next=${encodeURIComponent(back)}` : SIGN_IN_URL} className="press flex h-11 w-full items-center justify-center gap-2 rounded-field bg-accent font-semibold text-white">Đăng nhập bằng Google</a>
}

function SignIn() {
  const { data: me } = useStudentSession()
  const [q] = useSearchParams()
  const { expired } = (useLocation().state ?? {}) as { expired?: boolean }
  const back = backTo(q.get('next'))
  if (me) return <Navigate to={`/student${back}`} replace />
  const problem = q.get('error')
  return (
    <AuthFrame title="Cổng học sinh" sub="Xem bài giảng, bài tập và kết quả của em">
      <div className="flex flex-col gap-4">
        {expired && !problem && <Notice tone="warn">Phiên đăng nhập đã hết, em đăng nhập lại nhé.</Notice>}
        {problem && <p role="alert" className="text-footnote text-bad">{SIGN_IN_PROBLEM[problem] ?? 'Không đăng nhập được. Hãy thử lại.'}</p>}
        <GoogleButton back={back} />
        <p className="text-center text-footnote text-ink-2">Dùng đúng Gmail em đã báo với trung tâm.</p>
        <p className="text-center text-footnote text-ink-2">Giáo viên hoặc nhân viên trung tâm? <a href="/app/login" className="font-semibold text-accent underline">Đăng nhập ở đây</a>.</p>
      </div>
    </AuthFrame>
  )
}

/** One child at two centres that both use Cortex: they pick which one. */
function Choose() {
  const choices = useChoices()
  const choose = useChoose()
  const go = useNavigate()
  const [q] = useSearchParams()
  const back = backTo(q.get('next'))
  if (choices.isPending) return <Loading />
  if (choices.isError) return <Navigate to="/student/sign-in?error=BAD_STATE" replace />
  return (
    <AuthFrame title="Chọn trung tâm" sub={choices.data.email ? `Tài khoản ${choices.data.email} học ở nhiều trung tâm` : 'Em học ở nhiều trung tâm'}>
      <List label="Trung tâm">
        {choices.data.places.map((p) => <ListRow key={p.id} title={p.name} onClick={() => choose.mutate(p.id, { onSuccess: () => go(`/student${back}`, { replace: true }) })} />)}
      </List>
      {choose.isError && <p role="alert" className="mt-3 text-footnote text-bad">{explain(choose.error)}</p>}
    </AuthFrame>
  )
}

function Shell() {
  const { data: me, isPending, isError, refetch } = useStudentSession()
  const logout = useStudentLogout()
  const qc = useQueryClient()
  const [expired, setExpired] = useState(false)
  const here = useLocation()
  const signedIn = Boolean(me)
  useEffect(() => {
    if (!signedIn) return
    onStudentSignedOut(() => { setExpired(true); qc.setQueryData(['student', 'session'], null) })
    return () => onStudentSignedOut(null)
  }, [signedIn, qc])
  if (isPending) return <Loading />
  if (isError && me === undefined) return <ErrorBox onRetry={() => refetch()}>Không kết nối được máy chủ. Trang sẽ tự kết nối lại khi mạng ổn định.</ErrorBox>
  if (!me) {
    const back = backTo(here.pathname.replace(/^\/student/, '') + here.search)  // a link to a lesson opened before signing in: come back to it
    return <Navigate to={back ? `/student/sign-in?next=${encodeURIComponent(back)}` : '/student/sign-in'} replace state={{ expired }} />
  }
  return <Frame me={me} onLogout={() => logout.mutate()} />
}

const itemCls = ({ isActive }: { isActive: boolean }) => clsx('flex h-8 items-center gap-2 rounded-field px-2 text-footnote pointer-coarse:h-10 pointer-coarse:text-callout',
  isActive ? 'bg-accent-soft font-semibold text-ink' : 'press text-ink hover:bg-fill')

/** Without a network nothing loads and nothing is sent, and both wait quietly: say so. */
function Offline() {
  const online = useSyncExternalStore((f) => onlineManager.subscribe(f), () => onlineManager.isOnline())
  if (online) return null
  return <p role="status" className="shrink-0 bg-warn-soft px-4 py-2 text-footnote text-ink">Đang mất mạng. Trang và câu trả lời đang chờ, có mạng lại sẽ tự tải và tự gửi.</p>
}

/** The student page's own side bar, the same panel as the console's and nothing of its menu: their classes, who they are, and signing out.
 *  Below `lg` it is a drawer over the page: the page behind is inert while it is open, and any move to another page closes it. */
function Frame({ me, onLogout }: { me: StudentMe; onLogout: () => void }) {
  const classes = useMyClasses()
  const { key } = useLocation()
  const [menu, setMenu] = useState(false)
  const notices = useStudentNotices(me.email ?? me.name ?? '')
  const [bell, setBell] = useState(false)
  usePushKeptOn(notices)
  const opener = useRef<HTMLButtonElement>(null)
  const closer = useRef<HTMLButtonElement>(null)
  const shut = () => { setMenu(false); opener.current?.focus() }
  useEffect(() => setMenu(false), [key])
  useEffect(() => {
    if (!menu) return
    closer.current?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); opener.current?.focus() } }
    const wide = window.matchMedia?.('(min-width: 1024px)')
    const grown = () => { if (wide?.matches) setMenu(false) }
    window.addEventListener('keydown', esc); wide?.addEventListener('change', grown)
    return () => { window.removeEventListener('keydown', esc); wide?.removeEventListener('change', grown) }
  }, [menu])
  const who = me.name ?? me.email ?? 'Học sinh'
  const mark = <span className="grid size-6 shrink-0 place-items-center rounded-field bg-accent text-white" aria-hidden><GraduationCap className="size-3.5" /></span>
  return (
    <div className="flex h-full overflow-hidden">
      {menu && <div aria-hidden className="fixed inset-0 z-30 animate-scrim-in bg-scrim lg:hidden" onClick={shut} />}
      <aside id="student-menu" className={clsx('flex min-h-0 flex-col overflow-hidden bg-surface transition-[translate,visibility] duration-(--dur-smooth) ease-smooth max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:w-[min(17rem,85vw)] max-lg:shadow-(--shadow-lift) motion-reduce:transition-none lg:w-60 lg:shrink-0 lg:border-r lg:border-line', !menu && 'max-lg:invisible max-lg:-translate-x-[105%]')}>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
          {mark}
          <div className="min-w-0 flex-1 leading-tight"><div className="truncate text-footnote font-semibold">{me.centre}</div><div className="truncate text-caption2 text-ink-2">Cổng học sinh</div></div>
          <BellButton unread={notices.data?.unread ?? 0} onClick={() => setBell(true)} className="max-lg:hidden" />
          <Button ref={closer} type="button" variant="glass" size="icon" aria-label="Đóng menu" onClick={shut} className="lg:hidden"><X strokeWidth={2} aria-hidden /></Button>
        </div>
        <nav aria-label="Điều hướng" className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 py-3">
          <NavLink to="/student" end className={itemCls}><House className="size-4 shrink-0" strokeWidth={1.75} aria-hidden /><span className="min-w-0 flex-1 truncate">Lớp của em</span></NavLink>
          <NavLink to="/student/schedule" className={itemCls}><CalendarDays className="size-4 shrink-0" strokeWidth={1.75} aria-hidden /><span className="min-w-0 flex-1 truncate">Lịch học</span></NavLink>
          <NavLink to="/student/attendance" className={itemCls}><UserCheck className="size-4 shrink-0" strokeWidth={1.75} aria-hidden /><span className="min-w-0 flex-1 truncate">Điểm danh</span></NavLink>
          <NavLink to="/student/practice" className={itemCls}><RotateCcw className="size-4 shrink-0" strokeWidth={1.75} aria-hidden /><span className="min-w-0 flex-1 truncate">Ôn tập</span></NavLink>
          {!!classes.data?.classes.length && <h2 className="px-2 pt-4 pb-1 text-footnote font-semibold text-ink">Lớp học</h2>}
          {classes.data?.classes.map((c) => (
            <NavLink key={c.id} to={`/student/classes/${c.id}`} className={itemCls}><School className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>{c.summary.missing > 0 && <span aria-label={`${c.summary.missing} bài thiếu`}><Badge tone="bad">{c.summary.missing}</Badge></span>}</NavLink>))}
        </nav>
        <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
          <div className="flex items-center gap-2 px-2 py-1.5"><Avatar name={who} size={24} />
            <span className="flex min-w-0 flex-col leading-tight"><b className="truncate text-footnote font-semibold">{who}</b>{me.name && me.email && <span className="truncate text-caption2 text-ink-2">{me.email}</span>}</span></div>
          <button type="button" onClick={onLogout} className="press flex h-8 items-center gap-2 rounded-field px-2 text-footnote text-ink-2 hover:bg-fill hover:text-ink pointer-coarse:h-10"><LogOut className="size-4" strokeWidth={1.75} aria-hidden />Đăng xuất</button>
        </div>
      </aside>
      <div inert={menu} className="flex h-full min-w-0 flex-1 flex-col">
        <header className="z-20 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface pr-4 pl-1.5 lg:hidden">
          <button ref={opener} type="button" aria-label="Mở menu" aria-expanded={menu} aria-controls="student-menu" onClick={() => setMenu(true)} className="press grid size-10 place-items-center rounded-field text-ink hover:bg-fill"><Menu className="size-5" strokeWidth={1.75} aria-hidden /></button>
          {mark}<span className="min-w-0 flex-1 truncate text-headline">{me.centre}</span>
          <BellButton unread={notices.data?.unread ?? 0} onClick={() => setBell(true)} className="-mr-2" />
        </header>
        <Offline />
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden"><Outlet /></main>
      </div>
      {bell && <NoticePanel src={notices} onClose={() => setBell(false)} />}
    </div>
  )
}

function Synced({ d }: { d: ClassDetail }) {
  return <p className="text-footnote text-ink-2">{!d.on_classroom ? 'Em chưa có trong lớp trên Google Classroom, nên chưa có điểm và trạng thái nộp bài.'
    : d.synced_at ? `Số liệu từ Google Classroom, cập nhật lúc ${dateTime(d.synced_at)}.` : 'Giáo viên chưa cập nhật số liệu từ Google Classroom.'}</p>
}

/** Every page of the student: one width, the same left edge, whatever the tab. */
const WIDE = 'mx-auto max-w-[1280px]'

function ClassCard({ c }: { c: StudentClass }) {
  const { given, done, missing, average } = c.summary
  return (
    <li className="card overflow-hidden">
      <Link to={`/student/classes/${c.id}`} className="press-soft flex h-full flex-col gap-4 p-4 hover:bg-fill">
        <span className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-field bg-accent-soft text-accent" aria-hidden><School className="size-4" /></span>
          <b className="min-w-0 flex-1 truncate text-headline">{c.name}</b><ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden /></span>
        {given === 0 ? <span className="text-footnote text-ink-2">Bài giảng, bài tập và kết quả</span> : (
          <span className="flex flex-col gap-1.5">
            <span className="flex justify-between gap-2 text-footnote text-ink-2"><span>Đã nộp {done}/{given} bài</span>{average != null && <span>Điểm trung bình {num(average)}%</span>}</span>
            <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-fill-2"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (done / given) * 100)}%` }} /></span>
          </span>)}
        {(missing > 0 || c.due_soon > 0) && <span className="flex flex-wrap gap-1">{missing > 0 && <Badge tone="bad">{missing} bài thiếu</Badge>}{c.due_soon > 0 && <Badge tone="warn">{c.due_soon} sắp tới hạn</Badge>}</span>}
      </Link>
    </li>)
}

function MyClasses() {
  const { data, isPending, isError, refetch } = useMyClasses()
  const { data: me } = useStudentSession()
  // one class: nothing to choose, so open it (the menu's own Lớp học entry still leads back here and on to it)
  if (data?.classes.length === 1) return <Navigate to={`/student/classes/${data.classes[0].id}`} replace />
  return (
    <Page title="Lớp của em" subtitle={me?.name ? `Chào ${me.name}` : undefined} className={WIDE}>
      {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()} /> : data.classes.length === 0 ? (
        <Empty icon={BookOpen}>Em chưa được xếp vào lớp nào. Hãy hỏi giáo viên.</Empty>
      ) : <>
        <Today classes={data.classes} practice />
        <ul aria-label="Lớp của em" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.classes.map((c) => <ClassCard key={c.id} c={c} />)}</ul>
      </>}
    </Page>
  )
}

const lessonId = (x: MyLesson) => `${x.class_id}:${x.slot_date ?? x.date}:${x.date}:${x.start_min}`

/** What was called off, moved or added, and where: under a lesson in the day list and in the box a calendar block opens. */
function LessonDetails({ x }: { x: MyLesson }) {
  return (
    <>
      {x.status === 'moved' && x.slot_date && x.slot_date !== x.date && <span className="text-footnote text-ink-2">Dời từ ngày {dayFull(x.slot_date)}</span>}
      {x.place && x.status !== 'cancelled' && <span className="text-footnote text-ink-2"><Place value={x.place} /></span>}
      {x.note && <span className="text-footnote text-ink-2">{x.note}</span>}
    </>)
}

/** Lịch học: one week of the student's classes. A week calendar where there is room for seven columns; on a phone the same week day by day. */
function MySchedule() {
  const { data, isPending, isError, refetch } = useMySchedule()
  const [week, setWeek] = useState(0)  // 0: this week
  const [picked, setPicked] = useState<string | null>(null)
  const monday = data ? addDays(data.today, 7 * week - weekdayOf(data.today)) : ''
  const dates = data ? WEEKDAYS.map((_, i) => addDays(monday, i)) : []
  const lessons = data?.items.filter((x) => dates.includes(x.date)) ?? []
  const classes = [...new Set(data?.items.map((x) => x.class_id))].sort()  // a class keeps its colour from week to week
  const chosen = lessons.find((x) => lessonId(x) === picked)
  return (
    <Page title="Lịch học" subtitle="Tuần này và bốn tuần tới">
      {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()} /> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" aria-label="Tuần trước" disabled={week === 0} onClick={() => setWeek(week - 1)}><ChevronLeft aria-hidden /></Button>
            <Button onClick={() => setWeek(0)}>Tuần này</Button>
            <Button size="icon" aria-label="Tuần sau" disabled={week >= data.weeks - 1} onClick={() => setWeek(week + 1)}><ChevronRight aria-hidden /></Button>
            <b className="text-subhead tabular-nums">{dayMonth(monday)} – {dayMonth(dates[6])}</b>
          </div>
          {lessons.length === 0 && <Notice tone="neutral">Tuần này em không có buổi học nào.</Notice>}
          <div className="flex min-h-[28rem] flex-1 flex-col max-lg:hidden">
            <WeekCalendar label="Lịch tuần của em" fill days={dates.map((d, i) => ({ name: WEEKDAYS[i], sub: dayMonth(d), today: d === data.today }))}
              events={lessons.map((x) => {
                const status = LESSON_STATUS[x.status]
                const day = weekdayOf(x.date)
                return { id: lessonId(x), day, start: x.start_min, minutes: x.minutes, title: x.class_name, hue: hueOf(classes.indexOf(x.class_id)),
                  detail: x.place && !x.place.startsWith('https://') ? x.place : undefined, tag: status?.[0], look: x.status === 'cancelled' ? 'struck' as const : 'solid' as const,
                  label: `${x.class_name}, ${WEEKDAYS[day]} ${lessonTime(x.start_min, x.minutes)}${status ? `, ${status[0]}` : ''}`, onClick: () => setPicked(lessonId(x)) }
              })} />
          </div>
          <div className="flex flex-col gap-4 lg:hidden">{dates.filter((d) => lessons.some((x) => x.date === d)).map((date) => (
            <section key={date} aria-label={dayFull(date)} className="flex flex-col gap-2">
              <h2 className="text-subhead font-semibold">{WEEKDAYS[weekdayOf(date)]}, {dayFull(date)}{date === data.today && <span className="text-accent"> · Hôm nay</span>}</h2>
              <ul className="card flex flex-col divide-y divide-line">{lessons.filter((x) => x.date === date).map((x) => {
                const status = LESSON_STATUS[x.status]
                return (
                  <li key={lessonId(x)} className="flex flex-col gap-1 p-4">
                    <span className="flex flex-wrap items-center gap-2"><b className={clsx('text-subhead tabular-nums', x.status === 'cancelled' && 'text-ink-3 line-through')}>{lessonTime(x.start_min, x.minutes)}</b>
                      <Link to={`/student/classes/${x.class_id}`} className="-my-2 min-w-0 truncate py-3.5 text-subhead hover:underline">{x.class_name}</Link>{status && <Badge tone={status[1]}>{status[0]}</Badge>}</span>
                    <LessonDetails x={x} />
                  </li>)
              })}</ul>
            </section>))}</div>
          {chosen && (
            <Modal title={chosen.class_name} onClose={() => setPicked(null)}>
              <div className="flex flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2 text-subhead"><b>{WEEKDAYS[weekdayOf(chosen.date)]}, {dayFull(chosen.date)} · {lessonTime(chosen.start_min, chosen.minutes)}</b>
                  {LESSON_STATUS[chosen.status] && <Badge tone={LESSON_STATUS[chosen.status]![1]}>{LESSON_STATUS[chosen.status]![0]}</Badge>}</p>
                <LessonDetails x={chosen} />
              </div>
              <DialogActions><Button onClick={() => setPicked(null)}>Đóng</Button><Link to={`/student/classes/${chosen.class_id}`} className={buttonCls('primary')}>Vào lớp</Link></DialogActions>
            </Modal>)}
        </>)}
    </Page>
  )
}

/** Điểm danh (Q2): the student's own roll call, class by class, as their teachers marked it. Only the marks and the counts: a teacher's note on
 *  why someone was away is not sent to this page. */
function Attendance() {
  const { data, isPending, isError, refetch } = useMyAttendance()
  return (
    <Page title="Điểm danh" subtitle="Các buổi giáo viên đã điểm danh em" className={WIDE}>
      {isPending ? <Loading /> : isError ? <ErrorBox onRetry={() => refetch()} /> : data.classes.length === 0 ? (
        <Empty icon={UserCheck}>Em chưa được xếp vào lớp nào. Hãy hỏi giáo viên.</Empty>
      ) : <div className="flex flex-col gap-6">{data.classes.map((c) => {
        const s = c.summary
        const tiles: [string, string, Tone?][] = [['Tỉ lệ có mặt', s.rate == null ? '–' : `${num(s.rate)}%`], ['Có mặt', String(s.present)],
          ['Đi muộn', String(s.late), s.late ? 'warn' : undefined], ['Vắng', String(s.absent), s.absent ? 'bad' : undefined], ['Có phép', String(s.excused)]]
        return (
          <section key={c.id} aria-label={`Điểm danh lớp ${c.name}`} className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 text-headline"><School className="size-4 text-ink-2" aria-hidden />{c.name}</h2>
            {s.marked === 0 ? <Card><Empty>Chưa có buổi nào được điểm danh trong lớp này.</Empty></Card> : <>
              <dl className="card grid grid-cols-3 gap-2 p-2 sm:grid-cols-5">{tiles.map(([k, v, tone]) => (
                <div key={k} className="rounded-field bg-fill px-3 py-2"><dt className="text-caption text-ink-2">{k}</dt>
                  <dd className={clsx('text-headline tabular-nums', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}>{v}</dd></div>))}</dl>
              <p className="text-footnote text-ink-2">Em đi học {s.present + s.late} trên {s.marked} buổi đã điểm danh (tính cả đi muộn).</p>
              <List label={`Các buổi đã điểm danh lớp ${c.name}`}>{c.days.map((d) => (
                <ListRow key={d.id} title={<span className="line-clamp-2 whitespace-normal">{d.title}</span>} subtitle={d.held_on ? dayFull(d.held_on) : undefined}
                  trailing={<span className="flex items-center gap-2">
                    {d.recording && (d.status === 'absent' || d.status === 'excused') && <Link to={`/student/classes/${c.id}?lesson=${d.recording}`} className={buttonCls('secondary', 'sm')}>Xem bù</Link>}
                    <Badge tone={ATTENDANCE[d.status][1]}>{ATTENDANCE[d.status][0]}</Badge></span>} />))}</List>
            </>}
          </section>)
      })}</div>}
    </Page>
  )
}

/** One line of work. On a wide page the parts stand in columns (work, day, due, result); on a phone the day and due date go under the title. */
const workGrid = 'lg:grid lg:grid-cols-[minmax(0,1fr)_12rem_9rem_10rem_5rem_1rem]'
function WorkRow({ w }: { w: StudentWork }) {
  const [label, tone] = STATE[w.state]
  const due = w.due ? dateTime(w.due) : null
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 max-lg:basis-[calc(100%-2rem)]">
        <span className="line-clamp-2 text-body text-ink [overflow-wrap:anywhere] lg:line-clamp-1">{w.title}</span>
        <span className="text-footnote text-ink tabular-nums lg:hidden">{due ? `Hạn ${due}` : 'Không có hạn'}</span>
        {w.day && <span className="truncate text-footnote text-ink-2 lg:hidden">{w.day.title}</span>}
      </span>
      <span className="hidden truncate text-footnote text-ink-2 lg:block">{w.day?.title ?? '–'}</span>
      <span className="hidden text-footnote text-ink-2 tabular-nums lg:block">{due ?? 'Không có hạn'}</span>
      <span className="flex shrink-0 flex-wrap items-center gap-1 max-lg:order-1"><Badge tone={tone}>{label}</Badge>{w.late && <Badge tone="warn">nộp muộn</Badge>}</span>
      <span className={clsx('shrink-0 text-right tabular-nums max-lg:order-1 max-lg:ml-auto lg:text-left', w.score == null && 'hidden lg:block')}>
        {w.score != null ? <b className="font-semibold">{num(w.score)}{w.max_points != null && <span className="font-normal text-ink-2">/{num(w.max_points)}</span>}</b> : <span className="text-footnote text-ink-3">–</span>}</span>
    </>)
  const row = `flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 ${workGrid}`
  return (
    <li className="row-sep">
      {w.link ? <a href={w.link} target="_blank" rel="noreferrer" className={`press-soft hover:bg-fill ${row}`}>{body}<ExternalLink className="size-4 shrink-0 text-ink-3" aria-label="Mở trên Google Classroom" /></a>
        : <div className={row}>{body}</div>}
    </li>)
}

/** What is left to do first (overdue, open), then the class's work, then what was handed in; nearest due date first within each. */
const ORDER: Record<WorkState, number> = { missing: 0, open: 1, given: 2, turned_in: 3, graded: 4 }
const dueKey = (w: StudentWork) => (w.due ? Date.parse(w.due) : Infinity)

function WorkList({ works }: { works: StudentWork[] }) {
  const sorted = [...works].sort((a, b) => ORDER[a.state] - ORDER[b.state] || dueKey(a) - dueKey(b))
  return (
    <div className="card overflow-hidden">
      <div aria-hidden className={`hidden gap-3 border-b border-line px-4 py-2 text-footnote text-ink-2 ${workGrid}`}><span>Bài tập</span><span>Buổi học</span><span>Hạn nộp</span><span>Trạng thái</span><span>Điểm</span><span /></div>
      <ul aria-label="Bài tập của lớp">{sorted.map((w) => <WorkRow key={w.id} w={w} />)}</ul>
    </div>)
}

const Points = ({ title, items }: { title: string; items: string[] }) => (
  <section className="flex flex-col gap-1.5"><h3 className="text-headline">{title}</h3><ul className="flex list-disc flex-col gap-1.5 pl-5 text-body">{items.map((t, k) => <li key={k}>{t}</li>)}</ul></section>)

function DocButton({ m, on, onClick }: { m: StudentMaterial; on?: boolean; onClick: () => void }) {
  const Icon = MATERIAL_ICON[m.kind]
  return (
    <button type="button" aria-current={on || undefined} onClick={onClick} className={clsx('flex min-h-11 w-full items-start gap-2 rounded-field px-2 py-2 text-left', on ? 'bg-accent-soft' : 'press hover:bg-fill')}>
      <Icon className={clsx('mt-0.5 size-4 shrink-0', on ? 'text-accent' : 'text-ink-2')} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className={clsx('line-clamp-2 text-footnote [overflow-wrap:anywhere]', on && 'font-semibold')}>{m.name}</span><span className="text-caption2 text-ink-2">{sizeOf(m.size)}</span></span>
    </button>)
}

/** A choice from a list under what it shows (a phone): bring the top of it into view, once the new one is drawn. */
function useShowChosen(current: string | undefined, onChoose: (id: string) => void) {
  const top = useRef<HTMLDivElement>(null)
  const asked = useRef(false)
  const show = () => top.current?.scrollIntoView?.({ block: 'start' })
  useLayoutEffect(() => { if (asked.current) { asked.current = false; show() } }, [current])
  const choose = (id: string) => { if (id === current) { show(); return } asked.current = true; onChoose(id) }
  return { top, choose }
}

/** The class's documents by lesson day, the chosen one open beside them (above them on a phone). Read here, never on another site. */
function Documents({ d, chosen, onChoose }: { d: ClassDetail; chosen: string | null; onChoose: (id: string) => void }) {
  const groups = d.days.map((y) => ({ day: y, items: d.materials.filter((m) => m.day_id === y.id) })).filter((g) => g.items.length > 0)
  const x = d.materials.find((m) => m.id === chosen) ?? groups[0]?.items[0]
  const { top, choose } = useShowChosen(x?.id, onChoose)
  if (!x) return <Empty icon={BookOpen}>Lớp chưa có tài liệu nào.</Empty>
  return (
    <div ref={top} className="grid items-start gap-6 [overflow-anchor:none] lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
      <MaterialView key={x.id} m={x} src={`/api/student/materials/${x.id}/file`} />
      <nav aria-label="Tài liệu theo buổi" className="card flex flex-col overflow-hidden lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
        {groups.map(({ day, items }) => {
          const title = [day.title, day.held_on && dateOnly(day.held_on)].filter(Boolean).join(' · ')
          return (
            <section key={day.id} className="flex flex-col border-b border-line py-2 last:border-b-0">
              <h3 className="px-4 py-1 text-footnote font-semibold text-ink-2">{title}</h3>
              <ul aria-label={title} className="flex flex-col gap-px px-2">{items.map((m) => <li key={m.id}><DocButton m={m} on={m.id === x.id} onClick={() => choose(m.id)} /></li>)}</ul>
            </section>)
        })}
      </nav>
    </div>)
}

/** The lesson being read: the recording, what to do at home (the thing to act on) before the recap (the thing to read). */
function LessonView({ x, day, docs, onDoc, onList }: { x: StudentLesson; day?: StudentDay; docs: StudentMaterial[]; onDoc: (id: string) => void; onList?: () => void }) {
  const r = x.recap
  return (
    <article aria-label="Bài giảng đang xem" className="flex min-w-0 flex-col gap-4">
      {x.media ? <QuizPlayer lessonId={x.id} name={x.name} src={`/api/student/lessons/${x.id}/media`} media={x.media} asked={(x.questions ?? 0) > 0} view={x.view} mustWatch={x.must_watch} />
        : <Notice tone="neutral">Buổi này chưa có bản ghi để xem.</Notice>}
      {/* the lesson day names it and dates it; the file's name and when it was uploaded are the teacher's affair */}
      <header className="flex flex-col gap-1"><h2 className="text-title3 [overflow-wrap:anywhere]">{day?.title ?? x.name}</h2>
        <p className="text-footnote text-ink-2 [overflow-wrap:anywhere]">{day ? [day.held_on && `Học ngày ${dayFull(day.held_on)}`, x.name].filter(Boolean).join(' · ') : `Đăng ${dateTime(x.at)}`}</p></header>
      {onList && <Button type="button" className="w-fit lg:hidden" onClick={onList}>Chọn buổi khác</Button>}
      {docs.length > 0 && (
        <section aria-label="Tài liệu của buổi" className="card overflow-hidden"><h3 className="px-4 pt-3 pb-1 text-headline">Tài liệu của buổi</h3>
          <ul className="flex flex-col gap-px px-2 pb-2">{docs.map((m) => <li key={m.id}><DocButton m={m} onClick={() => onDoc(m.id)} /></li>)}</ul></section>)}
      {!r ? <p className="text-footnote text-ink-2">Chưa có bản tổng kết.</p> : (
        <>
          {r.homework.length > 0 && (
            <section aria-label="Cô thầy dặn làm ở nhà" className="flex flex-col gap-2 rounded-card bg-accent-soft p-4"><h3 className="flex items-center gap-2 text-headline"><ClipboardList className="size-4 text-accent" aria-hidden />Cô thầy dặn làm ở nhà</h3>
              <ul className="flex flex-col gap-1.5 text-body">{r.homework.map((h, k) => <li key={k} className="flex flex-wrap justify-between gap-x-4"><span>{h.task}</span>{h.due && <span className="text-ink-2">hạn {h.due}</span>}</li>)}</ul></section>)}
          <Card className="flex flex-col gap-5 p-4 lg:p-5">
            <section className="flex flex-col gap-1.5"><h3 className="text-headline">Tổng kết</h3><p className="max-w-[75ch] text-body">{r.summary}</p></section>
            {r.sections.length > 0 ? r.sections.map((p, i) => <Points key={i} title={p.title} items={p.points} />) : r.topics.length > 0 && <Points title="Nội dung chính" items={r.topics} />}
            <p className="text-caption text-ink-2">Bản tổng kết do AI viết từ bản ghi buổi học.</p>
          </Card>
        </>)}
    </article>)
}

/** The latest upload of the newest lesson day that has one (`days` comes newest first); a recording on no day only when there is no other. */
function newest(d: ClassDetail): StudentLesson | undefined {
  const of = d.days.map((y) => d.lessons.filter((l) => l.day_id === y.id)).find((l) => l.length > 0) ?? d.lessons
  return of.length ? of.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)) : undefined
}

/** The recording on the left, the class's lessons by day on the right (under it on a phone). The newest is open until another is chosen. */
function Lessons({ d, chosen, onChoose, onDoc }: { d: ClassDetail; chosen: string | null; onChoose: (id: string) => void; onDoc: (id: string) => void }) {
  const x = d.lessons.find((l) => l.id === chosen) ?? newest(d)
  const { top, choose } = useShowChosen(x?.id, onChoose)
  const list = useRef<HTMLElement>(null)
  if (!x) return <Empty icon={BookOpen}>Lớp chưa có bài giảng nào.</Empty>
  const loose = d.lessons.filter((l) => !d.days.some((y) => y.id === l.day_id))
  const groups = [...d.days.map((y) => ({ key: y.id, title: [y.title, y.held_on && dateOnly(y.held_on)].filter(Boolean).join(' · '), items: d.lessons.filter((l) => l.day_id === y.id) })),
    ...(loose.length ? [{ key: 'loose', title: d.days.length ? 'Chưa xếp buổi' : 'Bài giảng', items: loose }] : [])]
  return (
    <div ref={top} className="grid items-start gap-6 [overflow-anchor:none] lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
      <LessonView key={x.id} x={x} day={d.days.find((y) => y.id === x.day_id)} docs={x.day_id ? d.materials.filter((m) => m.day_id === x.day_id) : []} onDoc={onDoc}
        onList={d.lessons.length > 1 ? () => list.current?.scrollIntoView?.({ block: 'start' }) : undefined} />
      <nav ref={list} aria-label="Các buổi học" className="card flex flex-col overflow-hidden lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
        <h2 className="border-b border-line px-4 py-3 text-headline">Các buổi học</h2>
        {groups.map((g) => (
          <section key={g.key} className="flex flex-col border-b border-line py-2 last:border-b-0">
            <h3 className="px-4 py-1 text-footnote font-semibold text-ink-2">{g.title}</h3>
            <ul aria-label={g.title} className="flex flex-col gap-px px-2">{g.items.map((l) => {
              const on = l.id === x.id
              const Icon = l.media === 'audio' ? Mic : Film
              return (
                <li key={l.id}><button type="button" aria-current={on || undefined} onClick={() => choose(l.id)} className={clsx('flex min-h-11 w-full items-start gap-2 rounded-field px-2 py-2 text-left', on ? 'bg-accent-soft' : 'press hover:bg-fill')}>
                  <Icon className={clsx('mt-0.5 size-4 shrink-0', on ? 'text-accent' : 'text-ink-2')} aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className={clsx('line-clamp-2 text-footnote [overflow-wrap:anywhere]', on && 'font-semibold')}>{l.name}</span><span className="text-caption2 text-ink-2">Đăng {dateTime(l.at)}</span>
                    {(!!l.questions || l.view || l.must_watch) && <span className="flex flex-wrap gap-1 pt-0.5">{!!l.questions && <Badge tone="accent">{l.questions} câu hỏi</Badge>}
                      {l.must_watch && <Badge tone={l.must_watch.met ? 'ok' : 'warn'}>{l.must_watch.met ? `Đã xem bù ≥${l.must_watch.at}%` : `Cần xem bù ${l.must_watch.at}%`}</Badge>}
                      {l.view && (l.view.done ? <Badge tone="ok">Đã xem hết</Badge> : <Badge>Đã xem {l.view.pct}%</Badge>)}</span>}</span>
                </button></li>)
            })}</ul>
            {g.items.length === 0 && <p className="px-4 py-1 text-caption text-ink-2">Chưa có bài giảng.</p>}
          </section>))}
      </nav>
    </div>)
}

function Works({ works }: { works: StudentWork[] }) {
  if (works.length === 0) return <Empty icon={BookOpen}>Lớp chưa giao bài tập nào cho em.</Empty>
  const left = works.some((w) => w.state === 'open' || w.state === 'missing' || w.state === 'given')
  return (
    <>
      {!left && <p className="text-footnote text-ink-2">Em đã nộp hết bài. Giỏi lắm!</p>}
      <WorkList works={works} />
    </>)
}

/** When a piece of work was: its due date, else the day of the lesson it came from. */
const workedAt = (w: StudentWork) => w.due ?? w.day?.held_on ?? null
const NOTES_SHOWN = 3

function Results({ d }: { d: ClassDetail }) {
  const graded = d.works.filter((w) => w.score != null).sort((a, b) => Date.parse(workedAt(b) ?? '1970-01-01') - Date.parse(workedAt(a) ?? '1970-01-01'))
  const [allNotes, setAllNotes] = useState(false)
  return (
    <>
      <Card className="flex flex-col gap-3 p-4"><h2 className="text-headline">Số liệu của em</h2>
        {d.summary.given === 0 ? <p className="text-footnote text-ink-2">Chưa có số liệu nộp bài.</p> : <Counts s={d.summary} />}</Card>
      <div className={clsx('grid items-start gap-6', d.notes_shown && 'xl:grid-cols-[minmax(0,1fr)_24rem]')}>
        <section className="flex min-w-0 flex-col gap-2" aria-label="Điểm từng bài">
          <h2 className="text-headline">Điểm từng bài</h2>
          {graded.length === 0 ? <Card className="p-4 text-footnote text-ink-2">Chưa có bài nào được trả điểm.</Card> : (
            <ul className="card overflow-hidden">{graded.map((w) => {
              const part = w.max_points ? Math.min(100, (w.score! / w.max_points) * 100) : null
              const inner = (
                <>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="line-clamp-2 text-body [overflow-wrap:anywhere]">{w.title}</span><span className="truncate text-footnote text-ink-2">{[workedAt(w) && dayMonth(workedAt(w)!), w.day?.title ?? 'Không gắn buổi'].filter(Boolean).join(' · ')}</span></span>
                  {w.late && <Badge tone="warn">nộp muộn</Badge>}
                  {part != null && <span aria-hidden className="hidden h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-fill-2 sm:block"><span className="block h-full rounded-full bg-accent" style={{ width: `${part}%` }} /></span>}
                  <b className="w-16 shrink-0 text-right font-semibold tabular-nums">{num(w.score)}{w.max_points != null && <span className="font-normal text-ink-2">/{num(w.max_points)}</span>}</b>
                </>)
              const row = 'flex min-h-12 w-full items-center gap-3 px-4 py-2'
              return <li key={w.id} className="row-sep">{w.link ? <a href={w.link} target="_blank" rel="noreferrer" className={`press-soft hover:bg-fill ${row}`}>{inner}<ExternalLink className="size-4 shrink-0 text-ink-3" aria-label="Mở trên Google Classroom" /></a> : <div className={row}>{inner}<span aria-hidden className="size-4 shrink-0" /></div>}</li>
            })}</ul>)}
        </section>
        {d.notes_shown && (
          <section className="flex min-w-0 flex-col gap-2 max-xl:order-first" aria-label="Nhận xét của giáo viên">
            <h2 className="text-headline">Nhận xét của giáo viên</h2>
            {d.notes.length === 0 ? <Card className="p-4 text-footnote text-ink-2">Chưa có nhận xét nào.</Card> : (
              <ul className="card overflow-hidden">
                {d.notes.slice(0, allNotes ? undefined : NOTES_SHOWN).map((n) => {
                  const [label, tone] = KIND[n.kind]
                  return (
                    <li key={n.id} className="row-sep flex flex-col gap-1 px-4 py-3">
                      <span className="flex items-center gap-2"><Badge tone={tone}>{label}</Badge><span className="truncate text-footnote text-ink-2">{n.day ?? n.lesson} · {dateTime(n.at)}</span></span>
                      <span className="text-body">{n.note}</span>
                    </li>)
                })}
              </ul>)}
            {!allNotes && d.notes.length > NOTES_SHOWN && <Button type="button" onClick={() => setAllNotes(true)}>Xem tất cả {d.notes.length} nhận xét</Button>}
          </section>)}
      </div>
    </>)
}

/** Keyed by the class: going from one class to another in the side bar starts on its lessons, not on the tab left open. */
function ClassRoute() {
  const { id } = useParams()
  return <MyClass key={id} />
}

type Tab = 'lessons' | 'docs' | 'works' | 'results'

/** The class page on a phone: the way back beside the class's name, not above it, so the lesson starts higher. */
const ONE_LINE_HEAD = 'max-lg:gap-3 [&>header>div]:flex-row [&>header>div]:items-center [&>header>div>a]:mb-0 [&>header>div>a]:self-center [&>header>div>h1]:min-w-0'

function MyClass() {
  const { id = '' } = useParams()
  const { data, isPending, isError, refetch } = useMyClass(id)
  const [q, setQ] = useSearchParams()  // the tab and the lesson are in the address: a reload stays where it was
  const asked = q.get('tab')
  const tab: Tab = asked === 'docs' || asked === 'works' || asked === 'results' ? asked : 'lessons'
  // `step`: somewhere Back should return from (a tab, a document opened from a lesson); picking in a list only keeps the address current
  const put = (v: Record<string, string>, step = false) => setQ((old) => { const n = new URLSearchParams(old); for (const k in v) n.set(k, v[k]); return n }, { replace: !step })
  const mine = useMyClasses().data?.classes
  const back = <Link to="/student" aria-label="Về Lớp của em" className={clsx(backCls, 'lg:hidden')}><ChevronLeft strokeWidth={2} aria-hidden /></Link>
  if (isPending) return <Loading />
  if (isError) return <Page title="Lớp học" back={back} className={WIDE}><ErrorBox onRetry={() => refetch()}>Không mở được lớp này.</ErrorBox><Link to="/student" className="w-fit text-subhead font-semibold text-accent">Về Lớp của em</Link></Page>
  const tabs: { id: Tab; label: string; count?: number }[] = [{ id: 'lessons', label: 'Bài giảng', count: data.lessons.length }, { id: 'docs', label: 'Tài liệu', count: data.materials.length }, { id: 'works', label: 'Bài tập', count: data.works.length },
    { id: 'results', label: 'Kết quả' }]
  return (
    <Page title={data.class.name} back={back} className={clsx(WIDE, ONE_LINE_HEAD)}>
      <PracticeBanner classId={id} />
      <Tabs tight tabs={tabs} value={tab} onChange={(t) => { if (t !== tab) put({ tab: t }, true) }} />
      {tab === 'lessons' && mine?.length === 1 && mine[0].id === id && <Today classes={mine} compact />}
      {tab === 'lessons' && <Lessons d={data} chosen={q.get('lesson')} onChoose={(l) => put({ lesson: l })} onDoc={(m) => put({ tab: 'docs', doc: m }, true)} />}
      {tab === 'docs' && <Documents d={data} chosen={q.get('doc')} onChoose={(m) => put({ doc: m })} />}
      {tab === 'works' && <Works works={data.works} />}
      {tab === 'results' && <Results d={data} />}
      {(tab === 'works' || tab === 'results') && <Synced d={data} />}
    </Page>
  )
}

/** Mounted at /student/* by App. */
export function StudentApp() {
  return (
    <div className="student-app h-full">
      <Routes>
        <Route path="sign-in" element={<SignIn />} />
        <Route path="choose" element={<Choose />} />
        <Route element={<Shell />}>
          <Route index element={<MyClasses />} />
          <Route path="classes/:id" element={<ClassRoute />} />
          <Route path="schedule" element={<MySchedule />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="practice" element={<PracticeList />} />
          <Route path="practice/:classId" element={<PracticePage />} />
          <Route path="*" element={<Navigate to="/student" replace />} />
        </Route>
      </Routes>
    </div>
  )
}
