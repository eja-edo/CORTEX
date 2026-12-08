import clsx from 'clsx'
import { CheckCircle2, ChevronRight, CircleAlert, Ellipsis, Info, Inbox, Loader2, Search, Sparkles, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { type ComponentPropsWithRef, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { initials } from './format'

/* The pieces every page is made of — Figma UI3: white panels and 1px-bordered cards on a grey canvas, 5px controls 24 high (32 for
 * fields and dialog buttons), 13px panels and menus, Inter 11 for chrome and 13 for content, brand blue #0D99FF, dark menus. */

/** Kept so start-up code still links; Figma surfaces have no touch glow. */
export function installGlassTouch() { /* nothing to install */ }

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

/** A status badge (Figma): 20 high, radius 4, 11 medium. `<Badge tone="ok">Đang bật</Badge>` */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={clsx('inline-flex h-5 items-center gap-1 rounded-[4px] px-1.5 text-caption font-medium whitespace-nowrap tabular-nums', TONES[tone], className)}>{children}</span>
}

type Variant = 'primary' | 'secondary' | 'tinted' | 'glass' | 'danger' | 'dangerSolid' | 'ghost' | 'segOn'
type Size = 'sm' | 'md' | 'lg' | 'field' | 'icon' | 'bar'
/* Figma UI3 buttons: primary (brand), secondary (white with a 1px border), destructive, link-like ghost, icon buttons that only
   show a fill on hover. One primary per region; the others differ by style, never by size. */
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-hover press',
  secondary: 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-fill press',
  tinted: 'bg-accent-soft text-accent hover:bg-accent/20 press',
  glass: 'bg-transparent text-ink hover:bg-fill press',                       // an icon button on a bar
  danger: 'bg-surface text-bad shadow-[inset_0_0_0_1px_currentColor] hover:bg-bad-soft press',
  dangerSolid: 'bg-system-red text-white hover:brightness-95 press',
  ghost: 'bg-transparent text-accent hover:bg-fill press',
  segOn: 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--color-line)]',  // the chosen half of a hand-made segmented control (prefer <Segmented>)
}
/* Figma's control heights: 24 (default), 32 (large: beside a field, in a dialog). A finger gets a bigger target through a transparent margin. */
const SIZES: Record<Size, string> = {
  sm: 'h-btn-sm gap-1 px-2 text-footnote [&_svg]:size-3.5 pointer-coarse:before:-inset-y-2',
  md: 'h-btn gap-1.5 px-2.5 text-subhead [&_svg]:size-4 pointer-coarse:before:-inset-y-1.5',
  lg: 'h-8 gap-2 px-4 text-callout [&_svg]:size-4',
  field: 'h-field gap-1.5 px-3 text-callout [&_svg]:size-4',
  icon: 'size-btn text-subhead [&_svg]:size-4 pointer-coarse:before:-inset-1.5',
  bar: 'size-8 text-subhead [&_svg]:size-4',
}

/** The classes of a button, for something that is not a <button> but must look exactly like one (a <Link>, an <a download>).
 *  `<Link to="/skills" className={buttonCls('ghost')}>Xem kỹ năng</Link>` */
export function buttonCls(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return clsx("relative inline-flex shrink-0 items-center justify-center rounded-field font-medium whitespace-nowrap select-none before:absolute before:inset-0 before:content-[''] disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40",
    SIZES[size], VARIANTS[variant], className)
}

/** A button. `variant`: primary (one per region) · secondary (default, bordered) · tinted · glass (icon button on a bar) · danger ·
 *  dangerSolid · ghost (accent text) · segOn. `size`: sm / md 24 · lg 32 · field 32 (beside a field) · icon (24 square) · bar (32 square).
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

/** A round monogram in a solid colour taken from the name (as Figma's multiplayer avatars). `active` makes it the accent. */
export function Avatar({ name, size = 40, active }: { name: string; size?: number; active?: boolean }) {
  const hue = hueOf(name)
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.4), ...(active ? {} : { backgroundColor: `hsl(${hue} 55% 52%)` }) }}
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-normal text-white', active && 'bg-accent')}>
      {initials(name)}
    </span>
  )
}

/** The heading above a group (a Figma panel section title): 11 strong, primary text. */
export const Label = ({ children }: { children: ReactNode }) =>
  <h3 className="text-footnote font-semibold text-ink">{children}</h3>

