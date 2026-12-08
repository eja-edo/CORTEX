import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { GradeDetail, GradeItem, GradeList } from '../api/types'
import { CLASS_STAFF, renderApp, server } from '../test/harness'

const ITEM: GradeItem = { id: 'g1', class_id: 'c1', assignment_id: 'a1', work_title: 'Viết 3 câu', student: 'Trần Bảo Châu', status: 'pending', status_label: 'Chờ giáo viên bấm chấm', ours: true,
  max_points: 10, total: null, flags: [], problems: 0, reason: null, written: false, created_at: '2026-11-20T02:00:00Z' }
const LIST: GradeList = { limit: 100, counts: { pending: 1, proposed: 0, approved: 0, rejected: 0, skipped: 0, failed: 0, waiting: 0 }, items: [ITEM] }
const GUIDE = { title: 'Viết 3 câu', max_points: 10, answer_key: 'have/has + V3', criteria: [{ id: 'dung', label: 'Đúng', points: 6, descriptor: 'Dùng đúng thì' }, { id: 'du', label: 'Đủ', points: 4, descriptor: '' }] }
const UNREAD: GradeDetail = { ...ITEM, content: null, content_kind: [], guide: GUIDE, proposal: null, final: null, decided_by: null, decided_at: null, attachments: [], by_hand: true,
  link: 'https://classroom.google.com/c/c1/a/w1' }
const FILES = [{ kind: 'image' as const, title: 'anh.png', url: '/api/v1/grading/g1/files/i1', size: 9, mime: 'image/png' },
  { kind: 'pdf' as const, title: 'bai.pdf', url: '/api/v1/grading/g1/files/p1', size: 900, mime: 'application/pdf' },
  { kind: 'audio' as const, title: 'noi.mp3', url: '/api/v1/grading/g1/files/a1', size: 1000, mime: 'audio/mpeg' }]
const READ: GradeDetail = { ...UNREAD, content: 'I have finished my homework.', attachments: FILES }
const WORKS = { class: { id: 'c1', name: 'Lớp A', grading_mode: 'manual' }, items: [{ id: 'a1', title: 'Viết 3 câu', state: 'created', ours: true, posting: 'published', topic: null, scheduled: null, assignees: null,
  gradable: true, max_points: 10, due: null, created_at: '2026-11-20T02:00:00Z', submissions: 1, description: 'Đề', criteria: GUIDE.criteria, materials: [], answer_key: null, check_prompt: null, language: null,
  counts: { pending: 1, proposed: 0, approved: 0, rejected: 0, skipped: 0, failed: 0, waiting: 0 } }] }
const PAGE = '/classes/c1/assignments/a1?item=g1'

describe('Giáo viên tự chấm trong Cortex', () => {
  it('reads the submission when it is opened, with no AI, and shows each file', async () => {
    let read = false
    const s = server({ 'GET /session': CLASS_STAFF, 'GET /classes/c1/assignments': WORKS, 'GET /grading': LIST, 'GET /grading/g1': () => (read ? READ : UNREAD),
      'POST /grading/g1/read': () => { read = true; return { content: READ.content, attachments: FILES, notes: ['slide: là bản scan hoặc ảnh, không có chữ để đọc: mở tệp gốc để xem'] } } })
    renderApp(PAGE)
    const work = await screen.findByRole('region', { name: 'Bài làm của học sinh' })
    expect(await within(work).findByText('I have finished my homework.')).toBeInTheDocument()
    expect(s.posted('/grading/g1/read')).toHaveLength(1)
    expect(within(work).getByText(/không có chữ để đọc/)).toBeInTheDocument()
    expect(within(work).getByRole('img', { name: 'Ảnh bài làm: anh.png' })).toHaveAttribute('src', '/api/v1/grading/g1/files/i1')
    await userEvent.click(within(work).getByRole('tab', { name: /bai.pdf/ }))
    expect(within(work).getByTitle('Xem bai.pdf')).toHaveAttribute('src', '/api/v1/grading/g1/files/p1')
    await userEvent.click(within(work).getByRole('tab', { name: /noi.mp3/ }))
    expect(within(work).getByLabelText('Nghe noi.mp3')).toHaveAttribute('src', '/api/v1/grading/g1/files/a1')
    expect(within(work).getByRole('link', { name: /Mở trên Classroom/ })).toHaveAttribute('href', 'https://classroom.google.com/c/c1/a/w1')
  })

  it('grades by criterion, refuses a mark over the points, and sends the teacher’s words and where the grade goes', async () => {
    const s = server({ 'GET /session': CLASS_STAFF, 'GET /classes/c1/assignments': WORKS, 'GET /grading': LIST, 'GET /grading/g1': READ,
      'POST /grading/g1/manual': { status: 'approved', total: 8.5, written: true } })
    renderApp(PAGE)
    const form = await screen.findByRole('region', { name: 'Tự chấm' })
    expect(within(form).getByText('have/has + V3')).toBeInTheDocument()  // the answer key beside the boxes
    const save = within(form).getByRole('button', { name: 'Lưu điểm' })
    expect(save).toBeDisabled()  // nothing given yet
    await userEvent.type(within(form).getByLabelText('Điểm Đúng'), '7')
    expect(within(form).getByLabelText('Điểm Đúng')).toHaveAttribute('aria-invalid', 'true')
    expect(save).toBeDisabled()
    await userEvent.clear(within(form).getByLabelText('Điểm Đúng'))
    await userEvent.type(within(form).getByLabelText('Điểm Đúng'), '5')
    await userEvent.type(within(form).getByLabelText('Điểm Đủ'), '3.5')
    expect(within(form).getByText('Tổng: 8.5 / 10')).toBeInTheDocument()
    await userEvent.type(within(form).getByLabelText('Nhận xét của giáo viên'), 'Em cần thêm ví dụ.')
    await userEvent.click(within(form).getByRole('radio', { name: 'Ghi điểm nháp (học sinh chưa thấy)' }))
    await userEvent.click(save)
    await waitFor(() => expect(s.posted('/grading/g1/manual')[0].body).toEqual({ scores: { dung: 5, du: 3.5 }, feedback: 'Em cần thêm ví dụ.', write: 'draft' }))
  })

  it('work made in Classroom is graded here but not written there', async () => {
    server({ 'GET /session': CLASS_STAFF, 'GET /classes/c1/assignments': WORKS, 'GET /grading': LIST, 'GET /grading/g1': { ...READ, ours: false } })
    renderApp(PAGE)
    const form = await screen.findByRole('region', { name: 'Tự chấm' })
    expect(within(form).queryByRole('radiogroup', { name: 'Ghi điểm lên Classroom' })).toBeNull()
    expect(within(form).getByText(/Google không cho Cortex ghi điểm/)).toBeInTheDocument()
  })

  it('says a student handed in again and what the earlier grade was', async () => {
    server({ 'GET /session': CLASS_STAFF, 'GET /classes/c1/assignments': WORKS, 'GET /grading': LIST,
      'GET /grading/g1': { ...READ, previous: [{ status: 'approved', final: { total: 7, max_points: 10 }, decided_by: 'staff:owner', decided_at: '2026-11-20T03:00:00Z', written: true }] } })
    renderApp(PAGE)
    expect(await screen.findByText(/Học sinh đã nộp lại/)).toHaveTextContent('đã duyệt 7 / 10 (đã ghi lên Classroom)')
  })
})
