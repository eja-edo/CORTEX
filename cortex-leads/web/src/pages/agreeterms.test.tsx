import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { OWNER, TEACHER, fail, renderApp, server } from '../test/harness'

const ASKED = { ...OWNER, terms: { version: '2026-12-07', agreed: false, must_agree: true, agreed_at: null } }

describe('Đồng ý điều khoản (WP67)', () => {
  it('stands in for the console until the owner ticks the consent and agrees, then the console opens', async () => {
    const AGREED = { version: '2026-12-07', agreed: true, must_agree: false, agreed_at: '2026-12-07T03:00:00Z' }
    let agreed = false
    const s = server({ 'GET /session': () => (agreed ? { ...ASKED, terms: AGREED } : ASKED), 'POST /terms/accept': () => { agreed = true; return AGREED } })
    renderApp('/')
    expect(await screen.findByText('Trước khi bắt đầu')).toBeInTheDocument()
    expect(screen.queryAllByRole('navigation')).toEqual([])  // nothing of the console behind it
    expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' })).toHaveAttribute('href', '/privacy')
    const agree = screen.getByRole('button', { name: 'Tôi đồng ý' })
    expect(agree).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(agree)
    expect(s.posted('/terms/accept')[0].body).toEqual({ version: '2026-12-07', consent_confirmed: true })
    expect((await screen.findAllByRole('navigation')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Trước khi bắt đầu')).toBeNull()
  })

  it('asks for a reload when the terms changed while the page was open', async () => {
    server({ 'GET /session': ASKED, 'POST /terms/accept': fail(409, { code: 'TERMS_CHANGED', message: 'x' }) })
    renderApp('/')
    await userEvent.click(await screen.findByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Tôi đồng ý' }))
    expect(await screen.findByRole('button', { name: 'Tải lại trang' })).toBeInTheDocument()
  })

  it('says the terms were updated to an owner who agreed to an older version', async () => {
    server({ 'GET /session': { ...ASKED, terms: { ...ASKED.terms, agreed_at: '2026-12-07T03:00:00Z' } } })
    renderApp('/')
    expect(await screen.findByText('Điều khoản đã cập nhật')).toBeInTheDocument()
  })

  it('never stops a teacher, who agreed at the sign-in line', async () => {
    server({ 'GET /session': { ...TEACHER, terms: { ...ASKED.terms, must_agree: false } }, 'GET /classes': { items: [] } })
    renderApp('/')
    expect((await screen.findAllByRole('navigation')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Trước khi bắt đầu')).toBeNull()
  })
})