/** The three states every data surface owes the user (loading, empty, error); never a blank. */
export const Loading = ({ label = 'Đang tải…' }: { label?: string }) =>
  <div role="status" className="flex items-center gap-2 p-6 text-subhead text-ink-2"><Loader2 className="size-4 animate-spin" aria-hidden />{label}</div>
/** Nothing here yet: a round icon and a line of words. `icon` is optional (default: an inbox), `action` an optional button under the words. */
export const Empty = ({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) =>
  <div className="flex flex-col items-center gap-3 p-8 text-center">
    <span aria-hidden className="grid size-10 place-items-center rounded-field bg-fill text-ink-2"><Icon className="size-5" /></span>
    <p className="max-w-sm text-subhead text-ink-2">{children}</p>
    {action}
  </div>
export function ErrorBox({ children, onRetry }: { children?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-field bg-bad-soft px-3 py-2 text-subhead text-bad">
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2"><CircleAlert className="size-4 shrink-0" aria-hidden /><span className="min-w-0">{children ?? 'Không tải được dữ liệu.'}</span></span>
      {onRetry && <Button type="button" variant="danger" size="sm" className="ml-auto" onClick={onRetry}>Thử lại</Button>}
    </div>
  )
}

const NOTICE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, bad: CircleAlert, warn: TriangleAlert, ai: Sparkles, neutral: Info, accent: Info, solid: Info }

