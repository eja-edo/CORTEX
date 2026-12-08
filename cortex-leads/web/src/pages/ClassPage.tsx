import clsx from 'clsx'
import { ArrowRight, AudioLines, Check, ChevronDown, ChevronLeft, ExternalLink, FileText, Film, Folder, FolderOpen, GraduationCap, Languages, Loader2, Mic, Plus, Sparkles, Trash2, Upload, UserRound, Webhook, X } from 'lucide-react'
import { type CSSProperties, type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { explain } from '../api/client'
import { useAssignments, useClasses, useClassAssignments, useLesson, useLessons, useReleaseLesson, useSession, useUploadLesson } from '../api/hooks'
import type { ClassItem, LessonItem } from '../api/types'
import { sizeOf } from '../components/Materials'
import { can } from '../components/can'
import { Time } from '../components/Time'
import { Badge, Button, Card, Empty, ErrorBox, Label, Loading, Notice, Page, SearchField, SidePanel, Tabs, type Tone, backCls, buttonCls } from '../components/ui'
import { AssignmentBody, Compose, Draft } from './Assignments'
import { ManageWork } from './ManageWork'
import { POSTING, POSTING_SHORT } from './PostingFields'
import { ClassroomCourses } from './ClassroomCourses'
import { LessonStudentNotes } from './LessonNotes'
import { LessonQuizPanel } from './LessonQuiz'
import { SessionsTab } from './Sessions'
import { ClassActions, DeleteLessonDialog, RelinkDialog, TeacherClassEdit } from './Classes'
import { Perm } from '../api/enums'
import { QuickHomework } from './QuickHomework'

const TONE: Record<LessonItem['status'], Tone> = { queued: 'neutral', working: 'accent', done: 'ok', failed: 'bad' }
const ACCEPT = 'video/*,audio/*,.mp4,.mov,.webm,.mkv,.mp3,.m4a,.wav,.ogg'
const LANG: Record<string, string> = { vi: 'Tiếng Việt', en: 'Tiếng Anh', auto: 'Tự nhận ra' }
const SUFFIXES = ['.mp4', '.mov', '.webm', '.mkv', '.mp3', '.m4a', '.wav', '.ogg']
const isVideo = (name: string) => /\.(mp4|mov|webm|mkv)$/i.test(name)
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
/* A link or label that must stay one (for the href / the file input) but wears a button: same numbers as <Button size="md">. */
const LINK_PRIMARY = buttonCls('primary')   // a <Link>/<a>/<label> that must look like a button
const LINK_GRAY = buttonCls('secondary')
const limitOf = (mb: number) => (mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`)

/**
 * Sends a recording into Cortex's store (WP64); once it is all there it joins the queue: the version for the player, the words, the recap.
 * `hero` is the whole page's job while the class has no file yet; `compact` is a strip over the file list afterwards.
 */
export function UploadBox({ maxMb, classId, hero, sessionId }: { maxMb: number; classId: string; hero?: boolean; sessionId?: string }) {
  const up = useUploadLesson()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [language, setLanguage] = useState('vi')
  const [sent, setSent] = useState<string | null>(null)
  const [percent, setPercent] = useState(0)
  const [over, setOver] = useState(false)
  const tooBig = !!file && file.size > maxMb * 1024 * 1024
  const clear = () => { setFile(null); if (input.current) input.current.value = '' }
  const choose = (f: File | null) => { setFile(f); setSent(null); up.reset() }
  const send = () => file && up.mutate({ file, language, classId, sessionId, onProgress: setPercent }, { onSuccess: (r) => { clear(); setPercent(0); setSent(r.name) } })
  const drop = (e: DragEvent) => {
    e.preventDefault(); setOver(false)
    const f = e.dataTransfer.files[0]
    if (f && !up.isPending && SUFFIXES.some((x) => f.name.toLowerCase().endsWith(x))) choose(f)
  }
  const limit = `mp4, mov, webm, mkv, mp3, m4a, wav, ogg · tối đa ${limitOf(maxMb)}`
  const language_ = (
    <label className="flex h-btn items-center gap-2 rounded-field bg-fill px-3.5 text-subhead text-ink-2"><Languages className="size-4 shrink-0" aria-hidden />
      <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={up.isPending} aria-label="Ngôn ngữ bản ghi" className="bg-transparent text-subhead text-ink disabled:opacity-50">
        {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>)
  const chosen = file && (
    <div className="flex w-full items-center gap-3 text-left">
      <span className="grid size-8 shrink-0 place-items-center rounded-field bg-accent-soft text-accent">{isVideo(file.name) ? <Film className="size-5" aria-hidden /> : <Mic className="size-5" aria-hidden />}</span>
      <span className="min-w-0 flex-1"><b className="block truncate text-subhead font-semibold">{file.name}</b><span className="text-caption text-ink-2">{sizeOf(file.size)}</span></span>
      {!up.isPending && <Button type="button" size="icon" variant="ghost" onClick={clear} aria-label="Bỏ tệp đã chọn" className="text-ink-2"><X aria-hidden /></Button>}
    </div>)
  const sendRow = (
    <div className="grid grid-cols-2 gap-2 [&>*]:w-full [&>*]:min-w-0 [&>label]:justify-center">
      {language_}
      <Button variant="primary" busy={up.isPending} disabled={!file || tooBig} onClick={send}>{up.isPending ? `Đang tải lên ${percent}%` : 'Tải lên'}</Button>
    </div>)
  const dropProps = { onDragOver: (e: DragEvent) => { e.preventDefault(); if (!up.isPending) setOver(true) }, onDragLeave: () => setOver(false), onDrop: drop }
  return (
    <div className={clsx('flex flex-col gap-3', hero && 'items-center gap-8')}>
      <input ref={input} id="lesson-file" type="file" accept={ACCEPT} aria-label="Chọn bản ghi" disabled={up.isPending} onChange={(e) => choose(e.target.files?.[0] ?? null)} className="sr-only" />
      {hero ? (
        <div {...dropProps} className={clsx('flex w-full max-w-xl flex-col items-center gap-3.5 rounded-card border-2 border-dashed p-9 text-center transition-colors max-sm:p-6', over ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2')}>
          {file ? <>{chosen}{sendRow}</> : <>
            <span className="grid size-8 place-items-center rounded-field bg-accent-soft text-accent"><Upload className="size-6" aria-hidden /></span>
            <h2 className="text-headline">Thả bản ghi buổi học vào đây</h2>
            <p className="max-w-md text-subhead text-ink-2">Video hoặc âm thanh: {limit}. Học sinh của lớp xem lại được ngay trong Cortex.</p>
            <div className="grid w-full max-w-sm gap-2.5 sm:grid-cols-2 [&>*]:min-w-0 [&>label]:justify-center">
              <label htmlFor="lesson-file" className={`${LINK_PRIMARY} cursor-pointer`}><FolderOpen aria-hidden />Chọn tệp từ máy</label>
              {language_}
            </div></>}
        </div>
      ) : (
        <div {...dropProps} className={clsx('flex flex-col gap-3 rounded-menu border border-dashed p-3 transition-colors', over ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-2')}>
          {file ? <>{chosen}{sendRow}</> : (
            <label htmlFor="lesson-file" className="flex cursor-pointer items-center gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-field bg-accent-soft text-accent"><Upload className="size-4" aria-hidden /></span>
              <span className="min-w-0"><b className="block text-subhead font-semibold">Kéo thả bản ghi vào đây hoặc <span className="text-accent underline">chọn tệp</span></b><span className="block text-caption text-ink-2">{limit}</span></span>
            </label>)}
        </div>)}
      {up.isPending && (
        <div className="flex w-full flex-col gap-1.5">
          <div role="progressbar" aria-label="Tiến độ tải lên" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-fill"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} /></div>
          <p className="text-caption text-ink-2">Đừng đóng trang cho tới khi tải xong. Tệp lớn có thể mất vài phút.</p>
        </div>)}
      {tooBig && <Notice tone="bad">Tệp {Math.round(file!.size / 1048576)} MB vượt giới hạn {maxMb} MB.</Notice>}
      {sent && <Notice tone="ok">Đã lưu {sent}. Bản ghi đã có trong danh sách bên dưới và đang được xử lý.</Notice>}
      {up.isError && <Notice tone="bad">{explain(up.error)}</Notice>}
      {hero && (
        <ol className="grid w-full max-w-xl grid-cols-3 gap-2 text-center">
          {[[Upload, 'Tải lên', 'Bản ghi được lưu trong Cortex, cả lớp xem lại được'], [AudioLines, 'Chuyển thành chữ', 'Hệ thống tự phiên âm sau vài chục giây'], [Sparkles, 'AI viết tổng kết', 'Tổng kết và bài tập gửi vào webhook của lớp']].map(([Icon, title, hint], i) => {
            const I = Icon as typeof Upload
            return <li key={i} className="flex flex-col items-center gap-1.5 px-2"><span className="grid size-8 place-items-center rounded-field bg-fill text-ink-2"><I className="size-4" aria-hidden /></span><b className="text-footnote font-semibold">{i + 1}. {title as string}</b><span className="text-caption text-ink-2">{hint as string}</span></li>
          })}
        </ol>)}
    </div>
  )
}

/** The state of a recording, with a spinner while it is still being worked on (waiting, transcribing, summarising). */
export function LessonStatus({ status, label }: { status: LessonItem['status']; label: string }) {
  const busy = status === 'queued' || status === 'working'
  return <Badge tone={TONE[status]}>{busy && <Loader2 aria-hidden className="size-3 animate-spin" />}{label}</Badge>
}

const STEPS: { key: 'queued' | 'preparing' | 'transcribing' | 'summarizing'; label: string }[] = [
  { key: 'queued', label: 'Chờ tới lượt' }, { key: 'preparing', label: 'Chuẩn bị video để xem lại' }, { key: 'transcribing', label: 'Chép lời từ bản ghi' }, { key: 'summarizing', label: 'Viết tổng kết' }]

/** Where a recording is on its way to a recap, step by step, the current step spinning (WP59). */
function Progress({ d }: { d: LessonItem }) {
  const at = d.status === 'queued' ? 0 : d.stage === 'summarizing' ? 3 : d.stage === 'preparing' ? 1 : 2
  return (
    <div role="status" aria-label="Tiến trình xử lý" className="flex flex-col gap-3 rounded-menu bg-surface-2 p-5">
      <p className="text-subhead font-semibold">Đang xử lý bản ghi, tổng kết sẽ tự hiện ở đây khi xong.</p>
      <ol className="flex flex-col gap-2">{STEPS.map((st, i) => (
        <li key={st.key} className={clsx('flex items-center gap-2.5 text-subhead', i > at && 'text-ink-3')}>
          {i < at ? <Check aria-hidden className="size-4 text-ok" /> : i === at ? <Loader2 aria-hidden className="size-4 animate-spin text-accent" /> : <span aria-hidden className="size-4 rounded-full border-2 border-line-strong" />}
          <span className={clsx(i === at && 'font-semibold text-ink')}>{st.label}</span></li>))}</ol>
      <p className="text-caption text-ink-2">Bản ghi dài có thể mất vài phút. Có thể rời trang, việc xử lý vẫn tiếp tục.</p>
    </div>)
}

const MediaIcon = ({ item, className }: { item: Pick<LessonItem, 'has_media' | 'media_type'>; className?: string }) =>
  item.has_media ? (item.media_type === 'video' ? <Film className={className} aria-hidden /> : <Mic className={className} aria-hidden />) : <FileText className={className} aria-hidden />

/** What came of one recording: the player, the AI's recap, the homework, and the words of the class. */
export function Content({ id, canDelete, onDeleted }: { id: string; canDelete: boolean; onDeleted: () => void }) {
  const q = useLesson(id)
  const [showText, setShowText] = useState(false)
  const [asking, setAsking] = useState(false)
  const [tab, setTab] = useState<'content' | 'quiz'>('content')  // what the AI wrote from the lesson, or the questions the students answer in it
  const media = useRef<HTMLMediaElement | null>(null)
  const release = useReleaseLesson()
  const me = useSession().data
  const canRelease = can(me, Perm.LESSONS_RELEASE)
  const canAssign = can(me, Perm.GRADING_USE)  // making a piece of work is the assignments' own permission
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const d = q.data
  const src = `/api/v1/lessons/${d.id}/media`
  return (
    <>
      <header className="flex flex-wrap items-center gap-4 border-b-[0.5px] border-line px-5 py-4 sm:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="text-headline break-words">{d.name}</h2>
          <div className="flex flex-wrap gap-1.5"><LessonStatus status={d.status} label={d.status_label} />{d.language && <Badge>{LANG[d.language] ?? d.language}</Badge>}{d.origin && <Badge>{d.origin}</Badge>}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canDelete && <Button variant="danger" onClick={() => setAsking(true)}><Trash2 aria-hidden />Xóa tệp</Button>}
        </div>
      </header>
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        {d.has_media && (
          <section aria-label="Xem lại bản ghi" className="overflow-hidden rounded-menu bg-surface-2">
            {d.media_type === 'video'
              ? <video key={d.id} ref={(el) => { media.current = el }} controls preload="metadata" src={src} className="aspect-video max-h-72 w-full bg-ink" />
              : <audio key={d.id} ref={(el) => { media.current = el }} controls preload="metadata" src={src} className="w-full p-2" />}
          </section>)}
        {d.has_media && <Tabs value={tab} onChange={setTab} tabs={[{ id: 'content', label: 'Nội dung' }, { id: 'quiz', label: 'Câu hỏi của học sinh' }]} />}
        {d.has_media && tab === 'quiz' ? <LessonQuizPanel lessonId={d.id} canEdit={canRelease} media={media} /> : <>
        {d.problem && <Notice tone={d.status === 'failed' ? 'bad' : 'warn'}>{d.problem}{d.status !== 'failed' && ` · đã thử ${d.attempts} lần`}</Notice>}
        {d.awaiting_release && <Notice tone="warn" action={canRelease && <Button variant="primary" busy={release.isPending} onClick={() => release.mutate(d.id)}>Duyệt và gửi</Button>}>
          Tổng kết này đang chờ giáo viên duyệt. Chưa gửi vào kênh Mezon{d.classroom ? ' và chưa đăng lên Google Classroom' : ''}, học sinh xem được bản ghi nhưng chưa thấy tổng kết; đọc kỹ rồi bấm Duyệt và gửi.</Notice>}
        {release.isError && <Notice tone="bad">{explain(release.error)}</Notice>}
        {d.released && d.released_by && d.released_by !== 'auto' && <p className="text-caption text-ink-2">Đã duyệt và gửi bởi {d.released_by}{d.released_at && <> · <Time iso={d.released_at} as="when" /></>}.</p>}
        {d.classroom && d.classroom.state !== 'held' && <Notice tone={d.classroom.state === 'failed' ? 'bad' : d.classroom.state === 'posted' ? 'ok' : 'warn'}>{
          d.classroom.state === 'posted' ? `Đã đăng lên Google Classroom${d.classroom.course ? ` (${d.classroom.course})` : ''}.`
            : d.classroom.state === 'failed' ? `Không đăng được lên Google Classroom: ${d.classroom.error}` : 'Đang chờ đăng lên Google Classroom.'}</Notice>}
        {d.recap ? (
          <>
            <Notice tone="ai">Bản nháp do AI viết từ bản ghi. Giáo viên xem lại trước khi gửi phụ huynh.</Notice>
            <section className="flex flex-col gap-1.5"><Label>Tổng kết</Label><p className="text-subhead">{d.recap.summary}</p></section>
            {(d.recap.sections ?? []).length > 0 ? (
              <section className="flex flex-col gap-3"><Label>Nội dung bài giảng</Label>
                <ol className="flex flex-col gap-4">{(d.recap.sections ?? []).map((sec, i) => (
                  <li key={i} className="flex flex-col gap-1.5 rounded-menu bg-surface-2 p-4">
                    <h3 className="text-headline"><span className="mr-1.5 text-accent">{i + 1}.</span>{sec.title}</h3>
                    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-subhead marker:text-ink-3">{sec.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
                  </li>))}</ol></section>
            ) : d.recap.topics.length > 0 && <section className="flex flex-col gap-1.5"><Label>Nội dung chính</Label><ul className="flex flex-wrap gap-1.5">{d.recap.topics.map((t, i) => <li key={i}><Badge tone="accent" className="!whitespace-normal text-left">{t}</Badge></li>)}</ul></section>}
            <section className="flex flex-col gap-1.5"><Label>Bài tập về nhà</Label>
              {d.recap.homework.length === 0 ? <p className="text-subhead text-ink-2">Không có bài tập nào được giao trong bản ghi.</p>
                : <ul className="flex flex-col gap-1.5">{d.recap.homework.map((h, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2.5 rounded-menu bg-surface-2 px-3.5 py-3 text-subhead"><span className="size-3.5 shrink-0 rounded-full border-2 border-ink-3" aria-hidden /><span className="min-w-0 flex-1">{h.task}</span>{h.due && <Badge tone="warn">hạn {h.due}</Badge>}
                    {canAssign && <QuickHomework classId={d.class_id} sessionId={d.session_id ?? null} lessonName={d.name} h={h} />}</li>))}</ul>}</section>
            {d.recap.class_notes && <section className="flex flex-col gap-1.5"><Label>Nhận xét chung</Label><p className="text-subhead">{d.recap.class_notes}</p></section>}
            <LessonStudentNotes lessonId={d.id} canDecide={canRelease} />
          </>
        ) : (d.status === 'queued' || d.status === 'working') ? <Progress d={d} /> : !d.problem && <Empty>Chưa có tổng kết.</Empty>}
        {d.transcript && (
          <section className="border-t border-line pt-3.5"><button className="press-soft inline-flex items-center gap-1.5 text-footnote font-semibold text-accent" onClick={() => setShowText(!showText)} aria-expanded={showText}>{showText ? 'Ẩn bản chữ' : `Xem bản chữ (${d.transcript.length.toLocaleString('vi-VN')} ký tự)`}<ChevronDown className={clsx('size-4 transition-transform', showText && 'rotate-180')} aria-hidden /></button>
            {showText && <p className="mt-2 max-h-96 overflow-y-auto rounded-menu bg-surface-2 p-3.5 text-footnote whitespace-pre-wrap text-ink-2">{d.transcript}</p>}</section>)}
        </>}
      </div>
      {asking && <DeleteLessonDialog id={d.id} name={d.name} onClose={() => setAsking(false)} onDeleted={onDeleted} />}
    </>
  )
}

function Fact({ label, icon, value, sub, last }: { label: string; icon: ReactNode; value: ReactNode; sub?: ReactNode; last?: boolean }) {
  return (
    <div className={clsx('flex min-w-0 flex-col gap-1 px-5', !last && 'xl:border-r-[0.5px] xl:border-line')}>
      <span className="text-caption2 font-semibold tracking-wider text-ink-2">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-subhead font-semibold"><span className="shrink-0 text-ink-2">{icon}</span><span className="truncate">{value}</span></span>
      {sub && <span className="truncate text-caption text-ink-2">{sub}</span>}
    </div>)
}

function Info({ c }: { c: ClassItem }) {
  const { waiting, failed, done } = c.lessons
  return (
    <Card className="grid grid-cols-1 gap-y-4 py-4 sm:grid-cols-2 xl:grid-cols-5">
      <Fact label="THƯ MỤC DRIVE" icon={<Folder className="size-[15px]" aria-hidden />} value={c.owned ? c.name : 'Thư mục có sẵn'}
        sub={c.folder_url ? <a href={c.folder_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">Mở trong Drive<ExternalLink className="size-3" aria-hidden /></a> : undefined} />
      <Fact label="GOOGLE CLASSROOM" icon={<GraduationCap className={clsx('size-[15px]', c.classroom && 'text-accent')} aria-hidden />} value={c.classroom ? (c.classroom.course ?? 'Lớp Classroom') : 'Chưa nối lớp'}
        sub={c.classroom ? (c.policy.recap_mode === 'auto' ? 'Tổng kết tự đăng khi xong' : 'Tổng kết đăng sau khi giáo viên duyệt') : 'Sửa lớp để chọn lớp Classroom'} />
      <Fact label="WEBHOOK MEZON (TÙY CHỌN)" icon={<Webhook className={clsx('size-[15px]', c.has_webhook && 'text-accent')} aria-hidden />} value={c.has_webhook ? c.webhook : 'Kênh chung'}
        sub={c.has_webhook ? 'Mezon · kênh riêng của lớp' : `Dùng kênh chung của ${c.sandbox}`} />
      <Fact label="TÀI KHOẢN GOOGLE" icon={<UserRound className="size-[15px]" aria-hidden />} value={c.account ?? 'Chưa nối tài khoản'} sub={!c.linked ? 'Mất kết nối Google' : c.owned ? 'Cortex tạo thư mục · tải lên được' : 'Thư mục có sẵn · chỉ đọc'} />
      <Fact last label="BUỔI HỌC" icon={<FileText className="size-[15px]" aria-hidden />} value={`${done} xong`} sub={done + waiting + failed === 0 ? 'Chưa có bản ghi nào' : `${waiting} đang chờ · ${failed} lỗi${c.lessons.held ? ` · ${c.lessons.held} chờ duyệt` : ''}`} />
    </Card>
  )
}

/** Where this class reads from and writes to, in one line: the full details (account, what each one does) open on request. */
function Connections({ c }: { c: ClassItem }) {
  const [open, setOpen] = useState(false)
  const hook = c.has_webhook ? c.webhook : null
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-footnote text-ink-2">
        <span className="flex items-center gap-1.5"><Folder className="size-[15px] shrink-0" aria-hidden />{c.folder_url
          ? <a href={c.folder_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">Mở trong Drive<ExternalLink className="size-3" aria-hidden /></a>
          : c.owned ? 'Thư mục Drive' : 'Thư mục có sẵn'}</span>
        <span className="flex min-w-0 items-center gap-1.5"><GraduationCap className={clsx('size-[15px] shrink-0', c.classroom && 'text-accent')} aria-hidden /><span className="truncate">{c.classroom ? (c.classroom.course ?? 'Lớp Classroom') : 'Chưa nối Classroom'}</span></span>
        <span className="flex min-w-0 items-center gap-1.5"><Webhook className={clsx('size-[15px] shrink-0', hook && 'text-accent')} aria-hidden /><span className="truncate">{hook ?? 'Kênh chung'}</span></span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press-soft inline-flex items-center gap-1 font-semibold text-accent hover:underline">
          {open ? 'Ẩn chi tiết kết nối' : 'Chi tiết kết nối'}<ChevronDown className={clsx('size-4 transition-transform', open && 'rotate-180')} aria-hidden /></button>
      </div>
      {open && <Info c={c} />}
    </div>)
}

function FileRow({ l, on, pick }: { l: LessonItem; on: boolean; pick: (id: string) => void }) {
  return (
    <li style={{ '--inset': '68px' } as CSSProperties} className="row-sep"><button onClick={() => pick(l.id)} aria-pressed={on}
      className={clsx('press-soft flex w-full items-start gap-3 px-4 py-3 text-left transition-colors', on ? 'bg-accent-soft' : 'hover:bg-fill/60')}>
      <span className={clsx('grid size-8 shrink-0 place-items-center rounded-field', l.status === 'failed' ? 'bg-bad-soft text-bad' : on ? 'bg-surface text-accent' : 'bg-fill text-ink-2')}><MediaIcon item={l} className="size-4" /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <b className="truncate text-subhead font-semibold">{l.name}</b>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-2"><LessonStatus status={l.status} label={l.status_label} /><span>nhận <Time iso={l.created_at} as="when" /></span></span>
        {l.problem && <span className="text-caption text-bad">{l.problem}</span>}
      </span>
    </button></li>)
}

/** The recordings of a class (or of one lesson day, `only`), with the upload box and the chosen file's recap beside them. */
export function LessonsPanel({ c, only, sessionId, picked, pick }: { c: ClassItem; only?: Set<string>; sessionId?: string; picked: string | null; pick: (id: string | null) => void }) {
  const me = useSession().data
  const lessons = useLessons(c.id)  // the files of the class, and the upload limit
  const [term, setTerm] = useState('')
  const ready = !!lessons.data && !lessons.isPlaceholderData  // another class's files must not show while this one loads
  if (!ready && !lessons.isError) return <Loading />
  if (lessons.isError) return <ErrorBox onRetry={() => lessons.refetch()} />
  const items = lessons.data!.items.filter((l) => !only || only.has(l.id))
  const shown = items.filter((l) => plain(l.name).includes(plain(term.trim())))
  const canUpload = c.can_upload && can(me, Perm.LESSONS_UPLOAD)
  const cannot = <Notice tone="warn">{c.active ? 'Chưa tải lên được: đơn vị vận hành chưa cấu hình nơi lưu tệp.' : 'Chưa tải lên được: lớp đang tắt.'}</Notice>
  if (items.length === 0) return (
    <Card className="flex min-h-96 items-center justify-center p-4 sm:p-8">
      {canUpload ? <UploadBox hero maxMb={lessons.data!.max_mb} classId={c.id} sessionId={sessionId} /> : cannot}
    </Card>)
  return (
    <Card className="grid overflow-hidden xl:min-h-[34rem] xl:grid-cols-[23.75rem_minmax(0,1fr)]">
      <section aria-label="Các tệp của lớp" className="flex min-w-0 flex-col border-line xl:border-r-[0.5px]">
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2"><h2 className="text-headline">{sessionId ? 'Video của buổi' : 'Tệp trong thư mục'}</h2><Badge>{items.length} tệp</Badge></div>
          <SearchField label="Tìm tệp" placeholder="Tìm tệp" value={term} onChange={setTerm} />
          {canUpload ? <UploadBox maxMb={lessons.data!.max_mb} classId={c.id} sessionId={sessionId} /> : cannot}
        </div>
        {shown.length === 0 && <p className="p-6 text-center text-subhead text-ink-2">Không có tệp nào khớp {term}.</p>}
        <ul className="border-t-[0.5px] border-line bg-surface">{shown.map((l) => <FileRow key={l.id} l={l} on={picked === l.id} pick={pick} />)}</ul>
      </section>
      <SidePanel label="Nội dung tệp" open={!!picked} onClose={() => pick(null)} className="min-w-0">
        {picked ? <Content key={picked} id={picked} canDelete={c.owned && can(me, Perm.LESSONS_UPLOAD)} onDeleted={() => pick(null)} /> : (
          <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2 p-8 text-center">
            <span className="grid size-8 place-items-center rounded-field bg-accent-soft text-accent"><Sparkles className="size-5" aria-hidden /></span>
            <p className="max-w-56 text-subhead text-ink-2">Chọn một tệp để xem lại bản ghi và đọc tổng kết.</p>
          </div>)}
      </SidePanel>
    </Card>)
}

/** The class's pieces of work: Cortex's drafts and the ones made in Classroom, with where their submissions stand. A made one opens its own page. */
export function AssignmentsTab({ c, only, day }: { c: ClassItem; only?: Set<string>; day?: { id: string; title: string } }) {
  const works = useClassAssignments(c.id)
  const drafts = useAssignments(c.id)
  const [composing, setComposing] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const owner = can(useSession().data, Perm.SOURCES_MANAGE)
  if (!c.can_grade) return owner ? <ClassroomCourses /> : <Notice tone="warn">Lớp này chưa nối khoá học Classroom để chấm bài. Nhờ chủ trung tâm nối ở trang này.</Notice>
  if (works.isPending || drafts.isPending) return <Loading />
  if (works.isError || drafts.isError) return <ErrorBox onRetry={() => { works.refetch(); drafts.refetch() }} />
  const mine = only ? works.data.items.filter((a) => only.has(a.id)) : works.data.items  // a lesson day shows only its own work
  const draft = drafts.data.items.find((d) => d.id === picked && d.status === 'draft' && (!only || only.has(d.id)))
  const made = mine.find((a) => a.id === picked && a.state === 'created')
  if (composing) return <Compose sources={[{ id: c.id, label: c.name }]} day={day} onDone={() => setComposing(false)} onCancel={() => setComposing(false)} />
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section aria-label="Bài tập của lớp" className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2"><h2 className="text-headline">Bài tập</h2>
          <Button onClick={() => { setComposing(true); setPicked(null) }}><Plus aria-hidden />Soạn bài tập</Button></div>
        {mine.length === 0 && <Card><Empty>{day ? 'Buổi này chưa có bài tập. Soạn bài mới cho buổi, hoặc thêm bài có sẵn.' : 'Chưa có bài tập nào. Soạn bài mới, hoặc bài giáo viên tạo trên Classroom sẽ hiện ở đây khi có thang điểm.'}</Empty></Card>}
        {mine.map((a) => {
          const body = (
            <>
              <div className="flex items-start justify-between gap-3"><b className="min-w-0 text-subhead font-semibold">{a.title}</b>
                {a.state === 'draft' ? <Badge tone="warn">Bản nháp</Badge> : a.ours ? <Badge tone={POSTING[a.posting]?.[1] ?? 'ok'}>{POSTING_SHORT[a.posting] ?? 'Cortex tạo'}</Badge> : <Badge tone="neutral">Tạo trên Classroom</Badge>}</div>
              <p className="flex flex-wrap items-center gap-1.5 text-caption text-ink-2">
                {a.max_points !== null && <span>{a.max_points} điểm</span>}
                {a.counts.proposed > 0 && <Badge tone="warn">{a.counts.proposed} chờ duyệt</Badge>}
                {a.counts.pending > 0 && <Badge tone="accent">{a.counts.pending} chờ bấm chấm</Badge>}
                {a.counts.approved > 0 && <Badge tone="ok">{a.counts.approved} đã duyệt</Badge>}
                {a.state === 'created' && !a.gradable && <Badge>Chưa có thang điểm</Badge>}
                {a.state === 'created' && a.submissions === 0 && a.gradable && <span className="text-ink-2">Chưa có bài nộp</span>}
              </p>
            </>)
          const cls = `card press-soft flex flex-col gap-1.5 p-4 text-left transition-shadow ${picked === a.id ? 'ring-2 ring-accent' : ''}`
          return <button key={a.id} onClick={() => { setPicked(a.id); setComposing(false) }} aria-pressed={picked === a.id} className={cls}>{body}</button>
        })}
      </section>
      <SidePanel label="Chi tiết bài tập" open={!!(draft || made)} onClose={() => setPicked(null)} className="xl:rounded-card xl:ring-1 xl:ring-line xl:sticky xl:self-start xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto"><div className="p-5 max-xl:pt-0">
        {draft ? <Draft key={draft.id} d={draft} />
          : made ? (
            <div key={made.id} className="flex flex-col gap-4">
              <div><h2 className="text-headline">{made.title}</h2>
                <p className="mt-1 text-caption text-ink-2">{[made.max_points !== null && `${made.max_points} điểm`, made.ours ? 'Cortex tạo' : 'Tạo trên Classroom'].filter(Boolean).join(' · ')}{made.due && <> · <span>Hạn <Time iso={made.due} as="when" /></span></>}</p></div>
              {made.ours ? <ManageWork key={`${made.posting}-${made.scheduled}-${made.title}`} a={made} classId={c.id} />
                : <p className="text-caption text-ink-2">Bài này tạo trực tiếp trên Classroom nên ở đây chỉ xem và chấm, không sửa hay xoá được.</p>}
              <Link to={`/classes/${c.id}/assignments/${made.id}`} className={made.posting === 'published' || !made.ours ? LINK_PRIMARY : LINK_GRAY}>Mở chi tiết bài tập<ArrowRight aria-hidden />{made.submissions > 0 && <span className="opacity-80">· {made.submissions} học sinh</span>}</Link>
              <hr className="border-line" />
              <AssignmentBody a={made} />
            </div>)
          : <Empty>Chọn một bài tập để xem đề bài, hoặc soạn bài mới.</Empty>}
      </div></SidePanel>
    </div>
  )
}

/** A recording opened over the class's page (there is no list beside it here): only while open, at every width, closed by its button,
 *  by Escape or by a click on the dimmed page. */
function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) close.current() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-40 animate-scrim-in bg-scrim" onClick={onClose} />
      <aside aria-label={label} className="fixed inset-y-0 right-0 z-50 w-full max-w-xl animate-sheet-x overflow-y-auto bg-surface shadow-(--shadow-lift)">
        <div className="sticky top-0 z-10 flex justify-end bg-surface p-3"><Button type="button" variant="glass" size="icon" aria-label="Đóng" onClick={onClose}><X strokeWidth={2} aria-hidden /></Button></div>
        {children}
      </aside>
    </>)
}

export function ClassPage() {
  const { classId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const me = useSession().data
  const classes = useClasses()
  const [relink, setRelink] = useState(false)
  const picked = params.get('file')  // a recording not in any lesson day yet, opened from "Chưa xếp buổi" or from a link
  const owner = can(me, Perm.SOURCES_MANAGE)
  if (classes.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (classes.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => classes.refetch()} /></div>
  const c = classes.data.items.find((x) => x.id === classId)
  if (!c) return <div className="flex flex-col gap-4 p-4 sm:p-8"><Link to="/classes" aria-label="Về danh sách lớp học" className={backCls}><ChevronLeft aria-hidden /></Link><Notice tone="warn">Không có lớp này. Có thể nó đã bị xóa.</Notice></div>
  return (
    <Page grouped
      back={<Link to="/classes" aria-label="Về danh sách lớp học" className={backCls}><ChevronLeft aria-hidden /></Link>}
      title={c.name}
      subtitle={<span className="flex flex-col items-start gap-1.5"><Badge tone={c.active ? 'ok' : 'neutral'}>{c.active ? 'Đang chạy' : 'Đã tắt'}</Badge><span>Lớp này nhận bản ghi từ thư mục Drive và gửi tổng kết qua webhook bên dưới.</span></span>}
      actions={owner ? <ClassActions c={c} header onDeleted={() => nav('/classes', { replace: true })} /> : can(me, Perm.CLASSES_EDIT) && <TeacherClassEdit c={c} header />}>
      {!c.linked && <Notice tone="bad" action={owner && <Button variant="primary" onClick={() => setRelink(true)}>Nối lại với Google</Button>}>
        Tài khoản Google của lớp {c.account ? `${c.account} đã bị ngắt kết nối` : 'đã bị xóa'}, nên lớp tạm dừng đọc thư mục và tải lên. Các buổi học và tổng kết vẫn được giữ.</Notice>}
      {relink && <RelinkDialog c={c} onClose={() => setRelink(false)} />}
      <Connections c={c} />
      <SessionsTab c={c} onOpen={(id) => setParams({ file: id }, { replace: true })} />
      {picked && <Sheet label="Nội dung tệp" onClose={() => setParams({}, { replace: true })}>
        <Content key={picked} id={picked} canDelete={c.owned && can(me, Perm.LESSONS_UPLOAD)} onDeleted={() => setParams({}, { replace: true })} />
      </Sheet>}
    </Page>
  )
}

/** A link from a message names one lesson: send the reader to its class with that file open. */
export function LessonLink() {
  const { id = '' } = useParams()
  const q = useLesson(id)
  if (q.isPending) return <div className="p-4 sm:p-8"><Loading /></div>
  if (q.isError) return <div className="p-4 sm:p-8"><ErrorBox onRetry={() => q.refetch()} /></div>
  return <Navigate to={q.data.session_id ? `/classes/${q.data.class_id}/sessions/${q.data.session_id}?file=${id}` : `/classes/${q.data.class_id}?file=${id}`} replace />
}
