import clsx from 'clsx'
import { CheckCircle2, ChevronRight, CircleAlert, Ellipsis, Info, Inbox, Loader2, Search, Sparkles, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { type ComponentPropsWithRef, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { initials } from './format'

/* The pieces every page is made of — iOS 26 Liquid Glass, to Apple's numbers (see web/public/specimen.html and
 * .claude/skills/ios26-liquid-glass). Two layers: the content layer (Card, List, fields, tables) is solid; the function layer (toolbar,
 * menus, the sidebar, floating bars) is glass. Sizes come from three control sizes only — 28 · 34 · 50 — and the Dynamic Type table. */

/** Liquid Glass touch (iOS 26 `.interactive()`), installed once at start-up:
 *  - every glass surface lights up from the point it is pressed (--gx/--gy/--glow, drawn by the glass utilities);
 *  - every `.liquid` control behaves like a drop of glass: it swells when pressed, stretches toward the finger while held and dragged,
 *    and springs back with a bounce when let go. Reduced motion: only the light, no movement. */
export function installGlassTouch() {
  if (typeof document === 'undefined') return
  const css = getComputedStyle(document.documentElement)
  const bouncy = css.getPropertyValue('--ease-bouncy').trim() || 'cubic-bezier(0.3, 1.5, 0.5, 1)'
  const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Element | null
    const lit = target?.closest?.<HTMLElement>('.glass, .glass-strong, .glass-tint, .liquid')
    if (lit) {
      const r = lit.getBoundingClientRect()
      lit.style.setProperty('--gx', `${e.clientX - r.left}px`); lit.style.setProperty('--gy', `${e.clientY - r.top}px`); lit.style.setProperty('--glow', '1')
    }
    const drop = target?.closest?.<HTMLElement>('.liquid')
    const usable = drop && !(drop as HTMLButtonElement).disabled && drop.getAttribute('aria-disabled') !== 'true'
    if (usable && !calm()) {
      const r = drop.getBoundingClientRect()
      const swell = r.width > 240 ? 1.04 : r.width > 120 ? 1.08 : 1.14   // a wide button swells less, as a big drop does
      drop.style.transition = `scale 0.3s ${bouncy}, translate 0.3s ${bouncy}`
      drop.style.scale = String(swell)
      const move = (ev: PointerEvent) => {
        const dx = Math.max(-0.7, Math.min(0.7, (ev.clientX - (r.left + r.width / 2)) / r.width))
        const dy = Math.max(-0.7, Math.min(0.7, (ev.clientY - (r.top + r.height / 2)) / r.height))
        drop.style.transition = 'scale 0.12s ease-out, translate 0.12s ease-out'
        drop.style.scale = `${swell + Math.abs(dx) * 0.12} ${swell - Math.abs(dx) * 0.06 + Math.abs(dy) * 0.08}`
        drop.style.translate = `${dx * 6}px ${dy * 4}px`
        drop.style.setProperty('--gx', `${ev.clientX - r.left}px`); drop.style.setProperty('--gy', `${ev.clientY - r.top}px`)
      }
      const release = () => {
        drop.style.transition = `scale 0.6s ${bouncy}, translate 0.6s ${bouncy}`
        drop.style.scale = ''; drop.style.translate = ''
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release)
      }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release)
    }
    if (lit) {
      const off = () => { lit.style.setProperty('--glow', '0'); window.removeEventListener('pointerup', off); window.removeEventListener('pointercancel', off) }
      window.addEventListener('pointerup', off); window.addEventListener('pointercancel', off)
    }
  }, { passive: true })
}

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

/** A status capsule: 24 high, Footnote 13 semibold. `<Badge tone="ok">Đang bật</Badge>` */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={clsx('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-footnote font-semibold whitespace-nowrap tabular-nums', TONES[tone], className)}>{children}</span>
}