/** A message in a page: icon + Subhead 15 text; an `action` (a `size="sm"` button) at the far end, under the text on a narrow screen. */
export function Notice({ tone = 'warn', icon, action, children }: { tone?: Tone; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const Icon = NOTICE_ICON[tone]
  return (
    <div role="status" className={clsx('flex flex-wrap gap-x-3 gap-y-2 rounded-field px-3 py-2 text-subhead', action ? 'items-center' : 'items-start', TONES[tone])}>
      <span className="flex min-w-0 flex-1 basis-64 items-start gap-2">{icon ?? <Icon className="size-4 shrink-0" aria-hidden />}<span className="min-w-0">{children}</span></span>
      {action && <span className="ml-auto flex shrink-0 items-center gap-2">{action}</span>}
    </div>
  )
}

/** A content card: white, radius 8, a 1px border, on the grey canvas. Inside, pad 16. */
export const Card = ({ children, className }: { children: ReactNode; className?: string }) =>
  <section className={clsx('card', className)}>{children}</section>

/** Inset grouped list (Settings style): a Card of rows; hairlines start after the leading content. Rows are <ListRow>.
 *  `plain` drops the card: rows straight on a plain (white) page, as Mail and Files lists are. */
export const List = ({ children, className, label, plain }: { children: ReactNode; className?: string; label?: string; plain?: boolean }) =>
  <ul aria-label={label} data-plain={plain || undefined} className={clsx('card overflow-hidden', className)}>{children}</ul>

/** A row of a <List>: at least 48 high on a phone, 40 on a desktop; title body (13), subtitle 11 secondary.
 *  `onClick` makes it a button with a chevron; `trailing` is the right-hand value or control; `inset` is where the hairline starts
 *  (16 by default; 60 after a 30 icon square, 72 after a 44 avatar). Or pass `children` to draw the inside yourself. */
export function ListRow({ icon, title, subtitle, trailing, onClick, chevron, inset, danger, children, className }:
  { icon?: ReactNode; title?: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; chevron?: boolean; inset?: number; danger?: boolean; children?: ReactNode; className?: string }) {
  const inner = children ?? (
    <>
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col"><span className={clsx('truncate text-body', danger ? 'text-bad' : 'text-ink')}>{title}</span>{subtitle && <span className="truncate text-footnote text-ink-2">{subtitle}</span>}</span>
      {trailing && <span className="shrink-0 text-body text-ink-2">{trailing}</span>}
    </>)
  const showChevron = chevron ?? !!onClick
  const body = 'flex min-h-12 w-full items-center gap-3 px-4 py-1.5 text-left lg:min-h-10 lg:px-3'
  const chev = showChevron && <ChevronRight className="size-4 shrink-0 text-ink-3" strokeWidth={2} aria-hidden />
  return (
    <li style={inset ? ({ '--inset': `${inset}px` } as CSSProperties) : undefined} className={clsx('row-sep', className)}>
      {onClick ? <button type="button" onClick={onClick} className={clsx(body, 'press-soft hover:bg-fill')}>{inner}{chev}</button> : <div className={body}>{inner}{chev}</div>}
    </li>
  )
}

/** A floating toolbar (Figma's bottom toolbar): a white panel, radius 13, holding `size="bar"` or small ghost buttons.
 *  `<Toolbar label="Thao tác"><Button size="bar" variant="ghost" aria-label="Chia sẻ"><Share /></Button></Toolbar>` */
export const Toolbar = ({ children, className, label }: { children: ReactNode; className?: string; label?: string }) =>
  <div role="group" aria-label={label} className={clsx('glass inline-flex h-10 max-w-full items-center gap-0.5 rounded-menu px-1', className)}>{children}</div>

/** The title row of a page: the title on the left with a secondary line under it; the page's actions on the right (bordered `secondary`
 *  buttons, at most one `primary`). `back` puts a small back button before the title. */
export function PageHeader({ title, subtitle, action, back }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; back?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        {back}
        <h1 className="text-large-title [overflow-wrap:anywhere]">{title}</h1>
        {subtitle && <p className="max-w-[70ch] text-subhead text-ink-2">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">{action}</div>}
    </header>
  )
}

/** The frame of every page: the grey canvas, every list, table and form in white bordered cards. (`grouped` is accepted and changes nothing.)
 *  The header is a Large Title with the page's actions at the right; `fill` makes the page itself not scroll (a master–detail page that
 *  scrolls inside its columns). Content width: `narrow` (720) for forms and settings, otherwise the full width.
 *  `<Page title="Kỹ năng" subtitle="…" actions={<Button><Plus />Tạo kỹ năng</Button>}>…</Page>` */
export function Page({ title, subtitle, actions, back, grouped, fill, narrow, children, className }:
  { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode; grouped?: boolean; fill?: boolean; narrow?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex h-full flex-col', fill ? 'overflow-y-auto xl:overflow-hidden' : 'overflow-y-auto')} data-grouped={grouped || undefined}>
      <div className={clsx('flex w-full min-h-0 flex-1 flex-col gap-5 px-4 pt-4 pb-10 sm:px-6 lg:px-8 lg:pt-6 [&>*]:shrink-0', narrow && 'mx-auto max-w-3xl', fill && 'xl:pb-6', className)}>
        <PageHeader title={title} subtitle={subtitle} action={actions} back={back} />
        {children}
      </div>
    </div>
  )
}

/** Classes for a back button at the top of a page: `<Link to="/skills" aria-label="Về Kỹ năng" className={backCls}><ChevronLeft /></Link>` */
export const backCls = buttonCls('glass', 'bar', '-ml-2 mb-1 self-start')

/** Tables (Figma file browser): a white bordered card, 11px column heads in secondary text, 13px rows with 1px rules, hover fill.
 *  `<table className={TABLE}><thead><tr className={TH_ROW}><th>Tên</th></tr></thead><tbody><tr className={TR}><td className={TD}>…</td></tr></tbody></table>` */
export const TABLE = 'w-full border-separate border-spacing-0 overflow-hidden rounded-card bg-surface text-left shadow-(--shadow-card)'
export const TH_ROW = 'text-footnote text-ink-2 [&>th]:border-b [&>th]:border-line [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:whitespace-nowrap'
export const TR = 'text-body transition-colors hover:bg-fill [&>td]:border-b [&>td]:border-line last:[&>td]:border-b-0'
export const TD = 'px-3 py-2 align-middle'

/** Fields (Figma): white, radius 5, a 1px border (so they read on the grey canvas as well as in a white card); darker on hover,
 *  brand blue on focus, red with `aria-invalid`. */
const fieldBase = 'w-full bg-surface px-2.5 text-callout font-normal text-ink outline-none placeholder:text-ink-3 shadow-[inset_0_0_0_1px_var(--color-line)] ' +
  'transition-[background-color,box-shadow] duration-(--dur-hover) hover:shadow-[inset_0_0_0_1px_var(--color-line-strong)] ' +
  'focus:bg-surface focus:shadow-[inset_0_0_0_1px_var(--color-accent)] focus-visible:outline-none ' +
  'aria-invalid:shadow-[inset_0_0_0_1px_var(--color-bad)] disabled:opacity-50'
export const fieldCls = `${fieldBase} h-field rounded-field`
/** A compact select (24, 11px) for a row of small controls — page size beside the pager buttons. */
export const fieldSmCls = 'h-btn-sm w-auto rounded-tile bg-surface pr-6 pl-2 text-footnote text-ink outline-none shadow-[inset_0_0_0_1px_var(--color-line)] hover:shadow-[inset_0_0_0_1px_var(--color-line-strong)] focus:shadow-[inset_0_0_0_1px_var(--color-accent)]'
/** For a <textarea>: the same fill and type, room for several lines. */
export const textareaCls = `${fieldBase} min-h-24 rounded-field py-2`

/** A label above a control (11, secondary text), with an optional hint or error below. */
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('flex flex-col gap-1 text-footnote text-ink-2', className)}><span>{label}</span>{children}
      {hint && !error && <span className="text-footnote text-ink-3">{hint}</span>}
      {error && <span role="alert" className="text-footnote text-bad">{error}</span>}
    </label>
  )
}

