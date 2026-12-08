import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { LessonDetail, LessonItem, LessonList } from '../api/types'
import { CLASS_STAFF, fail, renderApp, server } from '../test/harness'

const ITEM: LessonItem = { storage: 'store', origin: 'Tải lên', has_media: false, media_type: null, language: null, id: 'l1', name: 'Buổi 5.mp4', status: 'done', status_label: 'Xong', attempts: 1, sandbox: 'Tổng kết buổi học',
  created_at: '2026-11-20T02:00:00Z', finished_at: '2026-11-20T02:30:00Z', has_recap: true, problem: null, class_id: 'c1', class_name: 'Lớp A1', released: true, released_at: null, released_by: 'auto', awaiting_release: false, classroom: null, session_id: 'd1' }
const LIST: LessonList = { limit: 100, can_upload: false, max_mb: 1024, classes: [], items: [ITEM] }
const DETAIL: LessonDetail = { ...ITEM, message: null, transcript: null,
  recap: { summary: 'Lớp luyện thì hiện tại hoàn thành.', sections: [], topics: [], class_notes: '', homework: [{ task: 'Làm bài 3 và bài 4 trang 45', due: 'thứ 6 tuần này' }, { task: 'Viết 5 câu dùng thì hiện tại hoàn thành', due: null }] } }
const CLASS = (can_grade: boolean) => ({ id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: null, account_id: null, linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'x', folder_url: null, owned: false, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 1, failed: 0, waiting: 0, held: 0 }, classroom: null,
  grader_sandbox_id: can_grade ? 'sb3' : null, policy: { recap_mode: 'auto' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade, grading: { assignments: 0, to_review: 0, pending: 0, waiting: 0, done: 0 } })
const base = (can_grade = true, extra: Record<string, unknown> = {}) => server({ 'GET /session': CLASS_STAFF, 'GET /classes': { items: [CLASS(can_grade)] }, 'GET /lessons?class_id=c1': LIST,
  'GET /lessons/l1': DETAIL, 'GET /assignments?class_id=c1': { items: [] }, ...extra })
const homework = () => screen.findByText('Làm bài 3 và bài 4 trang 45').then((el) => within(el.closest('li') as HTMLElement))

describe('Tạo bài tập từ bài tập về nhà AI trích ra', () => {
  it('fills a draft from the task, files it under the lesson\'s day, and marks the task done', async () => {
    const s = base(true, { 'POST /assignments': { id: 'a1' } })
    renderApp('/classes/c1?file=l1')
    await userEvent.click((await homework()).getByRole('button', { name: /Tạo bài tập/ }))
    const d = within(await screen.findByRole('dialog', { name: 'Tạo bài tập về nhà' }))
    expect(d.getByRole('textbox', { name: 'Tiêu đề' })).toHaveValue('Làm bài 3 và bài 4 trang 45')
    expect(d.getByRole('textbox', { name: 'Đề bài' })).toHaveValue('Làm bài 3 và bài 4 trang 45\n\nBài tập về nhà sau buổi học «Buổi 5.mp4». Hạn: thứ 6 tuần này.')
    expect(d.getByText('Trong buổi học: hạn thứ 6 tuần này')).toBeInTheDocument()
    await userEvent.click(d.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() => expect(s.posted('/assignments')[0].body).toMatchObject({ class_id: 'c1', session_id: 'd1', title: 'Làm bài 3 và bài 4 trang 45', max_points: 10,
      criteria: [{ label: 'Hoàn thành bài', points: 10 }], due: null }))
    expect(await (await homework()).findByText('Đã tạo bài tập')).toBeInTheDocument()
  })

  it('posts it to Classroom at once with «Đăng»', async () => {
    const s = base(true, { 'POST /assignments': { id: 'a1' }, 'POST /assignments/a1/decision': { status: 'created' } })
    renderApp('/classes/c1?file=l1')
    await userEvent.click((await homework()).getByRole('button', { name: /Tạo bài tập/ }))
    const d = within(await screen.findByRole('dialog', { name: 'Tạo bài tập về nhà' }))
    await userEvent.type(d.getByLabelText('Hạn nộp'), '2030-01-10T21:00')
    await userEvent.click(d.getByRole('button', { name: 'Đăng' }))
    await waitFor(() => expect(s.posted('/assignments/a1/decision')[0].body).toMatchObject({ action: 'approve', publish: true }))
    expect(String((s.posted('/assignments/a1/decision')[0].body as { due: string }).due)).toMatch(/^2030-01-10T/)
    expect(await (await homework()).findByText('Đã tạo bài tập')).toBeInTheDocument()
  })

  it('keeps the draft and says so when posting fails after saving', async () => {
    let saved = false
    base(true, { 'POST /assignments': () => { saved = true; return { id: 'a1' } }, 'POST /assignments/a1/decision': fail(502, { code: 'CLASSROOM_DOWN', message: 'Google Classroom không trả lời' }),
      'GET /assignments?class_id=c1': () => ({ items: saved ? [{ id: 'a1', title: 'Làm bài 3 và bài 4 trang 45' }] : [] }) })  // the saved draft is listed again
    renderApp('/classes/c1?file=l1')
    await userEvent.click((await homework()).getByRole('button', { name: /Tạo bài tập/ }))
    const d = within(await screen.findByRole('dialog', { name: 'Tạo bài tập về nhà' }))
    await userEvent.click(d.getByRole('button', { name: 'Đăng' }))
    expect(await d.findByText(/Bản nháp đã được lưu/)).toBeInTheDocument()
  })

  it('can hand the task to the AI to write the full brief', async () => {
    const s = base(true, { 'POST /assignments/ai': { id: 'a2' } })
    renderApp('/classes/c1?file=l1')
    await userEvent.click((await homework()).getByRole('button', { name: /Tạo bài tập/ }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Tạo bài tập về nhà' })).getByRole('button', { name: /Nhờ AI soạn đề/ }))
    await waitFor(() => expect(s.posted('/assignments/ai')[0].body).toMatchObject({ class_id: 'c1', session_id: 'd1', topic: 'Làm bài 3 và bài 4 trang 45 (bài tập về nhà sau buổi Buổi 5.mp4)' }))
  })

  it('shows a task already made into a piece of work', async () => {
    base(true, { 'GET /assignments?class_id=c1': { items: [{ id: 'a1', title: 'Làm bài 3 và bài 4 trang 45' }] } })
    renderApp('/classes/c1?file=l1')
    expect(await (await homework()).findByText('Đã tạo bài tập')).toBeInTheDocument()
  })

  it('a class without a Classroom course cannot make one', async () => {
    base(false)
    renderApp('/classes/c1?file=l1')
    const b = await (await homework()).findByRole('button', { name: 'Tạo bài tập' })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('title', 'Lớp chưa nối khoá học Google Classroom để giao bài')
  })
})
