import { ArrowLeft, ChevronLeft } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { explain } from '../api/client'
import { useAskGrading, useClassAssignments, useGrading } from '../api/hooks'
import type { GradeItem } from '../api/types'
import { Time } from '../components/Time'
import { POSTING } from './PostingFields'
import { Badge, Button, Card, Empty, ErrorBox, Loading, Notice, Page, SearchField, SidePanel, Tabs, backCls, buttonCls } from '../components/ui'
import { AssignmentBody } from './Assignments'
import { EditWork, WorkActions } from './ManageWork'
import { num, SubmissionDetail, TONE } from './Grading'

type Part = 'brief' | 'students'
type Tab = 'proposed' | 'pending' | 'approved' | 'other' | 'all'
const OTHER = ['skipped', 'failed', 'rejected', 'queued', 'working']

/** One piece of work of a class: the students' submissions on the left, the one picked on the right, where a teacher checks it and decides.
 * What happens to a grade after that is the class's policy (Sửa lớp), not a choice made here. */
export function AssignmentPage() {
  const { classId = '', assignmentId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const picked = params.get('item')
  const works = useClassAssignments(classId)
  const work = works.data?.items.find((a) => a.id === assignmentId)
  const [part, setPart] = useState<Part>(picked ? 'students' : 'brief')
  const [tab, setTab] = useState<Tab>(picked ? 'all' : 'proposed')
  const [term, setTerm] = useState('')
  const [editing, setEditing] = useState(false)
  const q = useGrading(tab === 'other' ? 'all' : tab, { assignmentId })
  const ask = useAskGrading()
  const pick = (id: string | null) => setParams(id ? { item: id } : {}, { replace: true })
  if (works.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (works.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => works.refetch()} /></div>
  if (!work) return <div className="flex flex-col gap-4 p-4 sm:p-8"><Link to={`/classes/${classId}`} className={buttonCls('ghost', 'md', 'self-start')}><ArrowLeft className="size-4" aria-hidden />Về lớp</Link><Notice tone="warn">Không có bài tập này.</Notice></div>
  const counts = q.data?.counts ?? work.counts
  const needle = term.trim().toLowerCase()
  const items = (q.data?.items ?? []).filter((i) => (tab !== 'other' || OTHER.includes(i.status)) && (!needle || i.student.toLowerCase().includes(needle)))
  const mode = works.data.class.grading_mode
  return (
    <Page grouped className="animate-page-in"
      back={<Link to={work.session_id ? `/classes/${classId}/sessions/${work.session_id}?tab=assignments` : `/classes/${classId}`} aria-label={work.session_id ? 'Về buổi học' : `Về lớp ${works.data.class.name}`} className={backCls}><ChevronLeft aria-hidden /></Link>}
      title={work.title}
      subtitle={<span className="flex flex-wrap items-center gap-1.5">
        <Badge tone={work.ours ? 'ok' : 'neutral'}>{work.ours ? 'Cortex ghi điểm' : 'Chỉ gợi ý điểm'}</Badge>
        {work.ours && <Badge tone={(POSTING[work.posting] ?? POSTING.classroom)[1]}>{(POSTING[work.posting] ?? POSTING.classroom)[0]}</Badge>}
        {!work.gradable && <Badge tone="warn">Chưa có thang điểm</Badge>}
      </span>}
      actions={<>
        {work.counts.pending > 0 && <Button busy={ask.all.isPending} onClick={() => ask.all.mutate(work.id)}>Chấm bằng AI cả {work.counts.pending} bài</Button>}
      </>}>
      {work.ours && editing && <Card className="max-w-3xl p-4 sm:p-6"><EditWork key={`${work.posting}-${work.scheduled}-${work.title}`} a={work} classId={classId} onDone={() => setEditing(false)} /></Card>}
      {ask.all.isError && <Notice tone="bad">{explain(ask.all.error)}</Notice>}
      {ask.all.isSuccess && <Notice tone="ok">Đã gửi {ask.all.data.queued} bài cho AI.</Notice>}
      {mode === 'manual' && work.counts.pending === 0 && <Notice tone="ai">Lớp này để chế độ thủ công: bài nộp mới sẽ chờ bạn bấm Chấm bằng AI.</Notice>}
      {!work.gradable && <Notice tone="warn">Bài tập này chưa có thang điểm nên AI không chấm. Nhờ chủ nhập thang điểm.</Notice>}
      {!editing && <>
      <div className="w-full sm:max-w-xs"><Tabs full value={part} onChange={setPart} tabs={[{ id: 'brief', label: 'Đề bài' }, { id: 'students', label: 'Học sinh', count: work.submissions }]} /></div>
      {part === 'brief' ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="p-5 sm:p-6"><AssignmentBody a={work} /></Card>
          <div className="flex flex-col gap-4 lg:sticky lg:top-4">
            <Card className="p-5"><h3 className="mb-3 text-subhead font-semibold">Thông tin</h3>
              <dl className="flex flex-col gap-3 text-subhead">
                {[['Điểm tối đa', work.max_points !== null ? `${num(work.max_points)} điểm` : '–'],
                  ['Hạn nộp', work.due ? <Time key="d" iso={work.due} as="when" /> : 'Không có hạn'],
                  ...(work.ours ? [['Giao cho', work.assignees ? `${work.assignees.length} học sinh` : 'Cả lớp'], ['Chủ đề', work.topic?.name ?? 'Không có']] : []),
                  ...(work.posting === 'scheduled' && work.scheduled ? [['Đăng lúc', <Time key="s" iso={work.scheduled} as="when" />]] : []),
                  ['Bài nộp', String(work.submissions)]].map(([k, v]) => (
                  <div key={String(k)} className="flex items-baseline justify-between gap-3"><dt className="text-ink-2">{k}</dt><dd className="min-w-0 text-right font-medium">{v}</dd></div>))}
              </dl></Card>
            {work.ours && <WorkActions stack key={`${work.posting}-${work.scheduled}-${work.title}`} a={work} onEdit={() => setEditing(true)} />}
          </div>
        </div>) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <SearchField label="Tìm học sinh" value={term} onChange={setTerm} />
            <Tabs full value={tab} onChange={(t) => { setTab(t); pick(null) }} tabs={[
              { id: 'proposed', label: 'Chờ duyệt', count: counts.proposed }, { id: 'pending', label: 'Chờ bấm chấm', count: counts.pending },
              { id: 'approved', label: 'Đã duyệt', count: counts.approved }, { id: 'other', label: 'Bỏ qua và lỗi', count: counts.skipped + counts.failed + counts.waiting + counts.rejected },
              { id: 'all', label: 'Tất cả' }]} />
          </div>
          {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : (
        <div className="grid min-h-0 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            {items.length === 0 && <Card><Empty>{needle ? `Không có học sinh nào khớp ${term.trim()}.` : tab === 'proposed' ? 'Không có bài nào chờ duyệt. Bài nộp mới sẽ hiện ở đây khi AI đã đề xuất điểm.' : 'Không có mục nào.'}</Empty></Card>}
            {items.map((i: GradeItem) => (
              <button key={i.id} onClick={() => pick(i.id)} aria-pressed={picked === i.id} className={`card press-soft flex flex-col gap-1.5 p-4 text-left transition-shadow ${picked === i.id ? 'shadow-[inset_0_0_0_2px_var(--color-accent)]' : ''}`}>
                <div className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate text-body font-semibold">{i.student}</b>{i.total !== null && i.max_points !== null && <span className="text-body font-semibold">{num(i.total)}/{num(i.max_points)}</span>}<Badge tone={TONE[i.status]}>{i.status_label}</Badge></div>
                <p className="flex flex-wrap items-center gap-1.5 text-footnote text-ink-2"><Time iso={i.created_at} as="when" />
                  {i.flags.length > 0 && <Badge tone="bad">Bài có câu xin điểm</Badge>}{i.problems > 0 && <Badge tone="warn">{i.problems} lưu ý</Badge>}{i.reason && <span className="text-bad">{i.reason}</span>}</p>
              </button>))}
          </div>
          <SidePanel at="lg" label="Bài nộp" open={!!picked} onClose={() => pick(null)} className="lg:self-start"><div className="p-5 max-lg:pt-0">{picked ? <SubmissionDetail key={picked} id={picked} /> : <Empty>Chọn một bài nộp để xem và duyệt điểm.</Empty>}</div></SidePanel>
        </div>)}
        </div>)}
      </>}
    </Page>
  )
}
