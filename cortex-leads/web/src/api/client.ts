/** Thin fetch wrapper for /api/v1. The session is an httpOnly cookie; state-changing calls carry the CSRF token. */
export class ApiError extends Error {
  status: number
  detail: unknown
  constructor(status: number, detail: unknown) {
    super(typeof detail === 'string' ? detail : `HTTP ${status}`)
    this.status = status
    this.detail = detail
  }
  /** Stable code the server gives for a refusal ({"code": "STALE"}); undefined for anything else. */
  get code(): string | undefined {
    const d = this.detail as { code?: string } | null
    return d && typeof d === 'object' ? d.code : undefined
  }
  /** Lint errors of a form: {"errors": [...]} (422) or pydantic's list. */
  get messages(): string[] {
    const d = this.detail as { errors?: string[]; message?: string } | { loc: string[]; msg: string }[] | null
    if (Array.isArray(d)) return d.map((x) => `${x.loc.slice(1).join('.')}: ${x.msg}`)
    if (d && typeof d === 'object') return d.errors ?? (d.message ? [d.message] : [])
    return []
  }
}

/** A dropped connection (fetch rejects, so the error is not an ApiError) or a gateway answering for a server that is restarting (502/503/504)
 *  is worth asking again. Any other answer is the server's word: asking again gets the same reply. */
export const isTransient = (e: unknown) => !(e instanceof ApiError) || e.status === 502 || e.status === 503 || e.status === 504
/** For react-query: up to four more tries, 1 s, 2 s, 4 s, 8 s apart (about 15 s in all), and only for a transient failure. */
export const retryTransient = (failures: number, e: unknown) => failures < 4 && isTransient(e)
export const retryBackoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 8000)

let csrf = ''
export const setCsrf = (token: string) => {
  csrf = token
}

/** One refresh at a time: a page that fires five requests as the access token runs out asks once, and all five wait for the answer.
 *  'refused' = the server said no (the sign-in is over); 'unreachable' = nobody answered, which says nothing about the sign-in. */
type Refresh = 'ok' | 'refused' | 'unreachable'
let refreshing: Promise<Refresh> | null = null
function refreshSession(): Promise<Refresh> {
  refreshing ??= fetch('/api/v1/session/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (res): Promise<Refresh> => {
      if (!res.ok) return isTransient(new ApiError(res.status, null)) ? 'unreachable' : 'refused'
      const me = (await res.json().catch(() => null)) as { csrf?: string } | null
      if (me?.csrf) setCsrf(me.csrf)  // the same sign-in, so the same token; set anyway in case the page was reloaded
      return 'ok'
    })
    .catch((): Refresh => 'unreachable')
    .finally(() => { refreshing = null })
  return refreshing
}

/** Calls whose 401 is their own answer (a wrong password or code, a refused refresh, a reset link), not a sign-in that ran out. */
const answersWith401 = (path: string) => path === '/session/login' || path === '/session/mfa' || path === '/session/refresh' || path.startsWith('/auth/')

/** Who to tell when the sign-in is over (the cookie expired or was revoked and no refresh saves it): the signed-in shell registers itself here and
 *  takes the person to the login page. One place for every page and form, so none of them shows "Không tải được" for what is really a sign-out. */
let signedOut: (() => void) | null = null
export const onSignedOut = (fn: (() => void) | null) => { signedOut = fn }

/** The access token is short-lived and the refresh token (an httpOnly cookie the page never sees) is long-lived. A 401 means the access token ran out:
 *  swap it once and repeat the call. Signing in and refreshing themselves are never retried. A refresh nobody answered is a dropped connection, thrown
 *  as one so react-query asks again; only a refused one ends the sign-in. */
export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, retried = false): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401 && !answersWith401(path)) {
    const r = retried ? 'refused' : await refreshSession()
    if (r === 'ok') return api<T>(method, path, body, true)
    if (r === 'unreachable') throw new TypeError('session refresh unreachable')
    signedOut?.()
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? null)
  return data as T
}

const GIVE_UP = new ApiError(0, { code: 'UPLOAD_INTERRUPTED', message: 'Tải lên bị gián đoạn. Kiểm tra mạng rồi thử lại.' })
const EXPIRED = new ApiError(410, { code: 'UPLOAD_EXPIRED', message: 'Phiên tải lên đã hết hạn. Hãy tải lại từ đầu.' })

/** An upload into Cortex's store (WP64): one signed URL per part, each good for that one part for a few hours. */
export interface UploadTicket { upload_id: string; name: string; part_bytes: number; parts: { n: number; url: string }[] }

/** One part, PUT to its signed URL. No cookie and no CSRF token go to the bucket: the URL itself is the permission. */
function sendPart(url: string, body: Blob, onBytes?: (loaded: number) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onBytes?.(e.loaded) }
    xhr.onload = () => resolve(xhr.status)
    xhr.onerror = () => reject(new Error('network'))
    xhr.send(body)
  })
}

const AT_ONCE = 3

/** Sends a file straight to Cortex's store in parts, a few at a time; a part that fails is sent again a few times. A recording can be hundreds
 *  of megabytes, so it is never held in memory whole: each part is a slice of the file. Cortex puts the parts together when told it is done. */
