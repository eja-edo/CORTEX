import { onlineManager } from '@tanstack/react-query'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { fail, renderApp, server } from '../test/harness'
import { backTo, type ClassDetail, type StudentClass, type StudentMe } from './api'

const ME: StudentMe = { name: 'Nguyễn An', email: 'an@hs.vn', centre: 'Trung tâm Minh Khai', timezone: 'Asia/Ho_Chi_Minh', csrf: 'student-csrf' }
const SIGNED_OUT = fail(401, { code: 'STUDENT_SIGNED_OUT' })
const SUMMARY = { given: 4, done: 2, late: 0, missing: 1, graded: 1, average: 80 }
const CLASS: StudentClass = { id: 'c1', name: 'Tiếng Anh 6A', summary: SUMMARY, due_soon: 1 }
const DETAIL: ClassDetail = {
  materials: [{ id: 'm1', name: 'Từ vựng.png', size: 2048, kind: 'image', at: '2026-11-20T03:00:00Z', day_id: 'd1' }],
  on_classroom: true, days: [{ id: 'd1', title: 'Buổi 1: Thì hiện tại', held_on: '2026-11-20' }],
  lessons: [{ id: 'l1', name: 'buoi1.mp4', at: '2026-11-20T03:00:00Z', day_id: 'd1', media: 'video',
    recap: { summary: 'Lớp học thì hiện tại.', sections: [{ title: 'Công thức', points: ['S + V'] }], topics: [], homework: [{ task: 'Bài 3 trang 45', due: null }] } }],
  class: { id: 'c1', name: 'Tiếng Anh 6A' }, synced_at: '2026-11-23T01:00:00Z', summary: SUMMARY, due_soon: 1, notes_shown: true,
  works: [
    { id: 'w1', title: 'Bài 1', due: '2026-11-21T10:00:00Z', max_points: 10, state: 'graded', late: false, score: 8, link: 'https://classroom.google.com/s1',
      day: { id: 'd1', title: 'Buổi 1: Thì hiện tại', held_on: '2026-11-20' } },
    { id: 'w2', title: 'Bài 2', due: '2026-11-24T10:00:00Z', max_points: 10, state: 'turned_in', late: false, score: null, link: null, day: null },
    { id: 'w3', title: 'Bài 3', due: '2026-11-22T10:00:00Z', max_points: null, state: 'missing', late: false, score: null, link: 'https://classroom.google.com/s3', day: null },
    { id: 'w4', title: 'Bài 4', due: '2026-11-25T10:00:00Z', max_points: null, state: 'open', late: false, score: null, link: null, day: null },
  ],
  notes: [{ id: 'n1', kind: 'praise', note: 'Em An phát âm tốt', lesson: 'buoi1.mp4', at: '2026-11-20T03:00:00Z', day: 'Buổi 1: Thì hiện tại' }],
}

