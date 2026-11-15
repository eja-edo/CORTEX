import clsx from 'clsx'
import { CheckCircle2, ChevronRight, CircleAlert, Ellipsis, Info, Inbox, Loader2, Search, Sparkles, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { type ButtonHTMLAttributes, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { initials } from './format'

/* The pieces every page is made of (iOS 26 "Liquid Glass", see .claude/skills/ios26-liquid-glass). Two layers: the content layer
 * (Card, List, fields, tables) is solid; the function layer (Toolbar, Menu, MultiSelect popover, Tabs track, sidebar) is glass floating over it. */

export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'bad' | 'ai' | 'solid'
const TONES: Record<Tone, string> = {
  neutral: 'bg-fill text-ink-2',
  accent: 'bg-accent-soft text-accent',
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
  ai: 'bg-ai-soft text-ai',
  solid: 'bg-accent text-white',
}

/** A small capsule: a status, a count, a tag. `<Badge tone="ok">Đang bật</Badge>` */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={clsx('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[12px] leading-none font-semibold whitespace-nowrap', TONES[tone], className)}>{children}</span>
}

type Variant = 'primary' | 'secondary' | 'glass' | 'danger' | 'dangerSolid' | 'ghost' | 'segOn'
type Size = 'sm' | 'md' | 'lg' | 'icon'
const VARIANTS: Record<Variant, string> = {
  primary: 'glass-tint hover:brightness-[1.06]', // tinted glass: THE action of a region (at most one)
  secondary: 'bg-fill text-ink hover:bg-fill-2',
  glass: 'glass text-ink hover:brightness-[1.03]', // on a floating bar, over content
  danger: 'bg-bad-soft text-bad hover:bg-bad/20',
  dangerSolid: 'bg-bad text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)] hover:brightness-[1.06]',
  ghost: 'bg-transparent text-accent hover:bg-accent-soft', // iOS plain button: tinted text
  segOn: 'bg-surface text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]', // the selected half of a hand-made segmented control (prefer <Tabs>)
}
const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] max-lg:h-9',
  md: 'h-9 px-4 text-[14px] max-lg:h-11 max-lg:px-5',
  lg: 'h-11 px-6 text-[15px]',
  icon: 'size-9 p-0 text-[14px] max-lg:size-11', // icon-only: always give it an aria-label
}

/** A capsule button. `variant`: primary (one per region) · secondary (default) · glass (on floating bars) · danger · dangerSolid · ghost · segOn.
 *  `size`: sm · md (default) · lg · icon (round, icon only). `busy` shows a spinner and disables it.
 *  `<Button variant="primary" size="lg" busy={pending}>Lưu</Button>` · `<Button size="icon" variant="ghost" aria-label="Xoá"><Trash2 className="size-4" /></Button>` */
export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={clsx('press inline-flex items-center justify-center gap-1.5 rounded-full font-semibold whitespace-nowrap select-none disabled:opacity-40 disabled:saturate-50',
        SIZES[size], VARIANTS[variant], className)}>
      {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

function hueOf(name: string) { let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)!) % 360; return h }

/** A round monogram with a soft colour taken from the name (like Contacts). `active` makes it tinted glass. */
export function Avatar({ name, size = 40, active }: { name: string; size?: number; active?: boolean }) {
  const hue = hueOf(name)
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: size / 2.8, ...(active ? {} : { backgroundImage: `linear-gradient(180deg, hsl(${hue} 42% 66%), hsl(${hue} 42% 52%))` }) }}
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', active && 'glass-tint')}>
      {initials(name)}
    </span>
  )
}

/** A small heading above a group of fields or facts (sentence case, not shouting). */
export const Label = ({ children }: { children: ReactNode }) =>
  <h3 className="text-[13px] font-semibold text-ink-2">{children}</h3>

/** The three states every data surface owes the user (loading, empty, error); never a blank. */
export const Loading = ({ label = 'Đang tải…' }: { label?: string }) =>
  <div role="status" className="flex items-center gap-2 p-6 text-ink-2"><Loader2 className="size-4 animate-spin" aria-hidden />{label}</div>
