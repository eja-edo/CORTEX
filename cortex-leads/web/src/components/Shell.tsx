import clsx from 'clsx'
import { Bot, CalendarDays, ChevronRight, Database, GraduationCap, Inbox, LayoutTemplate, LogOut, Menu, School, Settings, Sparkles, Brain, ScrollText, UserCog, Users, Workflow, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useLogout, useNotices } from '../api/hooks'
import type { Me } from '../api/types'
import { AI_OPS_PAUSED, can, showsCare } from './can'
import { BellButton, NoticePanel, usePushKeptOn } from './NoticeBell'
import { Avatar, Badge, Button } from './ui'
import { Perm } from '../api/enums'

interface Leaf { label: string; icon: LucideIcon; show: boolean; to?: string; badge?: number }  // no `to`: not built yet (none today: a page that does not exist is not in the menu)
interface Group { id: string; label: string; icon: LucideIcon; items: Leaf[] }
type Entry = Leaf | Group
interface Section { label?: string; entries: Entry[] }

/** The menu. A role sees only what it may open: an entry it cannot open goes, and a group or a section left empty goes with it. */
function menuOf(me: Me): Section[] {
  const inbox = showsCare(me)
  const settings = can(me, Perm.SETTINGS_MANAGE)
  const sections: Section[] = [
    { label: 'Công việc', entries: [
      { label: 'Hộp thư', icon: Inbox, to: '/inbox', show: inbox, badge: me.needs_person }] },
    { label: 'Nghiệp vụ', entries: [
      { id: 'teaching', label: 'Đào tạo', icon: School, items: [
        { label: 'Lớp học', icon: GraduationCap, to: '/classes', show: can(me, Perm.LESSONS_READ) },
        { label: 'Lịch', icon: CalendarDays, to: '/schedule', show: can(me, Perm.LESSONS_READ) },
        { label: 'Học sinh', icon: Users, to: '/students', show: can(me, Perm.GRADING_USE) },
        { label: 'Bài tập mẫu', icon: LayoutTemplate, to: '/templates', show: can(me, Perm.GRADING_USE) }] },
      { id: 'ai', label: 'Vận hành AI', icon: Workflow, items: [  // paused: the group goes with its items (an empty group is dropped below)
        { label: 'Kỹ năng', icon: Sparkles, to: '/skills', show: !AI_OPS_PAUSED && can(me, Perm.SKILLS_READ) },
        { label: 'Công cụ & kết nối', icon: Wrench, to: '/tools', show: !AI_OPS_PAUSED && can(me, Perm.TOOLS_MANAGE) },
        { label: 'AI tổng', icon: Bot, to: '/assistant', show: !AI_OPS_PAUSED && can(me, Perm.ASSISTANT_USE) }] },
      { label: 'Dữ liệu', icon: Database, to: '/data', show: inbox && can(me, Perm.CATALOG_READ) }] },
    { label: 'Quản trị', entries: [
      { label: 'Nhân viên & quyền', icon: UserCog, to: '/team', show: can(me, Perm.TEAM_MANAGE) },
      { label: 'Nhật ký hoạt động', icon: ScrollText, to: '/audit', show: true },
      { label: 'Cài đặt', icon: Settings, to: '/settings', show: settings }] },
  ]
  return sections.map((s) => ({ ...s, entries: s.entries.flatMap((e): Entry[] => {
    if (!('items' in e)) return e.show ? [e] : []
    const items = e.items.filter((i) => i.show)
    return items.length > 1 ? [{ ...e, items }] : items  // a group of one is just that entry
  }) })).filter((s) => s.entries.length > 0)
}

function Item({ leaf, nested }: { leaf: Leaf; nested?: boolean }) {
  const Icon = leaf.icon
  // Figma's left panel (layers/pages): rows 32, 11px, 16px monochrome icons, radius 5; the chosen row takes the selection blue (bg-selected).
  const row = 'flex h-8 items-center gap-2 rounded-field px-2 text-footnote pointer-coarse:h-10 pointer-coarse:text-callout'
  const glyph = <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
  if (!leaf.to) return <span aria-disabled title="Sắp có" className={clsx(row, 'cursor-not-allowed text-ink-3')}>{glyph}{leaf.label}</span>
  return (
    <NavLink to={leaf.to} className={({ isActive }) => clsx(row, nested && 'pl-4', isActive ? 'bg-accent-soft font-semibold text-ink' : 'press text-ink hover:bg-fill')}>
      {glyph}<span className="min-w-0 flex-1 truncate">{leaf.label}</span>{!!leaf.badge && <Badge tone="solid">{leaf.badge}</Badge>}
    </NavLink>
  )
}

const FOLDED_KEY = 'cortex.menu.folded'
const foldedAtStart = (id: string) => { try { return (JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as string[]).includes(id) } catch { return false } }
function remember(id: string, folded: boolean) {
  try {
    const rest = (JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as string[]).filter((x) => x !== id)
    localStorage.setItem(FOLDED_KEY, JSON.stringify(folded ? [...rest, id] : rest))
  } catch { /* no storage here: the menu just forgets, and starts open next time */ }
}

