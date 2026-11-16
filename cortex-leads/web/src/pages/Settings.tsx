import { Bell, Building2, MessageCircle, Plug, Sparkles, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { useSearchParams } from 'react-router-dom'
import { PageHeader, useChosenTabInView } from '../components/ui'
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
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-4 sm:p-6 lg:p-8 [&>*]:shrink-0">
      <PageHeader title="Cài đặt" subtitle="Hồ sơ doanh nghiệp, kênh nhắn tin, nơi nhận thông báo và giới hạn của AI." />
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
        {/* iPadOS sidebar on a desktop (rows 36, Subhead 15, accent icons, the chosen row a soft fill); a segmented control (track 36, pill 32) on a phone */}
        <div ref={row} role="tablist" aria-orientation="vertical" aria-label="Mục cài đặt" className="relative flex shrink-0 gap-0.5 overflow-x-auto rounded-full bg-fill p-1 [scrollbar-width:none] max-lg:max-w-full lg:sticky lg:top-0 lg:w-56 lg:flex-col lg:overflow-visible lg:rounded-none lg:bg-transparent lg:p-0">
          {TABS.map((t) => {
            const on = t.id === tab
            return (
              <button key={t.id} role="tab" aria-selected={on} onClick={() => setQ({ tab: t.id }, { replace: true })}
                className={clsx('press flex shrink-0 items-center gap-3 rounded-full whitespace-nowrap max-lg:h-8 max-lg:justify-center max-lg:px-3.5 max-lg:text-footnote max-lg:font-semibold lg:h-9 lg:px-3 lg:text-left lg:text-subhead',
                on ? 'text-ink max-lg:bg-surface max-lg:shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] lg:bg-fill-2 lg:font-semibold' : 'text-ink-2 lg:text-ink lg:hover:bg-fill')}>
                <t.icon className="size-5 shrink-0 text-accent max-lg:hidden" aria-hidden />{t.label}
              </button>)
          })}
        </div>
        <div className="flex w-full max-w-[760px] min-w-0 flex-col gap-4">
          {tab === 'business' && <SettingsBusiness />}
          {tab === 'channels' && <SettingsChannels />}
          {tab === 'notify' && <SettingsNotify />}
          {tab === 'ai' && <SettingsAi />}
          {tab === 'google' && <GoogleSection />}
        </div>
      </div>
    </div>
  )
}
