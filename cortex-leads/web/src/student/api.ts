/** The student page's own client (WP58, docs/PHIEU-hocsinh.md): /api/student, its own cookie (the browser sends it only there) and its own
 *  CSRF token. Nothing here shares state with the console's client: a student is nobody in the console, and a person of a business is nobody here. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, retryBackoff, retryTransient } from '../api/client'
import type { AttendanceStatus, AttendanceTally, DayMaterial, QuestionKind } from '../api/types'
import type { NoticeFeed, NoticeSource } from '../components/NoticeBell'
import { setTimezone } from '../components/format'

export interface StudentMe { name: string | null; email: string | null; centre: string; timezone: string; csrf: string }
export interface Summary { given: number; done: number; late: number; missing: number; graded: number; average: number | null }
/** `todo`: the work that is overdue or due soon, the same pieces `summary.missing` and `due_soon` count. */
export interface StudentClass { id: string; name: string; summary: Summary; due_soon: number; todo?: Todo[] }
export interface Todo { id: string; title: string; due: string | null; state: 'missing' | 'open' }
/** `given`: posted from Cortex, and Classroom has said nothing about this student's copy. */
export type WorkState = 'given' | 'graded' | 'turned_in' | 'missing' | 'open'
export interface StudentWork {
  id: string; title: string; due: string | null; max_points: number | null; state: WorkState; late: boolean; score: number | null; link: string | null
  day: { id: string; title: string; held_on: string | null } | null
}
export interface StudentNote { id: string; kind: 'praise' | 'needs_work' | 'reminder'; note: string; lesson: string; at: string; day: string | null }
export interface StudentDay { id: string; title: string; held_on: string | null }
export interface StudentLesson {
  id: string; name: string; at: string; day_id: string | null; media: 'video' | 'audio' | null; questions?: number
  /** how much of it this student has watched, and where they stopped (WP65) */
  view?: LessonWatch | null
  must_watch?: MustWatch | null
  recap: { summary: string; sections: { title: string; points: string[] }[]; topics: string[]; homework: { task: string; due: string | null }[] } | null
}
export interface LessonWatch { pct: number; position: number; done: boolean; met?: boolean; reach?: number }
/** A student marked away from the lesson day must watch its recording: this much (percent), and whether they have. */
export interface MustWatch { at: number; met: boolean; reach: number }
export interface StudentMaterial extends DayMaterial { day_id: string }
export interface ClassDetail {
  materials: StudentMaterial[]
  on_classroom: boolean; days: StudentDay[]; lessons: StudentLesson[]
  class: { id: string; name: string }; synced_at: string | null; summary: Summary; works: StudentWork[]; due_soon: number
  notes_shown: boolean; notes: StudentNote[]
}
/** An answer names positions in the order the options were shown in, never the stored one (WP61). */
export interface QuizAnswer { choice: number[]; truth: boolean | null; text: string }
/** An open or spoken answer: `grading` while the AI grades it; then `grade` (the AI's, final) and `correct` = passed; `problem` when it could not be graded (the try is given back). */
export interface QuizState { answer: QuizAnswer; correct: boolean | null; tries: number; done: boolean; grade?: { score: number; points: number; feedback: string; passed?: boolean; pass_at?: number } | null; grading?: boolean; problem?: string | null; solution: (QuizAnswer & { explanation: string; follow?: string }) | null }
export interface QuizItem { id: string; at: number; cut_to: number | null; kind: QuestionKind; passage?: string; max_s?: number; points?: number; pass_at?: number; prompt: string; lead?: string; max_tries: number; options: string[]; left: string[]; state: QuizState | null }
export interface Place { id: string; name: string }
/** The student's own roll call in one class (Q2): the days a teacher marked them on, newest first. Never the teacher's note. */
export interface MyAttendance { id: string; name: string; summary: AttendanceTally; days: { id: string; title: string; held_on: string | null; status: AttendanceStatus; recording?: string | null }[] }

/** Where the "Đăng nhập bằng Google" button goes: a full page load, on to Google. */
export const SIGN_IN_URL = '/api/student/auth/start'

/** The page of this site to come back to after Google (a lesson a Classroom post links to), or '' for the student's classes. The server checks
    it again and drops anything else. */
export function backTo(next: string | null): string {
  return next && /^\/(classes\/[0-9a-f-]{36}|practice(\/[0-9a-f-]{36})?)(\?[A-Za-z0-9=&_-]*)?$/.test(next) ? next : ''
}

