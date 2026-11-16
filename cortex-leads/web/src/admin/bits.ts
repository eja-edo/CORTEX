import { fieldCls, type Tone } from '../components/ui'
import type { AiState } from './api'

export const input = fieldCls
export const codeInput = `${fieldCls} text-center font-mono text-title3 tracking-[0.4em]`
export const AI_LABEL: Record<AiState, [string, Tone]> = {
  running: ['AI đang chạy', 'ok'], paused: ['AI tạm dừng', 'bad'], partial: ['Dừng một phần', 'warn'], none: ['Chưa có sandbox', 'neutral'],
}