/** A search box: a field with a magnifier. `onChange` gets the text. `<SearchField label="Tìm khách" value={q} onChange={setQ} />` */
export function SearchField({ value, onChange, label = 'Tìm kiếm', placeholder, className }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string; className?: string }) {
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-2" strokeWidth={2} aria-hidden />
      <input type="search" aria-label={label} value={value} placeholder={placeholder ?? label} onChange={(e) => onChange(e.target.value)}
        className={clsx(fieldBase, 'h-field rounded-field pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden')} />
      {value && <button type="button" aria-label="Xoá tìm kiếm" onClick={() => onChange('')} className="press absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-[4px] text-ink-2 hover:bg-fill-2 hover:text-ink"><X className="size-3.5" strokeWidth={2} aria-hidden /></button>}
    </div>
  )
}

/** A Figma switch (28 × 16, a 12 knob; brand blue when on) for a setting that takes effect at once (one that needs Lưu is a checkbox).
 *  `<Toggle label="Tự động trả lời" checked={on} onChange={setOn} />` */
export function Toggle({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={clsx("relative inline-flex h-4 w-7 shrink-0 rounded-full transition-colors duration-(--dur-snappy) before:absolute before:-inset-2 before:content-[''] disabled:opacity-40", checked ? 'bg-accent' : 'bg-ink-3', className)}>
      <span aria-hidden className={clsx('absolute top-0.5 left-0.5 size-3 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-[translate] duration-(--dur-snappy) ease-snappy', checked && 'translate-x-3')} />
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

/** Tabs, as Figma's panel tabs (Design · Prototype): 11 strong, the chosen one on a translucent grey (it reads on the canvas and on white), the others secondary text.
 *  `full` stretches the row and divides it equally; `tight` packs more tabs into a narrow column; `size="field"` makes them 32 high.
 *  `<Tabs tabs={[{ id: 'a', label: 'Tất cả', count: 3 }]} value={tab} onChange={setTab} />` */
export function Tabs<T extends string>({ tabs, value, onChange, tight, full, size = 'md' }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void; tight?: boolean; full?: boolean; size?: 'md' | 'field' }) {
  const row = useChosenTabInView<HTMLDivElement>(value)
  return (
    <div ref={row} role="tablist" className={clsx('relative flex max-w-full min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]', full ? 'w-full [&>*]:flex-1' : 'w-fit')}>
      {tabs.map((t) => {
        const on = t.id === value
        return (
          <button key={t.id} role="tab" aria-selected={on} onClick={() => onChange(t.id)}
            className={clsx('flex shrink-0 items-center justify-center rounded-field font-semibold whitespace-nowrap transition-colors duration-(--dur-hover)', size === 'field' ? 'h-field text-callout' : 'h-seg text-footnote', tight ? 'gap-1 px-1.5' : 'gap-1.5 px-2',
              on ? 'bg-ink/[0.07] text-ink' : 'text-ink-2 hover:bg-ink/[0.04] hover:text-ink')}>
            {t.label}{!!t.count && <span className="font-normal text-ink-2 tabular-nums">{t.count}</span>}
          </button>)
      })}
    </div>
  )
}

/** A Figma segmented control for a CHOICE rather than a set of views: a grey track, radius 5, the chosen segment white with a 1px border;
 *  segments share one width. Each segment is a button with `aria-pressed` (`role="radio"` + `aria-checked` inside a radiogroup when `radio`).
 *  `<Segmented label="Chế độ gửi" options={[{ id: 'manual', label: 'Duyệt tay' }]} value={m} onChange={setM} />` */
export function Segmented<T extends string>({ options, value, onChange, label, radio, disabled, full, size = 'md' }:
  { options: { id: T; label: ReactNode; title?: string }[]; value: T; onChange: (id: T) => void; label: string; radio?: boolean; disabled?: boolean; full?: boolean; size?: 'md' | 'field' }) {
  return (
    <div role={radio ? 'radiogroup' : 'group'} aria-label={label} className={clsx('grid max-w-full min-w-0 auto-cols-[minmax(max-content,1fr)] grid-flow-col overflow-x-auto rounded-field bg-ink/[0.06] p-px [scrollbar-width:none]', size === 'field' ? 'h-field' : 'h-seg', full ? 'w-full' : 'w-fit')}>
      {options.map((o) => {
        const on = o.id === value
        return (
          <button key={o.id} type="button" disabled={disabled} title={o.title} data-on={on} onClick={() => onChange(o.id)}
            {...(radio ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })}
            className={clsx('flex items-center justify-center gap-1.5 rounded-[4px] px-2.5 font-medium whitespace-nowrap transition-colors duration-(--dur-hover) disabled:opacity-40', size === 'field' ? 'text-callout' : 'text-footnote',
              on ? 'bg-seg-pill text-ink shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink')}>{o.label}</button>)
      })}
    </div>
  )
}

