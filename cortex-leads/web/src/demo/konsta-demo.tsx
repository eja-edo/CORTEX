// A throwaway trial of Konsta UI (iOS theme) with Cortex content, to compare against our own components. Not part of the app build.
import '@fontsource-variable/inter/opsz.css'
import './konsta-demo.css'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  App, Block, BlockTitle, Button, Dialog, DialogButton, List, ListItem, Message, Messagebar, Messages, MessagesTitle, Navbar, NavbarBackLink,
  Page, Searchbar, Segmented, SegmentedButton, Sheet, Toggle, Toolbar,
} from 'konsta/react'
import { ArrowUp, Bot, Database, GraduationCap, Inbox, LayoutTemplate, Moon, Plus, ScrollText, Settings, Sparkles, UserCog, UserRound, Wrench } from 'lucide-react'

const CONVS = [
  { id: 'a', name: 'Đỗ Khánh Linh', at: '23:03', text: 'Khoá IELTS 3 tháng giá bao nhiêu ạ? Có lớp tối thứ 3-5 không?', badge: 'Khách đang chờ' },
  { id: 'b', name: 'Nguyễn Thu Hà', at: '22:55', text: 'Em muốn học buổi tối, có lớp nào không ạ?', badge: 'Khách im' },
  { id: 'c', name: 'Trần Minh Quân', at: 'Hôm qua', text: 'Thứ 7 tuần này được không bạn', badge: 'Hẹn 18/11' },
  { id: 'd', name: 'Lê Bảo Ngọc', at: 'Hôm qua', text: 'Mình muốn hoàn phí khoá đã đăng ký, gọi lại cho mình gấp', badge: 'Cần người' },
  { id: 'e', name: 'Phạm Gia Huy', at: 'Thứ Hai', text: 'Trung tâm có cơ sở ở Cầu Giấy không?', badge: 'Khách im' },
]
const MSGS = [
  { mine: false, text: 'Chào trung tâm, khoá IELTS giá bao nhiêu ạ?' },
  { mine: false, text: 'Em muốn học buổi tối, có lớp nào không ạ?' },
  { mine: true, text: 'Dạ khoá IELTS 3 tháng học phí 4.500.000 đ, có lớp tối thứ Ba, Năm 19:30–21:00 ạ.' },
  { mine: false, text: 'Thứ 7 tuần này học thử được không bạn?' },
]
const MENU = [
  { label: 'Hộp thư', icon: Inbox, badge: 3 }, { label: 'Lớp học', icon: GraduationCap }, { label: 'Bài tập mẫu', icon: LayoutTemplate },
  { label: 'Kỹ năng', icon: Sparkles }, { label: 'Công cụ & kết nối', icon: Wrench }, { label: 'AI tổng', icon: Bot }, { label: 'Dữ liệu', icon: Database },
  { label: 'Nhân viên & quyền', icon: UserCog }, { label: 'Nhật ký hoạt động', icon: ScrollText }, { label: 'Cài đặt', icon: Settings },
]
const initials = (n: string) => n.split(' ').slice(-2).map((w) => w[0]).join('')
const Avatar = ({ name, size = 44 }: { name: string; size?: number }) => (
  <span style={{ width: size, height: size, fontSize: size * 0.4 }} className="grid place-items-center rounded-full bg-gradient-to-b from-[#a8a8ae] to-[#8e8e93] font-semibold text-white">{initials(name)}</span>
)

function Sidebar({ page, setPage }: { page: string; setPage: (p: string) => void }) {
  return (
    <div className="relative h-full">
      <Page className="!bg-transparent">
        <Navbar title="Cortex" subtitle="Anh ngữ Thử Nghiệm" large transparent />
        <List menuList strong inset className="!my-2">
          {MENU.map((m) => (
            <ListItem key={m.label} menuListItem menuListItemActive={page === m.label} onClick={() => setPage(m.label)} title={m.label}
              media={<m.icon className="size-5" />} after={m.badge ? <span className="rounded-full bg-[#ff383c] px-1.5 text-xs font-semibold text-white">{m.badge}</span> : undefined} />
          ))}
        </List>
      </Page>
    </div>
  )
}

