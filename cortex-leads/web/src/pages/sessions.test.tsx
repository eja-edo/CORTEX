import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ClassDayDetail, ClassDays, LessonDetail, LessonItem, LessonList } from '../api/types'
import { OWNER, fail, renderApp, server } from '../test/harness'

const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: 'Google của cô Lan', account_id: 'g1', linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'Do Cortex tạo trong Drive', folder_url: null, owned: true, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 3, failed: 0, waiting: 0, held: 0 },
  classroom: { course_id: 'k1', course: 'Tiếng Anh A1', account_id: 'g1' }, grader_sandbox_id: 'sb3',
  policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: true, grading: { assignments: 2, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const DAYS: ClassDays = { class: { id: 'c1', name: 'Lớp A1' }, in_classroom: true,
  items: [{ id: 'd1', title: 'Buổi 5 - Thì hiện tại', held_on: '2026-11-20', in_classroom: true, lessons: 2, works: 2, created_at: '2026-11-20T01:00:00Z' }],
  unsorted: { lessons: [{ id: 'l9', name: 'Buổi cũ.mp4', status: 'done', created_at: '2026-11-01T01:00:00Z' }], assignments: [{ id: 'a9', title: 'Bài cũ', state: 'created' }], classroom_works: [] } }
const LESSON = (id: string, name: string): LessonItem => ({ storage: null, origin: null, has_media: false, media_type: null, language: null, id, name, status: 'done', status_label: 'Xong', attempts: 1,
  sandbox: 'Tổng kết buổi học', created_at: '2026-11-20T02:00:00Z', finished_at: '2026-11-20T02:30:00Z', has_recap: true, problem: null, class_id: 'c1', class_name: 'Lớp A1', released: true,
  released_at: null, released_by: 'auto', awaiting_release: false, classroom: null })
const LESSONS: LessonList = { limit: 100, can_upload: false, max_mb: 500, classes: [], items: [LESSON('l1', 'Phần 1.mp4'), LESSON('l2', 'Phần 2.mp4'), LESSON('l9', 'Buổi cũ.mp4')] }
const DAY: ClassDayDetail = {
  materials: [{ id: 'm1', name: 'Từ vựng.png', size: 2048, kind: 'image', at: '2026-11-20T02:00:00Z' }], material_max_mb: 100,
  session: DAYS.items[0], class: { id: 'c1', name: 'Lớp A1' },
  lessons: [{ id: 'l1', name: 'Phần 1.mp4', status: 'done', status_label: 'Xong', has_recap: true, awaiting_release: false, notes_to_review: 2, created_at: '2026-11-20T02:00:00Z' },
            { id: 'l2', name: 'Phần 2.mp4', status: 'done', status_label: 'Xong', has_recap: true, awaiting_release: false, notes_to_review: 0, created_at: '2026-11-20T02:10:00Z' }],
  works: [{ id: 'w1', title: 'Viết 5 câu', max_points: 10, due: null, assignment_id: 'a1', given: 2, done: 1 },
          { id: 'w2', title: 'Bài đọc tuần 5', max_points: 5, due: null, assignment_id: null, given: 2, done: 2 }],
  drafts: [],
  students: [
    { id: 's1', name: 'Nguyễn Minh An', active: true, aliases: ['Bin'], summary: { given: 2, done: 2, late: 0, missing: 0, graded: 1, average: 90 },
      marks: { w1: { state: 'graded', late: false, score: 9, source: 'cortex' }, w2: { state: 'turned_in', late: false, score: null, source: null } }, notes: [{ id: 'n1', kind: 'praise', note: 'An đọc to rõ.', lesson_id: 'l1', own: false }] },
    { id: 's2', name: 'Trần Bảo Châu', active: true, aliases: [], summary: { given: 2, done: 1, late: 0, missing: 1, graded: 0, average: null },
      marks: { w1: { state: 'missing', late: false, score: null, source: null }, w2: { state: 'turned_in', late: false, score: null, source: null } }, notes: [] }],
}
const WORK = (id: string, title: string) => ({ id, title, state: 'created', ours: true, posting: 'published', topic: null, scheduled: null, assignees: null, gradable: true, max_points: 10, due: null,
  created_at: '2026-11-20T02:00:00Z', submissions: 1, description: 'Đề bài', criteria: [], materials: [], answer_key: null, check_prompt: null, language: null,
  counts: { pending: 0, proposed: 0, approved: 0, rejected: 0, skipped: 0, failed: 0, waiting: 0 } })
const base = (extra: Record<string, unknown> = {}) => server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, 'GET /lessons?class_id=c1': LESSONS,
  'GET /classes/c1/sessions': DAYS, 'GET /sessions/d1': DAY, 'GET /classes/c1/assignments': { class: { id: 'c1', name: 'Lớp A1', grading_mode: 'review' }, items: [WORK('a1', 'Viết 5 câu'), WORK('a9', 'Bài cũ')] },
  'GET /assignments?class_id=c1': { items: [], sources: [] }, ...extra })