/** A group folds away and stays folded on the next visit, but opens by itself when the person lands on a page inside it, and marks itself while they are there. */
function MenuGroup({ g }: { g: Group }) {
  const { pathname } = useLocation()
  const [folded, setFolded] = useState(() => foldedAtStart(g.id))
  const here = g.items.some((i) => i.to && (pathname === i.to || pathname.startsWith(`${i.to}/`)))
  useEffect(() => { if (here) setFolded(false) }, [here])
  const Icon = g.icon
  const toggle = () => { remember(g.id, !folded); setFolded(!folded) }
  return (
    <div className="flex flex-col gap-px">
      <button type="button" aria-expanded={!folded} aria-controls={`menu-${g.id}`} onClick={toggle}
        className="press flex h-8 w-full items-center gap-2 rounded-field px-2 text-left text-footnote text-ink hover:bg-fill pointer-coarse:h-10 pointer-coarse:text-callout">
        <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden /><span className="min-w-0 flex-1 truncate">{g.label}</span><ChevronRight className={clsx('size-3.5 shrink-0 text-ink-2 transition-[rotate] duration-(--dur-snappy)', !folded && 'rotate-90')} strokeWidth={2} aria-hidden />
      </button>
      {!folded && <div id={`menu-${g.id}`} className="flex flex-col gap-px pl-4">{g.items.map((i) => <Item key={i.label} leaf={i} nested />)}</div>}
    </div>
  )
}

export function Shell({ me }: { me: Me }) {
  const logout = useLogout()
  const { key, pathname } = useLocation()
  // Below `lg` the menu is a drawer over the page: the page behind is inert while it is open, and any move to another page closes it.
  const [menu, setMenu] = useState(false)
  const notices = useNotices(me.email)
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
  return (
    <div className="flex h-full overflow-hidden">
      {menu && <div aria-hidden className="fixed inset-0 z-30 animate-scrim-in bg-scrim lg:hidden" onClick={shut} />}
      {/* Figma's left panel: docked to the edge, white, a 1px rule on its right; a drawer over the page below `lg`. */}
      <aside id="main-menu" className={clsx('flex min-h-0 flex-col overflow-hidden bg-surface transition-[translate,visibility] duration-(--dur-smooth) ease-smooth max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:w-[min(17rem,85vw)] max-lg:shadow-(--shadow-lift) motion-reduce:transition-none lg:w-60 lg:shrink-0 lg:border-r lg:border-line', !menu && 'max-lg:invisible max-lg:-translate-x-[105%]')}>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-field bg-accent text-white" aria-hidden><Brain className="size-3.5" /></span>
          <div className="min-w-0 flex-1 leading-tight"><div className="text-footnote font-semibold">Cortex</div><div className="truncate text-caption2 text-ink-2">{me.tenant}</div></div>
          <BellButton unread={notices.data?.unread ?? 0} onClick={() => setBell(true)} className="max-lg:hidden" />
          <Button ref={closer} type="button" variant="glass" size="icon" aria-label="Đóng menu" onClick={shut} className="lg:hidden"><X strokeWidth={2} aria-hidden /></Button>
        </div>
        <nav aria-label="Điều hướng chính" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3">
          {menuOf(me).map((sec, i) => (
            <div key={sec.label ?? i} className="flex flex-col gap-px">
              {sec.label && <h2 className="px-2 pt-4 pb-1 text-footnote font-semibold text-ink">{sec.label}</h2>}
              {sec.entries.map((e) => ('items' in e ? <MenuGroup key={e.id} g={e} /> : <Item key={e.label} leaf={e} />))}
            </div>))}
        </nav>
        <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
          <NavLink to="/account" className={({ isActive }) => clsx('press flex items-center gap-2 rounded-field px-2 py-1.5 hover:bg-fill', isActive && 'bg-accent-soft')}>
            <Avatar name={me.name} size={24} />
            <span className="flex min-w-0 flex-col leading-tight"><b className="truncate text-footnote font-semibold">{me.name}</b><span className="truncate text-caption2 text-ink-2">Tài khoản và mật khẩu</span></span>
          </NavLink>
          <button onClick={() => logout.mutate()} className="press flex h-8 items-center gap-2 rounded-field px-2 text-footnote text-ink-2 hover:bg-fill hover:text-ink pointer-coarse:h-10">
            <LogOut className="size-4" strokeWidth={1.75} aria-hidden /><span className="truncate">Đăng xuất · {me.staff_ref ?? me.email}</span>
          </button>
        </div>
      </aside>
      <div inert={menu} className="flex h-full min-w-0 flex-1 flex-col">
        {/* inside a conversation on a phone the page has its own bar (back · person · profile), as Messages does: one bar, not two */}
        <header className={clsx('z-20 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface pr-4 pl-1.5 lg:hidden', /^\/inbox\/./.test(pathname) && 'max-md:hidden')}>
          <button ref={opener} type="button" aria-label="Mở menu" aria-expanded={menu} aria-controls="main-menu" onClick={() => setMenu(true)} className="press relative grid size-10 place-items-center rounded-field text-ink hover:bg-fill">
            <Menu className="size-5" strokeWidth={1.75} aria-hidden />{!!me.needs_person && <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-system-red" />}</button>
          <span className="grid size-6 place-items-center rounded-field bg-accent text-white" aria-hidden><Brain className="size-3.5" /></span>
          <span className="min-w-0 flex-1 truncate text-headline">Cortex<span className="ml-2 text-footnote font-normal text-ink-2">{me.tenant}</span></span>
          <BellButton unread={notices.data?.unread ?? 0} onClick={() => setBell(true)} className="-mr-2" />
        </header>
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* keyed by the first path segment: moving between pages slides the new one in, picking a row inside a page (/inbox/42) does not remount it */}
          <div key={pathname.split('/')[1] ?? ''} className="h-full animate-page-in"><Outlet /></div>
        </main>
      </div>
      {bell && <NoticePanel src={notices} onClose={() => setBell(false)} />}
    </div>
  )
}