type Variant = 'primary' | 'secondary' | 'tinted' | 'glass' | 'danger' | 'dangerSolid' | 'ghost' | 'segOn'
type Size = 'sm' | 'md' | 'lg' | 'field' | 'icon' | 'bar'
/* Styles (HIG): one prominent button per region; the others differ by style, never by size. */
const VARIANTS: Record<Variant, string> = {
  primary: 'liquid bg-accent text-white [--sheen:0.38] [--rim:0.55]',        // .glassProminent — tinted glass, THE action of a region
  secondary: 'liquid bg-glassfill text-ink',                                 // .glass — a clear bubble that takes the colour behind it
  tinted: 'liquid bg-accent/14 text-accent',                                 // clear glass with a wash of the accent
  glass: 'liquid bg-glassfill text-ink',                                     // the same clear bubble (kept for floating bars)
  danger: 'liquid bg-bad/12 text-bad',                                       // clear glass with a wash of red
  dangerSolid: 'liquid bg-system-red text-white [--sheen:0.38] [--rim:0.55]',
  ghost: 'bg-transparent text-accent press hover:bg-fill',                   // .borderless — accent text, no body
  segOn: 'bg-surface text-ink shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)]', // the chosen half of a hand-made segmented control (prefer <Tabs>)
}
/* Three control sizes; every other number follows the height. A finger gets a 44pt target through a transparent margin (pointer: coarse). */
const SIZES: Record<Size, string> = {
  // padding ≈ ½ the height and a minimum width ≈ 2× the height, so a short word still makes a capsule, not a pill-shaped dot
  sm: 'h-7 min-w-14 gap-1 px-3 text-footnote [&_svg]:size-[15px] pointer-coarse:before:-inset-y-2',         // 28 · 13/600 · icon 15
  md: 'h-[34px] min-w-[72px] gap-1.5 px-4 text-subhead [&_svg]:size-[17px] pointer-coarse:before:-inset-y-1.5', // 34 · 15/600 · icon 17
  lg: 'h-[50px] min-w-[120px] gap-2 px-6 text-headline [&_svg]:size-5',                                       // 50 · 17/600 · icon 20
  field: 'h-11 min-w-[88px] gap-1.5 px-5 text-subhead [&_svg]:size-[17px]',                                   // 44 · 15/600: beside a 44 field, and any stretched button
  icon: 'size-[34px] text-subhead [&_svg]:size-[17px] pointer-coarse:before:-inset-1.5',              // round, icon only: give it an aria-label
  bar: 'size-11 text-headline [&_svg]:size-5',                                                         // 44, round: a button on a glass bar
}

/** The classes of a button, for something that is not a <button> but must look exactly like one (a <Link>, an <a download>).
 *  `<Link to="/skills" className={buttonCls('ghost')}>Xem kỹ năng</Link>` */
export function buttonCls(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return clsx("relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold whitespace-nowrap select-none before:absolute before:inset-0 before:content-[''] disabled:opacity-35 aria-disabled:pointer-events-none aria-disabled:opacity-35",
    SIZES[size], VARIANTS[variant], className)
}

/** A capsule button. `variant`: primary (one per region) · secondary (default, gray) · tinted · glass (on floating bars) · danger ·
 *  dangerSolid · ghost (accent text) · segOn. `size`: sm 28 · md 34 (default) · lg 50 · field 44 (beside a field) · icon (34 round) · bar (44 round).
 *  Buttons side by side share one size. `busy` swaps in a spinner and disables it. In a <form>, give non-submit buttons `type="button"`.
 *  `<Button variant="primary">Lưu</Button>` · `<Button size="icon" variant="ghost" aria-label="Xoá"><Trash2 /></Button>` */
export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...rest }:
  ComponentPropsWithRef<'button'> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonCls(variant, size, className)}>
      {busy && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

function hueOf(name: string) { let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)!) % 360; return h }

/** A round monogram with a soft colour taken from the name (like Contacts). `active` makes it the accent. */
export function Avatar({ name, size = 40, active }: { name: string; size?: number; active?: boolean }) {
  const hue = hueOf(name)
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.4), ...(active ? {} : { backgroundImage: `linear-gradient(180deg, hsl(${hue} 30% 70%), hsl(${hue} 28% 55%))` }) }}
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-normal text-white', active && 'glass-tint')}>
      {initials(name)}
    </span>
  )
}

/** The heading above a group (iOS section header): Footnote 13, secondary label, inset 16 to line up with the rows' text. */
export const Label = ({ children }: { children: ReactNode }) =>
  <h3 className="px-4 text-footnote text-ink-2">{children}</h3>

/** The three states every data surface owes the user (loading, empty, error); never a blank. */
export const Loading = ({ label = 'Đang tải…' }: { label?: string }) =>
  <div role="status" className="flex items-center gap-2 p-6 text-subhead text-ink-2"><Loader2 className="size-[17px] animate-spin" aria-hidden />{label}</div>