/** A row whose cells share one width: button groups, stat tiles, filters. A button stretched across a cell takes the field height (32).
 *  `cols` fixes how many per row on a phone (default: all in one row, or 2 per row with `wrap`). On wider screens the cells stay in one row.
 *  `<EqualRow>{OUTCOMES.map(o => <Button size="sm" key={o}>{o}</Button>)}</EqualRow>` */
export function EqualRow({ children, wrap, className }: { children: ReactNode; wrap?: boolean; className?: string }) {
  return <div className={clsx('grid gap-2 [&>*]:w-full [&>*]:min-w-0 [&>button]:h-field [&>a]:h-field', wrap ? 'grid-cols-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none' : 'auto-cols-fr grid-flow-col', className)}>{children}</div>
}

/** The buttons at the foot of a dialog, as Figma lays them: right-aligned, cancel first and the action last, all 32 high;
 *  stacked full-width on a phone with the action at the bottom. */
export const DialogActions = ({ children, className }: { children: ReactNode; className?: string }) =>
  <div className={clsx('flex justify-end gap-2 pt-1 max-sm:grid max-sm:grid-flow-row max-sm:[&>*]:w-full [&>button]:h-8 [&>button]:px-3 [&>button]:text-callout [&>a]:h-8 [&>a]:px-3', className)}>{children}</div>

export function Meter({ label, value, total, tone = 'accent' }: { label: string; value: number; total: number | null; tone?: 'accent' | 'ai' }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0
  return (
    <div className="flex-1">
      <div className="mb-1 flex justify-between text-footnote"><span className="text-ink-2">{label}</span><b className="font-semibold tabular-nums">{value.toLocaleString('vi-VN')} / {total?.toLocaleString('vi-VN') ?? '–'}</b></div>
      <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-1 overflow-hidden rounded-full bg-fill-2">
        <div className={clsx('h-1 rounded-full transition-[width] duration-(--dur-smooth) ease-smooth', tone === 'ai' ? 'bg-ai' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** A Figma dialog: a white panel, radius 13, a header row (title 13 strong, close button) over a 1px rule; a bottom sheet on a phone.
 *  Escape or a click outside closes it. Buttons at the bottom: `<DialogActions>`. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean | 'xl' | '2xl' }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 grid animate-scrim-in place-items-center overflow-y-auto bg-scrim p-4 max-sm:place-items-end max-sm:p-2" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={clsx('flex w-full animate-dialog-in flex-col gap-4 rounded-sheet bg-surface p-4 pt-0 shadow-(--shadow-lift) max-sm:max-h-[92dvh] max-sm:animate-sheet-in max-sm:overflow-y-auto max-sm:rounded-b-none max-sm:pb-[max(16px,env(safe-area-inset-bottom))]',
          wide === '2xl' ? 'max-w-5xl' : wide === 'xl' ? 'max-w-3xl' : wide ? 'max-w-xl' : 'max-w-md')}>
        <div className="-mx-4 flex h-11 shrink-0 items-center gap-3 border-b border-line pr-2 pl-4"><h2 className="min-w-0 flex-1 truncate text-title3">{title}</h2>
          <Button type="button" variant="glass" size="icon" aria-label="Đóng" onClick={onClose}><X strokeWidth={2} aria-hidden /></Button></div>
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
          <Button type="button" variant="glass" size="icon" aria-label="Đóng" onClick={onClose}><X strokeWidth={2} aria-hidden /></Button></div>}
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

