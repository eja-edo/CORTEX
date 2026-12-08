import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { DayPractice, PracticeQuestion, QuestionSpec } from '../api/types'
import { EMPTY_SPEC } from '../components/QuestionEditor'
import { OWNER, dayRoutes, renderApp, server } from '../test/harness'

/* WP69 — the "Luyện tập" tab of a lesson day: the question sets tied to it, written once and tied to the matching day of other classes. */
const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: 'Google', account_id: 'g1', linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'x', folder_url: null, owned: true, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 0, failed: 0, waiting: 0, held: 0 },
  classroom: null, grader_sandbox_id: null, policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: false,
  grading: { assignments: 0, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const spec = (over: Partial<QuestionSpec>): QuestionSpec => ({ ...EMPTY_SPEC, ...over })
const Q = (id: string, s: QuestionSpec, pct: number | null, asked = 0): PracticeQuestion => ({ id, spec: s, origin: 'teacher', version: 1, rate: { asked, right: 0, pct } })
const ROW = { topic: null, created_by: 'owner', created_at: '2026-12-01T02:00:00Z', archived: false, classes: 1 }
const PRACTICE: DayPractice = { session: { id: 'd1', title: 'Buổi 5' }, video_questions: 3, suggested: [{ ...ROW, id: 'set9', name: 'Ôn Buổi 5 (lớp A2)', questions: 6, classes: 1 }],
  sets: [{ ...ROW, id: 'set1', name: 'Hiện tại đơn', editable: true, questions: [
    Q('pq1', spec({ prompt: 'He đi với từ nào?', options: ['go', 'goes'], correct: [1] }), 40, 10), Q('pq2', spec({ kind: 'fill', prompt: 'She ___ tennis.', accept: ['plays'] }), null)] }] }
const TAB = '/classes/c1/sessions/d1?tab=practice'
const base = (extra: Record<string, unknown> = {}) => server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, ...dayRoutes(), 'GET /sessions/d1/practice': PRACTICE, ...extra })

describe('Luyện tập của buổi', () => {
  it('lists the day\'s sets with how the class answers each question, and the recording questions that count too', async () => {
    base()
    renderApp(TAB)
    const set = await screen.findByRole('region', { name: 'Bộ câu Hiện tại đơn' })
    expect(within(set).getByText('Đúng ngay 40% · 10 lượt')).toBeInTheDocument()
    expect(within(set).getByText('Chưa có em nào làm')).toBeInTheDocument()
    expect(screen.getByText(/3 câu hỏi trong video đã công bố/)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Luyện tập/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('adds a question to a set with the shared editor, without the lead-in a recording has', async () => {
    const s = base({ 'POST /question-sets/set1/questions': { id: 'pq3' } })
    renderApp(TAB)
    await userEvent.click(within(await screen.findByRole('region', { name: 'Bộ câu Hiện tại đơn' })).getByRole('button', { name: 'Thêm câu' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.queryByLabelText('Lời dẫn')).toBeNull()
    await userEvent.type(dialog.getByLabelText('Câu hỏi'), 'I ___ a student.')
    await userEvent.selectOptions(dialog.getByLabelText('Dạng câu hỏi'), 'fill')
    await userEvent.type(dialog.getByLabelText(/Đáp án được chấp nhận/), 'am')
    await userEvent.click(dialog.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.posted('/question-sets/set1/questions')).toHaveLength(1))
    expect(s.posted('/question-sets/set1/questions')[0].body).toMatchObject({ spec: { kind: 'fill', prompt: 'I ___ a student.', accept: ['am'], lead: '', follow: '' } })
  })

  it('swaps a shared set the teacher may not change for their own copy', async () => {
    const shared = { ...PRACTICE, suggested: [], sets: [{ ...PRACTICE.sets[0], editable: false, classes: 3 }] }
    const s = base({ 'GET /sessions/d1/practice': shared, 'POST /question-sets/set1/copy': { ...ROW, id: 'set2', name: 'Hiện tại đơn (bản riêng)', questions: 2, classes: 0 },
      'POST /sessions/d1/practice/sets': { ok: true }, 'DELETE /sessions/d1/practice/sets/set1': { ok: true } })
    renderApp(TAB)
    const set = await screen.findByRole('region', { name: 'Bộ câu Hiện tại đơn' })
    expect(within(set).queryByRole('button', { name: 'Thêm câu' })).toBeNull()
    expect(within(set).queryByRole('button', { name: /Sửa câu/ })).toBeNull()
    await userEvent.click(within(set).getByRole('button', { name: 'Tạo bản riêng' }))
    await waitFor(() => expect(s.calls.some((c) => c.method === 'DELETE' && c.path === '/sessions/d1/practice/sets/set1')).toBe(true))
    expect(s.posted('/sessions/d1/practice/sets')[0].body).toEqual({ set_id: 'set2' })
  })

  it('ties a set used for the same day in another class in one click, or a new one', async () => {
    const s = base({ 'POST /sessions/d1/practice/sets': { ok: true }, 'GET /question-sets': { sets: [] }, 'POST /question-sets': { ...ROW, id: 'set5', name: 'Ôn tập Buổi 5', questions: 0, classes: 0 } })
    renderApp(TAB)
    await userEvent.click(within(await screen.findByRole('region', { name: 'Gợi ý' })).getByRole('button', { name: 'Gắn' }))
    await waitFor(() => expect(s.posted('/sessions/d1/practice/sets')[0]?.body).toEqual({ set_id: 'set9' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gắn bộ câu' }))
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.click(dialog.getByRole('button', { name: 'Tạo và gắn' }))
    await waitFor(() => expect(s.posted('/sessions/d1/practice/sets')).toHaveLength(2))
    expect(s.posted('/question-sets')[0].body).toEqual({ name: 'Ôn tập Buổi 5' })
    expect(s.posted('/sessions/d1/practice/sets')[1].body).toEqual({ set_id: 'set5' })
  })
})
