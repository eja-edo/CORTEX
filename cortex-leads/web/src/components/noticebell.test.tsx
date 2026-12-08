import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { OWNER, renderApp, server } from '../test/harness'

const FEED = {
  unread: 1, push_key: null,
  items: [
    { id: 'n1', kind: 'reminder', title: 'Sắp vào học: Lớp A', body: 'Bắt đầu lúc 18:00. Link: https://meet.example.test/abc', at: '2026-12-08T10:55:00Z', read: false, link: '/schedule', join: 'https://meet.example.test/abc' },
    { id: 'n2', kind: 'schedule', title: 'Nghỉ học: Lớp B', body: 'Nghỉ buổi thứ Sáu 11/12 lúc 08:30', at: '2026-12-07T01:00:00Z', read: true, link: '/schedule', join: null },
  ],
}

describe('the bell', () => {
  it('counts what is unread, lists it, and marks it read', async () => {
    const api = server({ 'GET /session': OWNER, 'GET /notices': FEED, 'POST /notices/read': { ok: true } })
    renderApp('/account')
    const user = userEvent.setup()
    const [bell] = await screen.findAllByRole('button', { name: 'Thông báo, 1 chưa đọc' })
    await user.click(bell!)
    const list = within(await screen.findByRole('list', { name: 'Danh sách thông báo' }))
    expect(list.getByText('Sắp vào học: Lớp A')).toBeInTheDocument()
    expect(list.getByRole('link', { name: 'Mở link học' })).toHaveAttribute('href', 'https://meet.example.test/abc')
    expect(screen.queryByRole('button', { name: /trên thiết bị này/ })).toBeNull()  // a server that does not push offers nothing
    await user.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc hết' }))
    await waitFor(() => expect(api.posted('/notices/read')).toEqual([expect.objectContaining({ body: { ids: null }, csrf: OWNER.csrf })]))
  })
})