describe('Cổng học sinh', () => {
  it('sends a signed-out student to sign in with Google, and only through our own start link', async () => {
    const s = server({ 'GET /api/student/session': SIGNED_OUT })
    renderApp('/student')
    const google = await screen.findByRole('link', { name: 'Đăng nhập bằng Google' })
    expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' })).toHaveAttribute('href', '/privacy')  // WP67: a student reads what they agree to
    expect(google).toHaveAttribute('href', '/api/student/auth/start')
    expect(s.calls.every((c) => c.path.startsWith('/api/student'))).toBe(true)  // nothing of the console's API is touched
  })

  it('keeps the lesson a Classroom post links to through signing in, then opens on it', async () => {
    const cid = '01a207bc-ff49-79c1-9d3a-33027d99f71e', older = '01a20b37-8cbd-794b-b3a1-23823fa61de5', newer = '01a20b37-8cbd-794b-b3a1-23823fa61de6'
    const link = `/classes/${cid}?lesson=${older}`
    server({ 'GET /api/student/session': SIGNED_OUT })
    const out = renderApp(`/student${link}`)
    expect(await screen.findByRole('link', { name: 'Đăng nhập bằng Google' })).toHaveAttribute('href', `/api/student/auth/start?next=${encodeURIComponent(link)}`)
    out.unmount()
    const two = { ...DETAIL, class: { id: cid, name: 'Tiếng Anh 6A' },
      lessons: [{ ...DETAIL.lessons[0], id: newer, name: 'buoi2.mp4', at: '2026-11-27T03:00:00Z' }, { ...DETAIL.lessons[0], id: older }] }
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [{ ...CLASS, id: cid }] }, [`GET /api/student/classes/${cid}`]: two })
    renderApp(`/student${link}`)  // where the server sends them back after Google
    expect(await screen.findByLabelText('Video buoi1.mp4')).toHaveAttribute('src', `/api/student/lessons/${older}/media`)  // that lesson, not the newest
  })

  it('takes a place to come back to only when it is plainly a page of a class', () => {
    const cid = '01a207bc-ff49-79c1-9d3a-33027d99f71e'
    expect(backTo(`/classes/${cid}?lesson=x1`)).toBe(`/classes/${cid}?lesson=x1`)
    for (const ok of ['/practice', `/practice/${cid}`]) expect(backTo(ok)).toBe(ok)
    for (const bad of [null, '', 'https://evil.example', '//evil.example', '/admin', `/classes/${cid}#x`, '/classes/c1', '/practice/c1', '/practice/../admin']) expect(backTo(bad)).toBe('')
  })

  it('explains why Google sign-in did not let them in', async () => {
    server({ 'GET /api/student/session': SIGNED_OUT })
    renderApp('/student/sign-in?error=NO_ACCOUNT')
    expect(await screen.findByRole('alert')).toHaveTextContent('chưa thêm tài khoản Google này')
  })

  it('lists the student\'s classes with what is missing and what is due soon', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS, { ...CLASS, id: 'c2', name: 'Tiếng Anh 6B', due_soon: 0, summary: { ...SUMMARY, missing: 0 } }] } })
    renderApp('/student')
    const list = await screen.findByRole('list', { name: 'Lớp của em' })
    expect(within(list).getByText('Tiếng Anh 6A')).toBeInTheDocument()
    expect(within(list).getByText('1 bài thiếu')).toBeInTheDocument()
    expect(within(list).getByText('1 sắp tới hạn')).toBeInTheDocument()
    expect(screen.getAllByText('Trung tâm Minh Khai')).toHaveLength(2)  // the side bar, and the bar a phone shows instead
  })

  it('opens the class straight away when the student has only one', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL })
    renderApp('/student')
    expect(await screen.findByRole('list', { name: /Buổi 1: Thì hiện tại/ })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Lớp của em' })).toBeNull()
  })

  it('opens on the newest lesson with its recording and recap, beside the lessons of each day', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL })
    renderApp('/student/classes/c1')
    const day = await screen.findByRole('list', { name: /Buổi 1: Thì hiện tại/ })
    expect(within(day).getByRole('button', { name: /buoi1.mp4/ })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('Video buoi1.mp4')).toHaveAttribute('src', '/api/student/lessons/l1/media')
    const view = screen.getByRole('article', { name: 'Bài giảng đang xem' })
    for (const x of ['Lớp học thì hiện tại.', 'S + V', 'Bài 3 trang 45']) expect(within(view).getByText(x)).toBeInTheDocument()
  })

  it('changes the lesson from the list and keeps it and the tab in the address', async () => {
    const two = { ...DETAIL, lessons: [...DETAIL.lessons, { ...DETAIL.lessons[0], id: 'l0', name: 'cu.mp4', at: '2026-11-13T03:00:00Z', day_id: null, recap: null }] }
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': two })
    renderApp('/student/classes/c1')
    await userEvent.click(await screen.findByRole('button', { name: /cu.mp4/ }))
    expect(screen.getByLabelText('Video cu.mp4')).toBeInTheDocument()
    expect(screen.queryByLabelText('Video buoi1.mp4')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /Bài tập/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Bài giảng/ }))
    expect(screen.getByLabelText('Video cu.mp4')).toBeInTheDocument()
  })

  it('reads a document of the lesson in the page, from our own address', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL })
    renderApp('/student/classes/c1')
    await userEvent.click(within(await screen.findByRole('region', { name: 'Tài liệu của buổi' })).getByRole('button', { name: /Từ vựng.png/ }))
    expect(screen.getByRole('tab', { name: /Tài liệu/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('img', { name: 'Từ vựng.png' })).toHaveAttribute('src', '/api/student/materials/m1/file')
    expect(screen.getByRole('link', { name: 'Tải về' })).toHaveAttribute('href', '/api/student/materials/m1/file?download=true')
  })

  it('lists the work in one table, what is left to do first, with its state, and the results with every grade and the approved remarks', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL })
    renderApp('/student/classes/c1')
    await userEvent.click(await screen.findByRole('tab', { name: /Bài tập/ }))
    const rows = within(screen.getByRole('list', { name: 'Bài tập của lớp' })).getAllByRole('listitem')
    expect(rows).toHaveLength(4)  // one list, what is left first: Bài 3 (overdue), Bài 4 (open), then the two handed in
    expect(within(rows[0]).getByText('Chưa nộp, quá hạn')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Chưa nộp')).toBeInTheDocument()
    expect(rows.slice(2).map((r) => r.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Bài 1')]))
    expect(screen.getByText('Bài 1').closest('a')).toHaveAttribute('href', 'https://classroom.google.com/s1')
    await userEvent.click(screen.getByRole('tab', { name: 'Kết quả' }))
    expect(screen.getByText('80%')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Điểm từng bài' })).getByText('Bài 1')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Nhận xét của giáo viên' })).getByText('Em An phát âm tốt')).toBeInTheDocument()
  })

  it('shows the class\'s work to a student who is not in Classroom, and never says it was handed in', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': { ...DETAIL, on_classroom: false, synced_at: null, lessons: [], days: [],
      summary: { given: 0, done: 0, late: 0, missing: 0, graded: 0, average: null }, works: [{ ...DETAIL.works[1], state: 'given' }] } })
    renderApp('/student/classes/c1')
    expect(await screen.findByText('Lớp chưa có bài giảng nào.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /Bài tập/ }))
    const row = within(screen.getByRole('list', { name: 'Bài tập của lớp' })).getByText('Bài 2').closest('li')!
    expect(within(row).getByText('Đã giao')).toBeInTheDocument()
    expect(screen.queryByText(/Em đã nộp hết bài/)).toBeNull()
    expect(screen.getByText(/Em chưa có trong lớp trên Google Classroom/)).toBeInTheDocument()
  })

  it('leaves the remarks out when the class does not show them', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': { ...DETAIL, notes_shown: false, notes: [] } })
    renderApp('/student/classes/c1')
    await userEvent.click(await screen.findByRole('tab', { name: 'Kết quả' }))
    expect(screen.queryByRole('region', { name: 'Nhận xét của giáo viên' })).toBeNull()
  })

  it('has a side bar with the student\'s classes that marks the one open, and nothing of the console\'s menu', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL })
    renderApp('/student')
    const nav = await screen.findByRole('navigation', { name: 'Điều hướng' })
    expect(within(nav).getByRole('link', { name: 'Lớp của em' })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(await within(nav).findByRole('link', { name: /Tiếng Anh 6A/ }))
    expect(await screen.findByRole('tab', { name: /Bài giảng/ })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: /Tiếng Anh 6A/ })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getAllByRole('link')).toHaveLength(5)  // Lớp của em, Lịch học, Điểm danh, Ôn tập, and the class
    expect(within(nav).getByRole('link', { name: 'Điểm danh' })).toHaveAttribute('href', '/student/attendance')
  })

  it('signs out with the student page\'s own CSRF token', async () => {
    let out = false
    const s = server({ 'GET /api/student/session': () => (out ? SIGNED_OUT : ME), 'GET /api/student/classes': { classes: [] },
      'DELETE /api/student/session': () => { out = true; return { ok: true } } })
    renderApp('/student')
    await userEvent.click(await screen.findByRole('button', { name: 'Đăng xuất' }))
    expect(await screen.findByRole('link', { name: 'Đăng nhập bằng Google' })).toBeInTheDocument()
    expect(s.calls.find((c) => c.method === 'DELETE')?.csrf).toBe('student-csrf')
  })
})

