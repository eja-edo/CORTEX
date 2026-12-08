import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { AiSettings, LessonDetail, LessonItem, LessonList, LessonQuiz } from '../api/types'
import { CLASS_STAFF, OWNER, TEACHER, renderApp, server } from '../test/harness'
import { clock, seconds } from './LessonQuiz'

const ITEM: LessonItem = { storage: 'drive', origin: null, has_media: true, media_type: 'video', language: null, id: 'l1', name: 'Buổi 5.mp4', status: 'done', status_label: 'Xong', attempts: 1, sandbox: 'Tổng kết buổi học',
  created_at: '2026-11-20T02:00:00Z', finished_at: '2026-11-20T02:30:00Z', has_recap: true, problem: null, class_id: 'c1', class_name: 'Lớp A1', released: true, released_at: null, released_by: 'auto', awaiting_release: false, classroom: null }
const LIST: LessonList = { limit: 100, can_upload: false, max_mb: 1024, classes: [], items: [ITEM] }
const DETAIL: LessonDetail = { ...ITEM, message: null, transcript: null, recap: null }
const CLASS = { id: 'c1', name: 'Lớp A1', sandbox_id: 'sb2', sandbox: 'Tổng kết buổi học', account: null, account_id: null, linked: true, active: true, since: '2026-10-20T02:00:00Z',
  folder: 'x', folder_url: null, owned: false, can_upload: false, webhook: null, has_webhook: false, lessons: { done: 1, failed: 0, waiting: 0, held: 0 }, classroom: null,
  grader_sandbox_id: null, policy: { recap_mode: 'review' as const, grading_mode: 'review' as const, assignment_post_mode: 'manual' as const }, can_grade: false, grading: { assignments: 0, to_review: 0, pending: 0, waiting: 0, done: 0 } }
const QUIZ: LessonQuiz = { ai: true, ai_voice: true, status: 'done', drafted: true, has_times: true, error: null, published_at: null,
  setup: { kinds: ['single', 'multi', 'true_false', 'fill', 'order', 'match', 'open'], prefer: [], mode: 'auto', max_items: 10 }, seen: [{ at: 65, quote: 'ai nhớ quy tắc?', asked_as: 'recall', why: 'cần nhìn bảng' }], items: [
  { asked_as: 'choose', mode: 'same', id: 'q1', at: 65, cut_to: 80.5, quote: 'he đi với gì?', origin: 'ai', status: 'draft', answered: 0,
    spec: { kind: 'single', prompt: 'He đi với từ nào?', lead: 'Cô vừa nói về he.', follow: '', options: ['go', 'goes'], correct: [1], truth: null, accept: [], pairs: [], speak: 'answer', passage: '', max_s: 60, voice_lang: 'vi', ai_grade: false, grade_prompt: '', points: 10, sample: '', explanation: '' } }] }
const base = (me = CLASS_STAFF, quiz: LessonQuiz = QUIZ, extra: Record<string, unknown> = {}) =>
  server({ 'GET /session': me, 'GET /classes': { items: [CLASS] }, 'GET /lessons?class_id=c1': LIST, 'GET /lessons/l1': DETAIL, 'GET /lessons/l1/quiz': quiz, ...extra })
const PAGE = '/classes/c1?file=l1'
/** The questions are behind their own tab of the lesson, beside «Nội dung». */
const section = async () => {
  const tab = await screen.findByRole('tab', { name: 'Câu hỏi của học sinh' })
  if (tab.getAttribute('aria-selected') !== 'true') await userEvent.click(tab)
  return screen.findByRole('region', { name: 'Câu hỏi trong video' })
}