let csrf = ''
let signedOut: (() => void) | null = null
/** Told when a call finds the student's sign-in over; the shell registers itself and goes to the sign-in page. */
export const onStudentSignedOut = (fn: (() => void) | null) => { signedOut = fn }

export async function studentApi<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/student${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return answered<T>(res, path)
}

async function answered<T>(res: Response, path: string): Promise<T> {
  if (res.status === 401 && !path.startsWith('/auth/')) signedOut?.()
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? null)
  return data as T
}

/** null = not signed in. */
export function useStudentSession() {
  return useQuery({
    queryKey: ['student', 'session'],
    retry: retryTransient,
    retryDelay: retryBackoff,
    queryFn: async (): Promise<StudentMe | null> => {
      try {
        const me = await studentApi<StudentMe>('GET', '/session')
        csrf = me.csrf
        setTimezone(me.timezone)  // dates are read in the centre's time zone, as in the console
        return me
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
  })
}

export function useStudentLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => studentApi<{ ok: true }>('DELETE', '/session'),
    onSettled: () => { qc.removeQueries({ queryKey: ['student'] }); qc.setQueryData(['student', 'session'], null) },
  })
}

/** The student's own bell (WP72). Asked again every half minute while the page is in front. */
export function useStudentNotices(person: string): NoticeSource {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['student', 'notices'], queryFn: () => studentApi<NoticeFeed>('GET', '/notices'), refetchInterval: 30_000 })
  return {
    side: 'student', person, data: q.data?.items ? q.data : undefined, isError: q.isError, refetch: () => void q.refetch(),
    read: (ids) => void studentApi('POST', '/notices/read', { ids }).then(() => qc.invalidateQueries({ queryKey: ['student', 'notices'] })),
    save: (v) => studentApi('PUT', '/push-subscription', v),
    remove: (endpoint) => studentApi('POST', '/push-subscription/remove', { endpoint }),
  }
}

/** WP65: what the player played since the last report. Sent with `keepalive`, so a report made as the page goes away still arrives. */
export type WatchReport = { ranges: [number, number][]; position: number; duration: number; played: number; opened: boolean }
export const sendWatch = (lessonId: string, r: WatchReport) =>
  fetch(`/api/student/lessons/${lessonId}/progress`, { method: 'POST', credentials: 'same-origin', keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(r) }).then((res) => (res.ok ? (res.json() as Promise<LessonWatch>) : null)).catch(() => null)

export const useMyClasses = () => useQuery({ queryKey: ['student', 'classes'], queryFn: () => studentApi<{ classes: StudentClass[] }>('GET', '/classes') })
export const useMyAttendance = () => useQuery({ queryKey: ['student', 'attendance'], queryFn: () => studentApi<{ classes: MyAttendance[] }>('GET', '/attendance') })
export interface MyLesson { class_id: string; class_name: string; date: string; slot_date: string | null; start_min: number; minutes: number; place: string | null; status: 'regular' | 'moved' | 'cancelled' | 'makeup'; note: string | null }
export const useMySchedule = () => useQuery({ queryKey: ['student', 'schedule'], queryFn: () => studentApi<{ today: string; weeks: number; items: MyLesson[] }>('GET', '/schedule') })
// A class that is not there (404) is said at once; only a dropped connection or a restarting server is asked again.
export const useMyClass = (id: string) => useQuery({ queryKey: ['student', 'class', id], retry: retryTransient, retryDelay: retryBackoff, queryFn: () => studentApi<ClassDetail>('GET', `/classes/${id}`) })

export const useStudentQuiz = (lessonId: string, enabled: boolean) => useQuery({ queryKey: ['student', 'quiz', lessonId], enabled, refetchOnWindowFocus: false,
  queryFn: () => studentApi<{ items: QuizItem[] }>('GET', `/lessons/${lessonId}/quiz`),
  refetchInterval: (q) => (q.state.data?.items.some((x) => x.state?.grading) ? 3000 : false) })  // the AI is grading an answer: look again until it is done
export function useAnswer(lessonId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; answer: QuizAnswer }) => studentApi<{ state: QuizState }>('POST', `/lessons/${lessonId}/questions/${v.id}/answer`, v.answer),
    onSuccess: (r, v) => { keep(qc, lessonId, v.id, r.state) },
  })
}

const keep = (qc: ReturnType<typeof useQueryClient>, lessonId: string, id: string, state: QuizState) =>
  qc.setQueryData<{ items: QuizItem[] }>(['student', 'quiz', lessonId], (old) => old && { items: old.items.map((x) => (x.id === id ? { ...x, state } : x)) })