/** Nothing here yet: a round icon and a line of words. `icon` is optional (default: an inbox), `action` an optional button under the words. */
export const Empty = ({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) =>
  <div className="flex flex-col items-center gap-3 p-8 text-center">
    <span aria-hidden className="grid size-12 place-items-center rounded-full bg-fill text-ink-2"><Icon className="size-6" /></span>
    <p className="max-w-sm text-subhead text-ink-2">{children}</p>
    {action}
  </div>
export function ErrorBox({ children, onRetry }: { children?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-[18px] bg-bad-soft px-4 py-3 text-subhead text-bad">
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2.5"><CircleAlert className="mt-px size-5 shrink-0" aria-hidden /><span className="min-w-0">{children ?? 'Không tải được dữ liệu.'}</span></span>
      {onRetry && <Button type="button" variant="danger" size="sm" className="ml-auto" onClick={onRetry}>Thử lại</Button>}
    </div>
  )
}

const NOTICE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, bad: CircleAlert, warn: TriangleAlert, ai: Sparkles, neutral: Info, accent: Info, solid: Info }

/** A message in a page: icon + Subhead 15 text; an `action` (a `size="sm"` button) at the far end, under the text on a narrow screen. */
export function Notice({ tone = 'warn', icon, action, children }: { tone?: Tone; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const Icon = NOTICE_ICON[tone]
  return (
    <div role="status" className={clsx('flex flex-wrap gap-x-3 gap-y-2.5 rounded-[18px] px-4 py-3 text-subhead', action ? 'items-center' : 'items-start', TONES[tone])}>
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">{icon ?? <Icon className="mt-px size-5 shrink-0" aria-hidden />}<span className="min-w-0">{children}</span></span>
      {action && <span className="ml-auto flex shrink-0 items-center gap-2">{action}</span>}
    </div>
  )
}

/** The content layer: solid, radius 26, flat on the grouped background. Inside, pad 16 (tiles inside then take radius 8–10). */
export const Card = ({ children, className }: { children: ReactNode; className?: string }) =>
  <section className={clsx('card', className)}>{children}</section>

/** Inset grouped list (Settings style): a Card of rows; hairlines start after the leading content. Rows are <ListRow>.
 *  `plain` drops the card: rows straight on a plain (white) page, as Mail and Files lists are. */
export const List = ({ children, className, label, plain }: { children: ReactNode; className?: string; label?: string; plain?: boolean }) =>
  <ul aria-label={label} className={clsx(plain ? '-mx-4 sm:mx-0' : 'card overflow-hidden', className)}>{children}</ul>

/** A row of a <List>: at least 52 high on a phone, 44 on a desktop; title Body 17 (Subhead 15 on a desktop), subtitle Footnote 13.
 *  `onClick` makes it a button with a chevron; `trailing` is the right-hand value or control; `inset` is where the hairline starts
 *  (16 by default; 60 after a 30 icon square, 72 after a 44 avatar). Or pass `children` to draw the inside yourself. */
export function ListRow({ icon, title, subtitle, trailing, onClick, chevron, inset, danger, children, className }:
  { icon?: ReactNode; title?: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; chevron?: boolean; inset?: number; danger?: boolean; children?: ReactNode; className?: string }) {
  const inner = children ?? (
    <>
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col"><span className={clsx('truncate text-body lg:text-subhead', danger ? 'text-bad' : 'text-ink')}>{title}</span>{subtitle && <span className="truncate text-footnote text-ink-2">{subtitle}</span>}</span>
      {trailing && <span className="shrink-0 text-body text-ink-2 lg:text-subhead">{trailing}</span>}
    </>)
  const showChevron = chevron ?? !!onClick
  const body = 'flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left lg:min-h-11'
  const chev = showChevron && <ChevronRight className="size-[18px] shrink-0 text-ink-3" strokeWidth={2.5} aria-hidden />
  return (
    <li style={inset ? ({ '--inset': `${inset}px` } as CSSProperties) : undefined} className={clsx('row-sep', className)}>
      {onClick ? <button type="button" onClick={onClick} className={clsx(body, 'press-soft hover:bg-fill/60')}>{inner}{chev}</button> : <div className={body}>{inner}{chev}</div>}
    </li>
  )
}

/** A glass toolbar group (iOS 26): one capsule, 44 high, holding `size="bar"` or small ghost buttons.
 *  `<Toolbar label="Thao tác"><Button size="bar" variant="ghost" aria-label="Chia sẻ"><Share /></Button></Toolbar>` */
export const Toolbar = ({ children, className, label }: { children: ReactNode; className?: string; label?: string }) =>
  <div role="group" aria-label={label} className={clsx('glass inline-flex h-11 max-w-full items-center rounded-full px-1', className)}>{children}</div>

/** The title row of a page (iPadOS 26): a Large Title (34) on the left with a Subhead line under it; the page's actions on the right as a row
 *  of glass buttons (`variant="glass"`; at most one `primary`). `back` puts a round glass back button before the title. */
export function PageHeader({ title, subtitle, action, back }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; back?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        {back}
        <h1 className="text-large-title [overflow-wrap:anywhere] max-sm:text-title">{title}</h1>
        {subtitle && <p className="max-w-[70ch] text-subhead text-ink-2">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-1.5">{action}</div>}
    </header>
  )
}

/** The frame of every page. Two kinds, as iOS has them:
 *  - `plain` (default): lists and tables — white, edge to edge, rows with hairlines and no cards around them (iPadOS Files, Mail).
 *  - `grouped`: settings, forms, the detail of one thing — the grouped grey background with inset white cards (Settings, Contacts).
 *  The header is a Large Title with the page's actions at the right; `fill` makes the page itself not scroll (a master–detail page that
 *  scrolls inside its columns). Content width: `narrow` (720) for forms and settings, otherwise the full width.
 *  `<Page title="Kỹ năng" subtitle="…" actions={<Button variant="glass"><Plus />Tạo kỹ năng</Button>}>…</Page>` */
export function Page({ title, subtitle, actions, back, grouped, fill, narrow, children, className }:
  { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode; grouped?: boolean; fill?: boolean; narrow?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex h-full flex-col', grouped ? 'bg-app' : 'bg-surface', fill ? 'overflow-y-auto xl:overflow-hidden' : 'overflow-y-auto')}>
      <div className={clsx('flex w-full min-h-0 flex-1 flex-col gap-6 px-4 pt-5 pb-10 sm:px-6 lg:px-8 lg:pt-7 [&>*]:shrink-0', narrow && 'mx-auto max-w-3xl', fill && 'xl:pb-6', className)}>
        <PageHeader title={title} subtitle={subtitle} action={actions} back={back} />
        {children}
      </div>
    </div>
  )
}

/** Classes for a round glass back button at the top of a page: `<Link to="/skills" aria-label="Về Kỹ năng" className={backCls}><ChevronLeft /></Link>` */
export const backCls = buttonCls('glass', 'bar', 'mb-2 self-start')

/** Tables on a plain page (iPadOS Files list view): no card, Footnote column heads in secondary label, 0.5px hairlines, a row lights up on hover.
 *  `<table className={TABLE}><thead><tr className={TH_ROW}><th>Tên</th></tr></thead><tbody><tr className={TR}><td className={TD}>…</td></tr></tbody></table>` */
export const TABLE = 'w-full border-collapse text-left'
export const TH_ROW = 'border-b-[0.5px] border-line text-footnote text-ink-2 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap first:[&>th]:pl-0'
export const TR = 'border-b-[0.5px] border-line text-subhead transition-colors hover:bg-fill/50'
export const TD = 'px-3 py-2.5 align-middle first:pl-0'

/** Fields (iOS 26): a capsule 44 high on a soft fill, Body 17, no border; an accent ring on focus, red with `aria-invalid`. */
const fieldBase = 'w-full bg-fill px-4 text-body font-normal text-ink outline-none placeholder:text-ink-3 ' +
  'transition-[background-color,box-shadow] duration-(--dur-hover) hover:bg-fill-2 ' +
  'focus:bg-surface focus:shadow-[0_0_0_2px_var(--color-accent)] ' +
  'aria-invalid:shadow-[0_0_0_2px_var(--color-bad)] disabled:opacity-50'
export const fieldCls = `${fieldBase} h-11 rounded-full`
/** A compact select (28, Footnote) for a row of small controls — page size beside 28-high pager buttons. */
export const fieldSmCls = 'h-7 w-auto rounded-full bg-fill pr-7 pl-3 text-footnote text-ink outline-none hover:bg-fill-2 focus:shadow-[0_0_0_2px_var(--color-accent)]'
/** For a <textarea>: the same fill and type, radius 22 (half a field's height), room for several lines. */
export const textareaCls = `${fieldBase} min-h-24 rounded-[22px] py-2.5`

/** A label above a control (Footnote 13, inset 16 so it lines up with the text inside the capsule), with an optional hint or error below. */
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('flex flex-col gap-1.5 text-footnote text-ink-2 [&>span:first-child]:px-4', className)}><span>{label}</span>{children}
      {hint && !error && <span className="px-4 text-footnote text-ink-2">{hint}</span>}
      {error && <span role="alert" className="px-4 text-footnote text-bad">{error}</span>}
    </label>
  )
}