describe('Trang lớp: chỉ còn các buổi học', () => {
  it('lists the lesson days and what is not sorted yet, with no tabs of files, work or students', async () => {
    base()
    renderApp('/classes/c1')
    const link = await screen.findByRole('link', { name: /Buổi 5 - Thì hiện tại/ })
    expect(link).toHaveAttribute('href', '/classes/c1/sessions/d1')
    const row = link.closest('li')!
    expect(within(row).getAllByText('20/11/2026').length).toBeGreaterThan(0)
    expect(screen.getByRole('navigation', { name: 'Phân trang' })).toHaveTextContent('Hiển thị 1–1 trong tổng 1 buổi')
    expect(screen.getByText('Chưa xếp buổi')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Bài giảng/ })).toBeNull()
    expect(screen.queryByRole('tab', { name: /Học sinh/ })).toBeNull()
  })

  it('opens a recording that is not in any day yet', async () => {
    const detail: LessonDetail = { ...LESSON('l9', 'Buổi cũ.mp4'), message: null, transcript: null, recap: { summary: 'Tổng kết buổi cũ.', topics: [], homework: [], class_notes: '' } }
    base({ 'GET /lessons/l9': detail, 'GET /lessons/l9/student-notes': { state: 'off', error: null, items: [], students: [] } })
    renderApp('/classes/c1')
    const opener = await screen.findByRole('button', { name: /Buổi cũ.mp4/ })
    expect(screen.queryByRole('complementary', { name: 'Nội dung tệp' })).toBeNull()  // nothing opened: no empty panel over the page
    await userEvent.click(opener)
    expect(await screen.findByText('Tổng kết buổi cũ.')).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('complementary', { name: 'Nội dung tệp' })).getByRole('button', { name: 'Đóng' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Nội dung tệp' })).toBeNull())
  })

  it('makes a day and opens it', async () => {
    const s = base({ 'POST /classes/c1/sessions': { ...DAYS.items[0], topic_problem: null } })
    renderApp('/classes/c1')
    await userEvent.click(await screen.findByRole('button', { name: /Thêm buổi học/ }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Tên buổi học' }), 'Buổi 5 - Thì hiện tại')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo buổi học' }))
    await waitFor(() => expect(s.posted('/classes/c1/sessions')[0].body).toMatchObject({ title: 'Buổi 5 - Thì hiện tại' }))
    expect(await screen.findByRole('tab', { name: /Bài giảng/ })).toBeInTheDocument()
  })
})

