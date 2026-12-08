import type { QuestionKind } from '../api/types'
import { KINDS, LEVELS, QUESTION_KIND, type Level } from './questionKinds'
import { Segmented } from './ui'

/** One row per kind of question: «Ưu tiên», «Dùng» or «Không». */
export function KindLevels({ value, onChange, disabled }: { value: Record<QuestionKind, Level>; onChange: (v: Record<QuestionKind, Level>) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">{KINDS.map((k) => (
      <div key={k} className="flex items-center justify-between gap-3"><span className="text-subhead">{QUESTION_KIND[k]}</span>
        <Segmented label={QUESTION_KIND[k]} options={LEVELS} value={value[k]} disabled={disabled} onChange={(v) => onChange({ ...value, [k]: v })} /></div>))}</div>)
}
