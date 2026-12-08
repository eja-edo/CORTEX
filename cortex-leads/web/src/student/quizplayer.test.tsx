import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp, server } from '../test/harness'
import { dueAt, skipTo } from './QuizPlayer'
import type { QuizItem, QuizState } from './api'

const ME = { name: 'An', email: 'an@hs.vn', centre: 'Trung tâm', timezone: 'Asia/Ho_Chi_Minh', csrf: 'student-csrf' }
const SUMMARY = { given: 0, done: 0, late: 0, missing: 0, graded: 0, average: null }
const DETAIL = { materials: [], on_classroom: true, days: [], lessons: [{ id: 'l1', name: 'a.mp4', at: '2026-11-20T03:00:00Z', day_id: null, media: 'video', questions: 2, recap: null }],
  class: { id: 'c1', name: 'Lớp A' }, synced_at: null, summary: SUMMARY, due_soon: 0, notes_shown: false, works: [], notes: [] }
const Q1: QuizItem = { id: 'q1', at: 10, cut_to: 20, kind: 'single', prompt: 'He đi với từ nào?', max_tries: 2, options: ['go', 'goes'], left: [], state: null }
const Q2: QuizItem = { ...Q1, id: 'q2', at: 30, cut_to: null, kind: 'order', options: ['am', 'I'], prompt: 'Xếp câu', state: null }
const st = (over: Partial<QuizState>): QuizState => ({ answer: { choice: [1], truth: null, text: '' }, correct: true, tries: 1, done: true, solution: { choice: [1], truth: null, text: '', explanation: 'Ngôi ba số ít.' }, ...over })

const play = vi.fn(async () => undefined)
const pause = vi.fn()
beforeEach(() => {
  play.mockClear(); pause.mockClear()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause)
})

async function watch(items: QuizItem[], extra: Record<string, unknown> = {}) {
  const s = server({ 'GET /api/student/session': ME, 'GET /api/student/classes': { classes: [] }, 'GET /api/student/classes/c1': DETAIL, 'GET /api/student/lessons/l1/quiz': { items }, ...extra })
  renderApp('/student/classes/c1')
  await userEvent.click(await screen.findByRole('button', { name: /a.mp4/ }))
  return { s, video: (await screen.findByLabelText('Video a.mp4')) as HTMLVideoElement }
}
const at = (v: HTMLVideoElement, t: number) => { v.currentTime = t; fireEvent.timeUpdate(v) }

