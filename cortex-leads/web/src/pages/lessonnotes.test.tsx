import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { LessonDetail, LessonItem, LessonList, LessonNotes } from '../api/types'
import { CLASS_STAFF, TEACHER, renderApp, server } from '../test/harness'

const ITEM: LessonItem = { storage: null, origin: null, has_media: false, media_type: null, language: null, id: 'l1', name: 'Buổi 5.mp4', status: 'done', status_label: 'Xong', attempts: 1, sandbox: 'Tổng kết buổi học',
  created_at: '2026-11-20T02:00:00Z', finished_at: '2026-11-20T02:30:00Z', has_recap: true, problem: null, class_id: 'c1', class_name: 'Lớp A1', released: true, released_at: null, released_by: 'auto', awaiting_release: false, classroom: null }
const LIST: LessonList = { limit: 100, can_upload: false, max_mb: 1024, classes: [], items: [ITEM] }
const DETAIL: LessonDetail = { ...ITEM, message: null, transcript: 'lời của cả lớp',
  recap: { summary: 'Lớp học thì hiện tại đơn.', topics: [], homework: [], class_notes: '' } }
const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: null, account_id: null, linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'Thư mục có sẵn (chỉ đọc)', folder_url: null, owned: false, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 1, failed: 0, waiting: 0, held: 0 }, classroom: null,
  grader_sandbox_id: null, policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: false, grading: { assignments: 0, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const NOTES: LessonNotes = { state: 'done', error: null, students: [{ id: 's1', name: 'Nguyễn Thu Hà' }, { id: 's2', name: 'Phạm Thu Hà' }, { id: 's3', name: 'Trần Đức Minh' }],
  items: [
    { id: 'n1', student: { id: 's3', name: 'Trần Đức Minh' }, candidates: [], kind: 'needs_work', note: 'Minh còn quên thêm s sau he.', quote: 'Minh vẫn quên thêm s sau he nhé.', status: 'draft', decided_by: null, decided_at: null },
    { id: 'n2', student: null, candidates: [{ id: 's1', name: 'Nguyễn Thu Hà' }, { id: 's2', name: 'Phạm Thu Hà' }], kind: 'praise', note: 'Hà đọc to rõ.', quote: 'Hà đọc to rõ lắm.', status: 'draft', decided_by: null, decided_at: null },
  ] }
const base = (me = CLASS_STAFF, notes: unknown = NOTES, extra: Record<string, unknown> = {}) =>
  server({ 'GET /session': me, 'GET /classes': { items: [CLASS] }, 'GET /lessons?class_id=c1': LIST, 'GET /lessons/l1': DETAIL, 'GET /lessons/l1/student-notes': notes, ...extra })
const PAGE = '/classes/c1?file=l1'

describe('Nhận xét riêng từng học sinh trong buổi học', () => {
  it('lists the drafts with the teacher’s own words, and approves one with an edit', async () => {
    const s = base(CLASS_STAFF, NOTES, { 'POST /lesson-notes/n1/decision': { ...NOTES.items[0], status: 'approved' } })
    renderApp(PAGE)
    const section = await screen.findByRole('region', { name: 'Nhận xét riêng từng học sinh' })
    expect(within(section).getByText('Minh vẫn quên thêm s sau he nhé.')).toBeInTheDocument()
    expect(within(section).getByText('Cần cố gắng')).toBeInTheDocument()
    const first = within(section).getAllByRole('listitem')[0]
    const text = within(first).getByRole('textbox', { name: 'Nội dung nhận xét' })
    await userEvent.clear(text)
    await userEvent.type(text, 'Minh cần nhớ thêm s sau he, she, it.')
    await userEvent.click(within(first).getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(s.posted('/lesson-notes/n1/decision')[0].body).toEqual({ action: 'approve', student_id: 's3', note: 'Minh cần nhớ thêm s sau he, she, it.' }))
  })

  it('a name two students share cannot be approved before one is picked', async () => {
    const s = base(CLASS_STAFF, NOTES, { 'POST /lesson-notes/n2/decision': { ...NOTES.items[1], status: 'approved' } })
    renderApp(PAGE)
    const section = await screen.findByRole('region', { name: 'Nhận xét riêng từng học sinh' })
    const second = within(section).getAllByRole('listitem')[1]
    const approve = within(second).getByRole('button', { name: 'Duyệt' })
    expect(approve).toBeDisabled()
    const pick = within(second).getByRole('combobox', { name: 'Nhận xét này nói về học sinh nào' })
    expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Chọn học sinh', 'Nguyễn Thu Hà', 'Phạm Thu Hà'])  // only the two it could be
    await userEvent.selectOptions(pick, 's2')
    await userEvent.click(approve)
    await waitFor(() => expect(s.posted('/lesson-notes/n2/decision')[0].body).toEqual({ action: 'approve', student_id: 's2' }))
  })

  it('says what to do when the class has no roster yet, and shows nothing when the feature is off', async () => {
    base(CLASS_STAFF, { state: 'no_students', error: null, items: [], students: [] })
    const { unmount } = renderApp(PAGE)
    expect(await screen.findByText(/Lớp chưa có danh sách học sinh/)).toBeInTheDocument()
    unmount()
    base(CLASS_STAFF, { state: 'off', error: null, items: [], students: [] })
    renderApp(PAGE)
    expect(await screen.findByText('Lớp học thì hiện tại đơn.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Nhận xét riêng từng học sinh' })).not.toBeInTheDocument()
  })

  it('someone who cannot release recaps reads the remarks but cannot decide', async () => {
    const reader = { ...TEACHER, permissions: TEACHER.permissions.filter((p) => p !== 'lessons.release') }
    base(reader)
    renderApp(PAGE)
    const section = await screen.findByRole('region', { name: 'Nhận xét riêng từng học sinh' })
    expect(within(section).getByText('Minh còn quên thêm s sau he.')).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: 'Duyệt' })).not.toBeInTheDocument()
  })
})