/** Nothing here yet: a round icon and a line of words. `icon` is optional (default: an inbox), `action` an optional button under the words. */
export const Empty = ({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) =>
  <div className="flex flex-col items-center gap-3 p-8 text-center">
    <span aria-hidden className="grid size-12 place-items-center rounded-full bg-fill text-ink-3"><Icon className="size-5" /></span>
    <p className="max-w-sm text-callout text-ink-2">{children}</p>
    {action}
  </div>
export function ErrorBox({ children, onRetry }: { children?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-[14px] bg-bad-soft px-4 py-3 text-footnote text-bad">
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2.5"><CircleAlert className="mt-px size-4 shrink-0" aria-hidden /><span className="min-w-0">{children ?? 'Không tải được dữ liệu.'}</span></span>
      {onRetry && <Button variant="danger" size="sm" className="ml-auto shrink-0" onClick={onRetry}>Thử lại</Button>}
    </div>
  )
}

const NOTICE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, bad: CircleAlert, warn: TriangleAlert, ai: Sparkles, neutral: Info, accent: Info, solid: Info }

/** A message in a page. The icon and the text sit on one line and the text is flush with it; an `action` (a button) goes at the far end, centred
 * on the block, and drops under the text on a narrow screen. Put buttons in `action`, never inside the text. */
export function Notice({ tone = 'warn', icon, action, children }: { tone?: Tone; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const Icon = NOTICE_ICON[tone]
  return (
    <div role="status" className={clsx('flex flex-wrap gap-x-3 gap-y-2.5 rounded-[14px] px-4 py-3 text-footnote', action ? 'items-center' : 'items-start', TONES[tone])}>
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">{icon ?? <Icon className="mt-px size-4 shrink-0" aria-hidden />}<span className="min-w-0">{children}</span></span>
      {action && <span className="ml-auto flex shrink-0 items-center gap-2">{action}</span>}
    </div>
  )
}

/** The content layer: solid, rounded 20px, hairline ring, no blur. Add `overflow-hidden` when it holds a list or a table. */
export const Card = ({ children, className }: { children: ReactNode; className?: string }) =>
  <section className={clsx('card', className)}>{children}</section>

/** Inset grouped list: a Card of rows with hairlines that start after the leading content. Rows are <ListRow>.
 *  `<List><ListRow icon={<Avatar name="An" size={32} />} title="An" subtitle="0901…" onClick={open} /></List>` */
export const List = ({ children, className, label }: { children: ReactNode; className?: string; label?: string }) =>
  <ul aria-label={label} className={clsx('card overflow-hidden', className)}>{children}</ul>

/** A row of a <List>. Give `onClick` and it presses and shows a chevron (`chevron={false}` hides it); `trailing` is the right-hand value or control;
 *  `inset` is where the hairline starts (default 16px; 68px after a 40px avatar). Or pass `children` to draw the inside yourself. */
export function ListRow({ icon, title, subtitle, trailing, onClick, chevron, inset, danger, children, className }:
  { icon?: ReactNode; title?: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; chevron?: boolean; inset?: number; danger?: boolean; children?: ReactNode; className?: string }) {
  const inner = children ?? (
    <>
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col"><span className={clsx('truncate text-body font-medium', danger ? 'text-bad' : 'text-ink')}>{title}</span>{subtitle && <span className="truncate text-footnote text-ink-2">{subtitle}</span>}</span>
      {trailing && <span className="shrink-0 text-callout text-ink-2">{trailing}</span>}
    </>)
  const showChevron = chevron ?? !!onClick
  const body = 'flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left'
  return (
    <li style={inset ? ({ '--inset': `${inset}px` } as CSSProperties) : undefined} className={clsx('row-sep', className)}>
      {onClick
        ? <button type="button" onClick={onClick} className={clsx(body, 'press-soft hover:bg-fill/60')}>{inner}{showChevron && <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />}</button>
        : <div className={body}>{inner}{showChevron && <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />}</div>}
    </li>
  )
}

/** A floating group of glass-capsule buttons (the toolbar of iOS 26). Put `size="sm"` ghost/icon buttons inside.
 *  `<Toolbar label="Lọc"><Button variant="ghost" size="sm">Hôm nay</Button><Button variant="ghost" size="sm">Tuần</Button></Toolbar>` */
export const Toolbar = ({ children, className, label }: { children: ReactNode; className?: string; label?: string }) =>
  <div role="group" aria-label={label} className={clsx('glass inline-flex max-w-full items-center gap-1 rounded-full p-1', className)}>{children}</div>

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-64"><h1 className="text-title-sm [overflow-wrap:anywhere] sm:text-title">{title}</h1>{subtitle && <p className="mt-1 text-footnote text-ink-2">{subtitle}</p>}</div>
      {action}
    </header>
  )
}

