import clsx from 'clsx'
import { Bot, ChevronRight, Database, GraduationCap, Inbox, LayoutTemplate, LogOut, Menu, School, Settings, Sparkles, Brain, ScrollText, UserCog, Workflow, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useLogout } from '../api/hooks'
import type { Me } from '../api/types'
import { can } from './can'
import { Badge, Button } from './ui'
import { Perm } from '../api/enums'

interface Leaf { label: string; icon: LucideIcon; show: boolean; to?: string; badge?: number }  // no `to`: not built yet (none today: a page that does not exist is not in the menu)
interface Group { id: string; label: string; icon: LucideIcon; items: Leaf[] }
type Entry = Leaf | Group
interface Section { label?: string; entries: Entry[] }

/** The menu. A role sees only what it may open: an entry it cannot open goes, and a group or a section left empty goes with it. */
function menuOf(me: Me): Section[] {
  const inbox = can(me, Perm.INBOX_USE)
  const settings = can(me, Perm.SETTINGS_MANAGE)
  const sections: Section[] = [
    { label: 'Công việc', entries: [
      { label: 'Hộp thư', icon: Inbox, to: '/inbox', show: inbox, badge: me.needs_person }] },
    { label: 'Nghiệp vụ', entries: [
      { id: 'teaching', label: 'Đào tạo', icon: School, items: [
        { label: 'Lớp học', icon: GraduationCap, to: '/classes', show: can(me, Perm.LESSONS_READ) },
        { label: 'Bài tập mẫu', icon: LayoutTemplate, to: '/templates', show: can(me, Perm.GRADING_USE) }] },
      { id: 'ai', label: 'Vận hành AI', icon: Workflow, items: [
        { label: 'Kỹ năng', icon: Sparkles, to: '/skills', show: can(me, Perm.SKILLS_READ) },
        { label: 'Công cụ & kết nối', icon: Wrench, to: '/tools', show: can(me, Perm.TOOLS_MANAGE) },
        { label: 'AI tổng', icon: Bot, to: '/assistant', show: can(me, Perm.ASSISTANT_USE) }] },
      { label: 'Dữ liệu', icon: Database, to: '/data', show: can(me, Perm.CATALOG_READ) }] },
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
  // iPadOS 26 sidebar (Files, Mail): rows 44, Body 17, monochrome icons; rows are rounded rectangles (10 = pane 22 − padding 12), not capsules; the chosen row is Liquid Glass (specimen .glass: clear, lit rim, soft shadow) with its label and icon in the accent.
  const row = 'flex h-field items-center gap-3 rounded-[10px] px-3 text-body'
  const glyph = <Icon className="size-5 shrink-0" aria-hidden />
  if (!leaf.to) return <span aria-disabled title="Sắp có" className={clsx(row, 'cursor-not-allowed text-ink-3')}>{glyph}{leaf.label}</span>
  return (
    <NavLink to={leaf.to} className={({ isActive }) => clsx(row, nested && 'pl-4', isActive ? 'glass press-glass font-semibold text-accent [--shadow-float:0_1px_2px_rgb(0_0_0/0.08),0_3px_10px_rgb(0_0_0/0.07)]' : 'press text-ink hover:bg-fill')}>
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
    <div className="flex flex-col gap-0.5">
      <button type="button" aria-expanded={!folded} aria-controls={`menu-${g.id}`} onClick={toggle}
        className="press flex h-field w-full items-center gap-3 rounded-[10px] px-3 text-left text-body text-ink hover:bg-fill">
        <Icon className="size-5 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{g.label}</span><ChevronRight className={clsx('size-4 shrink-0 text-ink-3 transition-[rotate] duration-(--dur-snappy) ease-snappy', !folded && 'rotate-90')} strokeWidth={2.5} aria-hidden />
      </button>
      {!folded && <div id={`menu-${g.id}`} className="flex flex-col gap-0.5 pl-4">{g.items.map((i) => <Item key={i.label} leaf={i} nested />)}</div>}
    </div>
  )
}

export function Shell({ me }: { me: Me }) {
  const logout = useLogout()
  const { key, pathname } = useLocation()
  // Below `lg` the menu is a drawer over the page: the page behind is inert while it is open, and any move to another page closes it.
  const [menu, setMenu] = useState(false)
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
      {menu && <div aria-hidden className="fixed inset-0 z-30 animate-scrim-in bg-scrim backdrop-blur-[2px] lg:hidden" onClick={shut} />}
      <aside id="main-menu" className={clsx('flex min-h-0 flex-col gap-3 overflow-hidden p-3 transition-[translate,visibility] duration-(--dur-smooth) ease-smooth max-lg:fixed max-lg:inset-y-2 max-lg:left-2 max-lg:z-40 max-lg:w-[min(18rem,85vw)] max-lg:rounded-pane max-lg:glass-strong motion-reduce:transition-none lg:m-2 lg:w-[272px] lg:shrink-0 lg:rounded-pane lg:glass-strong', !menu && 'max-lg:invisible max-lg:-translate-x-[115%]')}>
        <nav aria-label="Điều hướng chính" className="-mx-3 flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-4 [scrollbar-width:none] [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]">
          <div className="flex items-center gap-2.5 px-2 pb-3">
            <div className="min-w-0 flex-1"><div className="text-title3">Cortex</div><div className="truncate text-footnote text-ink-2">{me.tenant}</div></div>
            <Button ref={closer} type="button" size="icon" aria-label="Đóng menu" onClick={shut} className="lg:hidden"><X strokeWidth={2.5} aria-hidden /></Button>
          </div>
          {menuOf(me).map((sec, i) => (
            <div key={sec.label ?? i} className="flex flex-col gap-0.5">
              {sec.label && <h2 className="px-3 pt-5 pb-1 text-footnote font-semibold text-ink-2">{sec.label}</h2>}
              {sec.entries.map((e) => ('items' in e ? <MenuGroup key={e.id} g={e} /> : <Item key={e.label} leaf={e} />))}
            </div>))}
        </nav>
        <div className="flex shrink-0 flex-col gap-3">
          <NavLink to="/account" className="press flex flex-col rounded-field px-3 py-2 hover:bg-fill"><b className="truncate text-subhead font-semibold">{me.name}</b><span className="truncate text-footnote text-ink-2">Tài khoản và mật khẩu</span></NavLink>
          <button onClick={() => logout.mutate()} className="press flex h-9 items-center gap-3 rounded-[10px] px-3 text-footnote text-ink-2 hover:bg-fill hover:text-ink max-lg:h-11">
            <LogOut className="size-[17px]" aria-hidden />Đăng xuất · {me.staff_ref ?? me.email}
          </button>
        </div>
      </aside>
      <div inert={menu} className="flex h-full min-w-0 flex-1 flex-col">
        {/* inside a conversation on a phone the page has its own bar (back · person · profile), as Messages does: one bar, not two */}
        <header className={clsx('glass z-20 mx-2 mt-2 flex h-[52px] shrink-0 items-center gap-2 rounded-full pr-4 pl-1 lg:hidden', /^\/inbox\/./.test(pathname) && 'max-md:hidden')}>
          <button ref={opener} type="button" aria-label="Mở menu" aria-expanded={menu} aria-controls="main-menu" onClick={() => setMenu(true)} className="press relative grid size-11 place-items-center rounded-full text-ink hover:bg-fill">
            <Menu className="size-5" aria-hidden />{!!me.needs_person && <span aria-hidden className="absolute top-2.5 right-2.5 size-2 rounded-full bg-system-red" />}</button>
          <span className="glass-tint flex size-7 items-center justify-center rounded-full" aria-hidden><Brain className="size-4" /></span>
          <span className="min-w-0 truncate text-headline">Cortex<span className="ml-2 text-footnote font-normal text-ink-2">{me.tenant}</span></span>
        </header>
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* keyed by the first path segment: moving between pages slides the new one in, picking a row inside a page (/inbox/42) does not remount it */}
          <div key={pathname.split('/')[1] ?? ''} className="h-full animate-page-in"><Outlet /></div>
        </main>
      </div>
    </div>
  )
}
