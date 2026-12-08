import { Bell, Building2, MessageCircle, Plug, Sparkles, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { useSearchParams } from 'react-router-dom'
import { Page, useChosenTabInView } from '../components/ui'
import { GoogleSection } from './Google'
import { SettingsAi } from './SettingsAi'
import { SettingsBusiness } from './SettingsBusiness'
import { SettingsChannels } from './SettingsChannels'
import { SettingsNotify } from './SettingsNotify'

const TABS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'business', label: 'Doanh nghiệp', icon: Building2 }, { id: 'channels', label: 'Kênh nhắn tin', icon: MessageCircle },
  { id: 'notify', label: 'Thông báo', icon: Bell }, { id: 'ai', label: 'AI', icon: Sparkles }, { id: 'google', label: 'Kết nối Google', icon: Plug },
]

export function Settings() {
  const [q, setQ] = useSearchParams()
  const asked = q.get('tab')
  // Google sends the person back here with ?connected= or ?error= and no tab: that is the Google tab.
  const tab = TABS.find((t) => t.id === asked)?.id ?? (q.get('connected') || q.get('error') ? 'google' : 'business')
  const row = useChosenTabInView<HTMLDivElement>(tab)
  return (
    <Page grouped title="Cài đặt" subtitle="Hồ sơ doanh nghiệp, kênh nhắn tin, nơi nhận thông báo và giới hạn của AI.">
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
        {/* a Figma side list on a desktop (rows 32, 11px, monochrome icons, the chosen row on the selection blue); panel tabs on a phone */}
        <div ref={row} role="tablist" aria-orientation="vertical" aria-label="Mục cài đặt" className="relative flex shrink-0 gap-0.5 overflow-x-auto [scrollbar-width:none] max-lg:max-w-full lg:sticky lg:top-0 lg:w-[220px] lg:flex-col lg:gap-px lg:overflow-visible">
          {TABS.map((t) => {
            const on = t.id === tab
            return (
              <button key={t.id} role="tab" aria-selected={on} onClick={() => setQ({ tab: t.id }, { replace: true })}
                className={clsx('press flex h-8 shrink-0 items-center gap-2 rounded-field px-2 text-footnote whitespace-nowrap lg:text-left',
                on ? 'bg-ink/[0.07] font-semibold text-ink lg:bg-accent-soft' : 'text-ink-2 hover:bg-ink/[0.04] lg:text-ink')}>
                <t.icon className="size-4 shrink-0 max-lg:hidden" strokeWidth={1.75} aria-hidden />{t.label}
              </button>)
          })}
        </div>
        <div className="flex w-full max-w-[720px] min-w-0 flex-col gap-4">
          {tab === 'business' && <SettingsBusiness />}
          {tab === 'channels' && <SettingsChannels />}
          {tab === 'notify' && <SettingsNotify />}
          {tab === 'ai' && <SettingsAi />}
          {tab === 'google' && <GoogleSection />}
        </div>
      </div>
    </Page>
  )
}