describe('Câu hỏi trong video bài giảng', () => {
  it('asks the AI with how many and how to ask again; the kinds are the ones set in Cài đặt AI, shown but not chosen here', async () => {
    const s = base(CLASS_STAFF, { ...QUIZ, drafted: false, items: [], setup: { kinds: ['open', 'speak'], prefer: ['open'], mode: 'same', max_items: 4 } }, { 'POST /lessons/l1/quiz': { status: 'queued' } })
    renderApp(PAGE)
    const box = within(await section())
    expect(box.getByLabelText('Dạng câu hỏi AI dùng')).toHaveTextContent('Dạng câu hỏi AI dùng: Tự luận ngắn, Ghi âm · ưu tiên Tự luận ngắn.')
    expect(box.queryByRole('group', { name: 'Ghi âm' })).not.toBeInTheDocument()  // not one lesson's choice
    await userEvent.click(box.getByRole('button', { name: 'Câu tương tự' }))
    await userEvent.click(box.getByRole('button', { name: /AI tìm đoạn hỏi/ }))
    await waitFor(() => expect(s.posted('/lessons/l1/quiz')[0].body).toEqual({ max_items: 4, mode: 'similar' }))
  })

  it('says approved questions stay hidden from students until they are let out', async () => {
    const approved = { ...QUIZ, items: [{ ...QUIZ.items[0], status: 'approved' as const }] }
    base(CLASS_STAFF, approved)
    renderApp(PAGE)
    expect(await within(await section()).findByText(/Đã duyệt 1 câu nhưng học sinh chưa thấy/)).toBeInTheDocument()
  })

  it('shows a draft with its cut and the teacher\'s own words; nothing can be let out before one is approved', async () => {
    const s = base(CLASS_STAFF, QUIZ, { 'POST /lesson-questions/q1/decision': {} })
    renderApp(PAGE)
    const box = within(await section())
    expect(box.getByText(/bỏ tới 1:20.5/)).toBeInTheDocument()
    const shown = within(box.getByLabelText('Học sinh thấy'))  // what the student sees, apart from the rest
    expect(shown.getByText('He đi với từ nào?')).toBeInTheDocument()
    expect(shown.queryByText('Hỏi lại nguyên câu')).toBeNull()
    expect(box.getByText('Cách hỏi lại')).toBeInTheDocument()
    expect(box.getByText('Hỏi lại nguyên câu', { selector: 'dd' })).toBeInTheDocument()  // in «Chi tiết», folded
    expect(box.getByText('Cô vừa nói về he.')).toBeInTheDocument()
    expect(box.getByText('Bỏ qua: cần nhìn bảng')).toBeInTheDocument()
    expect(box.getByText('he đi với gì?')).toBeInTheDocument()
    expect(box.getByRole('button', { name: 'Phát hành cho học sinh' })).toBeDisabled()
    await userEvent.click(box.getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(s.posted('/lesson-questions/q1/decision')[0].body).toEqual({ action: 'approve' }))
  })

  it('writes a question by hand, leaving out an empty option and keeping the right one marked', async () => {
    const s = base(CLASS_STAFF, QUIZ, { 'POST /lessons/l1/quiz/questions': {} })
    renderApp(PAGE)
    await userEvent.click(within(await section()).getByRole('button', { name: 'Thêm câu hỏi' }))
    const d = within(screen.getByRole('dialog', { name: 'Thêm câu hỏi' }))
    const from = d.getByLabelText(/Hỏi tại/)
    await userEvent.clear(from); await userEvent.type(from, '2:05')
    await userEvent.type(d.getByLabelText(/Câu hỏi/), 'Con gì sủa?')
    await userEvent.type(d.getByRole('textbox', { name: 'Lựa chọn 2' }), 'mèo')
    await userEvent.type(d.getByRole('textbox', { name: 'Lựa chọn 3' }), 'chó')
    await userEvent.click(d.getByRole('radio', { name: 'Lựa chọn 3 là đáp án đúng' }))
    await userEvent.click(d.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.posted('/lessons/l1/quiz/questions')[0].body).toMatchObject({ at: 125, cut_to: null, spec: { kind: 'single', options: ['mèo', 'chó'], correct: [1] } }))
  })

  it('writes an open question with its answer key, its points and the score that passes', async () => {
    const s = base(CLASS_STAFF, QUIZ, { 'POST /lessons/l1/quiz/questions': {} })
    renderApp(PAGE)
    await userEvent.click(within(await section()).getByRole('button', { name: 'Thêm câu hỏi' }))
    const d = within(screen.getByRole('dialog', { name: 'Thêm câu hỏi' }))
    await userEvent.selectOptions(d.getByLabelText(/Dạng câu hỏi/), 'open')
    await userEvent.type(d.getByLabelText(/Câu hỏi/), 'Đặt một câu với thì hiện tại hoàn thành.')
    const pts = d.getByLabelText('Điểm tối đa')
    await userEvent.clear(pts); await userEvent.type(pts, '5')
    expect(d.queryByRole('checkbox', { name: /AI đề xuất điểm/ })).toBeNull()  // the AI always grades
    const pass = d.getByRole('spinbutton', { name: 'Điểm đạt' })
    expect(pass).toHaveAttribute('placeholder', '3')  // half of 5, rounded up, unless set
    await userEvent.type(pass, '4')
    await userEvent.type(d.getByLabelText(/Đáp án và cách chấm cho AI/), 'Đúng S + have/has + V3 là đủ điểm.')
    await userEvent.click(d.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.posted('/lessons/l1/quiz/questions')[0].body).toMatchObject({ spec: { kind: 'open', points: 5, pass_at: 4, grade_prompt: 'Đúng S + have/has + V3 là đủ điểm.' } }))
  })

  it('writes a spoken question with the prompt the AI grades by', async () => {
    const s = base(CLASS_STAFF, QUIZ, { 'POST /lessons/l1/quiz/questions': {} })
    renderApp(PAGE)
    await userEvent.click(within(await section()).getByRole('button', { name: 'Thêm câu hỏi' }))
    const d = within(screen.getByRole('dialog', { name: 'Thêm câu hỏi' }))
    await userEvent.selectOptions(d.getByLabelText(/Dạng câu hỏi/), 'speak')
    await userEvent.click(d.getByRole('button', { name: 'Đọc lại bài' }))
    await userEvent.type(d.getByLabelText(/Câu hỏi/), 'Đọc to đoạn sau')
    await userEvent.type(d.getByLabelText(/Bài để học sinh đọc/), 'She goes.')
    await userEvent.type(d.getByLabelText(/Đáp án và cách chấm cho AI/), 'Đủ câu cho 10.')
    await userEvent.click(d.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.posted('/lessons/l1/quiz/questions')[0].body).toMatchObject({ spec: { kind: 'speak', speak: 'read', passage: 'She goes.', pass_at: null, grade_prompt: 'Đủ câu cho 10.', points: 10 } }))
  })

  it('follows every student in a table, one cell per question, and opens one to see the AI\'s grade', async () => {
    const voice = { written: false, id: 'v1', seconds: 5, has_audio: true, status: 'done' as const, transcript: 'she goes', points: 10, pass_at: 6, error: null,
      final: { score: 4, points: 10, feedback: 'Em đọc thiếu một câu.', passed: false, pass_at: 6 }, proposal: { score: 4, feedback: 'Em đọc thiếu một câu.', quote: 'she goes', concerns: [], match: 50 } }
    const results = { marked: 2, questions: [{ id: 'q1', at: 65, prompt: 'He đi với từ nào?', kind: 'single' as const }, { id: 'q2', at: 90, prompt: 'Đọc to', kind: 'speak' as const }],
      students: [
        { id: 's1', name: 'An', answered: 2, right_first: 1, view: { pct: 100, watched_s: 90, to_watch_s: 90, position: 100, done: true, opens: 2, spent_s: 130, ranges: [[0, 100]], last_at: '2026-12-01T03:00:00Z' }, answers: [{ question_id: 'q1', text: 'goes', correct: true, first_correct: true, tries: 1, voice: null },
          { question_id: 'q2', text: '(ghi âm)', correct: false, first_correct: false, tries: 1, voice }] },
        { id: 's2', name: 'Bình', answered: 0, right_first: 0, view: null, answers: [] }] }
    base(CLASS_STAFF, { ...QUIZ, items: [{ ...QUIZ.items[0], status: 'approved' }] }, { 'GET /lessons/l1/quiz/results': results })
    renderApp(PAGE)
    const box = within(await section())
    await userEvent.click(box.getByRole('tab', { name: 'Theo dõi học sinh' }))
    const table = within(await box.findByRole('table', { name: 'Theo dõi học sinh' }))
    expect(table.getByLabelText('An, câu 1: Đúng')).toHaveTextContent('✓')
    expect(table.getByLabelText('An, câu 2: Chưa đúng, còn 2 lượt')).toHaveTextContent('↻ 4/10')
    expect(table.getByLabelText('Bình, câu 1: Chưa làm')).toHaveTextContent('–')
    expect(table.getByText('1/2 xong · 1 đúng')).toBeInTheDocument()
    expect(within(box.getByLabelText('Tổng quan')).getByText('em đã xem hết bài').previousSibling).toHaveTextContent('1/2')
    expect(within(box.getByLabelText('Tổng quan')).getByText('em chưa mở bài').previousSibling).toHaveTextContent('1')
    expect(table.getByLabelText('An: đã xem 100%')).toBeInTheDocument()
    expect(table.getByLabelText('Bình: chưa mở bài')).toHaveTextContent('Chưa mở')
    await userEvent.click(table.getByRole('button', { name: 'An' }))
    expect(await box.findByText(/Đã xem 1:30 \/ 1:30 · mở 2 lần · tổng thời gian phát 2:10/)).toBeInTheDocument()
    expect(box.getByText('AI chấm 4/10')).toBeInTheDocument()
    expect(box.getByText('Chưa đạt (cần 6)')).toBeInTheDocument()
    expect(box.queryByRole('button', { name: /Duyệt điểm|AI chấm lại/, hidden: true })).toBeNull()  // the AI's grade is final
  })

  it('keeps what the AI wrote and the questions on separate tabs', async () => {
    base(CLASS_STAFF)
    renderApp(PAGE)
    expect(await screen.findByRole('tab', { name: 'Nội dung', selected: true })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Câu hỏi trong video' })).toBeNull()
    await section()
    expect(screen.getByRole('tab', { name: 'Câu hỏi của học sinh', selected: true })).toBeInTheDocument()
  })

  it('someone who may only read sees no buttons', async () => {
    base({ ...TEACHER, permissions: TEACHER.permissions.filter((p) => p !== 'lessons.release') })
    renderApp(PAGE)
    const box = within(await section())
    for (const name of ['Duyệt', 'Sửa', 'Thêm câu hỏi', 'Phát hành cho học sinh']) expect(box.queryByRole('button', { name })).toBeNull()
  })

  it('never says nothing was found when something was', async () => {
    base(CLASS_STAFF, { ...QUIZ, items: [] })
    renderApp(PAGE)
    const box = within(await section())
    expect(box.getByText(/AI thấy thầy cô hỏi 1 câu nhưng chưa soạn được câu nào/)).toBeInTheDocument()
    expect(box.queryByText(/không thấy chỗ nào/)).toBeNull()
    await userEvent.click(box.getByRole('button', { name: 'Tự soạn tại đây' }))
    expect(screen.getByLabelText(/Hỏi tại/)).toHaveValue('1:05')
  })

  it('reads and writes times', () => {
    expect([clock(65), clock(80.5), clock(3723), clock(59.96)]).toEqual(['1:05', '1:20.5', '1:02:03', '1:00'])
    expect([seconds('1:05'), seconds('1:02:03,5'), seconds('12'), seconds('x'), seconds('1:'), seconds('')]).toEqual([65, 3723.5, 12, null, null, null])
  })
})

