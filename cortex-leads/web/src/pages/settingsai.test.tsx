import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { AiOverview } from '../api/types'
import { OWNER, renderApp, server } from '../test/harness'

// "Vận hành AI" is paused (DESIGN 2026-12-07) and with it the customer-care job's card in Cài đặt → AI; tested as it will be the day it comes back
vi.mock('../components/can', async (real) => ({ ...(await real<typeof import('../components/can')>()), AI_OPS_PAUSED: false }))

const AI: AiOverview = { disclosure: 'Trợ lý AI của Trung tâm Minh Khai', queued: 3, sandboxes: [{ id: 'sb1', title: 'Chăm sóc khách', send_mode: 'manual', status: 'active', reply_after_s: null, skill_reply_after_s: 30,
  skills: [{ name: 'hoi-lai-khach-im', status: 'live', sends: false }], never_say: ['cam kết đậu'], must_handoff: ['hoàn tiền'] }] }

describe('Cài đặt → AI, việc chăm sóc khách', () => {
  it('gathers the send mode, the emergency stop and what the skills forbid, and changes the mode through the existing endpoint', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /settings/ai': AI, 'POST /sandboxes/sb1/send-mode': { send_mode: 'auto', changed: true } })
    renderApp('/settings?tab=ai')
    expect(await screen.findByText('cam kết đậu')).toBeInTheDocument()
    expect(screen.getByText('hoàn tiền')).toBeInTheDocument()
    expect(screen.getByText(/Trợ lý AI của Trung tâm Minh Khai/, { selector: 'b' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Duyệt tay' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Tự gửi' }))
    expect(s.posted('/sandboxes/sb1/send-mode')).toHaveLength(0) // a question first: this is the only place that writes the mode
    const group = screen.getByRole('group', { name: 'Xác nhận bật tự gửi' })
    expect(within(group).getByText(/không ai duyệt/)).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: 'Không' }))
    expect(s.posted('/sandboxes/sb1/send-mode')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Tự gửi' }))
    await userEvent.click(within(screen.getByRole('group', { name: 'Xác nhận bật tự gửi' })).getByRole('button', { name: 'Bật tự gửi' }))
    await waitFor(() => expect(s.posted('/sandboxes/sb1/send-mode')[0].body).toEqual({ mode: 'auto' }))
  })

  it('lets the owner set how long the AI waits for the customer to finish, and give it back to the skill', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /settings/ai': AI, 'POST /sandboxes/sb1/reply-wait': { reply_after_s: 120, changed: true } })
    renderApp('/settings?tab=ai')
    const box = await screen.findByLabelText('Chờ khách nhắn xong')
    expect(box).toHaveValue('')
    expect(within(box).getByRole('option', { name: 'Theo kỹ năng (30 giây)' })).toBeInTheDocument()
    await userEvent.selectOptions(box, '2 phút')
    await waitFor(() => expect(s.posted('/sandboxes/sb1/reply-wait')[0].body).toEqual({ seconds: 120 }))
    await userEvent.selectOptions(box, 'Theo kỹ năng (30 giây)')
    await waitFor(() => expect(s.posted('/sandboxes/sb1/reply-wait')[1].body).toEqual({ seconds: null }))
  })

  it('shows a wait set elsewhere even when it is not one of the usual choices', async () => {
    server({ 'GET /session': OWNER, 'GET /settings/ai': { ...AI, sandboxes: [{ ...AI.sandboxes[0], reply_after_s: 90 }] } })
    renderApp('/settings?tab=ai')
    expect(await screen.findByLabelText('Chờ khách nhắn xong')).toHaveDisplayValue('1 phút 30 giây')
  })

  it('goes back to manual in one click, with no question', async () => {
    const s = server({ 'GET /session': OWNER, 'GET /settings/ai': { ...AI, sandboxes: [{ ...AI.sandboxes[0], send_mode: 'auto' }] }, 'POST /sandboxes/sb1/send-mode': { send_mode: 'manual', changed: true } })
    renderApp('/settings?tab=ai')
    await userEvent.click(await screen.findByRole('button', { name: 'Duyệt tay' }))
    await waitFor(() => expect(s.posted('/sandboxes/sb1/send-mode')[0].body).toEqual({ mode: 'manual' }))
  })

})