describe('Điểm danh trong cổng học sinh (Q2)', () => {
  it('opens from the menu and shows the student\'s own days and counts', async () => {
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/attendance': { classes: [
      { id: 'c1', name: 'Tiếng Anh 6A', summary: { marked: 4, present: 2, late: 1, absent: 1, excused: 0, rate: 75 }, days: [
        { id: 'd2', title: 'Buổi 2', held_on: '2026-11-27', status: 'absent' }, { id: 'd1', title: 'Buổi 1: Thì hiện tại', held_on: '2026-11-20', status: 'late' }] },
      { id: 'c2', name: 'Toán 6', summary: { marked: 0, present: 0, late: 0, absent: 0, excused: 0, rate: null }, days: [] }] } })
    renderApp('/student')
    await userEvent.click(await screen.findByRole('link', { name: 'Điểm danh' }))
    const one = await screen.findByRole('region', { name: 'Điểm danh lớp Tiếng Anh 6A' })
    expect(within(one).getByText('75%')).toBeInTheDocument()
    expect(within(one).getByText('Em đi học 3 trên 4 buổi đã điểm danh (tính cả đi muộn).')).toBeInTheDocument()
    const days = within(one).getByRole('list', { name: 'Các buổi đã điểm danh lớp Tiếng Anh 6A' })
    expect(within(days).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Buổi 227/11/2026Vắng', 'Buổi 1: Thì hiện tại20/11/2026Đi muộn'])
    expect(within(screen.getByRole('region', { name: 'Điểm danh lớp Toán 6' })).getByText('Chưa có buổi nào được điểm danh trong lớp này.')).toBeInTheDocument()
  })
})