const SHIPPED = 'Bạn đọc bản ghi buổi học và soạn câu hỏi thay cho đoạn giáo viên hỏi cả lớp.'
const AI: AiSettings = { page: 'lessons', items: [
  { name: 'tom-tat-buoi-hoc', title: 'Tóm tắt buổi học', description: 'Tóm tắt.', trigger: 'Có bản ghi buổi học mới', status: 'live', status_label: 'Đang chạy', version: 1,
    shipped_body: 'Tóm tắt buổi học đầy đủ kiến thức cho đội giáo viên, đủ dài.', body: 'Tóm tắt buổi học đầy đủ kiến thức cho đội giáo viên, đủ dài.', body_changed: false, params: [], model: { value: null, default: 'flash', choices: [], dropped: null }, changed: false, changed_by: null, changed_at: null, shipped_newer: false },
  { name: 'cau-hoi-trong-video', title: 'Câu hỏi trong video', description: 'Soạn câu hỏi.', trigger: 'Giáo viên nhờ soạn câu hỏi trong video', status: 'live', status_label: 'Đang chạy', version: 3,
    shipped_body: SHIPPED, body: SHIPPED, body_changed: false, model: { value: null, default: 'flash', choices: ['pro'], dropped: null }, changed: false, changed_by: null, changed_at: null, shipped_newer: false,
    params: [{ key: 'max_cut_s', label: 'Đoạn hỏi dài nhất được cắt khỏi video', unit: 'giây', min: 30, max: 600, step: 10, hint: 'AI chọn dài hơn thì bỏ.', shipped: 300, value: 300 }],
    kinds: { kinds: ['single', 'fill', 'open'], prefer: ['open'], shipped: { kinds: ['single', 'multi', 'true_false', 'fill', 'order', 'match', 'open'], prefer: [] } } }] }

