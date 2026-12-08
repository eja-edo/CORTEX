import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { AttendanceRoll } from '../api/types'
import { OWNER, TEACHER, dayRoutes, renderApp, server } from '../test/harness'

const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: 'Google của cô Lan', account_id: 'g1', linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'x', folder_url: null, owned: true, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 0, failed: 0, waiting: 0, held: 0 },
  classroom: null, grader_sandbox_id: null, policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: false,
  grading: { assignments: 0, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const ZERO = { marked: 0, present: 0, late: 0, absent: 0, excused: 0, rate: null }
const ROLL: AttendanceRoll = { session: { id: 'd1', title: 'Buổi 5' }, summary: { ...ZERO, students: 3 }, students: [
  { id: 's1', name: 'Nguyễn Minh An', active: true, status: null, note: null, marked_at: null },
  { id: 's2', name: 'Trần Bảo Châu', active: true, status: 'absent', note: 'ốm', marked_at: '2026-11-20T02:00:00Z' },
  { id: 's3', name: 'Lê Gia Huy', active: true, status: null, note: null, marked_at: null }] }
const TAB = '/classes/c1/sessions/d1?tab=attendance'
const base = (extra: Record<string, unknown> = {}) => server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, ...dayRoutes(), 'GET /sessions/d1/attendance': ROLL, ...extra })

describe('Điểm danh trong buổi học (Q2)', () => {
  it('marks everyone not marked yet as here, keeps the one already absent, and sends only what changed', async () => {
    const s = base({ 'PUT /sessions/d1/attendance': (b: { marks: { student_id: string; status: string }[] }) => ({ ...ROLL,
      students: ROLL.students.map((r) => ({ ...r, status: b.marks.find((x) => x.student_id === r.id)?.status ?? r.status })) }) })
    renderApp(TAB)
    const list = await screen.findByRole('list', { name: 'Danh sách điểm danh' })
    expect(screen.getByLabelText('Tóm tắt điểm danh')).toHaveTextContent('Chưa điểm danh 2')
    await userEvent.click(screen.getByRole('button', { name: /Có mặt tất cả/ }))
    expect(within(within(list).getByRole('radiogroup', { name: 'Điểm danh Trần Bảo Châu' })).getByRole('radio', { name: 'Vắng' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(within(list).getByRole('radiogroup', { name: 'Điểm danh Lê Gia Huy' })).getByRole('radio', { name: 'Đi muộn' }))
    await userEvent.click(screen.getByRole('button', { name: 'Lưu điểm danh (2)' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ marks: [
      { student_id: 's1', status: 'present', note: null }, { student_id: 's3', status: 'late', note: null }] }))
    expect(await screen.findByText('Đã lưu điểm danh.')).toBeInTheDocument()
  })

  it('takes a mark back and keeps a note', async () => {
    const s = base({ 'PUT /sessions/d1/attendance': ROLL })
    renderApp(TAB)
    await screen.findByRole('list', { name: 'Danh sách điểm danh' })
    await userEvent.type(screen.getByLabelText('Ghi chú cho Trần Bảo Châu'), ', mẹ báo')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ điểm danh Trần Bảo Châu' }))
    await userEvent.click(screen.getByRole('button', { name: 'Lưu điểm danh (1)' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ marks: [{ student_id: 's2', status: null, note: 'ốm, mẹ báo' }] }))
  })

  it('shows the roll without buttons to someone who may not change the class', async () => {
    base({ 'GET /session': { ...TEACHER, permissions: TEACHER.permissions.filter((p) => p !== 'classes.edit') } })
    renderApp(TAB)
    await screen.findByRole('list', { name: 'Danh sách điểm danh' })
    expect(screen.getByText('Vắng')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Lưu điểm danh/ })).toBeNull()
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })

  it('shows each day\'s roll in the class\'s list of days', async () => {
    const days = { class: { id: 'c1', name: 'Lớp A1' }, in_classroom: false, unsorted: { lessons: [], assignments: [], classroom_works: [] },
      items: [{ id: 'd1', title: 'Buổi 5', held_on: '2026-11-20', in_classroom: false, lessons: 0, works: 0, created_at: '2026-11-20T01:00:00Z',
        attendance: { marked: 3, present: 2, late: 0, absent: 1, excused: 0, rate: 66.7 } }] }
    server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, 'GET /classes/c1/sessions': days, 'GET /lessons?class_id=c1': { limit: 100, can_upload: false, max_mb: 500, classes: [], items: [] } })
    renderApp('/classes/c1')
    const row = (await screen.findByRole('link', { name: 'Buổi 5' })).closest('li')!
    expect(within(row).getByText('2/3')).toBeInTheDocument()
  })
})