describe('Lịch học của em', () => {
  it('shows one week at a time, marks a lesson called off and links only an https place', async () => {
    const lesson = { class_id: 'c1', class_name: 'Tiếng Anh 6A', slot_date: '2026-12-09', date: '2026-12-09', start_min: 1110, minutes: 90, status: 'regular', note: null, place: 'https://meet.google.com/abc' }
    server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/schedule': { today: '2026-12-09', weeks: 2, items: [lesson,
      { ...lesson, slot_date: '2026-12-16', date: '2026-12-16', status: 'cancelled', note: 'Cô bận' }] } })
    renderApp('/student/schedule')
    const grid = await screen.findByRole('group', { name: 'Lịch tuần của em' })
    expect(screen.getByRole('button', { name: 'Tuần trước' })).toBeDisabled()
    await userEvent.click(within(grid).getByRole('button', { name: 'Tiếng Anh 6A, Thứ Tư 18:30–20:00' }))
    const box = screen.getByRole('dialog', { name: 'Tiếng Anh 6A' })
    expect(within(box).getByRole('link', { name: 'Vào học trực tuyến' })).toHaveAttribute('href', 'https://meet.google.com/abc')
    await userEvent.click(within(box).getAllByRole('button', { name: 'Đóng' })[0])
    await userEvent.click(screen.getByRole('button', { name: 'Tuần sau' }))
    expect(screen.getByRole('button', { name: 'Tuần sau' })).toBeDisabled()
    const off = screen.getByRole('region', { name: '16/12/2026' })  // the phone's list of the same week
    expect(off).toHaveTextContent('Nghỉ')
    expect(off).toHaveTextContent('Cô bận')
    expect(within(off).queryByRole('link', { name: 'Vào học trực tuyến' })).toBeNull()
  })
})

