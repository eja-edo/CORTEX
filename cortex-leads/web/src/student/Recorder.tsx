import { Mic, RotateCcw, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui'

/** Records the student, lets them hear it and record again, and hands over the sound. Nothing leaves the device before "Gửi". */
export function Recorder({ maxS, busy, onSend, onNoMic }: { maxS: number; busy: boolean; onSend: (audio: Blob) => void; onNoMic?: () => void }) {
  const [state, setState] = useState<'idle' | 'asking' | 'recording'>('idle')
  const [left, setLeft] = useState(maxS)
  const [audio, setAudio] = useState<{ blob: Blob; url: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  const gone = useRef(false)
  const url = useRef<string | null>(null)
  const forget = () => { if (url.current) URL.revokeObjectURL(url.current); url.current = null }
  const stop = () => { if (rec.current && rec.current.state !== 'inactive') rec.current.stop() }
  useEffect(() => {
    gone.current = false
    return () => { gone.current = true; stop(); forget() }  // leaving the question lets go of the microphone
  }, [])
  useEffect(() => {
    if (state !== 'recording') return
    const began = Date.now()
    const t = setInterval(() => {
      const rest = Math.max(0, maxS - (Date.now() - began) / 1000)
      setLeft(Math.ceil(rest))
      if (rest <= 0) stop()
    }, 200)
    return () => clearInterval(t)
  }, [state, maxS])

  const start = async () => {
    setProblem(null); forget(); setAudio(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setProblem('Trình duyệt này không ghi âm được. Em thử Chrome hoặc Safari mới hơn.'); onNoMic?.(); return }
    setState('asking')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const off = () => stream.getTracks().forEach((t) => t.stop())
      if (gone.current) { off(); return }
      const r = new MediaRecorder(stream)
      const parts: Blob[] = []
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
      r.onstop = () => {
        off()
        if (gone.current) return
        const blob = new Blob(parts, { type: r.mimeType || 'audio/webm' })
        setState('idle')
        if (!blob.size) { setProblem('Chưa ghi được tiếng, em thử lại.'); return }
        url.current = URL.createObjectURL(blob)
        setAudio({ blob, url: url.current })
      }
      rec.current = r
      r.start()
      setLeft(maxS); setState('recording')
    } catch {
      if (!gone.current) { setState('idle'); setProblem('Chưa dùng được micro. Em cho phép trang dùng micro rồi bấm lại. Nếu máy không hỏi lại, em mở phần cài đặt của trang (cạnh ô địa chỉ) và bật Micro.'); onNoMic?.() }
    }
  }
  return (
    <div className="flex flex-col gap-3">
      {state === 'recording' ? <Button type="button" size="lg" variant="danger" onClick={stop}><Square aria-hidden />Dừng (còn {left} giây)</Button>
        : audio ? <>
          <audio controls src={audio.url} aria-label="Nghe lại bản ghi của em" className="w-full" />
          <Button type="button" size="lg" disabled={busy} onClick={() => void start()}><RotateCcw aria-hidden />Ghi lại</Button>
          <Button type="button" size="lg" variant="primary" busy={busy} onClick={() => onSend(audio.blob)}>Gửi bài ghi âm</Button></>
          : <Button type="button" size="lg" variant="primary" busy={state === 'asking'} onClick={() => void start()}><Mic aria-hidden />Bắt đầu ghi âm</Button>}
      {problem && <p role="alert" className="text-footnote text-bad">{problem}</p>}
      <p className="text-caption text-ink-2">Tối đa {maxS} giây. Mỗi lần gửi tính một lượt; em nghe lại trước khi gửi.</p>
    </div>)
}