/** The "⋯" of a row: rare actions in a Figma menu (dark in both themes, radius 13, rows 24, 11px, brand-blue hover, icons on the left).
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
    const need = items.length * 24 + 24
    const up = room < need && r.top > room
    setAt({ right: Math.max(8, window.innerWidth - r.right), up, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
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
        className={clsx("press relative grid size-btn place-items-center rounded-field text-ink-2 before:absolute before:inset-0 before:content-[''] hover:bg-fill hover:text-ink pointer-coarse:before:-inset-1.5", open && 'bg-fill text-ink')}><Ellipsis className="size-4" aria-hidden /></button>
      {open && createPortal(
        <div ref={list} role="menu" aria-label={label} style={at ? { top: at.top, bottom: at.bottom, right: at.right } : undefined}
          className="enter-pop fixed z-[70] min-w-[200px] max-w-[280px] rounded-menu bg-menu p-2 text-menu-ink shadow-(--shadow-lift)">
          {items.map((it) => (
            <div key={it.label}>
              {it.divider && <div className="mx-2 my-1.5 h-px bg-white/10" />}
              <button type="button" role="menuitem" onClick={() => { setOpen(false); it.onClick() }}
                className={clsx('flex h-6 w-full items-center gap-2 rounded-field px-2 text-left text-[11px] leading-4 hover:bg-accent hover:text-white pointer-coarse:h-9 pointer-coarse:text-[14px]', it.danger ? 'text-[#fca397]' : 'text-menu-ink')}>
                <span className="grid size-4 shrink-0 place-items-center [&>svg]:size-3.5">{it.icon}</span><span className="min-w-0 flex-1 truncate">{it.label}</span></button>
            </div>))}
        </div>, document.body)}
    </div>
  )
}

export interface PickOption { id: string; label: string; note?: string }
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase()

/** Choose any number of things from a long list: chosen ones sit on top as chips, + Thêm opens a popover list with a search box and a
 *  tick for each, Bỏ chọn empties it. Search ignores accents. Closes on a click outside and on Escape (without closing the dialog it sits in). */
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
          <span key={o.id} className="inline-flex h-btn-sm items-center gap-1 rounded-field bg-accent-soft pr-0.5 pl-2 text-footnote font-medium text-accent">
            {o.label}{o.note && <span className="font-normal text-ink-2">({o.note})</span>}
            <button type="button" aria-label={`Bỏ ${o.label}`} onClick={() => toggle(o.id)} className="press grid size-5 place-items-center rounded-[4px] hover:bg-accent/15"><X className="size-3" strokeWidth={2.5} aria-hidden /></button>
          </span>))}
        <Button type="button" size="sm" aria-haspopup="true" aria-expanded={open} onClick={() => { setOpen(!open); setQ('') }}>+ {addLabel}</Button>
      </div>
      {open && (
        <div role="group" aria-label={`Chọn ${noun}`} className="enter-pop absolute top-full left-0 z-30 mt-1 w-full max-w-sm origin-top-left rounded-menu glass-strong p-2">
          <input autoFocus type="search" aria-label={`Tìm ${noun}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel}
            className={clsx(fieldBase, 'h-8 rounded-field px-2.5')} />
          <div className="mt-1 max-h-60 overflow-y-auto">
            {shown.length === 0 ? <p className="p-3 text-center text-footnote text-ink-2">{options.length === 0 ? `Chưa có ${noun} nào để chọn.` : 'Không có kết quả.'}</p>
              : shown.map((o) => (
                <label key={o.id} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-field px-2 text-callout hover:bg-fill">
                  <input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} className="size-3.5 accent-(--color-accent)" />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>{o.note && <span className="text-footnote text-ink-2">{o.note}</span>}
                </label>))}
          </div>
          <div className="-mx-2 mt-1 flex items-center justify-between border-t border-line px-2 pt-2">
            <Button type="button" size="sm" variant="ghost" disabled={value.length === 0} onClick={() => onChange([])}>Bỏ chọn</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Xong</Button>
          </div>
        </div>)}
    </div>
  )
}
