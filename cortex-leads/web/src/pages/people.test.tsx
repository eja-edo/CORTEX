import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { PeopleOverview, PersonProfile, PersonRow, StudentDetail } from '../api/types'
import { OWNER, TEACHER, dayRoutes, renderApp, server } from '../test/harness'
import { fold } from './People'

const TALLY = { marked: 2, present: 1, late: 0, absent: 1, excused: 0, rate: 50 }
const NONE = { marked: 0, present: 0, late: 0, absent: 0, excused: 0, rate: null }
const PORTAL = { account: true, signed_in_at: '2026-12-06T02:00:00Z', locked: false }
const AN: PersonRow = { id: 'sa', name: 'Nguyễn Minh An', aliases: ['Bin'], portal: PORTAL, email: 'an@hs.vn', account_id: 'acc1', active: true,
  classes: [{ id: 'c1', name: 'Lớp A', student_id: 'sa', current: true }, { id: 'c2', name: 'Lớp B', student_id: 'sb', current: true }],
  summary: { given: 3, done: 2, missing: 1, late: 0 }, attendance: TALLY, notes: { praise: 2, needs_work: 1, reminder: 0 }, videos: { total: 2, watched: 1, owed: 1 },
  flags: [{ code: 'missing', count: 1, class_id: 'c1', class_name: 'Lớp A' }, { code: 'owes_video', count: 1, class_id: 'c1', class_name: 'Lớp A' }] }
const CHAU: PersonRow = { ...AN, id: 'sc', name: 'Trần Bảo Châu', aliases: [], email: 'chau@hs.vn', account_id: null, portal: { account: false, signed_in_at: null, locked: false },
  classes: [{ id: 'c2', name: 'Lớp B', student_id: 'sc', current: true }], summary: { given: 1, done: 1, missing: 0, late: 0 }, attendance: NONE,
  notes: { praise: 0, needs_work: 0, reminder: 0 }, flags: [] }
const HUY: PersonRow = { ...CHAU, id: 'sh', name: 'Lê Gia Huy', active: false, classes: [{ id: 'c1', name: 'Lớp A', student_id: 'sh', current: false }] }
const LIST: PeopleOverview = { classes: [{ id: 'c1', name: 'Lớp A', active: true }, { id: 'c2', name: 'Lớp B', active: true }], synced_at: '2026-12-07T01:00:00Z', people: [AN, CHAU, HUY] }

const SUMMARY = { given: 3, done: 2, late: 0, missing: 1, graded: 1, average: 80 }
const PROFILE: PersonProfile = { student: { id: 'sa', name: 'Nguyễn Minh An', aliases: ['Bin'], portal: PORTAL, email: 'an@hs.vn', account_id: 'acc1' }, classes: [
  { class: { id: 'c1', name: 'Lớp A', active: true }, student_id: 'sa', active: true, current: true, synced_at: null, summary: SUMMARY, attendance: TALLY,
    notes: { praise: 2, needs_work: 1, reminder: 0 }, videos: { total: 2, watched: 1, owed: 1 }, quiz: { asked: 4, answered: 3, right_first: 2 }, flags: [{ code: 'missing', count: 1 }] },
  { class: { id: 'c2', name: 'Lớp B', active: true }, student_id: 'sb', active: true, current: true, synced_at: null, summary: { ...SUMMARY, missing: 0, average: null }, attendance: NONE,
    notes: { praise: 0, needs_work: 0, reminder: 0 }, videos: { total: 0, watched: 0, owed: 0 }, quiz: { asked: 0, answered: 0, right_first: 0 }, flags: [] },
  { class: { id: 'c9', name: 'Lớp cũ', active: false }, student_id: 's9', active: true, current: false, synced_at: null, summary: SUMMARY, attendance: NONE,
    notes: { praise: 0, needs_work: 0, reminder: 0 }, videos: { total: 0, watched: 0, owed: 0 }, quiz: { asked: 0, answered: 0, right_first: 0 }, flags: [] }] }