describe('Câu hỏi trong bài giảng của học sinh', () => {
  it('stops where the teacher asked, marks on the server, and goes on after the cut', async () => {
    let n = 0
    const { s, video } = await watch([Q1, Q2], { 'POST /api/student/lessons/l1/questions/q1/answer': () => ({ state: n++ ? st({}) : st({ correct: false, done: false, solution: null }) }) })
    at(video, 9)
    expect(screen.queryByRole('form', { name: 'Câu hỏi' })).toBeNull()
    at(video, 10.2)
    const form = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(pause).toHaveBeenCalled()
    expect(form.getByRole('button', { name: 'Trả lời' })).toBeDisabled()
    await userEvent.click(form.getByRole('radio', { name: 'go' }))
    await userEvent.click(form.getByRole('button', { name: 'Trả lời' }))
    expect(await form.findByText(/em thử lại nhé/)).toBeInTheDocument()
    await userEvent.click(form.getByRole('radio', { name: 'goes' }))
    await userEvent.click(form.getByRole('button', { name: 'Trả lời' }))
    expect(await form.findByText('Ngôi ba số ít.')).toBeInTheDocument()
    expect(s.posted('/api/student/lessons/l1/questions/q1/answer')[1]).toMatchObject({ body: { choice: [1], truth: null, text: '' }, csrf: 'student-csrf' })
    play.mockClear()
    await userEvent.click(form.getByRole('button', { name: 'Xem tiếp' }))
    expect(video.currentTime).toBe(20)
    expect(play).toHaveBeenCalled()
    expect(screen.getByText('Đã trả lời 1/2 câu hỏi trong bài giảng.')).toBeInTheDocument()
  })

  describe('the control bar', () => {
    it('has a mark on the seek bar for each question, and a seek bar that moves the video', async () => {
      const { video } = await watch([Q1, { ...Q2, state: st({}) }])
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 100 })
      fireEvent.durationChange(video)
      expect(screen.getByTitle(/Câu hỏi 1 · 0:10/)).toBeInTheDocument()
      expect(screen.getByTitle(/Câu hỏi 2 \(đã trả lời\) · 0:30/)).toBeInTheDocument()
      expect(screen.getByText('0:00 / 1:40')).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('Thanh tua'), { target: { value: '5' } })
      expect(video.currentTime).toBe(5)
      await userEvent.click(screen.getByRole('button', { name: 'Phát' }))
      expect(play).toHaveBeenCalled()
    })
  })

  describe('full screen', () => {
    let current: Element | null = null
    const exit = vi.fn(async () => { current = null; document.dispatchEvent(new Event('fullscreenchange')) })
    beforeEach(() => {
      current = null; exit.mockClear()
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current })
      Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
      Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: async function (this: Element) { current = this; document.dispatchEvent(new Event('fullscreenchange')) } })
    })

    it('puts the whole player in full screen, so the question shows there without leaving it', async () => {
      const { video } = await watch([Q1])
      expect(video).not.toHaveAttribute('controls')  // our own bar, with the full screen button on it: the browser's would put the video alone in full screen
      await userEvent.click(screen.getByRole('button', { name: 'Toàn màn hình' }))
      const player = await screen.findByLabelText('Bài giảng toàn màn hình')
      expect(current).toBe(player)
      at(video, 10.2)
      expect(await within(player).findByRole('form', { name: 'Câu hỏi' })).toBeInTheDocument()  // inside what is in full screen
      expect(exit).not.toHaveBeenCalled()
      await userEvent.click(within(player).getByRole('button', { name: 'Thoát toàn màn hình' }))
      expect(exit).toHaveBeenCalled()
    })

    it('leaves the browser\'s full screen of the video alone when a question comes, since nothing can show over it', async () => {
      const { video } = await watch([Q1])
      current = video
      at(video, 10.2)
      expect(await screen.findByRole('form', { name: 'Câu hỏi' })).toBeInTheDocument()
      expect(exit).toHaveBeenCalled()
    })
  })

  describe('what was watched (WP65)', () => {
    const play = (v: HTMLVideoElement, from: number, to: number) => {
      Object.defineProperty(v, 'paused', { configurable: true, get: () => false })
      Object.defineProperty(v, 'duration', { configurable: true, get: () => 100 })
      v.currentTime = from; fireEvent.play(v)
      for (let t = from + 0.25; t <= to + 1e-9; t += 0.25) at(v, t)
    }

    it('reports only what played on its own: a seek is not watching', async () => {
      const { s, video } = await watch([], { 'POST /api/student/lessons/l1/progress': { pct: 10, position: 30, done: false } })
      play(video, 0, 10)
      at(video, 60)  // dragged ahead
      play(video, 60, 62)
      Object.defineProperty(video, 'paused', { configurable: true, get: () => true })
      fireEvent.pause(video)
      await waitFor(() => expect(s.posted('/api/student/lessons/l1/progress').length).toBeGreaterThan(0))
      const body = s.posted('/api/student/lessons/l1/progress').at(-1)!.body as { ranges: [number, number][]; duration: number; played: number }
      expect(body.ranges).toEqual([[0, 10], [60, 62]])
      expect(body.duration).toBe(100)
      expect(body.played).toBe(12)
    })

    it('offers to go on from where the student stopped, and says how much was watched', async () => {
      const lesson = { ...DETAIL.lessons[0], view: { pct: 42, position: 125, done: false } }
      const { video } = await watch([], { 'GET /api/student/classes/c1': { ...DETAIL, lessons: [lesson] } })
      expect(screen.getByText('Em đã xem 42% bài giảng.')).toBeInTheDocument()
      expect(screen.getAllByText('Đã xem 42%').length).toBeGreaterThan(0)  // in the list of lessons too
      await userEvent.click(screen.getByRole('button', { name: 'Xem tiếp từ 2:05' }))
      expect(video.currentTime).toBe(125)
      expect(screen.queryByRole('button', { name: /Xem tiếp từ/ })).toBeNull()
    })
  })

  describe('a lesson day the student missed', () => {
    const owed = (met = false) => ({ 'GET /api/student/classes/c1': { ...DETAIL, lessons: [{ ...DETAIL.lessons[0], questions: 0, must_watch: { at: 85, met, reach: 0 } }] } })

    it('says how much is needed, puts a seek past what was played back, and holds the speed at 1×', async () => {
      const { video } = await watch([], owed())
      expect(screen.getByRole('status')).toHaveTextContent(/cần xem lại ít nhất 85%/)
      expect(screen.queryByRole('button', { name: /Tốc độ/ })).toBeNull()  // no speed button
      video.currentTime = 600; fireEvent.seeking(video)
      expect(video.currentTime).toBe(0)  // nothing played yet: dragged ahead goes back
      video.playbackRate = 2; fireEvent.rateChange(video)
      expect(video.playbackRate).toBe(1)
    })

    it('lets the student go back and replay, but not ahead of the furthest point played', async () => {
      const { video } = await watch([], owed())
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false })
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 100 })
      video.currentTime = 0; fireEvent.play(video)
      for (let t = 0.25; t <= 30; t += 0.25) at(video, t)
      video.currentTime = 5; fireEvent.seeking(video)
      expect(video.currentTime).toBe(5)  // back is fine
      video.currentTime = 80; fireEvent.seeking(video)
      expect(video.currentTime).toBe(30)
    })

    it('lets the student seek anywhere inside what the server says was already watched', async () => {
      const lesson = { ...DETAIL.lessons[0], questions: 0, must_watch: { at: 85, met: false, reach: 40 } }
      const { video } = await watch([], { 'GET /api/student/classes/c1': { ...DETAIL, lessons: [lesson] } })
      video.currentTime = 38; fireEvent.seeking(video)
      expect(video.currentTime).toBe(38)
      video.currentTime = 70; fireEvent.seeking(video)
      expect(video.currentTime).toBe(40)
    })

    it('does not lock a student who was there', async () => {
      const { video } = await watch([])
      expect(screen.getByRole('button', { name: /Tốc độ/ })).toBeInTheDocument()
      video.currentTime = 60; fireEvent.seeking(video)
      expect(video.currentTime).toBe(60)
    })

    it('says it is done once the server counts enough', async () => {
      await watch([], owed(true))
      expect(screen.getByRole('status')).toHaveTextContent(/đã xem đủ 85%/i)
    })
  })

  it('brings a student who drags past a question back to it', async () => {
    const { video } = await watch([Q1, Q2])
    at(video, 300)
    expect(await screen.findByText('He đi với từ nào?')).toBeInTheDocument()
    await waitFor(() => { fireEvent.seeking(video); expect(video.currentTime).toBe(10) })
  })

  it('skips the cut of a question already answered without asking again', async () => {
    const { video } = await watch([{ ...Q1, state: st({}) }, Q2])
    at(video, 12)
    expect(video.currentTime).toBe(20)
    expect(screen.queryByRole('form', { name: 'Câu hỏi' })).toBeNull()
  })

  it('puts things in order with buttons, so a keyboard can do it', async () => {
    const { s, video } = await watch([Q2], { 'POST /api/student/lessons/l1/questions/q2/answer': { state: st({ answer: { choice: [1, 0], truth: null, text: '' }, solution: { choice: [1, 0], truth: null, text: '', explanation: '' } }) } })
    at(video, 31)
    await userEvent.click(await screen.findByRole('button', { name: 'Đưa «I» lên' }))
    await userEvent.click(screen.getByRole('button', { name: 'Trả lời' }))
    await waitFor(() => expect(s.posted('/api/student/lessons/l1/questions/q2/answer')[0].body).toEqual({ choice: [1, 0], truth: null, text: '' }))
    expect(await screen.findByText('I → am')).toBeInTheDocument()
  })

  it('knows what is due and what is skipped', () => {
    const done = { ...Q1, state: st({}) }
    expect(dueAt([Q1, Q2], 9)).toBeUndefined()
    expect(dueAt([done, Q2], 100)?.id).toBe('q2')
    expect([skipTo([done], 10), skipTo([done], 20), skipTo([Q1], 15)]).toEqual([20, null, null])
  })

  const empty = { choice: [], truth: null, text: '' }
  const cases: [string, QuizItem, (f: ReturnType<typeof within>) => Promise<void>, QuizState['answer'], string][] = [
    ['multi', { ...Q1, id: 'qm', kind: 'multi', prompt: 'Chủ ngữ nào đi với has?', options: ['he', 'they', 'she'] },
      async (f) => { await userEvent.click(f.getByRole('checkbox', { name: 'he' })); await userEvent.click(f.getByRole('checkbox', { name: 'she' })) },
      { choice: [0, 2], truth: null, text: '' }, 'Đúng rồi!'],
    ['true_false', { ...Q1, id: 'qt', kind: 'true_false', prompt: 'They has finished là đúng.', options: [], max_tries: 1 },
      async (f) => { await userEvent.click(f.getByRole('radio', { name: 'Sai' })) }, { choice: [], truth: false, text: '' }, 'Đúng rồi!'],
    ['fill', { ...Q1, id: 'qf', kind: 'fill', prompt: 'She ___ finished.', options: [] },
      async (f) => { await userEvent.type(f.getByRole('textbox', { name: 'Điền vào chỗ trống' }), 'has') }, { choice: [], truth: null, text: 'has' }, 'Đúng rồi!'],
    ['match', { ...Q1, id: 'qn', kind: 'match', prompt: 'Nối', left: ['I', 'she'], options: ['has', 'have'] },
      async (f) => { await userEvent.selectOptions(f.getByRole('combobox', { name: 'Nối với I' }), 'have'); await userEvent.selectOptions(f.getByRole('combobox', { name: 'Nối với she' }), 'has') },
      { choice: [1, 0], truth: null, text: '' }, 'Đúng rồi!'],
  ]
  it.each(cases)('answers a %s question and is told how it went', async (kind, q, fill, body, told) => {
    const state = st({ answer: body, correct: true, solution: { ...empty, text: '', choice: body.choice, truth: kind === 'true_false' ? false : null, explanation: '' } })
    const { s, video } = await watch([q], { [`POST /api/student/lessons/l1/questions/${q.id}/answer`]: { state } })
    at(video, 10.5)
    const f = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(f.getByRole('button', { name: 'Trả lời' })).toBeDisabled()  // nothing to send yet
    await fill(f)
    await userEvent.click(f.getByRole('button', { name: 'Trả lời' }))
    await waitFor(() => expect(s.posted(`/api/student/lessons/l1/questions/${q.id}/answer`)[0].body).toEqual(body))
    expect(await f.findByText(told)).toBeInTheDocument()
  })

  const OPEN: QuizItem = { ...Q1, id: 'qo', kind: 'open', prompt: 'Đặt một câu với thì hiện tại hoàn thành.', options: [], max_tries: 3, points: 10, pass_at: 6 }
  const sent = { ...empty, text: 'We has lived here.' }

  it('sends a written answer to the AI, waits for its grade, and is asked to try again below the pass mark', async () => {
    let n = 0
    const { s, video } = await watch([OPEN], {
      'POST /api/student/lessons/l1/questions/qo/answer': { state: st({ answer: sent, correct: null, done: false, tries: 1, grading: true, solution: null }) },
      'GET /api/student/lessons/l1/quiz': () => ({ items: [{ ...OPEN, state: n++ < 1 ? null
        : st({ answer: sent, correct: false, done: false, tries: 1, solution: null, grade: { score: 4, points: 10, feedback: 'Has đi với he, she, it.', passed: false, pass_at: 6 } }) }] }) })
    at(video, 10.5)
    const f = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(f.getByText('10 điểm · AI chấm, đạt từ 6')).toBeInTheDocument()
    await userEvent.type(f.getByRole('textbox', { name: 'Câu trả lời của em' }), 'We has lived here.')
    await userEvent.click(f.getByRole('button', { name: 'Trả lời' }))
    expect(await f.findByText(/AI đang chấm câu trả lời của em/)).toBeInTheDocument()
    expect(f.getByRole('textbox', { name: 'Câu trả lời của em' })).toBeDisabled()
    expect(await f.findByText('Chưa đạt (cần 6 điểm), em làm lại nhé.', {}, { timeout: 5000 })).toBeInTheDocument()  // looked again while it was graded
    expect(f.getByText('Điểm AI chấm: 4/10')).toBeInTheDocument()
    expect(f.getByText('Has đi với he, she, it.')).toBeInTheDocument()
    expect(f.getByText('Còn 2 lượt trả lời')).toBeInTheDocument()
    expect(f.getByRole('textbox', { name: 'Câu trả lời của em' })).toBeEnabled()
    expect(f.getByRole('button', { name: 'Gửi lại' })).toBeEnabled()
    expect(s.posted('/api/student/lessons/l1/questions/qo/answer')).toHaveLength(1)
  })

  it('a pass shows the grade, the sample answer and goes on', async () => {
    const passed = { ...OPEN, state: st({ answer: sent, correct: true, done: true, tries: 2, solution: { ...empty, text: 'I have visited Hue.', explanation: '' }, grade: { score: 8, points: 10, feedback: 'Tốt.', passed: true, pass_at: 6 } }) }
    await watch([passed])
    const list = within(await screen.findByRole('list', { name: 'Điểm AI chấm' }))
    expect(list.getByText('8/10')).toBeInTheDocument()
  })

  it('an answer the AI could not grade is sent again without losing a try', async () => {
    const failed = { ...OPEN, state: st({ answer: sent, correct: null, done: false, tries: 0, solution: null, problem: 'Chưa chấm được câu trả lời, em gửi lại nhé.' }) }
    const { video } = await watch([failed])
    at(video, 10.5)
    const f = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(f.getByText('Chưa chấm được câu trả lời, em gửi lại nhé.')).toBeInTheDocument()
    expect(f.getByText('Còn 3 lượt trả lời')).toBeInTheDocument()
    expect(f.getByRole('button', { name: 'Trả lời' })).toBeEnabled()
  })
})

