import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { StudentAccount, StudentAccounts } from '../api/types'
import { OWNER, fail, renderApp, server } from '../test/harness'

const CUONG: StudentAccount = { id: 's1', name: 'Lê Cường', email: 'cuong@gmail.com', state: 'waiting', last_login_at: null, added_by: 'staff:owner',
  classes: [{ id: 'c1', name: 'Lớp A', from_classroom: false, active: true }, { id: 'c3', name: 'Lớp C', from_classroom: true, active: true }] }
const LIST: StudentAccounts = { items: [CUONG], classes: [{ id: 'c1', name: 'Lớp A' }, { id: 'c2', name: 'Lớp B' }, { id: 'c3', name: 'Lớp C' }] }
const base = (extra: Record<string, unknown> = {}) => server({ 'GET /session': OWNER, 'GET /team': { items: [], min_password: 10 }, 'GET /classes': { items: [] }, 'GET /students': LIST, ...extra })
const openTab = async () => { renderApp('/team'); await userEvent.click(await screen.findByRole('tab', { name: /Học sinh/ })) }

describe('Học sinh trong Nhân viên & quyền', () => {
  it('lists the students apart from the staff', async () => {
    base()
    await openTab()
    const row = (await screen.findByText('cuong@gmail.com')).closest('tr')!
    expect(within(row).getByText('Chờ đăng nhập lần đầu')).toBeInTheDocument()
    expect(within(row).getByText('Lớp A')).toBeInTheDocument()
  })

  it('adds a student with the Học sinh role, to the students endpoint and never to the console accounts', async () => {
    const s = base({ 'POST /students': { ...CUONG, id: 's2', email: 'minh@gmail.com', mail: 'sent' } })
    renderApp('/team')
    await userEvent.click(await screen.findByRole('button', { name: /Tạo tài khoản/ }))
    const d = await screen.findByRole('dialog', { name: 'Tạo tài khoản' })
    await userEvent.selectOptions(within(d).getByLabelText('Vai trò'), 'student')
    await userEvent.type(within(d).getByLabelText('Họ tên'), 'Trần Minh')
    await userEvent.type(within(d).getByLabelText('Gmail'), 'minh@gmail.com')
    await userEvent.click(within(d).getByRole('button', { name: /Thêm học sinh/ }))
    await waitFor(() => expect(s.posted('/students')[0]?.body).toEqual({ name: 'Trần Minh', email: 'minh@gmail.com', class_ids: [] }))
    expect(s.posted('/team')).toHaveLength(0)
    expect(await screen.findByText(/Đã gửi thư tới minh@gmail.com/)).toBeInTheDocument()
  })

  it('says why a student could not be added', async () => {
    base({ 'POST /students': fail(409, { code: 'EXISTS', message: 'Đã có học sinh dùng email này' }) })
    await openTab()
    await userEvent.click(screen.getByRole('button', { name: /Tạo tài khoản/ }))
    const d = await screen.findByRole('dialog', { name: 'Tạo tài khoản' })
    await userEvent.type(within(d).getByLabelText('Họ tên'), 'Trần Minh')  // opened from the students tab: the role is already Học sinh
    await userEvent.type(within(d).getByLabelText('Gmail'), 'cuong@gmail.com')
    await userEvent.click(within(d).getByRole('button', { name: /Thêm học sinh/ }))
    expect(await within(d).findByText(/Đã có học sinh dùng email này/)).toBeInTheDocument()
  })

  it('locks a student, and shows that a Classroom class is not changed here', async () => {
    const s = base({ 'PATCH /students/s1': { ...CUONG, state: 'disabled' } })
    await openTab()
    await userEvent.click(await screen.findByRole('button', { name: 'Sửa Lê Cường' }))
    const d = await screen.findByRole('dialog', { name: 'Sửa học sinh' })
    expect(within(d).getByText(/không bỏ ở đây được/)).toBeInTheDocument()
    await userEvent.click(within(d).getByRole('button', { name: 'Khoá truy cập' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'disabled' }))
  })

  it('sends the mail again, and never says sent when a development server only wrote a file', async () => {
    const s = base({ 'POST /students/s1/send-mail': { mail: 'file' } })
    await openTab()
    await userEvent.click(await screen.findByRole('button', { name: 'Sửa Lê Cường' }))
    const d = await screen.findByRole('dialog', { name: 'Sửa học sinh' })
    await userEvent.click(within(d).getByRole('button', { name: 'Gửi lại thư' }))
    expect(await within(d).findByText(/chưa tới hòm thư của học sinh/)).toBeInTheDocument()
    expect(s.posted('/students/s1/send-mail')).toHaveLength(1)
  })
})