function ConversationList({ active, open, filter, setFilter }: { active: string; open: (id: string) => void; filter: string; setFilter: (f: string) => void }) {
  const [q, setQ] = useState('')
  return (
    <Page>
      <Navbar title="Hộp thư" large transparent right={<Button clear rounded inline className="!px-2"><Plus className="size-5" /></Button>} />
      <Searchbar value={q} onInput={(e: React.ChangeEvent<HTMLInputElement>) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Tìm khách" />
      <Block className="!my-3">
        <Segmented strong rounded>
          {['Cần người', 'Đang chờ', 'Khách im', 'Tất cả'].map((f) => <SegmentedButton key={f} active={filter === f} onClick={() => setFilter(f)} className="whitespace-nowrap">{f}</SegmentedButton>)}
        </Segmented>
      </Block>
      <List strong className="!my-0">
        {CONVS.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())).map((c) => (
          <ListItem key={c.id} link onClick={() => open(c.id)} title={c.name} after={c.at} text={c.text} footer={c.badge}
            media={<Avatar name={c.name} />} className={active === c.id ? 'bg-black/5' : ''} />
        ))}
      </List>
    </Page>
  )
}

function Chat({ name, onBack }: { name: string; onBack?: () => void }) {
  const [text, setText] = useState('')
  const [msgs, setMsgs] = useState(MSGS)
  const [sheet, setSheet] = useState(false)
  const send = () => { if (text.trim()) { setMsgs([...msgs, { mine: true, text: text.trim() }]); setText('') } }
  return (
    <Page className="flex flex-col">
      <Navbar title={name} subtitle="Messenger · chờ 35 giờ" left={onBack ? <NavbarBackLink onClick={onBack} text="Hộp thư" /> : undefined}
        right={<Button clear rounded inline onClick={() => setSheet(true)} className="!px-2"><UserRound className="size-5" /></Button>} />
      <Messages className="pb-24">
        <MessagesTitle><b>Thứ Bảy, 14/11</b> 22:55</MessagesTitle>
        {msgs.map((m, i) => (
          <Message key={i} type={m.mine ? 'sent' : 'received'} text={m.text} name={!m.mine && msgs[i - 1]?.mine !== false ? name : undefined}
            avatar={!m.mine ? <Avatar name={name} size={30} /> : undefined} />
        ))}
        <Block strong inset className="!mx-0 !bg-[#cb30e0]/10">
          <p className="text-sm font-semibold text-[#b02fc2]">✦ Nháp AI · chờ nhân viên duyệt</p>
          <p className="mt-2">Dạ em chào anh/chị ạ. Thứ Bảy 18/11 lúc 19:00 còn 6 chỗ học thử, em giữ chỗ cho mình nhé?</p>
          <div className="mt-3 flex gap-2"><Button rounded inline>Duyệt &amp; gửi</Button><Button rounded inline tonal>Sửa nháp</Button></div>
        </Block>
      </Messages>
      <Messagebar className="!absolute" placeholder="Nhập tin nhắn trả lời khách…" value={text} onInput={(e: React.ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)}
        right={<Button rounded inline disabled={!text.trim()} onClick={send} className="!size-8 !p-0"><ArrowUp className="size-4" /></Button>} />
      <Sheet opened={sheet} onBackdropClick={() => setSheet(false)} className="pb-safe w-full max-w-lg">
        <Toolbar top className="justify-end"><Button clear inline onClick={() => setSheet(false)}>Xong</Button></Toolbar>
        <div className="flex flex-col items-center gap-2 py-3"><Avatar name={name} size={72} /><b className="text-xl">{name}</b></div>
        <BlockTitle>Khách</BlockTitle>
        <List strong inset><ListItem title="Ý định" after="Hỏi giá" /><ListItem title="Phụ trách" after="Chưa gán" /></List>
        <BlockTitle>Lịch học thử</BlockTitle>
        <List strong inset>
          {['18/11 19:00 · còn 6 chỗ', '20/11 19:00 · còn 6 chỗ', '21/11 09:00 · còn 4 chỗ'].map((s) => <ListItem key={s} title={s} after={<Button small rounded inline tonal>Đặt</Button>} />)}
        </List>
      </Sheet>
    </Page>
  )
}