const SETTINGS = { 'GET /settings/ai': { sandboxes: [], disclosure: 'Trợ lý AI', queued: 0 }, 'GET /sandboxes': { items: [] }, 'GET /ai-settings/assignments': { page: 'assignments', items: [] } }
/** Cài đặt → AI, on the skill «Câu hỏi trong video». */
async function openSkill() {
  await userEvent.click(within(await screen.findByRole('list', { name: 'Kỹ năng AI: Bài giảng' })).getByRole('button', { name: 'Chỉnh Câu hỏi trong video' }))
  return within(await screen.findByRole('dialog', { name: 'Cài đặt AI cho bài giảng' }))
}

describe('Cài đặt AI trong trang Cài đặt', () => {
  it('the owner finds every skill of a page there and changes how the AI drafts questions', async () => {
    const s = server({ 'GET /session': OWNER, ...SETTINGS, 'GET /ai-settings/lessons': AI, 'PUT /ai-settings/lessons/cau-hoi-trong-video': AI.items[1] })
    renderApp('/settings?tab=ai')
    const list = within(await screen.findByRole('list', { name: 'Kỹ năng AI: Bài giảng' }))
    expect(list.getByText('Tóm tắt buổi học')).toBeInTheDocument()
    const d = await openSkill()
    expect(await d.findByText('Soạn câu hỏi.')).toBeInTheDocument()  // opened on the skill this panel uses
    const cut = d.getByRole('spinbutton', { name: 'Đoạn hỏi dài nhất được cắt khỏi video' })
    await userEvent.clear(cut); await userEvent.type(cut, '5')
    expect(d.getByText('Từ 30 tới 600 giây')).toBeInTheDocument()
    expect(d.getByRole('button', { name: 'Lưu' })).toBeDisabled()
    await userEvent.type(cut, '0')
    await userEvent.type(d.getByRole('textbox', { name: /Hướng dẫn cho AI/ }), ' Luôn hỏi bằng tiếng Việt.')
    expect(d.getByRole('option', { name: 'Mặc định (flash)' })).toBeInTheDocument()
    await userEvent.selectOptions(d.getByRole('combobox', { name: /Model AI/ }), 'pro')
    await userEvent.click(d.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ body: `${SHIPPED} Luôn hỏi bằng tiếng Việt.`, limits: { max_cut_s: 50 }, model: 'pro',
      kinds: ['single', 'fill', 'open'], prefer: ['open'] }))
  })

  it('the owner sets which kinds of question the AI uses and which first, once for every class', async () => {
    const s = server({ 'GET /session': OWNER, ...SETTINGS, 'GET /ai-settings/lessons': AI, 'PUT /ai-settings/lessons/cau-hoi-trong-video': AI.items[1] })
    renderApp('/settings?tab=ai')
    const d = await openSkill()
    const kinds = within(await d.findByRole('group', { name: 'Dạng câu hỏi' }))
    expect(within(kinds.getByRole('group', { name: 'Tự luận ngắn' })).getByRole('button', { name: 'Ưu tiên' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(kinds.getByRole('group', { name: 'Ghi âm' })).getByRole('button', { name: 'Không' })).toHaveAttribute('aria-pressed', 'true')
    expect(d.getByRole('button', { name: 'Lưu' })).toBeDisabled()
    await userEvent.click(within(kinds.getByRole('group', { name: 'Ghi âm' })).getByRole('button', { name: 'Ưu tiên' }))
    await userEvent.click(within(kinds.getByRole('group', { name: 'Điền từ' })).getByRole('button', { name: 'Không' }))
    await userEvent.click(d.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PUT')?.body).toEqual({ body: null, limits: { max_cut_s: 300 }, model: null,
      kinds: ['single', 'open', 'speak'], prefer: ['open', 'speak'] }))
  })

  it('cannot save with every kind turned off', async () => {
    server({ 'GET /session': OWNER, ...SETTINGS, 'GET /ai-settings/lessons': { ...AI, items: [{ ...AI.items[1], kinds: { ...AI.items[1].kinds!, kinds: ['open'], prefer: [] } }] } })
    renderApp('/settings?tab=ai')
    const d = await openSkill()
    await userEvent.click(within(await d.findByRole('group', { name: 'Tự luận ngắn' })).getByRole('button', { name: 'Không' }))
    expect(d.getByRole('alert')).toHaveTextContent('Cần bật ít nhất một dạng câu hỏi.')
    expect(d.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  it('the lesson page has no AI settings of its own; the owner is pointed to Cài đặt → AI', async () => {
    base(OWNER)
    renderApp(PAGE)
    const box = within(await section())
    expect(screen.queryByRole('button', { name: /Cài đặt AI|Chỉnh cách AI soạn/ })).not.toBeInTheDocument()
    expect(box.getByRole('link', { name: 'Cài đặt → AI' })).toHaveAttribute('href', '/settings?tab=ai')
  })

  it('a teacher is not offered it: a change would be every class\'s', async () => {
    base(TEACHER)
    renderApp(PAGE)
    await section()
    expect(screen.queryByRole('link', { name: 'Cài đặt → AI' })).not.toBeInTheDocument()
  })
})
