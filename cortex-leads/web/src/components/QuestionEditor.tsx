import { Check, Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { explain } from '../api/client'
import type { QuestionKind, QuestionSpec } from '../api/types'
import { KINDS, QUESTION_KIND } from './questionKinds'
import { Badge, Button, DialogActions, Field, Label, Modal, Notice, Segmented, fieldCls, textareaCls } from './ui'

/* Writing one question of any kind (`lessons.questions.Spec` on the server): the questions inside a recording (WP61) and the practice
   questions of a set (WP69) are the same thing, so they are written with the same form and shown the same way. */

export const EMPTY_SPEC: QuestionSpec = { kind: 'single', prompt: '', lead: '', follow: '', options: [], correct: [], truth: null, accept: [], pairs: [], sample: '', explanation: '', speak: 'answer', passage: '', max_s: 60, voice_lang: 'vi', ai_grade: false, pass_at: null, grade_prompt: '', points: 10 }
const rows = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean)

/** The form. `video`: the question is asked inside a recording, so it has a lead-in and a way back into it. `top`: fields of the caller's own
 *  (where in the recording), shown first; `blocked`: those fields are not right yet. */
export function SpecEditor({ title, initial, video, top, blocked, notice, busy, error, onSave, onClose }: {
  title: string; initial?: QuestionSpec; video?: boolean; top?: ReactNode; blocked?: boolean; notice?: ReactNode; busy: boolean; error: unknown; onSave: (spec: QuestionSpec) => void; onClose: () => void
}) {
  const s0 = initial ?? EMPTY_SPEC
  const [kind, setKind] = useState(s0.kind)
  const [prompt, setPrompt] = useState(s0.prompt)
  const [lead, setLead] = useState(s0.lead)
  const [follow, setFollow] = useState(s0.follow)
  const [options, setOptions] = useState<string[]>(s0.options.length ? s0.options : ['', '', '', ''])
  const [correct, setCorrect] = useState<number[]>(s0.correct)
  const [truth, setTruth] = useState<boolean>(s0.truth ?? true)
  const [order, setOrder] = useState(s0.kind === 'order' ? s0.options.join('\n') : '')
  const [accept, setAccept] = useState(s0.accept.join('\n'))
  const [pairs, setPairs] = useState<[string, string][]>(s0.pairs.length ? s0.pairs : [['', ''], ['', ''], ['', '']])
  const [sample, setSample] = useState(s0.sample)
  const [speak, setSpeak] = useState({ speak: s0.speak, passage: s0.passage, max_s: s0.max_s, voice_lang: s0.voice_lang, grade_prompt: s0.grade_prompt, points: s0.points, pass_at: s0.pass_at ?? null })
  const [explanation, setExplanation] = useState(s0.explanation)
  const send = () => {
    // an empty option is left out, so the marks move with the ones that stay
    const kept = options.map((x, i) => ({ x: x.trim(), i })).filter((o) => o.x)
    onSave({ ...EMPTY_SPEC, kind, prompt: prompt.trim(), explanation: explanation.trim(), lead: video ? lead.trim() : '', follow: video ? follow.trim() : '',
      ...(kind === 'single' || kind === 'multi' ? { options: kept.map((o) => o.x), correct: kept.flatMap((o, i) => (correct.includes(o.i) ? [i] : [])) } : {}),
      ...(kind === 'order' ? { options: rows(order) } : {}), ...(kind === 'true_false' ? { truth } : {}), ...(kind === 'fill' ? { accept: rows(accept) } : {}),
      ...(kind === 'match' ? { pairs: pairs.filter(([a, b]) => a.trim() || b.trim()) } : {}), ...(kind === 'speak' ? { ...speak, sample: sample.trim() } : {}), ...(kind === 'open' ? { sample: sample.trim(), grade_prompt: speak.grade_prompt, points: speak.points, pass_at: speak.pass_at } : {}) })
  }
  return (
    <Modal title={title} onClose={onClose} wide>
      {top}
      <Field label="Dạng câu hỏi"><select className={fieldCls} value={kind} onChange={(e) => { const k = e.target.value as QuestionKind; setKind(k); if (k === 'single') setCorrect(correct.slice(0, 1)) }}>
        {KINDS.map((k) => <option key={k} value={k}>{QUESTION_KIND[k]}</option>)}</select></Field>
      {video && <Field label="Lời dẫn" hint="Nối với điều vừa giảng, hiện trên câu hỏi"><input className={fieldCls} maxLength={300} value={lead} onChange={(e) => setLead(e.target.value)} /></Field>}
      <Field label="Câu hỏi" hint={kind === 'fill' ? 'Viết ___ ở chỗ trống' : undefined}><textarea className={`${textareaCls} min-h-16`} maxLength={500} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></Field>
      {(kind === 'single' || kind === 'multi') && (
        <div className="flex flex-col gap-2"><Label>Lựa chọn (đánh dấu đáp án đúng)</Label>
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type={kind === 'single' ? 'radio' : 'checkbox'} name="correct" aria-label={`Lựa chọn ${i + 1} là đáp án đúng`} checked={correct.includes(i)}
                onChange={() => setCorrect(kind === 'single' ? [i] : correct.includes(i) ? correct.filter((x) => x !== i) : [...correct, i])} />
              <input aria-label={`Lựa chọn ${i + 1}`} className={fieldCls} maxLength={200} value={o} onChange={(e) => setOptions(options.map((x, k) => (k === i ? e.target.value : x)))} />
            </div>))}
          {options.length < 8 && <Button type="button" variant="ghost" className="self-start" onClick={() => setOptions([...options, ''])}><Plus aria-hidden />Thêm lựa chọn</Button>}
        </div>)}
      {kind === 'true_false' && <Field label="Đáp án"><select className={fieldCls} value={truth ? '1' : '0'} onChange={(e) => setTruth(e.target.value === '1')}><option value="1">Đúng</option><option value="0">Sai</option></select></Field>}
      {kind === 'fill' && <Field label="Đáp án được chấp nhận" hint="Mỗi dòng một cách viết; không phân biệt hoa thường"><textarea className={`${textareaCls} min-h-16`} value={accept} onChange={(e) => setAccept(e.target.value)} /></Field>}
      {kind === 'order' && <Field label="Các mục theo đúng thứ tự" hint="Mỗi dòng một mục; học sinh thấy đã xáo"><textarea className={textareaCls} value={order} onChange={(e) => setOrder(e.target.value)} /></Field>}
      {kind === 'match' && (
        <div className="flex flex-col gap-2"><Label>Các cặp đúng</Label>
          {pairs.map((p, i) => <div key={i} className="grid grid-cols-2 gap-2">{([0, 1] as const).map((k) => (
            <input key={k} aria-label={`Cặp ${i + 1}, vế ${k ? 'phải' : 'trái'}`} className={fieldCls} maxLength={200} value={p[k]}
              onChange={(e) => setPairs(pairs.map((x, n) => (n === i ? (k ? [x[0], e.target.value] : [e.target.value, x[1]]) : x)))} />))}</div>)}
          {pairs.length < 8 && <Button type="button" variant="ghost" className="self-start" onClick={() => setPairs([...pairs, ['', '']])}><Plus aria-hidden />Thêm cặp</Button>}
        </div>)}
      {kind === 'speak' && <>
        <Segmented label="Ghi âm để" options={[{ id: 'answer', label: 'Trả lời câu hỏi' }, { id: 'read', label: 'Đọc lại bài' }]} value={speak.speak} onChange={(v) => setSpeak({ ...speak, speak: v })} />
        {speak.speak === 'read' && <Field label="Bài để học sinh đọc"><textarea className={textareaCls} maxLength={2000} value={speak.passage} onChange={(e) => setSpeak({ ...speak, passage: e.target.value })} /></Field>}
        <Field label="Câu trả lời mẫu" hint="Hiện sau khi em gửi; AI cũng đọc khi chấm"><textarea className={`${textareaCls} min-h-16`} maxLength={800} value={sample} onChange={(e) => setSample(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Tối đa (giây)"><input type="number" min={10} max={180} className={fieldCls} value={speak.max_s} onChange={(e) => setSpeak({ ...speak, max_s: Number(e.target.value) })} /></Field>
          <Field label="Điểm tối đa"><input type="number" min={1} max={100} className={fieldCls} value={speak.points} onChange={(e) => setSpeak({ ...speak, points: Number(e.target.value) })} /></Field>
          <Field label="Ngôn ngữ nói"><select className={fieldCls} value={speak.voice_lang} onChange={(e) => setSpeak({ ...speak, voice_lang: e.target.value as 'vi' | 'en' | 'auto' })}><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh</option><option value="auto">Tự nhận ra</option></select></Field>
          <Field label="Điểm đạt" hint={`Từ điểm này trở lên là qua câu; dưới thì em làm lại (tối đa 3 lần). Để trống: ${Math.ceil(speak.points / 2)}`}><input type="number" min={0} max={speak.points} placeholder={String(Math.ceil(speak.points / 2))} aria-label="Điểm đạt" className={fieldCls} value={speak.pass_at ?? ''} onChange={(e) => setSpeak({ ...speak, pass_at: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        </div>
        <Field label="Đáp án và cách chấm cho AI" hint="Riêng câu này: đáp án mẫu hoặc ý cần có, cách cho điểm. Học sinh không thấy. AI chấm ngay khi em gửi và em thấy điểm luôn; AI đọc bản chữ máy nghe, không chấm phát âm"><textarea className={textareaCls} maxLength={4000} value={speak.grade_prompt} onChange={(e) => setSpeak({ ...speak, grade_prompt: e.target.value })} /></Field>
      </>}
      {kind === 'open' && <>
        <Field label="Câu trả lời mẫu" hint="Hiện sau khi em đã trả lời; AI cũng đọc khi chấm"><textarea className={`${textareaCls} min-h-16`} maxLength={800} value={sample} onChange={(e) => setSample(e.target.value)} /></Field>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Điểm tối đa"><input type="number" min={1} max={100} className={`${fieldCls} w-24`} value={speak.points} onChange={(e) => setSpeak({ ...speak, points: Number(e.target.value) })} /></Field>
          <div className="min-w-0 flex-1"><Field label="Điểm đạt" hint={`Từ điểm này trở lên là qua câu; dưới thì em làm lại (tối đa 3 lần). Để trống: ${Math.ceil(speak.points / 2)}`}><input type="number" min={0} max={speak.points} placeholder={String(Math.ceil(speak.points / 2))} aria-label="Điểm đạt" className={fieldCls} value={speak.pass_at ?? ''} onChange={(e) => setSpeak({ ...speak, pass_at: e.target.value === '' ? null : Number(e.target.value) })} /></Field></div>
        </div>
        <Field label="Đáp án và cách chấm cho AI" hint="Riêng câu này: ý cần có, cách cho điểm, điều gì không bắt buộc. Học sinh không thấy. AI chấm ngay khi em gửi và em thấy điểm luôn"><textarea className={textareaCls} maxLength={4000} value={speak.grade_prompt} onChange={(e) => setSpeak({ ...speak, grade_prompt: e.target.value })} /></Field>
      </>}
      <Field label="Giải thích" hint="Hiện sau khi em làm xong câu"><textarea className={`${textareaCls} min-h-16`} maxLength={800} value={explanation} onChange={(e) => setExplanation(e.target.value)} /></Field>
      {video && <Field label="Lời nối về video" hint="Hiện sau khi em làm xong, trước khi video chạy tiếp"><input className={fieldCls} maxLength={400} value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>}
      {notice}
      {!!error && <Notice tone="bad">{explain(error)}</Notice>}
      <DialogActions><Button type="button" onClick={onClose}>Huỷ</Button>
        <Button type="button" variant="primary" busy={busy} disabled={blocked || prompt.trim().length < 3} onClick={send}>Lưu</Button></DialogActions>
    </Modal>)
}

/** The score an open or spoken answer needs, as the server counts it (`questions.pass_mark`). */
export const passOf = (s: QuestionSpec) => s.pass_at ?? Math.ceil(s.points / 2)

/** What the student is shown, with the right answer marked: the part of a question that matters at a glance. */
export function Shown({ s }: { s: QuestionSpec }) {
  return (
    <div aria-label="Học sinh thấy" className="flex flex-col gap-2 rounded-field border-[0.5px] border-line bg-surface p-3.5">
      {s.lead && <p className="text-footnote text-ink-2">{s.lead}</p>}
      <p className="text-callout font-semibold">{s.prompt}</p>
      {(s.kind === 'single' || s.kind === 'multi') && <ul className="flex flex-col gap-1 text-subhead">{s.options.map((o, i) => (
        <li key={i} className={s.correct.includes(i) ? 'flex items-center gap-1.5 font-semibold text-ok' : 'pl-5.5 text-ink-2'}>{s.correct.includes(i) && <Check className="size-4 shrink-0" aria-label="Đáp án đúng" />}{o}</li>))}</ul>}
      {s.kind === 'true_false' && <p className="text-subhead">Đáp án: <b className="font-semibold text-ok">{s.truth ? 'Đúng' : 'Sai'}</b></p>}
      {s.kind === 'fill' && <p className="text-subhead">Đáp án: <b className="font-semibold text-ok">{s.accept.join(' / ')}</b></p>}
      {s.kind === 'order' && <p className="text-subhead">Thứ tự đúng: <b className="font-semibold text-ok">{s.options.join(' → ')}</b></p>}
      {s.kind === 'match' && <ul className="flex flex-col gap-0.5 text-subhead font-semibold text-ok">{s.pairs.map(([x, y]) => <li key={x}>{x} – {y}</li>)}</ul>}
      {s.kind === 'speak' && s.passage && <blockquote className="rounded-field bg-surface-2 p-2.5 text-subhead whitespace-pre-wrap">{s.passage}</blockquote>}
      {(s.kind === 'open' || s.kind === 'speak') && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge>{s.kind === 'open' ? 'Gõ câu trả lời' : s.speak === 'read' ? `Đọc lại bài · tối đa ${s.max_s} giây` : `Trả lời bằng lời · tối đa ${s.max_s} giây`}</Badge>
          <Badge tone="ai">AI chấm · {s.points} điểm</Badge><Badge tone="ok">Đạt từ {passOf(s)}</Badge><Badge>Tối đa 3 lần</Badge>
        </div>)}
    </div>)
}