describe('Trong một buổi học: chỉ những gì của buổi', () => {
  it('the lessons tab lists the day’s videos only', async () => {
    base()
    renderApp('/classes/c1/sessions/d1')
    const files = await screen.findByRole('region', { name: 'Các tệp của lớp' })
    expect(within(files).getByText('Phần 1.mp4')).toBeInTheDocument()
    expect(within(files).getByText('Phần 2.mp4')).toBeInTheDocument()
    expect(within(files).queryByText('Buổi cũ.mp4')).toBeNull()  // another day's, or nobody's yet
  })

  it('the work tab shows the day’s work only, and the work made in Classroom under the day’s topic', async () => {
    base()
    renderApp('/classes/c1/sessions/d1?tab=assignments')
    expect(await screen.findByRole('button', { name: /Viết 5 câu/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bài cũ/ })).toBeNull()
    const theirs = screen.getByRole('region', { name: 'Bài tạo trên Classroom trong buổi' })
    expect(within(theirs).getByText('Bài đọc tuần 5')).toBeInTheDocument()
    expect(within(theirs).getByText('2/2 đã nộp')).toBeInTheDocument()
  })

  it('puts an unsorted piece of work into the day', async () => {
    const s = base({ 'PUT /assignments/a9/session': { session_id: 'd1' } })
    renderApp('/classes/c1/sessions/d1?tab=assignments')
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Thêm bài có sẵn' }), 'a9')
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT' && c.path === '/assignments/a9/session')?.body).toEqual({ session_id: 'd1' }))
  })

  it('the students tab shows how far each got on the day’s work and what the teacher said, and one student’s result in the day', async () => {
    const s = base({ 'PUT /classes/c1/students/s1/aliases': (b: { aliases: string[] }) => ({ aliases: b.aliases }) })
    renderApp('/classes/c1/sessions/d1?tab=students')
    const an = (await screen.findByText('Nguyễn Minh An')).closest('tr')!
    expect(within(an).getByText('An đọc to rõ.')).toBeInTheDocument()
    expect(within(an).getByText('2/2')).toBeInTheDocument()
    const chau = screen.getByText('Trần Bảo Châu').closest('tr')!
    expect(within(chau).getByText('Thiếu')).toBeInTheDocument()
    await userEvent.click(an)
    const notes = await screen.findByRole('region', { name: 'Nhận xét trong buổi' })
    expect(within(notes).getByText('Phần 1.mp4')).toBeInTheDocument()
    const box = screen.getByRole('textbox', { name: 'Tên gọi khác' })
    expect(box).toHaveValue('Bin')
    await userEvent.type(box, ', Bống')
    await userEvent.click(within(screen.getByRole('region', { name: 'Tên gọi khác' })).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ aliases: ['Bin', 'Bống'] }))
  })

  it('lets the teacher change an approved note, write one for the day, and take one back after asking (DESIGN 2026-12-07)', async () => {
    const s = base({ 'PATCH /lesson-notes/n1': (b: { kind: string; note: string }) => ({ id: 'n1', ...b, lesson_id: 'l1', own: false }),
      'POST /sessions/d1/student-notes': (b: { kind: string; note: string }) => ({ id: 'n9', kind: b.kind, note: b.note, lesson_id: null, own: true }),
      'DELETE /lesson-notes/n1': { removed: 'n1' } })
    renderApp('/classes/c1/sessions/d1?tab=students')
    await userEvent.click((await screen.findByText('Nguyễn Minh An')).closest('tr')!)
    const notes = await screen.findByRole('region', { name: 'Nhận xét trong buổi' })
    await userEvent.click(within(notes).getByRole('button', { name: 'Sửa nhận xét: An đọc to rõ.' }))
    const text = within(notes).getByRole('textbox', { name: 'Nội dung nhận xét' })
    expect(text).toHaveValue('An đọc to rõ.')
    await userEvent.clear(text)
    await userEvent.type(text, 'An đọc to, cần chậm lại.')
    await userEvent.click(within(notes).getByRole('button', { name: 'Cần cố gắng' }))
    await userEvent.click(within(notes).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ kind: 'needs_work', note: 'An đọc to, cần chậm lại.' }))
    await waitFor(() => expect(within(notes).queryByRole('textbox', { name: 'Nội dung nhận xét' })).toBeNull())

    await userEvent.click(within(notes).getByRole('button', { name: 'Thêm nhận xét' }))
    const add = within(notes).getByRole('button', { name: 'Thêm' })
    expect(add).toBeDisabled()  // nothing written yet
    await userEvent.type(within(notes).getByRole('textbox', { name: 'Nội dung nhận xét' }), 'Nhớ mang vở.')
    await userEvent.click(within(notes).getByRole('button', { name: 'Nhắc nhở' }))
    await userEvent.click(add)
    await waitFor(() => expect(s.posted('/sessions/d1/student-notes')[0].body).toEqual({ student_id: 's1', kind: 'reminder', note: 'Nhớ mang vở.' }))

    await userEvent.click(within(notes).getByRole('button', { name: 'Bỏ nhận xét: An đọc to rõ.' }))
    const dialog = screen.getByRole('dialog', { name: 'Bỏ nhận xét này?' })
    expect(dialog).toHaveTextContent('AI đọc lại video cũng không đề xuất lại')
    expect(s.calls.some((c) => c.method === 'DELETE')).toBe(false)  // a question first
    await userEvent.click(within(dialog).getByRole('button', { name: /Bỏ|Xoá|Đồng ý|Xác nhận/ }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'DELETE')?.path).toBe('/lesson-notes/n1'))
  })

  it('shows no pen to someone who may only read the day', async () => {
    base({ 'GET /session': { ...OWNER, permissions: OWNER.permissions.filter((p) => p !== 'lessons.release') } })
    renderApp('/classes/c1/sessions/d1?tab=students')
    await userEvent.click((await screen.findByText('Nguyễn Minh An')).closest('tr')!)
    const notes = await screen.findByRole('region', { name: 'Nhận xét trong buổi' })
    expect(within(notes).getByText('An đọc to rõ.')).toBeInTheDocument()
    expect(within(notes).queryByRole('button', { name: /Sửa|Bỏ|Thêm nhận xét/ })).toBeNull()
  })

  it('reads Classroom again from the students tab, and says why it could not', async () => {
    const s = base({ 'POST /classes/c1/students/sync': fail(502, { code: 'UNAUTHENTICATED', message: 'Phiên kết nối Google của lớp này đã hết hạn' }) })
    renderApp('/classes/c1/sessions/d1?tab=students')
    await userEvent.click(await screen.findByRole('button', { name: /Cập nhật từ Classroom/ }))
    expect(await screen.findByText(/Phiên kết nối Google/)).toBeInTheDocument()
    expect(s.posted('/classes/c1/students/sync')[0].csrf).toBe('csrf-token-1')
  })
})