/** Input, select and textarea: a soft fill without a border, an accent ring on focus. `aria-invalid` turns the ring red. */
const fieldBase = 'w-full rounded-field bg-fill px-3.5 text-[15px] font-normal text-ink outline-none placeholder:text-ink-3 ' +
  'transition-[background-color,box-shadow] duration-(--dur-hover) hover:bg-fill-2 ' +
  'focus:bg-surface focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_30%,transparent),0_0_0_1px_var(--color-accent)] ' +
  'aria-invalid:shadow-[0_0_0_1px_var(--color-bad)] disabled:opacity-50 lg:text-[14px]'
export const fieldCls = `${fieldBase} h-11 lg:h-10`
/** For a <textarea>: the same, with room for several lines. */
export const textareaCls = `${fieldBase} min-h-24 py-2.5 leading-snug`

/** A label above a control, with an optional hint (below) and error (below, red). Wraps in a <label>, so the text names the control.
 *  `<Field label="Email" hint="Dùng để đăng nhập"><input className={fieldCls} /></Field>` */
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('flex flex-col gap-1.5 text-[13px] font-medium text-ink-2', className)}>{label}{children}
      {hint && !error && <span className="text-caption font-normal text-ink-3">{hint}</span>}
      {error && <span role="alert" className="text-caption font-normal text-bad">{error}</span>}
    </label>
  )
}

/** A search box: a capsule with a magnifier. `onChange` gets the text. `<SearchField label="Tìm khách" value={q} onChange={setQ} />` */
export function SearchField({ value, onChange, label = 'Tìm kiếm', placeholder, className }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string; className?: string }) {
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input type="search" aria-label={label} value={value} placeholder={placeholder ?? label} onChange={(e) => onChange(e.target.value)}
        className={clsx(fieldBase, 'h-10 rounded-full pr-9 pl-10 max-lg:h-11 [&::-webkit-search-cancel-button]:hidden')} />
      {value && <button type="button" aria-label="Xoá tìm kiếm" onClick={() => onChange('')} className="press absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-full bg-fill-2 text-ink-2"><X className="size-3" aria-hidden /></button>}
    </div>
  )
}

/** An iOS switch for a setting that takes effect at once (one that needs «Lưu» is a checkbox). `label` is its accessible name.
 *  `<Toggle label="Tự động trả lời" checked={on} onChange={setOn} />` */
export function Toggle({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={clsx('press group relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-(--dur-snappy) disabled:opacity-40', checked ? 'bg-ok' : 'bg-fill-2', className)}>
      <span aria-hidden className={clsx('size-[27px] rounded-full bg-current text-white shadow-[0_3px_8px_rgb(0_0_0/0.15),0_1px_1px_rgb(0_0_0/0.16)] transition-[translate,width] duration-(--dur-bouncy) ease-bouncy group-active:w-[34px]',
        checked ? 'translate-x-5 group-active:translate-x-[13px]' : 'translate-x-0')} />
    </button>
  )
}

/** Keeps the chosen tab in sight in a row of tabs that scrolls sideways on a narrow screen. Put the ref on the row (it must be `relative`). */
export function useChosenTabInView<E extends HTMLElement>(chosen: string) {
  const row = useRef<E>(null)
  useLayoutEffect(() => {
    const box = row.current
    const tab = box?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (box && tab && box.scrollWidth > box.clientWidth) box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2
  }, [chosen])
  return row
}