export async function uploadParts(file: File, ticket: UploadTicket, onProgress?: (percent: number) => void): Promise<void> {
  const total = file.size || 1
  const sent = new Map<number, number>()
  const report = () => onProgress?.(Math.min(100, Math.round(([...sent.values()].reduce((a, b) => a + b, 0) / total) * 100)))
  const queue = [...ticket.parts]
  const one = async (p: { n: number; url: string }) => {
    const slice = file.slice((p.n - 1) * ticket.part_bytes, Math.min(p.n * ticket.part_bytes, file.size))
    for (let failures = 0; ; failures++) {
      try {
        const status = await sendPart(p.url, slice, (n) => { sent.set(p.n, n); report() })
        if (status >= 200 && status < 300) { sent.set(p.n, slice.size); report(); return }
        if (status === 403) throw EXPIRED  // the signature ran out
        throw new Error(`status ${status}`)
      } catch (e) {
        sent.set(p.n, 0)
        if (e === EXPIRED || failures >= 3) throw e === EXPIRED ? e : GIVE_UP
      }
    }
  }
  const worker = async () => { for (let p = queue.shift(); p; p = queue.shift()) await one(p) }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, worker))
  onProgress?.(100)
}

export const get = <T>(path: string) => api<T>('GET', path)
export const put = <T>(path: string, body: unknown) => api<T>('PUT', path, body)
export const post = <T>(path: string, body?: unknown) => api<T>('POST', path, body ?? {})

/** What a refusal code means to a person. Unknown codes fall back to a generic line, never a raw code. */
const REFUSALS: Record<string, string> = {
  STALE: 'Khách vừa nhắn thêm: nháp đã cũ, hãy đọc lại tin mới.',
  NOT_PROPOSED: 'Nháp này đã được xử lý rồi.',
  OUTBOUND_OFF: 'Kênh này chưa bật gửi từ hệ thống: hãy tự gửi.',
  NO_SANDBOX: 'Chưa có sandbox Tổng kết buổi học đang chạy.',
  CONNECTOR_TRUST: 'Kênh này chưa được phép gửi từ hệ thống: hãy tự gửi.',
  WINDOW_CLOSED: 'Cửa sổ nhắn đã đóng: hãy tự liên hệ khách.',
  OFFCHANNEL_DRAFT: 'Nháp này dành cho gọi điện hoặc Zalo, không gửi qua kênh được.',
  OPTED_OUT: 'Khách đã từ chối nhận tin.',
  PAUSED: 'Hệ thống đang tạm dừng.',
  SLOT_FULL: 'Buổi này đã hết chỗ.',
  SLOT_GONE: 'Buổi này không còn nữa.',
  NOT_CONFIRMED: 'Lịch này đã được huỷ rồi.',
  NO_DIGEST_SANDBOX: 'Cần tạo sandbox "Báo cáo cho chủ" trước khi trò chuyện với AI tổng.',
  LLM_UNAVAILABLE: 'AI tổng chưa trả lời được lúc này, thử lại sau.',
  NOT_AVAILABLE: 'Mẫu này chưa mở.',
  BAD_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  BAD_CURRENT_PASSWORD: 'Mật khẩu hiện tại không đúng.',
  EMAIL_TAKEN: 'Email này đã có tài khoản.',
  LAST_OWNER: 'Doanh nghiệp phải còn ít nhất một chủ đang hoạt động.',
  SELF_CHANGE: 'Bạn không tự đổi được việc này cho chính mình; nhờ một chủ khác.',
  FORBIDDEN: 'Bạn không có quyền làm việc này.',
  RECOVERY_OFF: 'Chưa bật gửi thư. Hãy nhờ chủ trung tâm đặt lại mật khẩu cho bạn.',
  RESET_LIMITED: 'Bạn đã thử quá nhiều lần. Hãy đợi ít phút rồi thử lại.',
  BAD_RESET_TOKEN: 'Liên kết không dùng được hoặc đã hết hạn. Hãy xin liên kết mới.',
  NOT_CONFIGURED: 'Máy chủ chưa được cấu hình cho việc này.',
  PENDING_WORK: 'Một tin nhắn cho khách này đang được gửi đi. Hãy đợi vài giây rồi thử lại.',
  NO_FORM: 'Kỹ năng này không tạo từ form nên không sửa ở đây được.',
  DELETED: 'Kỹ năng này đã bị xoá: hãy khôi phục trước.',
  NOT_DELETED: 'Kỹ năng này chưa bị xoá.',
  BAD_SCHEDULE: 'Giờ hẹn đăng phải ở tương lai.',
  BAD_DUE: 'Hạn nộp phải ở tương lai và sau giờ hẹn đăng.',
  LOCKED: 'Tệp đính kèm và danh sách học sinh không đổi được sau khi đã tạo trên Classroom; hãy sửa trên Classroom.',
  ALREADY_PUBLISHED: 'Bài đã đăng cho học sinh rồi.',
  NOT_EDITABLE: 'Bài này không còn sửa được (đã bỏ hoặc đã xoá).',
  NO_DRIVE: 'Lớp này chưa nối Drive của giáo viên nên chưa tải tệp lên được. Hãy chọn tệp từ Google Drive thay thế.',
  BAD_TYPE: 'Chỉ nhận PDF, Word, PowerPoint, Excel, văn bản, ảnh, âm thanh và mp4.',
  TOO_LARGE: 'Tệp quá lớn (tối đa 25 MB).',
}
export function explain(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code && REFUSALS[e.code]) return REFUSALS[e.code]
    if (e.messages.length) return e.messages.join('; ')
    if (e.status === 403) return 'Bạn không có quyền làm việc này.'
  }
  return 'Không thực hiện được. Thử lại sau.'
}