describe('Tài liệu của buổi', () => {
  it('shows a document in the page and deletes it after asking', async () => {
    const s = base({ 'DELETE /sessions/d1/materials/m1': { deleted: 'm1' } })
    renderApp('/classes/c1/sessions/d1?tab=materials')
    await userEvent.click(await screen.findByRole('button', { name: /^Từ vựng.png/ }))
    expect(screen.getByRole('img', { name: 'Từ vựng.png' })).toHaveAttribute('src', '/api/v1/sessions/d1/materials/m1/file')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá Từ vựng.png' }))
    expect(s.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận xóa' }))
    await waitFor(() => expect(s.calls.some((c) => c.method === 'DELETE' && c.path === '/sessions/d1/materials/m1')).toBe(true))
  })

  it('says a Word file is still being made readable, and lets it be downloaded meanwhile (WP64)', async () => {
    base({ 'GET /sessions/d1': { ...DAY, materials: [{ id: 'm2', name: 'Bài.docx', size: 4096, kind: 'file', at: '2026-11-20T02:00:00Z', preparing: true }] } })
    renderApp('/classes/c1/sessions/d1?tab=materials')
    await userEvent.click(await screen.findByRole('button', { name: /^Bài.docx/ }))
    expect(screen.getByText(/Đang tạo bản xem trước cho tài liệu này/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tải về' })).toHaveAttribute('href', '/api/v1/sessions/d1/materials/m2/file?download=true')
  })

  it('sends a chosen file through the day and says which one was refused, going on with the rest', async () => {
    const s = base({ 'GET /classes': { items: [{ ...CLASS, can_upload: true }] }, 'POST /sessions/d1/materials/upload': fail(409, { code: 'DAY_FULL', message: 'Mỗi buổi học có tối đa 50 tài liệu' }) })
    renderApp('/classes/c1/sessions/d1?tab=materials')
    const input = await screen.findByLabelText('Chọn tài liệu')
    await userEvent.upload(input, [new File(['x'], 'a.pdf'), new File(['y'], 'b.docx')])
    expect(await screen.findByText(/b.docx: Mỗi buổi học/)).toBeInTheDocument()
    expect(s.posted('/sessions/d1/materials/upload').map((c) => (c.body as { name: string }).name)).toEqual(['a.pdf', 'b.docx'])
  })
})