describe('Những chỗ học sinh vướng khi dùng thử (08/12/2026)', () => {
  const routes = (extra: Record<string, unknown> = {}) => server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL, ...extra })

  it('opens the newest lesson day, not the file uploaded last', async () => {
    const loose = { ...DETAIL.lessons[0], id: 'l9', name: 'phu-dao.mp3', at: '2026-12-01T03:00:00Z', day_id: null, recap: null }
    routes({ 'GET /api/student/classes/c1': { ...DETAIL, lessons: [loose, ...DETAIL.lessons] } })
    renderApp('/student/classes/c1')
    expect(await screen.findByLabelText('Video buoi1.mp4')).toBeInTheDocument()
  })

  it('puts the newest grade first with its date', async () => {
    routes({ 'GET /api/student/classes/c1': { ...DETAIL, works: [DETAIL.works[0], { ...DETAIL.works[0], id: 'w9', title: 'Bài mới', due: '2026-11-28T10:00:00Z', day: null }] } })
    renderApp('/student/classes/c1?tab=results')
    const rows = within(await screen.findByRole('region', { name: 'Điểm từng bài' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Bài mới')
    expect(rows[0]).toHaveTextContent('28/11')
    expect(rows[1]).toHaveTextContent('21/11')
  })

  it('says today\'s lessons and what is left to hand in, on the home page', async () => {
    const todo = [{ id: 'w4', title: 'Bài sắp hạn', due: '2026-12-10T10:00:00Z', state: 'open' }, { id: 'w3', title: 'Bài quá hạn', due: '2026-12-01T10:00:00Z', state: 'missing' }]
    routes({ 'GET /api/student/classes': { classes: [{ ...CLASS, todo }, { ...CLASS, id: 'c2', name: 'Toán 6' }] }, 'GET /api/student/practice': { classes: [{ id: 'c1', name: 'a', round: { id: 'r', total: 5, done: 2, minutes: 3 } }] },
      'GET /api/student/schedule': { today: '2026-12-09', weeks: 2, items: [{ class_id: 'c1', class_name: 'Tiếng Anh 6A', slot_date: '2026-12-09', date: '2026-12-09', start_min: 1110, minutes: 90, status: 'regular', note: null, place: 'Phòng 2' }] } })
    renderApp('/student')
    const today = await screen.findByRole('region', { name: 'Hôm nay' })
    expect(await within(today).findByText('18:30–20:00')).toBeInTheDocument()
    const rows = within(within(today).getByRole('list', { name: 'Bài cần nộp' })).getAllByRole('link')
    expect(rows[0]).toHaveTextContent('Bài quá hạn')
    expect(rows[1]).toHaveAttribute('href', '/student/classes/c1?tab=works')
    expect(await within(today).findByRole('link', { name: /còn 3 câu/ })).toHaveAttribute('href', '/student/practice')
  })

  it('says when the network is gone, and takes it back when it returns', async () => {
    routes()
    renderApp('/student/classes/c1')
    await screen.findByLabelText('Video buoi1.mp4')
    act(() => onlineManager.setOnline(false))
    expect(screen.getByText(/Đang mất mạng/)).toBeInTheDocument()
    act(() => onlineManager.setOnline(true))
    expect(screen.queryByText(/Đang mất mạng/)).toBeNull()
  })

  it('says at once that a class cannot be opened, with a way back', async () => {
    const s = routes({ 'GET /api/student/classes/nope': fail(404, { code: 'NOT_FOUND' }) })
    renderApp('/student/classes/nope')
    expect(await screen.findByText('Không mở được lớp này.')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Về Lớp của em' }).length).toBeGreaterThan(0)
    expect(s.calls.filter((c) => c.path === '/api/student/classes/nope')).toHaveLength(1)
  })
})

describe('Màn bài giảng, điểm danh và hôm nay trên điện thoại', () => {
  const routes = (extra: Record<string, unknown> = {}) => server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [CLASS] }, 'GET /api/student/classes/c1': DETAIL, ...extra })

  it('names a recording by its lesson day, and says when there is nothing to play', async () => {
    routes({ 'GET /api/student/classes/c1': { ...DETAIL, lessons: [{ ...DETAIL.lessons[0], media: null }] } })
    renderApp('/student/classes/c1')
    const view = await screen.findByRole('article', { name: 'Bài giảng đang xem' })
    expect(within(view).getByRole('heading', { level: 2 })).toHaveTextContent('Buổi 1: Thì hiện tại')
    expect(view).toHaveTextContent('Học ngày 20/11/2026 · buoi1.mp4')
    expect(view).toHaveTextContent('chưa có bản ghi để xem')
    expect(within(view).queryByRole('button', { name: 'Chọn buổi khác' })).toBeNull()  // one lesson: nothing else to choose
  })

  it('keeps today to one line on a class page until it is opened', async () => {
    routes({ 'GET /api/student/classes': { classes: [{ ...CLASS, todo: [{ id: 'w3', title: 'Bài quá hạn', due: '2026-12-01T10:00:00Z', state: 'missing' }] }] },
      'GET /api/student/schedule': { today: '2026-12-09', weeks: 1, items: [] } })
    renderApp('/student/classes/c1')
    const line = await screen.findByRole('button', { name: /Hôm nay không có buổi học · 1 bài cần nộp/ })
    expect(screen.queryByRole('list', { name: 'Bài cần nộp' })).toBeNull()
    await userEvent.click(line)
    expect(screen.getByRole('list', { name: 'Bài cần nộp' })).toHaveTextContent('Bài quá hạn')
  })

  it('offers the recording of a day the student missed', async () => {
    routes({ 'GET /api/student/attendance': { classes: [{ id: 'c1', name: 'Tiếng Anh 6A', summary: { marked: 2, present: 1, late: 0, absent: 1, excused: 0, rate: 50 }, days: [
      { id: 'd2', title: 'Buổi 2', held_on: '2026-11-27', status: 'absent', recording: 'l2' }, { id: 'd1', title: 'Buổi 1', held_on: '2026-11-20', status: 'present', recording: 'l1' }] }] } })
    renderApp('/student/attendance')
    const links = await screen.findAllByRole('link', { name: 'Xem bù' })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/student/classes/c1?lesson=l2')
  })
})
