import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { Recorder } from './Recorder'

const stopTrack = vi.fn()
const getUserMedia = vi.fn()
class FakeRecorder {
  state = 'inactive'; mimeType = 'audio/webm'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.() }
}
beforeEach(() => {
  stopTrack.mockClear()
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => undefined
})

it('records, lets the student hear it, and sends only on their word', async () => {
  const onSend = vi.fn()
  render(<Recorder maxS={30} busy={false} onSend={onSend} />)
  await userEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
  await userEvent.click(await screen.findByRole('button', { name: /Dừng/ }))
  expect(stopTrack).toHaveBeenCalled()
  expect(screen.getByLabelText('Nghe lại bản ghi của em')).toBeInTheDocument()
  expect(onSend).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Gửi bài ghi âm' }))
  expect(onSend.mock.calls[0][0]).toBeInstanceOf(Blob)
})

it('lets go of the microphone when the question goes away', async () => {
  const { unmount } = render(<Recorder maxS={30} busy={false} onSend={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
  await screen.findByRole('button', { name: /Dừng/ })
  unmount()
  expect(stopTrack).toHaveBeenCalled()
})

it('says what to do when the microphone is refused', async () => {
  getUserMedia.mockRejectedValue(new Error('NotAllowedError'))
  render(<Recorder maxS={30} busy={false} onSend={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('cho phép trang dùng micro')
})