describe('Không để học sinh kẹt ở một câu', () => {
  const SPEAK: QuizItem = { ...Q1, kind: 'speak', max_tries: 3, options: [], max_s: 30 }

  it('lets a student without a microphone put the question off, and come back to it', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new Error('NotAllowedError')) } })
    vi.stubGlobal('MediaRecorder', class {})
    const { video } = await watch([SPEAK])
    at(video, 10.2)
    const form = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
    expect(form.queryByRole('button', { name: 'Để sau' })).toBeNull()  // not before the microphone has failed
    await userEvent.click(form.getByRole('button', { name: 'Bắt đầu ghi âm' }))
    play.mockClear()
    await userEvent.click(await form.findByRole('button', { name: 'Để sau' }))
    expect(screen.queryByRole('form', { name: 'Câu hỏi' })).toBeNull()
    expect(video.currentTime).toBe(20)
    expect(play).toHaveBeenCalled()
    at(video, 25)
    expect(screen.queryByRole('form', { name: 'Câu hỏi' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Mở lại câu 1' }))
    expect(await screen.findByRole('form', { name: 'Câu hỏi' })).toBeInTheDocument()
    expect(video.currentTime).toBe(10)
  })

  it('lets the student go on when the grading takes long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { video } = await watch([{ ...SPEAK, kind: 'open', state: st({ correct: null, done: false, solution: null, grading: true }) }])
      at(video, 10.2)
      const form = within(await screen.findByRole('form', { name: 'Câu hỏi' }))
      expect(form.queryByRole('button', { name: 'Xem tiếp, điểm có sau' })).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(15_000))
      await userEvent.click(form.getByRole('button', { name: 'Xem tiếp, điểm có sau' }), { advanceTimers: vi.advanceTimersByTime })
      expect(screen.queryByRole('form', { name: 'Câu hỏi' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Mở lại câu 1 (đang chấm)' })).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })
})
