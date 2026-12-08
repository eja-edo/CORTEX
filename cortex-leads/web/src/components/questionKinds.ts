import type { QuestionKind } from '../api/types'

/* The kinds of question in a recording (WP61) and the three levels the owner sets each to in Cài đặt AI → Câu hỏi trong video. */
export const QUESTION_KIND: Record<QuestionKind, string> = { single: 'Một đáp án', multi: 'Nhiều đáp án', true_false: 'Đúng / sai', fill: 'Điền từ', order: 'Sắp xếp', match: 'Nối cặp', open: 'Tự luận ngắn', speak: 'Ghi âm' }
export const KINDS = Object.keys(QUESTION_KIND) as QuestionKind[]
export type Level = 'prefer' | 'use' | 'off'
export const LEVELS: { id: Level; label: string; title: string }[] = [{ id: 'prefer', label: 'Ưu tiên', title: 'AI chọn dạng này trước khi nó hợp với cách thầy cô hỏi' },
  { id: 'use', label: 'Dùng', title: 'AI được dùng khi hợp' }, { id: 'off', label: 'Không', title: 'AI không dùng dạng này' }]

export type KindPick = { kinds: QuestionKind[]; prefer: QuestionKind[] }
export const levelsOf = (p: KindPick) => Object.fromEntries(KINDS.map((k) => [k, p.prefer.includes(k) ? 'prefer' : p.kinds.includes(k) ? 'use' : 'off'])) as Record<QuestionKind, Level>
export const pickOf = (l: Record<QuestionKind, Level>): KindPick => ({ kinds: KINDS.filter((k) => l[k] !== 'off'), prefer: KINDS.filter((k) => l[k] === 'prefer') })
