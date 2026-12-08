import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { OWNER, renderApp, server } from '../test/harness'
import { addDays, businessDay, lessonTime, minuteOfDay, weekdayOf } from '../components/format'
import type { TimetableLesson } from '../api/types'

const TODAY = businessDay()
const LESSON: TimetableLesson = { class_id: 'c1', class_name: 'Lớp A1', date: TODAY, start_min: 1110, minutes: 90, place: 'Phòng 2', status: 'regular', note: null,
  slot_id: 'sl1', slot_date: TODAY, change_id: null, session_id: null }
const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb1', active: true, linked: true, owned: false, can_grade: false, has_webhook: false, classroom: null,
  policy: { recap_mode: 'review', grading_mode: 'manual' }, lessons: { done: 0, failed: 0, waiting: 0, held: 0 }, students: { sees_notes: true } }
const WEEK = { today: TODAY, classes: [{ id: 'c1', name: 'Lớp A1' }], items: [LESSON] }

describe('Lịch học', () => {
  it('counts weekdays from Monday and writes a lesson\'s hours', () => {
    expect([weekdayOf('2026-12-07'), weekdayOf('2026-12-13'), addDays('2026-12-30', 3)]).toEqual([0, 6, '2027-01-02'])
    expect([lessonTime(1110, 90), minuteOfDay('18:30'), minuteOfDay('')]).toEqual(['18:30–20:00', 1110, null])
  })

  it('shows the week and calls off one lesson with a word to the students', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /schedule': WEEK, 'PUT /classes/c1/schedule-changes': { change_id: 'ch1' } })
    renderApp('/schedule')
    await userEvent.click(await screen.findByRole('button', { name: /Lớp A1/ }))
    const dialog = screen.getByRole('dialog', { name: 'Lớp A1' })
    expect(dialog).toHaveTextContent('18:30–20:00')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cho nghỉ' }))
    await userEvent.type(within(dialog).getByLabelText('Lời nhắn cho học sinh'), 'Cô bận')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cho nghỉ buổi này' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ slot_id: 'sl1', date: TODAY, cancelled: true, note: 'Cô bận' }))
  })

  it('changes only the room or link, of that lesson alone', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /schedule': WEEK, 'PUT /classes/c1/schedule-place': { place: 'x' } })
    renderApp('/schedule')
    await userEvent.click(await screen.findByRole('button', { name: /Lớp A1/ }))
    const dialog = screen.getByRole('dialog', { name: 'Lớp A1' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sửa phòng/link' }))
    const box = within(dialog).getByLabelText('Phòng hoặc link học')
    expect(box).toHaveValue('Phòng 2')
    await userEvent.clear(box)
    await userEvent.type(box, ' https://meet.google.com/abc ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ slot_id: 'sl1', date: TODAY, place: 'https://meet.google.com/abc' }))
    expect(await within(dialog).findByRole('button', { name: 'Sửa phòng/link' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('radio')).toBeNull()
  })

  it('opens the lesson day of a lesson that has none yet', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /schedule': WEEK, 'POST /classes/c1/schedule-open': { session_id: 'd9' } })
    renderApp('/schedule')
    await userEvent.click(await screen.findByRole('button', { name: /Lớp A1/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mở buổi học' }))
    await waitFor(() => expect(s.posted('/classes/c1/schedule-open')[0]?.body).toEqual({ slot_id: 'sl1', date: TODAY }))
  })

  it('sets a slot in "Sửa lớp", says which class it falls on, and saves only when the dialog is saved', async () => {
    const other = { id: 'o1', class_id: 'c2', class_name: 'Lớp B2', weekday: 0, start_min: 1080, minutes: 90, place: 'P2', valid_from: '2026-11-02', valid_to: null }
    const s = server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, 'GET /schedule-slots': { today: '2026-12-07', slots: [other] },
      'GET /classes/c1/schedule': { class: CLASS, today: '2026-12-07', slots: [{ id: 'sl1', weekday: 2, start_min: 480, minutes: 60, place: null, valid_from: '2026-11-02', valid_to: null }] },
      'GET /classes/c1/sessions': { class: CLASS, in_classroom: false, items: [], unsorted: { lessons: [], assignments: [], classroom_works: [] } },
      'GET /lessons?class_id=c1': { limit: 100, can_upload: false, max_mb: 500, classes: [], items: [] }, 'GET /google/accounts': { items: [], sandboxes: [] },
      'DELETE /classes/c1/schedule/sl1': { ended: 'sl1' }, 'POST /classes/c1/schedule': { slots: [] } })
    renderApp('/classes/c1')
    await userEvent.click(await screen.findByRole('button', { name: 'Sửa' }))
    expect(screen.queryByRole('button', { name: 'Thêm khung giờ' })).toBeNull()  // not on the class's page, only behind the dialog's own tab
    await userEvent.click(screen.getByRole('tab', { name: 'Lịch học' }))
    expect(await screen.findByRole('note', { name: /Lớp B2, Thứ Hai 18:00–19:30/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm khung giờ' }))
    const row = screen.getByRole('group', { name: 'Khung giờ mới 1' })
    expect(within(row).getByRole('alert')).toHaveTextContent('Trùng giờ với Lớp B2')
    await userEvent.type(within(row).getByLabelText('Phòng hoặc link học'), 'p2')
    expect(within(row).getByRole('alert')).toHaveTextContent('cùng phòng')
    await userEvent.selectOptions(within(row).getByLabelText('Thứ'), '3')
    expect(within(row).queryByRole('alert')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Dừng Thứ Tư 08:00' }))
    expect(s.calls.every((c) => c.method === 'GET')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.posted('/classes/c1/schedule')[0]?.body).toEqual({ weekdays: [3], start_min: 1080, minutes: 90, place: 'p2', valid_from: null, valid_to: null }))
    expect(s.calls.filter((c) => c.method !== 'GET').map((c) => c.method)).toEqual(['DELETE', 'POST'])  // nothing of the class changed: no PATCH
  })

  it('stretches a block by dragging its lower edge and takes it off with ×', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, 'GET /schedule-slots': { today: '2026-12-07', slots: [] },
      'GET /classes/c1/schedule': { class: CLASS, today: '2026-12-07', slots: [{ id: 'sl1', weekday: 2, start_min: 480, minutes: 60, place: 'P1', valid_from: '2026-11-02', valid_to: null }] },
      'GET /classes/c1/sessions': { class: CLASS, in_classroom: false, items: [], unsorted: { lessons: [], assignments: [], classroom_works: [] } },
      'GET /lessons?class_id=c1': { limit: 100, can_upload: false, max_mb: 500, classes: [], items: [] }, 'GET /google/accounts': { items: [], sandboxes: [] },
      'DELETE /classes/c1/schedule/sl1': { ended: 'sl1' }, 'POST /classes/c1/schedule': { slots: [] } })
    renderApp('/classes/c1')
    await userEvent.click(await screen.findByRole('button', { name: 'Sửa' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Lịch học' }))
    const handle = await screen.findByRole('slider', { name: /Lớp A1, Thứ Tư 08:00/ })
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientY: 100 }))
    fireEvent(window, new MouseEvent('pointermove', { clientY: 148 }))  // one hour of the grid
    fireEvent(window, new MouseEvent('pointerup'))
    const row = await screen.findByRole('group', { name: 'Khung giờ mới 1' })
    expect(within(row).getByLabelText('Số phút')).toHaveValue(120)
    fireEvent.keyDown(screen.getByRole('slider', { name: /Lớp A1 \(mới\)/ }), { key: 'ArrowDown' })
    expect(within(row).getByLabelText('Số phút')).toHaveValue(135)
    expect(screen.queryByRole('group', { name: 'Khung giờ mới 2' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Xoá Lớp A1 \(mới\)/ }))
    expect(screen.queryByRole('group', { name: 'Khung giờ mới 1' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Giữ lại Thứ Tư 08:00' }))
    await userEvent.click(screen.getByRole('button', { name: /^Xoá Lớp A1, Thứ Tư/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /classes/c1/schedule/sl1']))
  })

  it('draws a block on empty space by dragging down or up', async () => {
    server({ 'GET /session': OWNER, 'GET /classes': { items: [CLASS] }, 'GET /schedule-slots': { today: '2026-12-07', slots: [] },
      'GET /classes/c1/schedule': { class: CLASS, today: '2026-12-07', slots: [] },
      'GET /classes/c1/sessions': { class: CLASS, in_classroom: false, items: [], unsorted: { lessons: [], assignments: [], classroom_works: [] } },
      'GET /lessons?class_id=c1': { limit: 100, can_upload: false, max_mb: 500, classes: [], items: [] }, 'GET /google/accounts': { items: [], sandboxes: [] } })
    renderApp('/classes/c1')
    await userEvent.click(await screen.findByRole('button', { name: 'Sửa' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Lịch học' }))
    const grid = await screen.findByRole('group', { name: 'Lịch tuần để xếp giờ' })
    const column = (day: number) => grid.querySelector<HTMLElement>(`[data-day="${day}"]`)!
    const drag = (day: number, from: number, to: number) => {  // pixels from the top of the column, which starts at 07:00, 48 an hour
      fireEvent(column(day), new MouseEvent('pointerdown', { bubbles: true, clientY: from }))
      fireEvent(window, new MouseEvent('pointermove', { clientY: to }))
    }
    drag(1, 48, 168)
    expect(grid.querySelector('[data-drawn]')).toHaveTextContent('08:00–10:30')  // seen while the button is still down
    fireEvent(window, new MouseEvent('pointerup'))
    fireEvent.click(column(1))  // the click the browser sends after a drag adds nothing
    const first = screen.getByRole('group', { name: 'Khung giờ mới 1' })
    expect([within(first).getByLabelText('Thứ'), within(first).getByLabelText('Giờ bắt đầu'), within(first).getByLabelText('Số phút')].map((x) => (x as HTMLInputElement).value)).toEqual(['1', '08:00', '150'])
    expect(grid.querySelector('[data-drawn]')).toBeNull()
    await new Promise((done) => setTimeout(done))
    drag(3, 192, 96)  // upwards, from the 11:00 quarter to 09:00
    fireEvent(window, new MouseEvent('pointerup'))
    const second = screen.getByRole('group', { name: 'Khung giờ mới 2' })
    expect(within(second).getByLabelText('Giờ bắt đầu')).toHaveValue('09:00')
    expect(within(second).getByLabelText('Số phút')).toHaveValue(135)
    expect(screen.queryByRole('group', { name: 'Khung giờ mới 3' })).toBeNull()
  })
})
