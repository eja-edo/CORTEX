import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderApp, server } from '../test/harness'
import type { ClassPractice, QuizState } from './api'

/* WP69 — ôn tập in the student portal: today's round on the class page, one question at a time, the answer sent by its place in the round. */
const ME = { name: 'An', email: 'an@hs.vn', centre: 'Trung tâm', timezone: 'Asia/Ho_Chi_Minh', csrf: 'student-csrf' }
const SUMMARY = { given: 0, done: 0, late: 0, missing: 0, graded: 0, average: null }
const DETAIL = { materials: [], on_classroom: true, days: [], lessons: [], class: { id: 'c1', name: 'Lớp A' }, synced_at: null, summary: SUMMARY, due_soon: 0, notes_shown: false, works: [], notes: [] }
const DAY = { id: 'd1', title: 'Buổi 1 · Hiện tại đơn' }
const ROUND: ClassPractice = { class: { id: 'c1', name: 'Lớp A' }, round: { id: 'r1', minutes: 2, done: 0 }, days: [{ ...DAY, rate: 0.6 }], items: [
  { n: 0, kind: 'single', prompt: 'He đi với từ nào?', max_tries: 2, options: ['go', 'goes'], left: [], day: DAY, state: null },
  { n: 1, kind: 'fill', prompt: 'She ___ (play) tennis.', max_tries: 2, options: [], left: [], day: DAY, state: null }] }
const right = (choice: number[], text = ''): QuizState => ({ answer: { choice, truth: null, text }, correct: true, tries: 1, done: true, solution: { choice, truth: null, text, explanation: 'Ngôi ba số ít.' } })
const base = (extra: Record<string, unknown> = {}) => server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [] }, 'GET /api/student/classes/c1': DETAIL,
  'GET /api/student/practice': { classes: [{ id: 'c1', name: 'Lớp A', round: { id: 'r1', total: 2, done: 0, minutes: 2 } }] }, ...extra })

describe('Ôn tập của học sinh', () => {
  it('shows today\'s round on the class page and in the menu, with no set hour', async () => {
    base()
    renderApp('/student/classes/c1')
    expect(await screen.findByText(/Ôn tập hôm nay: 2 câu, khoảng 2 phút/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Bắt đầu ôn' })).toHaveAttribute('href', '/student/practice/c1')
    expect(within(screen.getByRole('navigation', { name: 'Điều hướng' })).getByRole('link', { name: 'Ôn tập' })).toHaveAttribute('href', '/student/practice')
  })

  it('asks one question at a time, sends each by its place in the round, and ends with how it went', async () => {
    const s = base({ 'GET /api/student/practice/c1': ROUND,
      'POST /api/student/practice/rounds/r1/items/0/answer': { state: right([1]) }, 'POST /api/student/practice/rounds/r1/items/1/answer': { state: right([], 'plays') } })
    renderApp('/student/practice/c1')
    let form = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(screen.getByText('Buổi 1 · Hiện tại đơn', { selector: 'b' })).toBeInTheDocument()
    expect(form.getByText('Câu 1/2')).toBeInTheDocument()
    await userEvent.click(form.getByRole('radio', { name: 'goes' }))
    await userEvent.click(form.getByRole('button', { name: 'Trả lời' }))
    expect(await form.findByText('Đúng rồi!')).toBeInTheDocument()
    expect(s.posted('/api/student/practice/rounds/r1/items/0/answer')[0]).toMatchObject({ body: { choice: [1] }, csrf: 'student-csrf' })
    await userEvent.click(form.getByRole('button', { name: 'Xem tiếp' }))
    form = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    await userEvent.type(form.getByRole('textbox', { name: 'Điền vào chỗ trống' }), 'plays')
    await userEvent.click(form.getByRole('button', { name: 'Trả lời' }))
    await userEvent.click(await form.findByRole('button', { name: 'Xem tiếp' }))
    expect(await screen.findByText('Em đã xong lượt ôn hôm nay')).toBeInTheDocument()
    expect(screen.getByText(/Đúng ngay lần đầu 2\/2 câu/)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Tiến độ lượt ôn' })).toHaveAttribute('aria-valuenow', '2')
  })

  it('says so when there is nothing to practise today', async () => {
    base({ 'GET /api/student/practice/c1': { ...ROUND, round: null, items: [], days: [] } })
    renderApp('/student/practice/c1')
    expect(await screen.findByText(/Hôm nay em chưa có câu nào cần ôn/)).toBeInTheDocument()
  })
})