function SettingsPage() {
  const [auto, setAuto] = useState(false)
  const [notify, setNotify] = useState(true)
  const [mode, setMode] = useState('manual')
  const [confirm, setConfirm] = useState(false)
  return (
    <Page>
      <Navbar title="Cài đặt" large transparent />
      <BlockTitle>Doanh nghiệp</BlockTitle>
      <List strong inset>
        <ListItem title="Tên doanh nghiệp" after="Anh ngữ Thử Nghiệm" link />
        <ListItem title="Múi giờ" after="Asia/Ho_Chi_Minh" link />
        <ListItem title="Giờ làm việc" after="08:00 – 21:00" link />
      </List>
      <BlockTitle>Chăm sóc khách</BlockTitle>
      <Block strong inset>
        <Segmented strong rounded>
          <SegmentedButton active={mode === 'manual'} onClick={() => setMode('manual')}>Duyệt tay</SegmentedButton>
          <SegmentedButton active={mode === 'auto'} onClick={() => setMode('auto')}>Tự gửi</SegmentedButton>
        </Segmented>
      </Block>
      <List strong inset>
        <ListItem title="Tự động gửi khi đã duyệt" after={<Toggle checked={auto} onChange={() => setAuto(!auto)} />} />
        <ListItem title="Báo khi có khách mới" after={<Toggle checked={notify} onChange={() => setNotify(!notify)} />} />
      </List>
      <List strong inset><ListItem title={<span className="text-[#ff383c]">Dừng AI khẩn cấp</span>} onClick={() => setConfirm(true)} link chevron={false} /></List>
      <Dialog opened={confirm} onBackdropClick={() => setConfirm(false)} title="Dừng AI?" content="Mọi việc của AI dừng ngay; tin đang chờ gửi bị huỷ."
        buttons={<><DialogButton onClick={() => setConfirm(false)}>Huỷ</DialogButton><DialogButton strong onClick={() => setConfirm(false)} className="!text-[#ff383c]">Dừng AI</DialogButton></>} />
    </Page>
  )
}

function Demo() {
  const [dark, setDark] = useState(false)
  const [page, setPage] = useState('Hộp thư')
  const [active, setActive] = useState('a')
  const [filter, setFilter] = useState('Tất cả')
  const [phoneChat, setPhoneChat] = useState(false)
  const conv = CONVS.find((c) => c.id === active)!
  return (
    <App theme="ios" dark={dark} safeAreas className={dark ? 'dark' : ''}>
      <div className={`flex h-full ${dark ? 'dark bg-black' : 'bg-white'}`}>
        <aside className="relative hidden w-64 shrink-0 m-2 overflow-hidden rounded-[26px] bg-white/70 shadow-[0_8px_32px_rgb(0_0_0/0.12)] backdrop-blur-2xl lg:block dark:bg-[#1c1c1e]/80">
          <Sidebar page={page} setPage={setPage} />
        </aside>
        {page === 'Cài đặt' ? (
          <section className="relative min-w-0 flex-1"><SettingsPage /></section>
        ) : (<>
          <section className={`relative w-full shrink-0 md:w-96 md:border-r md:border-black/10 ${phoneChat ? 'max-md:hidden' : ''}`}>
            <ConversationList active={active} open={(id) => { setActive(id); setPhoneChat(true) }} filter={filter} setFilter={setFilter} />
          </section>
          <section className={`relative min-w-0 flex-1 ${phoneChat ? '' : 'max-md:hidden'}`}><Chat key={active} name={conv.name} onBack={() => setPhoneChat(false)} /></section>
        </>)}
        <button type="button" onClick={() => setDark(!dark)} aria-label="Sáng / tối" className="fixed right-3 bottom-24 z-50 grid size-11 place-items-center rounded-full bg-white/70 shadow-lg backdrop-blur-xl dark:bg-black/60 dark:text-white"><Moon className="size-5" /></button>
      </div>
    </App>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>)