const DETAIL: StudentDetail = {
  student: { id: 'sa', name: 'Nguyễn Minh An', active: true, aliases: ['Bin'] }, class: { id: 'c1', name: 'Lớp A', active: true }, synced_at: null, summary: SUMMARY, criteria: [],
  works: [{ id: 'w1', title: 'Bài 1', max_points: 10, due: '2026-12-01T10:00:00Z', assignment_id: null, mark: { state: 'missing', late: false, score: null, source: null }, link: null, item_id: null, day_id: 'd1' }],
  lesson_notes: [
    { id: 'n1', lesson_id: 'l1', lesson: 'buổi 1.mp4', at: '2026-12-01T02:00:00Z', kind: 'needs_work', note: 'Phát âm đuôi -ed chưa rõ', quote: 'An đọc lại chỗ này', day_id: 'd1', day: 'Buổi 1', own: false },
    { id: 'n2', lesson_id: null, lesson: 'Buổi 1', at: '2026-12-01T03:00:00Z', kind: 'praise', note: 'Chăm chỉ phát biểu', quote: '', day_id: 'd1', day: 'Buổi 1', own: true }],
  notes_waiting: [{ day_id: 'd1', day: 'Buổi 1', count: 2 }], attendance: TALLY, videos: { total: 2, watched: 1, owed: 1 }, quiz: { asked: 4, answered: 3, right_first: 2 },
  flags: [{ code: 'missing', count: 1 }],
  days: [{ id: 'd1', title: 'Buổi 1', held_on: '2026-12-01', attendance: { status: 'absent', note: 'ốm' }, works: ['w1'], notes: ['n1', 'n2'], waiting: 2, empty: false,
    lessons: [{ id: 'l1', name: 'buổi 1.mp4', at: '2026-12-01T02:00:00Z', view: { pct: 40, done: false, last_at: null }, must_watch: true, met: false, quiz: { asked: 4, answered: 3, right_first: 2 } }] },
  { id: 'd2', title: 'Buổi 2', held_on: '2026-12-04', attendance: null, works: [], notes: [], waiting: 0, empty: true, lessons: [] }],
}
const CLASS = { id: 'c1', name: 'Lớp A', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: 'Google của cô Lan', account_id: 'g1', linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'Do Cortex tạo trong Drive', folder_url: null, owned: true, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 3, failed: 0, waiting: 0, held: 0 },
  classroom: { course_id: 'k1', course: 'Tiếng Anh A1', account_id: 'g1' }, grader_sandbox_id: 'sb3',
  policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: true, grading: { assignments: 2, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const base = (extra: Record<string, unknown> = {}, me = OWNER) => server({ 'GET /session': me, 'GET /classes': { items: [] }, 'GET /students/overview': LIST, ...extra })
const rowOf = async (name: string) => (await screen.findByRole('link', { name })).closest('tr')!

describe('Học sinh: danh sách', () => {
  it('shows one row per child with their classes, counts and what needs attention; those who left are hidden', async () => {
    base()
    renderApp('/students')
    const an = await rowOf('Nguyễn Minh An')
    expect(within(an).getByText('Lớp A')).toBeInTheDocument()
    expect(within(an).getByText('Lớp B')).toBeInTheDocument()
    expect(within(an).getByText('2/3')).toBeInTheDocument()
    expect(within(an).getByText(/Thiếu 1 bài/)).toHaveTextContent('Thiếu 1 bài · Lớp A')  // in two classes: the flag says which
    expect(screen.queryByRole('link', { name: 'Lê Gia Huy' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch', { name: 'Hiện em đã rời lớp' }))
    expect(await screen.findByRole('link', { name: 'Lê Gia Huy' })).toBeInTheDocument()
  })

  it('finds a child without accents, by a nickname, and filters by class and by what needs attention', async () => {
    base()
    renderApp('/students')
    const search = await screen.findByRole('searchbox', { name: 'Tìm học sinh' })
    await userEvent.type(search, 'chau')
    expect(screen.getByRole('link', { name: 'Trần Bảo Châu' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Nguyễn Minh An' })).not.toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, 'bin')
    expect(screen.getByRole('link', { name: 'Nguyễn Minh An' })).toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.selectOptions(screen.getByLabelText('Tình trạng'), 'owes_video')
    expect(screen.getByRole('link', { name: 'Nguyễn Minh An' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Trần Bảo Châu' })).not.toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Lớp'), 'c2')  // An's missing video is in Lớp A, not B
    expect(screen.getByText('Không có học sinh nào khớp bộ lọc.')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Tình trạng'), 'no_portal')
    expect(screen.getByRole('link', { name: 'Trần Bảo Châu' })).toBeInTheDocument()
  })

  it('opens a child from the list, and the menu leads to the list', async () => {
    base({ 'GET /students/people/sa': PROFILE })
    renderApp('/students')
    await userEvent.click(await screen.findByRole('link', { name: 'Nguyễn Minh An' }))
    expect(await screen.findByRole('heading', { name: 'Nguyễn Minh An' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Học sinh' }).length).toBeGreaterThan(0)
  })

  it('folds accents and đ', () => {
    expect(fold('Lê Đức Dũng')).toBe('le duc dung')
  })
})

describe('Học sinh: hồ sơ', () => {
  it('shows who the child is and the classes they are in, the ended ones apart', async () => {
    base({ 'GET /students/people/sa': PROFILE })
    renderApp('/students/sa')
    expect(await screen.findByRole('heading', { name: 'Nguyễn Minh An' })).toBeInTheDocument()
    expect(screen.getByText('an@hs.vn')).toBeInTheDocument()
    expect(screen.getByText('Đang dùng')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Quản lý tài khoản/ })).toHaveAttribute('href', '/team')
    const now = screen.getByRole('region', { name: 'Các lớp đang học' })
    expect(within(now).getByRole('link', { name: /Lớp A/ })).toHaveAttribute('href', '/students/sa/classes/c1')
    expect(within(now).getByRole('link', { name: /Lớp B/ })).toBeInTheDocument()
    expect(within(now).queryByText('Lớp cũ')).not.toBeInTheDocument()
    expect(screen.getByText(/Lớp đã rời hoặc đã kết thúc \(1\)/)).toBeInTheDocument()
  })

  it('a teacher sees no email and no account link', async () => {
    const mine: PersonProfile = { student: { ...PROFILE.student, email: null, account_id: null }, classes: [PROFILE.classes[1]] }
    base({ 'GET /students/people/sb': mine }, TEACHER)
    renderApp('/students/sb')
    expect(await screen.findByRole('heading', { name: 'Nguyễn Minh An' })).toBeInTheDocument()
    expect(screen.queryByText(/Gmail/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Quản lý tài khoản/ })).not.toBeInTheDocument()
    expect(screen.getByText('Các lớp đang học (1)')).toBeInTheDocument()
  })
})

describe('Học sinh: một lớp của em', () => {
  const open = (tab = '') => { base({ 'GET /students/people/sa': PROFILE, 'GET /classes/c1/students/sa': DETAIL }); renderApp(`/students/sa/classes/c1${tab}`) }

  it('goes day by day: the roll call, the recording and the questions, the work and the remarks', async () => {
    open()
    const day = (await screen.findByRole('link', { name: 'Buổi 1' })).closest('li')!
    expect(within(day).getByText('Vắng')).toBeInTheDocument()
    expect(within(day).getByText('Phải xem bù 85%')).toBeInTheDocument()
    expect(within(day).getByText('Đã xem 40%')).toBeInTheDocument()
    expect(within(day).getByText(/trả lời 3\/4, đúng ngay 2/)).toBeInTheDocument()
    expect(within(day).getByText('Bài 1')).toBeInTheDocument()
    expect(within(day).getByText('Phát âm đuôi -ed chưa rõ')).toBeInTheDocument()
    expect(within(day).getByRole('link', { name: '2 nhận xét đang chờ duyệt' })).toHaveAttribute('href', '/classes/c1/sessions/d1?tab=students&student=sa')
    expect(within(day).getByRole('link', { name: /buổi 1\.mp4/ })).toHaveAttribute('href', '/classes/c1/sessions/d1?file=l1')  // the recording opens in its player
    expect(within(day).getByText('Xem buổi học')).toBeInTheDocument()
    expect(screen.getByText('1 buổi khác chưa có gì của em.')).toBeInTheDocument()
  })

  it('opens the lesson day from its card with this student\'s panel open', async () => {
    base({ 'GET /classes': { items: [CLASS] }, 'GET /students/people/sa': PROFILE, 'GET /classes/c1/students/sa': DETAIL, ...dayRoutes({ students: [{ id: 'sa', name: 'Nguyễn Minh An', active: true, aliases: [],
      summary: SUMMARY, marks: {}, notes: [] }] }) })
    renderApp('/students/sa/classes/c1')
    await userEvent.click(await screen.findByText('Xem buổi học'))
    expect(await screen.findByText('Trong buổi Buổi 5')).toBeInTheDocument()  // the day page, on the Học sinh tab, the panel already open
  })

  it('gathers every remark in the class and filters them by kind', async () => {
    open('?tab=notes')
    expect(await screen.findByText('Phát âm đuôi -ed chưa rõ')).toBeInTheDocument()
    expect(screen.getByText('Chăm chỉ phát biểu')).toBeInTheDocument()
    expect(screen.getByText(/2 nhận xét về em đang chờ duyệt ở Buổi 1/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Khen 1' }))
    await waitFor(() => expect(screen.queryByText('Phát âm đuôi -ed chưa rõ')).not.toBeInTheDocument())
    expect(screen.getByText('Chăm chỉ phát biểu')).toBeInTheDocument()
  })

  it('shows the roll call with the teacher\'s note', async () => {
    open('?tab=attendance')
    expect(await screen.findByText('ốm')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
  })
})
