import clsx from 'clsx'
import { ExternalLink, Folder, GraduationCap, Plus, Webhook } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useClasses, useSession } from '../api/hooks'
import type { ClassItem } from '../api/types'
import { can } from '../components/can'
import { Badge, Button, Empty, ErrorBox, Loading, Page, SearchField, Tabs } from '../components/ui'
import { AddClassDialog, ClassActions, TeacherClassEdit } from './Classes'
import { Perm } from '../api/enums'

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
const FILTERS = [['all', 'Tất cả'], ['on', 'Đang chạy'], ['off', 'Đã tắt']] as const
type Filter = (typeof FILTERS)[number][0]
const COLS = 'xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_100px_88px]'

/** "12 xong" with what still needs a look beside it: waiting and failed are the two numbers a teacher acts on. */
function Counts({ c }: { c: ClassItem }) {
  const { done, waiting, failed, held } = c.lessons
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-footnote text-ink-2">
      <b className="text-subhead font-semibold text-ink">{done}</b> xong
      {held > 0 && <Badge tone="warn">{held} chờ duyệt</Badge>}
      {waiting > 0 && <Badge tone="accent">{waiting} đang chờ</Badge>}
      {failed > 0 && <Badge tone="bad">{failed} lỗi</Badge>}
      {c.can_grade && c.grading.to_review > 0 && <Badge tone="warn">{c.grading.to_review} bài chờ chấm duyệt</Badge>}
    </span>
  )
}

function Row({ c, owner, teacher }: { c: ClassItem; owner: boolean; teacher: boolean }) {
  const hook = c.has_webhook ? c.webhook : null
  return (
    <li className={clsx('row-sep grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-4 py-3 transition-colors [--inset:68px] sm:gap-4 sm:px-6 lg:px-8 hover:bg-fill/60 max-lg:min-h-13', COLS)}>
      <div className="flex min-w-0 items-center gap-3">
        <span className={clsx('grid size-10 shrink-0 place-items-center rounded-full', c.active ? 'bg-accent-soft text-accent' : 'bg-fill text-ink-3')}><Folder className="size-[18px]" aria-hidden /></span>
        <div className="min-w-0">
          <b className={clsx('block truncate text-body font-semibold lg:text-subhead', !c.active && 'text-ink-2')}><Link to={`/classes/${c.id}`} className="after:absolute after:inset-0 after:content-['']">{c.name}</Link></b>
          <span className="block truncate text-footnote text-ink-2">{c.linked ? c.account : <span className="font-semibold text-bad">Mất kết nối Google</span>}<span className="xl:hidden"> · {c.lessons.done} xong{hook ? ` · ${hook}` : ''}</span></span>
        </div>
      </div>
      <div className="hidden min-w-0 flex-col gap-0.5 text-footnote xl:flex">
        <span className="truncate">{c.owned ? 'Cortex tạo · tải lên được' : 'Thư mục có sẵn · chỉ đọc'}</span>
        {c.folder_url && <a href={c.folder_url} target="_blank" rel="noreferrer" aria-label={`Mở thư mục Drive của ${c.name}`} className="relative z-10 inline-flex items-center gap-1 self-start text-caption font-semibold text-accent hover:underline">Mở trong Drive<ExternalLink className="size-3" aria-hidden /></a>}
      </div>
      <div className="hidden min-w-0 flex-col gap-1 text-footnote xl:flex">
        <span className={clsx('flex items-center gap-1.5', c.classroom ? 'text-ink' : 'text-ink-2')}><GraduationCap className={clsx('size-[15px] shrink-0', c.classroom && 'text-accent')} aria-hidden /><span className="truncate">{c.classroom ? `Classroom: ${c.classroom.course ?? 'đã nối'}` : 'Chưa nối Classroom'}</span></span>
        <span className={clsx('flex items-center gap-1.5', hook ? 'text-ink' : 'text-ink-2')}><Webhook className={clsx('size-[15px] shrink-0', hook ? 'text-accent' : 'text-ink-3')} aria-hidden /><span className="truncate">{hook ? `Webhook: ${hook}` : 'Dùng kênh chung'}</span></span>
      </div>
      <div className="hidden xl:block"><Counts c={c} /></div>
      <div><Badge tone={c.active ? 'ok' : 'neutral'}>{c.active ? 'Đang chạy' : 'Đã tắt'}</Badge></div>
      <div className="relative z-10 flex justify-end">{owner ? <ClassActions c={c} /> : teacher && <TeacherClassEdit c={c} />}</div>
    </li>
  )
}

/** The classes: one Drive folder and one Mezon channel each. Open a class to see its files and what the AI wrote from them. */
export function Lessons() {
  const q = useClasses()
  const me = useSession().data
  const [term, setTerm] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [adding, setAdding] = useState(false)
  const owner = can(me, Perm.SOURCES_MANAGE)
  const teacher = !can(me, Perm.CLASSES_ALL)
  const items = q.data?.items ?? []
  const count = (f: Filter) => items.filter((c) => f === 'all' || (f === 'on') === c.active).length
  const shown = items.filter((c) => (filter === 'all' || (filter === 'on') === c.active) && [c.name, c.account ?? '', c.webhook ?? ''].some((v) => plain(v).includes(plain(term.trim()))))
  return (
    <Page title="Lớp học" subtitle="Mỗi lớp có bài giảng (bản ghi và tổng kết AI) và bài tập (nộp bài và chấm điểm). Mở lớp để xem."
      actions={owner && <Button variant="glass" onClick={() => setAdding(true)}><Plus aria-hidden />Thêm lớp</Button>}>
      {adding && <AddClassDialog onClose={() => setAdding(false)} />}
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : items.length === 0 ? (
        <Empty icon={Folder}>{owner ? 'Chưa có lớp nào. Bấm «Thêm lớp» để tạo lớp đầu tiên.' : teacher ? 'Bạn chưa được giao lớp nào. Nhờ chủ trung tâm giao lớp cho bạn.' : 'Chưa có lớp nào. Nhờ chủ thêm lớp.'}</Empty>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,24rem)_minmax(0,24rem)]">
            <SearchField label="Tìm lớp" value={term} onChange={setTerm} placeholder="Tìm lớp theo tên, tài khoản hoặc webhook" />
            <Tabs full value={filter} onChange={setFilter} tabs={FILTERS.map(([id, label]) => ({ id, label, count: count(id) }))} />
          </div>
          <div className="-mx-4 sm:-mx-6 lg:-mx-8">
            <div aria-hidden className={clsx('hidden grid-cols-1 items-center gap-4 border-b-[0.5px] border-line px-8 py-2 text-footnote text-ink-2 xl:grid', COLS)}>
              <span>Lớp</span><span>Thư mục Drive</span><span>Nơi gửi tổng kết</span><span>Buổi học và bài tập</span><span>Trạng thái</span><span />
            </div>
            {shown.length === 0 ? <p className="p-8 text-center text-subhead text-ink-2">Không có lớp nào khớp.</p>
              : <ul>{shown.map((c) => <Row key={c.id} c={c} owner={owner} teacher={teacher} />)}</ul>}
            <p className="px-4 py-3 text-caption text-ink-2 sm:px-6 lg:px-8">{shown.length === items.length ? `${items.length} lớp` : `${shown.length} / ${items.length} lớp`} · danh sách tự cập nhật khi có buổi mới</p>
          </div>
        </>)}
    </Page>
  )
}