/** A search box: a 44 capsule with a magnifier. `onChange` gets the text. `<SearchField label="Tìm khách" value={q} onChange={setQ} />` */
export function SearchField({ value, onChange, label = 'Tìm kiếm', placeholder, className }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string; className?: string }) {
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-ink-2" strokeWidth={2.25} aria-hidden />
      <input type="search" aria-label={label} value={value} placeholder={placeholder ?? label} onChange={(e) => onChange(e.target.value)}
        className={clsx(fieldBase, 'h-11 rounded-full pr-10 pl-10 [&::-webkit-search-cancel-button]:hidden')} />
      {value && <button type="button" aria-label="Xoá tìm kiếm" onClick={() => onChange('')} className="press absolute top-1/2 right-3 grid size-5 -translate-y-1/2 place-items-center rounded-full bg-ink-3 text-surface"><X className="size-3" strokeWidth={3} aria-hidden /></button>}
    </div>
  )
}

/** An iOS 26 switch (64 × 28, capsule knob 38 × 24 that swells into a glass lens while held) for a setting that takes effect at once
 *  (one that needs «Lưu» is a checkbox). `<Toggle label="Tự động trả lời" checked={on} onChange={setOn} />` */
export function Toggle({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={clsx('group relative inline-flex h-7 w-16 shrink-0 rounded-full transition-colors duration-(--dur-snappy) disabled:opacity-35', checked ? 'bg-system-green' : 'bg-fill-2', className)}>
      <span aria-hidden className={clsx('absolute top-0.5 left-0.5 h-6 w-[38px] rounded-full bg-white shadow-[0_3px_8px_rgb(0_0_0/0.15),0_3px_1px_rgb(0_0_0/0.06)]',
        'transition-[translate,scale,background-color,box-shadow] duration-(--dur-bouncy) ease-bouncy',
        'group-active:scale-x-[1.35] group-active:scale-y-[1.45] group-active:bg-white/25 group-active:backdrop-blur-[1px] group-active:backdrop-saturate-[1.6] group-active:shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.9),inset_1px_1.5px_0_-0.5px_white,0_6px_18px_rgb(0_0_0/0.18)]',
        checked && 'translate-x-[22px]')} />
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

/** iOS segmented control: a 36 track, a 32 pill, Footnote 13 semibold; every segment is as wide as the widest (iOS divides the control
 *  equally), and `full` stretches the control to its container. When the choice changes the pill runs like a drop of liquid — it
 *  stretches over both segments, then settles on the new one with a bounce. `tight` packs more segments into a narrow column.
 *  `<Tabs tabs={[{ id: 'a', label: 'Tất cả', count: 3 }]} value={tab} onChange={setTab} />` */
export function Tabs<T extends string>({ tabs, value, onChange, tight, full, size = 'md' }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void; tight?: boolean; full?: boolean; size?: 'md' | 'field' }) {
  const row = useChosenTabInView<HTMLDivElement>(value)
  const pillEl = useRef<HTMLSpanElement>(null)
  const last = useRef<{ x: number; w: number } | null>(null)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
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
  useLayoutEffect(() => {
    const a = last.current, b = pill, el = pillEl.current
    last.current = pill
    if (!a || !b || !el || a.x === b.x || typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const x0 = Math.min(a.x, b.x), w0 = Math.max(a.x + a.w, b.x + b.w) - x0
    el.animate([{ translate: `${a.x}px 0`, width: `${a.w}px` }, { translate: `${x0}px 0`, width: `${w0}px`, offset: 0.35 }, { translate: `${b.x}px 0`, width: `${b.w}px` }],
      { duration: 600, easing: getComputedStyle(el).getPropertyValue('--ease-bouncy') || 'ease-out' })
  }, [pill])
  return (
    <div ref={row} role="tablist" className={clsx('group/seg relative grid max-w-full min-w-0 auto-cols-[minmax(max-content,1fr)] grid-flow-col overflow-x-auto rounded-full bg-fill p-0.5 [scrollbar-width:none]', size === 'field' ? 'h-11' : 'h-9', full ? 'w-full' : 'w-fit')}>
      {pill && <span ref={pillEl} aria-hidden style={{ translate: `${pill.x}px 0`, width: pill.w }}
        className="absolute top-0.5 bottom-0.5 left-0 rounded-full bg-seg-pill shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] transition-[scale] duration-(--dur-snappy) ease-snappy group-active/seg:scale-x-[1.04] group-active/seg:scale-y-[1.1]" />}
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={clsx('relative z-[1] flex items-center justify-center rounded-full font-semibold whitespace-nowrap text-ink', size === 'field' ? 'h-10 text-subhead' : 'h-8 text-footnote', tight ? 'gap-1 px-2' : 'gap-1.5 px-3.5',
            !pill && t.id === value && 'bg-seg-pill shadow-[0_3px_8px_rgb(0_0_0/0.12)]')}>
          {t.label}{!!t.count && <span className="font-normal text-ink-2 tabular-nums">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** The same segmented control as <Tabs> (36 track, 32 pill, Footnote 13 semibold, the liquid slide), for a CHOICE rather than a set of views:
 *  each segment is a button with `aria-pressed` (`role="radio"` + `aria-checked` inside a radiogroup when `radio`). Use it where a page's tests
 *  or meaning call for buttons or radios instead of tabs. `<Segmented label="Chế độ gửi" options={[{ id: 'manual', label: 'Duyệt tay' }]} value={m} onChange={setM} />` */
export function Segmented<T extends string>({ options, value, onChange, label, radio, disabled, full, size = 'md' }:
  { options: { id: T; label: ReactNode; title?: string }[]; value: T; onChange: (id: T) => void; label: string; radio?: boolean; disabled?: boolean; full?: boolean; size?: 'md' | 'field' }) {
  const row = useRef<HTMLDivElement>(null)
  const pillEl = useRef<HTMLSpanElement>(null)
  const last = useRef<{ x: number; w: number } | null>(null)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const el = row.current?.querySelector<HTMLElement>('[data-on="true"]')
      setPill(el && el.offsetWidth > 0 ? { x: el.offsetLeft, w: el.offsetWidth } : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined' || !row.current) return
    const ro = new ResizeObserver(measure)
    ro.observe(row.current)
    return () => ro.disconnect()
  }, [value, options.length])
  useLayoutEffect(() => {
    const a = last.current, b = pill, el = pillEl.current
    last.current = pill
    if (!a || !b || !el || a.x === b.x || typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const x0 = Math.min(a.x, b.x), w0 = Math.max(a.x + a.w, b.x + b.w) - x0
    el.animate([{ translate: `${a.x}px 0`, width: `${a.w}px` }, { translate: `${x0}px 0`, width: `${w0}px`, offset: 0.35 }, { translate: `${b.x}px 0`, width: `${b.w}px` }],
      { duration: 600, easing: getComputedStyle(el).getPropertyValue('--ease-bouncy') || 'ease-out' })
  }, [pill])
  return (
    <div ref={row} role={radio ? 'radiogroup' : 'group'} aria-label={label} className={clsx('group/seg relative grid max-w-full min-w-0 auto-cols-[minmax(max-content,1fr)] grid-flow-col overflow-x-auto rounded-full bg-fill p-0.5 [scrollbar-width:none]', size === 'field' ? 'h-11' : 'h-9', full ? 'w-full' : 'w-fit')}>
      {pill && <span ref={pillEl} aria-hidden style={{ translate: `${pill.x}px 0`, width: pill.w }}
        className="absolute top-0.5 bottom-0.5 left-0 rounded-full bg-seg-pill shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] transition-[scale] duration-(--dur-snappy) ease-snappy group-active/seg:scale-x-[1.04] group-active/seg:scale-y-[1.1]" />}
      {options.map((o) => {
        const on = o.id === value
        return (
          <button key={o.id} type="button" disabled={disabled} title={o.title} data-on={on} onClick={() => onChange(o.id)}
            {...(radio ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })}
            className={clsx('relative z-[1] flex items-center justify-center gap-1.5 rounded-full px-3.5 font-semibold whitespace-nowrap text-ink disabled:opacity-35', size === 'field' ? 'h-10 text-subhead' : 'h-8 text-footnote',
              !pill && on && 'bg-seg-pill shadow-[0_3px_8px_rgb(0_0_0/0.12)]')}>{o.label}</button>)
      })}
    </div>
  )
}

/** A row whose cells share one width (iOS never lets each cell size itself to its words): button groups, stat tiles, filters.
 *  A button stretched across a cell is 44 high (a 34 one would be a long flat bar).
 *  `cols` fixes how many per row on a phone (default: all in one row, or 2 per row with `wrap`). On wider screens the cells stay in one row.
 *  `<EqualRow>{OUTCOMES.map(o => <Button size="sm" key={o}>{o}</Button>)}</EqualRow>` */
export function EqualRow({ children, wrap, className }: { children: ReactNode; wrap?: boolean; className?: string }) {
  return <div className={clsx('grid gap-2 [&>*]:w-full [&>*]:min-w-0 [&>button]:h-11 [&>a]:h-11', wrap ? 'grid-cols-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none' : 'auto-cols-fr grid-flow-col', className)}>{children}</div>
}

/** The buttons at the foot of a dialog, as an iOS alert has them: side by side and equally wide (cancel first, the action last);
 *  stacked full-width on a phone with the action at the bottom, near the thumb. One size for all (md). */
export const DialogActions = ({ children, className }: { children: ReactNode; className?: string }) =>
  <div className={clsx('grid auto-cols-fr grid-flow-col gap-2 pt-1 max-sm:grid-flow-row max-sm:auto-rows-auto [&>*]:w-full [&>button]:h-11 [&>a]:h-11', className)}>{children}</div>

export function Meter({ label, value, total, tone = 'accent' }: { label: string; value: number; total: number | null; tone?: 'accent' | 'ai' }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0
  return (
    <div className="flex-1">
      <div className="mb-1.5 flex justify-between text-footnote"><span className="text-ink-2">{label}</span><b className="font-semibold tabular-nums">{value.toLocaleString('vi-VN')} / {total?.toLocaleString('vi-VN') ?? '–'}</b></div>
      <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-1 overflow-hidden rounded-full bg-fill-2">
        <div className={clsx('h-1 rounded-full transition-[width] duration-(--dur-smooth) ease-smooth', tone === 'ai' ? 'bg-ai' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** A dialog (radius 34, pad 20; a bottom sheet with a grabber on a phone). Title: Title 3. It settles down from slightly larger, as iOS
 *  alerts do. Escape or a click outside closes it. Buttons at the bottom: `<DialogActions>` (equal widths, one size). */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 grid animate-scrim-in place-items-center overflow-y-auto bg-scrim p-4 max-sm:place-items-end max-sm:p-2" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={clsx('flex w-full animate-dialog-in flex-col gap-4 rounded-sheet bg-surface p-5 shadow-(--shadow-lift) max-sm:max-h-[92dvh] max-sm:animate-sheet-in max-sm:overflow-y-auto max-sm:pb-[max(20px,env(safe-area-inset-bottom))]',
          wide ? 'max-w-xl' : 'max-w-md')}>
        <span aria-hidden className="mx-auto -mt-2 h-[5px] w-9 rounded-full bg-ink-3 sm:hidden" />
        <div className="flex items-start gap-3"><h2 className="flex-1 pt-1 text-title3 [overflow-wrap:anywhere]">{title}</h2>
          <Button type="button" size="icon" aria-label="Đóng" onClick={onClose}><X strokeWidth={2.5} aria-hidden /></Button></div>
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
        {open && <div className={clsx('sticky top-0 z-10 flex justify-end bg-surface p-3', n.wide)}>
          <Button type="button" size="icon" aria-label="Đóng" onClick={onClose}><X strokeWidth={2.5} aria-hidden /></Button></div>}
        {children}
      </aside>
    </>
  )
}

export interface MenuItem { label: string; icon?: ReactNode; danger?: boolean; divider?: boolean; onClick: () => void }

/** A table that turns into one card per row on a phone, from the same markup: `block` on the table and its body, `STACK_ROW` on each row and
 * `STACK_CELL` with a `data-label` on each cell; the head row is hidden there. */
export const STACK_ROW = 'max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2.5 max-md:p-4'
export const STACK_CELL = 'max-md:block max-md:min-w-0 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-footnote max-md:before:font-normal max-md:before:text-ink-2 max-md:before:content-[attr(data-label)]'

/** The "⋯" of a row: rare actions in a glass menu (radius 22, rows 44, Body 17, icons on the right) that grows out of the button itself.
 *  Drawn in <body> so no card can clip it; opens upward when there is no room below. Closes on a click outside, Escape, scroll and a choice. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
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
  // The menu grows out of the button's own shape: its clip starts as the button's capsule and opens to the full menu.
  useLayoutEffect(() => {
    const el = list.current, r = box.current?.getBoundingClientRect()
    if (!open || !el || !r || typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const m = el.getBoundingClientRect()
    const from = `inset(${Math.max(0, r.top - m.top)}px ${Math.max(0, m.right - r.right)}px ${Math.max(0, m.bottom - r.bottom)}px ${Math.max(0, r.left - m.left)}px round ${r.height / 2}px)`
    el.animate([{ clipPath: from, opacity: 0.5 }, { clipPath: 'inset(0 round 22px)', opacity: 1 }], { duration: 480, easing: getComputedStyle(el).getPropertyValue('--ease-snappy') || 'ease-out' })
  }, [open, at])
  const toggle = () => { if (!open) place(); setOpen(!open) }
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle}
        className={clsx("press relative grid size-[34px] place-items-center rounded-full text-ink-2 before:absolute before:inset-0 before:content-[''] hover:bg-fill pointer-coarse:before:-inset-1.5", open && 'bg-fill')}><Ellipsis className="size-5" aria-hidden /></button>
      {open && createPortal(
        <div ref={list} role="menu" aria-label={label} style={at ? { top: at.top, bottom: at.bottom, right: at.right } : undefined}
          className="fixed z-[70] w-[250px] rounded-menu glass-strong p-1.5">
          {items.map((it) => (
            <div key={it.label}>
              {it.divider && <div className="-mx-1.5 my-1.5 h-2 bg-fill" />}
              <button type="button" role="menuitem" onClick={() => { setOpen(false); it.onClick() }}
                className={clsx('flex h-11 w-full items-center gap-3 rounded-[16px] px-3.5 text-left text-body hover:bg-fill', it.danger ? 'text-bad' : 'text-ink')}>
                <span className="min-w-0 flex-1 truncate">{it.label}</span>{it.icon && <span className="shrink-0 [&>svg]:size-5">{it.icon}</span>}</button>
            </div>))}
        </div>, document.body)}
    </div>
  )
}

export interface PickOption { id: string; label: string; note?: string }
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase()

/** Choose any number of things from a long list: chosen ones sit on top as 28-high chips, «+ Thêm» opens a glass list with a search box and a
 *  tick for each, «Bỏ chọn» empties it. Search ignores accents. Closes on a click outside and on Escape (without closing the dialog it sits in). */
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
          <span key={o.id} className="inline-flex h-7 items-center gap-1 rounded-full bg-accent-soft pr-1 pl-3 text-footnote font-semibold text-accent">
            {o.label}{o.note && <span className="font-normal text-ink-2">({o.note})</span>}
            <button type="button" aria-label={`Bỏ ${o.label}`} onClick={() => toggle(o.id)} className="press grid size-5 place-items-center rounded-full hover:bg-accent/15"><X className="size-3" strokeWidth={3} aria-hidden /></button>
          </span>))}
        <Button type="button" size="sm" aria-haspopup="true" aria-expanded={open} onClick={() => { setOpen(!open); setQ('') }}>+ {addLabel}</Button>
      </div>
      {open && (
        <div role="group" aria-label={`Chọn ${noun}`} className="enter-pop absolute top-full left-0 z-30 mt-2 w-full max-w-sm origin-top-left rounded-menu glass-strong p-1.5">
          <input autoFocus type="search" aria-label={`Tìm ${noun}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel}
            className={clsx(fieldBase, 'h-9 rounded-[16px] px-3 text-subhead')} />
          <div className="mt-1 max-h-60 overflow-y-auto">
            {shown.length === 0 ? <p className="p-3 text-center text-footnote text-ink-2">{options.length === 0 ? `Chưa có ${noun} nào để chọn.` : 'Không có kết quả.'}</p>
              : shown.map((o) => (
                <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[16px] px-3 text-body hover:bg-fill lg:text-subhead">
                  <input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} className="size-5 accent-(--color-accent)" />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>{o.note && <span className="text-footnote text-ink-2">{o.note}</span>}
                </label>))}
          </div>
          <div className="-mx-1.5 mt-1 flex items-center justify-between border-t-[0.5px] border-line px-3 pt-1.5">
            <Button type="button" size="sm" variant="ghost" disabled={value.length === 0} onClick={() => onChange([])}>Bỏ chọn</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Xong</Button>
          </div>
        </div>)}
    </div>
  )
}