/** A spoken answer: the recording itself is the body. */
export function useSpeak(lessonId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { id: string; audio: Blob }) => {
      const path = `/lessons/${lessonId}/questions/${v.id}/voice`
      return answered<{ state: QuizState }>(await fetch(`/api/student${path}`, { method: 'POST', credentials: 'same-origin', body: v.audio,
        headers: { 'Content-Type': v.audio.type || 'application/octet-stream', 'X-CSRF-Token': csrf } }), path)
    },
    onSuccess: (r, v) => { keep(qc, lessonId, v.id, r.state) },
  })
}

export const useChoices = () => useQuery({ queryKey: ['student', 'choices'], retry: false,
  queryFn: () => studentApi<{ email: string | null; places: Place[] }>('GET', '/auth/choices') })

export function useChoose() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (tenantId: string) => studentApi<{ ok: true }>('POST', '/auth/choose', { tenant_id: tenantId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['student', 'session'] }),
  })
}

/** What the sign-in page says for the code Google's round trip came back with (`?error=`). */
export const SIGN_IN_PROBLEM: Record<string, string> = {
  NO_ACCOUNT: 'Trung tâm chưa thêm tài khoản Google này. Hãy đăng nhập bằng đúng Gmail em đã báo với trung tâm, hoặc hỏi giáo viên.',
  LOCKED: 'Trung tâm đã khoá truy cập của tài khoản này. Hãy hỏi giáo viên.',
  CANCELLED: 'Em chưa hoàn tất đăng nhập với Google. Hãy thử lại.',
  BAD_STATE: 'Phiên đăng nhập đã quá hạn. Hãy thử lại.',
  BAD_ID_TOKEN: 'Google không xác nhận được tài khoản. Hãy thử lại.',
  EXCHANGE_FAILED: 'Không liên lạc được với Google. Hãy thử lại sau ít phút.',
  NOT_CONFIGURED: 'Trung tâm chưa bật đăng nhập bằng Google. Hãy báo giáo viên.',
}

/* WP69 — ôn tập: one short round a day per class, more from the days the student gets wrong (`student/api.py`, /practice). */
export interface PracticeRound { id: string; total: number; done: number; minutes: number }
export interface PracticeItem extends Omit<QuizItem, 'id' | 'at' | 'cut_to'> { n: number; day: { id: string; title: string } }
export interface ClassPractice { class: Place; round: { id: string; minutes: number; done: number } | null; items: PracticeItem[]; days: { id: string; title: string; rate: number }[] }
export const useMyPractice = () => useQuery({ queryKey: ['student', 'practice'], queryFn: () => studentApi<{ classes: (Place & { round: PracticeRound | null })[] }>('GET', '/practice') })
export const useClassPractice = (classId: string) => useQuery({ queryKey: ['student', 'practice', classId], refetchOnWindowFocus: false, retry: retryTransient, retryDelay: retryBackoff,
  queryFn: () => studentApi<ClassPractice>('GET', `/practice/${classId}`),
  refetchInterval: (q) => (q.state.data?.items.some((x) => x.state?.grading) ? 3000 : false) })
const keepPractice = (qc: ReturnType<typeof useQueryClient>, classId: string, n: number, state: QuizState) => {
  qc.setQueryData<ClassPractice>(['student', 'practice', classId], (old) => old && { ...old, items: old.items.map((x) => (x.n === n ? { ...x, state } : x)) })
  qc.invalidateQueries({ queryKey: ['student', 'practice'], exact: true })
}
export function usePracticeAnswer(classId: string, roundId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { n: number; answer: QuizAnswer }) => studentApi<{ state: QuizState }>('POST', `/practice/rounds/${roundId}/items/${v.n}/answer`, v.answer),
    onSuccess: (r, v) => keepPractice(qc, classId, v.n, r.state),
  })
}
export function usePracticeSpeak(classId: string, roundId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { n: number; audio: Blob }) => {
      const path = `/practice/rounds/${roundId}/items/${v.n}/voice`
      return answered<{ state: QuizState }>(await fetch(`/api/student${path}`, { method: 'POST', credentials: 'same-origin', body: v.audio,
        headers: { 'Content-Type': v.audio.type || 'application/octet-stream', 'X-CSRF-Token': csrf } }), path)
    },
    onSuccess: (r, v) => keepPractice(qc, classId, v.n, r.state),
  })
}
