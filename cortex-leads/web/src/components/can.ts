import type { Me } from '../api/types'
import { Perm, Role } from '../api/enums'

/** What the server says this person may do (`permissions` on /session). The server checks every call anyway; this only decides what to show. */
export const can = (me: Me | null | undefined, perm: Perm) => !!me?.permissions.includes(perm)

/** Customer care (Hộp thư, the catalog under Dữ liệu) is paused (DESIGN, 2026-11-23): the work is classes and teaching now. Its pages, API and
 *  data stay and still open by address; only the menu and where people start leave it. Set this back to false to bring it back. */
export const CARE_PAUSED = true

/** "Vận hành AI" (Kỹ năng, Công cụ & kết nối, AI tổng, a sandbox's page) is paused (DESIGN 2026-12-07): skills are tuned in Cài đặt AI now. The
 *  server does not even mount their API unless CL_AI_OPS_API is on, so their addresses lead to Cài đặt → AI. Set this back to false (and turn
 *  CL_AI_OPS_API on) to bring them back. */
export const AI_OPS_PAUSED = true

/** Whether the customer-care entries are offered to this person. While paused, someone who has classes to go to is not sent to the inbox; a
 *  role with nothing but the inbox keeps it, so nobody is left with an empty menu. */
export const showsCare = (me: Me | null | undefined) => can(me, Perm.INBOX_USE) && (!CARE_PAUSED || !can(me, Perm.LESSONS_READ))

/** Where this person starts: their inbox while customer care runs, otherwise their classes. */
export const homeOf = (me: Me | null | undefined) => (showsCare(me) ? '/inbox' : '/classes')

export const ROLE_LABEL: Record<Role, string> = { [Role.OWNER]: 'Chủ', [Role.STAFF]: 'Nhân viên', [Role.TEACHER]: 'Giáo viên' }

/** The role picker: what each role is, in the order it is offered. */
export const ROLE_OPTIONS: { value: Role; text: string }[] = [
  { value: Role.TEACHER, text: 'Giáo viên: chỉ quản lý lớp được giao' },
  { value: Role.STAFF, text: 'Nhân viên: trả lời khách, duyệt nháp' },
  { value: Role.OWNER, text: 'Chủ: toàn quyền, gồm quản lý tài khoản' },
]
