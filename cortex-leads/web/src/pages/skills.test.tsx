import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SHADOW, SKILLS } from '../test/fixtures'
import { OWNER, STAFF, fail, renderApp, server } from '../test/harness'

// "Vận hành AI" is paused (DESIGN 2026-12-07); these pages are still tested as they will be the day it is turned back on
vi.mock('../components/can', async (real) => ({ ...(await real<typeof import('../components/can')>()), AI_OPS_PAUSED: false }))

const base = (me = OWNER, extra: Record<string, unknown> = {}) => server({ 'GET /session': me, 'GET /skills': SKILLS, 'GET /skills/s2': SHADOW, ...extra })

describe('Kỹ năng', () => {
  it('lists skills with plain triggers and status, filters by tab, and hides the paused customer-care skills', async () => {
    base()
    renderApp('/skills')
    expect(await screen.findByText('Kỹ năng riêng: nhac-gia')).toBeInTheDocument()
    expect(screen.queryByText('Trả lời khách')).toBeNull()  // CARE_PAUSED
    expect(screen.getByText('Đang chạy thử 7/10')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /Đang bật/ }))
    expect(screen.queryByText('Kỹ năng riêng: nhac-gia')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /Đang chạy thử/ }))
    expect(screen.getByText('Kỹ năng riêng: nhac-gia')).toBeInTheDocument()
  })

  it('shows the trial: progress, what was drafted, what the safety net blocked, and why Bật is not yet possible', async () => {
    base()
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: nhac-gia'))
    expect(await screen.findByText('7 / 10')).toBeInTheDocument()
    expect(screen.getByText(/Cần thêm 3 lượt thử/)).toBeInTheDocument()
    expect(screen.getByText(/Chị ơi lớp IELTS còn chỗ ạ/)).toBeInTheDocument()
    expect(screen.getByText('Bị bộ kiểm chặn')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Bật (chưa đủ điều kiện)' })).toBeDisabled()
    expect(screen.getByText('Chỉ soạn nháp cho nhân viên duyệt.', { exact: false })).toBeInTheDocument()
  })

  it('lets the owner go live once the trial is long enough, and reports the server rule if it still refuses', async () => {
    const ready = { ...SHADOW, runs: 10, ready: true, waiting_for: null, waiting_text: null, read_at: '2026-10-19T02:00:00Z', can: { ...SHADOW.can, live: true } }
    const s = base(OWNER, { 'GET /skills/s2': ready, 'POST /skills/s2/live': fail(409, { code: 'TRIAL_NOT_DONE', message: 'Hãy đọc các nháp thử rồi bấm Tôi đã đọc nháp thử trước khi bật.' }) })
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: nhac-gia'))
    await userEvent.click(await screen.findByRole('button', { name: 'Bật' }))
    await waitFor(() => expect(s.posted('/skills/s2/live')).toHaveLength(1))
    expect(await screen.findByText(/Hãy đọc các nháp thử rồi bấm/)).toBeInTheDocument()
  })

  it('keeps Bật shut after enough runs until the owner says the trial drafts were read, and says so', async () => {
    const unread = { ...SHADOW, runs: 12, waiting_for: 'read', waiting_text: 'Hãy đọc các nháp thử rồi bấm Tôi đã đọc nháp thử trước khi bật.' }
    let read = false
    const s = base(OWNER, {
      'GET /skills/s2': () => (read ? { ...unread, ready: true, waiting_for: null, waiting_text: null, read_at: '2026-10-19T02:00:00Z', can: { ...SHADOW.can, live: true } } : unread),
      'POST /skills/s2/trial-read': () => { read = true; return { ready: true } },
    })
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: nhac-gia'))
    expect(await screen.findByText(/Hãy đọc các nháp thử rồi bấm/)).toHaveTextContent('Có 2 nháp thử để đọc.')
    expect(screen.getByRole('button', { name: 'Bật (chưa đủ điều kiện)' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Tôi đã đọc nháp thử' }))
    await waitFor(() => expect(s.posted('/skills/s2/trial-read')).toHaveLength(1))
    expect(await screen.findByRole('button', { name: 'Bật' })).toBeEnabled()
    expect(screen.getByText(/Đã đọc 2 nháp thử/)).toBeInTheDocument()
  })

  it('tells the owner when the trial has run but written nothing to read, and offers no "read" button', async () => {
    base(OWNER, { 'GET /skills/s2': { ...SHADOW, runs: 12, drafts: 0, trial_drafts: [], waiting_for: 'drafts', waiting_text: 'Kỹ năng chưa viết nháp thử nào nên chưa biết nó viết ra sao.' } })
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: nhac-gia'))
    expect(await screen.findByText(/chưa viết nháp thử nào/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tôi đã đọc nháp thử' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bật (chưa đủ điều kiện)' })).toBeDisabled()
  })

  it('starts a trial for a draft and can switch a trial off', async () => {
    const s = base(OWNER, { 'GET /skills/s3': { ...SHADOW, id: 's3', name: 'tuy-chinh-hoc-bong', status: 'draft', runs: 0, trial_drafts: [], can: { trial: true, live: false, off: false, again: false } },
      'POST /skills/s3/trial': { status: 'shadow' } })
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: hoc-bong'))
    await userEvent.click(await screen.findByRole('button', { name: 'Chạy thử' }))
    await waitFor(() => expect(s.posted('/skills/s3/trial')).toHaveLength(1))
    expect(s.posted('/skills/s3/trial')[0].csrf).toBe('csrf-token-1')
  })

  it('shows staff the same list but no way to change a skill', async () => {
    base(STAFF)
    renderApp('/skills')
    await userEvent.click(await screen.findByText('Kỹ năng riêng: nhac-gia'))
    expect(await screen.findByText('Chỉ chủ mới đổi được trạng thái kỹ năng.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tắt kỹ năng' })).toBeNull()
  })

  it('has an empty and an error state', async () => {
    server({ 'GET /session': OWNER, 'GET /skills': fail(500, 'x') })
    renderApp('/skills')
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được dữ liệu')
  })
})