/** A segmented control: a glass-grey track with a pill that slides to the chosen tab (and does not animate on first paint).
 *  `<Tabs tabs={[{ id: 'a', label: 'Tất cả', count: 3 }]} value={tab} onChange={setTab} />` */
export function Tabs<T extends string>({ tabs, value, onChange, tight }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void; tight?: boolean }) {
  const row = useChosenTabInView<HTMLDivElement>(value)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  const sig = tabs.map((t) => `${t.id}:${t.label}:${t.count ?? ''}`).join('|')
  useLayoutEffect(() => {
    const measure = () => {
      const el = row.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      setPill(el && el.offsetWidth > 0 ? { x: el.offsetLeft, w: el.offsetWidth } : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined' || !row.current) return
    const ro = new ResizeObserver(measure)
    ro.observe(row.current)
    return () => ro.disconnect()
  }, [value, sig, row])
  useEffect(() => { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id) }, [])
  return (
    <div ref={row} role="tablist" className="relative flex w-fit max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-full bg-fill p-1 [scrollbar-width:none]">
      {pill && <span aria-hidden style={{ translate: `${pill.x}px 0`, width: pill.w }}
        className={clsx('absolute top-1 bottom-1 left-0 rounded-full bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.04)]', ready && 'transition-[translate,width] duration-(--dur-bouncy) ease-bouncy')} />}
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={clsx('press relative z-[1] flex h-8 shrink-0 items-center rounded-full font-semibold whitespace-nowrap max-lg:h-9', tight ? 'gap-1 px-2 text-[12.5px]' : 'gap-1.5 px-3.5 text-[13px]',
            !pill && t.id === value && 'bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12)]',
            t.id === value ? 'text-ink' : 'text-ink-2 hover:text-ink')}>
          {t.label}{t.count !== undefined && <span className={clsx('text-xs tabular-nums', t.id === value ? 'text-accent' : 'text-ink-3')}>{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Meter({ label, value, total, tone = 'accent' }: { label: string; value: number; total: number | null; tone?: 'accent' | 'ai' }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0
  return (
    <div className="flex-1">
      <div className="mb-1.5 flex justify-between text-caption"><span className="text-ink-2">{label}</span><b className="tabular-nums">{value.toLocaleString('vi-VN')} / {total?.toLocaleString('vi-VN') ?? '–'}</b></div>
      <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-1.5 overflow-hidden rounded-full bg-fill">
        <div className={clsx('h-1.5 rounded-full transition-[width] duration-(--dur-smooth) ease-smooth', tone === 'ai' ? 'bg-ai' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** A dialog over the page (a bottom sheet with a grabber on a phone): Escape or a click outside closes it. The caller decides what is inside.
 *  For buttons at the bottom, use `<div className="flex justify-end gap-2 max-sm:flex-col-reverse max-sm:[&>*]:w-full">`. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 grid animate-scrim-in place-items-center overflow-y-auto bg-scrim p-4 backdrop-blur-[2px] max-sm:place-items-end max-sm:p-0" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={clsx('flex w-full animate-dialog-in flex-col gap-4 rounded-sheet bg-surface p-6 shadow-(--shadow-lift) max-sm:max-h-[92dvh] max-sm:animate-sheet-in max-sm:overflow-y-auto max-sm:rounded-b-none max-sm:pb-[max(24px,env(safe-area-inset-bottom))]',
          wide ? 'max-w-xl' : 'max-w-md')}>
        <span aria-hidden className="mx-auto -mt-3 mb-1 h-[5px] w-9 rounded-full bg-fill-2 sm:hidden" />
        <div className="flex items-start gap-3"><h2 className="flex-1 text-headline [overflow-wrap:anywhere]">{title}</h2>
          <button type="button" aria-label="Đóng" onClick={onClose} className="press grid size-8 shrink-0 place-items-center rounded-full bg-fill text-ink-2 hover:bg-fill-2"><X className="size-4" aria-hidden /></button></div>
        {children}
      </div>
    </div>
  )
}

const PANEL_NARROW = {
  lg: { below: '(max-width: 1023.98px)', box: 'max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-50 max-lg:w-full max-lg:max-w-xl max-lg:animate-sheet-x max-lg:overflow-y-auto max-lg:rounded-none max-lg:border-0 max-lg:shadow-(--shadow-lift)', shut: 'max-lg:hidden', wide: 'lg:hidden' },
  xl: { below: '(max-width: 1279.98px)', box: 'max-xl:fixed max-xl:inset-y-0 max-xl:right-0 max-xl:z-50 max-xl:w-full max-xl:max-w-xl max-xl:animate-sheet-x max-xl:overflow-y-auto max-xl:rounded-none max-xl:border-0 max-xl:shadow-(--shadow-lift)', shut: 'max-xl:hidden', wide: 'xl:hidden' },
}

/** What goes beside a list on a wide screen. Below `at` there is no room beside it, so the panel lies over the page while it is `open`, with a close
 * button and a dimmed page behind; closed, it is not there at all (its "pick something" hint means nothing on a phone). */
export function SidePanel({ label, open, onClose, at = 'xl', className, children }: { label: string; open: boolean; onClose: () => void; at?: 'lg' | 'xl'; className?: string; children: ReactNode }) {
  const n = PANEL_NARROW[at]
  const box = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    if (!open || !window.matchMedia?.(n.below).matches) return
    box.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) close.current() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, n.below])
  return (
    <>
      {open && <div aria-hidden className={clsx('fixed inset-0 z-40 animate-scrim-in bg-scrim', n.wide)} onClick={onClose} />}
      <aside ref={box} tabIndex={-1} aria-label={label} className={clsx('bg-surface outline-none', n.box, !open && n.shut, className)}>
        {open && <div className={clsx('sticky top-0 z-10 flex justify-end bg-surface p-2', n.wide)}>
          <button type="button" aria-label="Đóng" onClick={onClose} className="press grid size-10 place-items-center rounded-full bg-fill text-ink-2 hover:bg-fill-2"><X className="size-5" aria-hidden /></button></div>}
        {children}
      </aside>
    </>
  )
}

export interface MenuItem { label: string; icon?: ReactNode; danger?: boolean; divider?: boolean; onClick: () => void }

/** A table that turns into one card per row on a phone, from the same markup: `block` on the table and its body, `STACK_ROW` on each row and
 * `STACK_CELL` with a `data-label` on each cell; the head row is hidden there. */
export const STACK_ROW = 'max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2.5 max-md:p-4'
export const STACK_CELL = 'max-md:block max-md:min-w-0 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-[11px] max-md:before:font-normal max-md:before:text-ink-3 max-md:before:content-[attr(data-label)]'

/** The "⋯" of a row: rare actions out of the way, in a glass menu that grows from the button. Closes on a click outside, on Escape and after a choice. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  // Where the menu sits, from the trigger's place on screen. It is drawn in <body> (a portal) so no card that clips, scrolls or is made of glass
  // (backdrop-filter makes `fixed` relative to it) can cut it off; it opens upward when there is no room below.
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number; up: boolean } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const place = () => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    const room = window.innerHeight - r.bottom
    const need = items.length * 44 + 24
    const up = room < need && r.top > room
    setAt({ right: Math.max(8, window.innerWidth - r.right), up, ...(up ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }) })
  }
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !list.current?.contains(t)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const shut = () => setOpen(false)
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    window.addEventListener('resize', shut); window.addEventListener('scroll', shut, true)
    return () => {
      document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key)
      window.removeEventListener('resize', shut); window.removeEventListener('scroll', shut, true)
    }
  }, [open])
  const toggle = () => { if (!open) place(); setOpen(!open) }
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle}
        className={clsx('press grid size-9 place-items-center rounded-full text-ink-2 hover:bg-fill max-lg:size-11', open && 'bg-fill')}><Ellipsis className="size-4" aria-hidden /></button>
      {open && createPortal(
        <div ref={list} role="menu" aria-label={label} style={at ? { top: at.top, bottom: at.bottom, right: at.right } : undefined}
          className={clsx('enter-pop fixed z-[70] w-56 rounded-menu glass-strong p-1.5', at?.up ? 'origin-bottom-right' : 'origin-top-right')}>
          {items.map((it) => (
            <div key={it.label}>
              {it.divider && <div className="mx-3 my-1 h-px bg-line" />}
              <button type="button" role="menuitem" onClick={() => { setOpen(false); it.onClick() }}
                className={clsx('press flex h-10 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[14px] font-medium max-lg:h-11', it.danger ? 'text-bad hover:bg-bad-soft' : 'text-ink hover:bg-fill')}>
                <span className="min-w-0 flex-1 truncate">{it.label}</span>{it.icon && <span className="shrink-0 [&>svg]:size-4">{it.icon}</span>}</button>
            </div>))}
        </div>, document.body)}
    </div>
  )
}

export interface PickOption { id: string; label: string; note?: string }
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase()

/** Choose any number of things from a long list: what is chosen sits on top as chips, «+ Thêm» opens a list with a search box and a tick for each,
 *  «Bỏ chọn» empties it. Search ignores accents. Closes on a click outside and on Escape (without closing the dialog it sits in). */
export function MultiSelect({ options, value, onChange, addLabel = 'Thêm', searchLabel = 'Tìm theo tên…', noun = 'mục' }:
  { options: PickOption[]; value: string[]; onChange: (ids: string[]) => void; addLabel?: string; searchLabel?: string; noun?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key, true) }
  }, [open])
  const chosen = value.map((id) => options.find((o) => o.id === id)).filter((o): o is PickOption => !!o)
  const shown = options.filter((o) => !q.trim() || plain(o.label).includes(plain(q.trim())))
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  return (
    <div ref={box} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {chosen.map((o) => (
          <span key={o.id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-accent-soft pr-1 pl-3 text-xs font-semibold text-accent">
            {o.label}{o.note && <span className="font-normal text-ink-3">({o.note})</span>}
            <button type="button" aria-label={`Bỏ ${o.label}`} onClick={() => toggle(o.id)} className="press grid size-5 place-items-center rounded-full hover:bg-accent/15"><X className="size-3" aria-hidden /></button>
          </span>))}
        <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => { setOpen(!open); setQ('') }}
          className="press inline-flex h-7 items-center gap-1 rounded-full bg-fill px-3 text-xs font-semibold text-ink-2 hover:bg-fill-2 hover:text-accent">+ {addLabel}</button>
      </div>
      {open && (
        <div role="group" aria-label={`Chọn ${noun}`} className="enter-pop absolute top-full left-0 z-30 mt-2 w-full max-w-sm origin-top-left rounded-menu glass-strong p-2">
          <input autoFocus type="search" aria-label={`Tìm ${noun}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel}
            className={clsx(fieldBase, 'h-9 rounded-[12px] text-sm')} />
          <div className="mt-1.5 max-h-56 overflow-y-auto">
            {shown.length === 0 ? <p className="p-3 text-center text-xs text-ink-2">{options.length === 0 ? `Chưa có ${noun} nào để chọn.` : 'Không có kết quả.'}</p>
              : shown.map((o) => (
                <label key={o.id} className={clsx('flex cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] hover:bg-fill', value.includes(o.id) && 'bg-accent-soft')}>
                  <input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} className="size-[18px] rounded-[5px] accent-(--color-accent)" />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>{o.note && <span className="text-xs text-ink-2">{o.note}</span>}
                </label>))}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-line px-1 pt-2">
            <button type="button" disabled={value.length === 0} onClick={() => onChange([])} className="text-xs font-semibold text-accent disabled:text-ink-3">Bỏ chọn</button>
            <button type="button" onClick={() => setOpen(false)} className="text-xs font-semibold text-ink-2 hover:text-ink">Xong</button>
          </div>
        </div>)}
    </div>
  )
}
