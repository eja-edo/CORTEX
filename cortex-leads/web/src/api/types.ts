import type { Perm, Role } from './enums'

export type { Perm, Role }
export interface Me {
  role: Role
  staff_ref: string | null
  tenant: string
  timezone: string
  csrf: string
  email: string
  name: string
  permissions: Perm[]
  ai: 'running' | 'paused' | 'none'
  mode: 'auto' | 'manual' | 'mixed'
  needs_person: number
  terms: Terms
}
/** The business's agreement to the terms and the privacy policy (WP67): the version in force, whether the business agreed, whether this person must now. */
export interface Terms { version: string; agreed: boolean; must_agree: boolean; agreed_at: string | null }

export type ConvFilter = 'need_human' | 'waiting' | 'silent' | 'all'
export interface ConvItem {
  id: string
  name: string
  snippet: string
  at: string
  channel: string
  badges: string[]
  state: string
}
export interface ConvList {
  items: ConvItem[]
  counts: Record<ConvFilter, number>
}
export interface Draft {
  id: string
  text: string
  claims: { value: string | number; source_id: string }[]
  needs_human: boolean
  route: 'channel' | 'offchannel'
  turn: boolean
  reason: string | null
  created_at: string
}
export interface Slot {
  code: string
  name: string
  ngay: string | null
  gio: string | null
  con_cho: number
}
export interface Conversation {
  id: string
  name: string
  channel: string
  state: string
  intent: string | null
  owner: string | null
  decision_maker: string | null
  promised_date: string | null
  window: { open: boolean; basis: string | null; expires_at: string | null }
  messages: { id: string; role: 'customer' | 'staff' | 'bot'; text: string; at: string }[]
  drafts: Draft[]
  facts: { id: string; kind: string; text: string; status: 'active' | 'candidate'; evidence: number; by_ai: boolean }[]
  bookings: { id: string; slot: string; at: string; by_ai: boolean }[]
  open_slots: Slot[]
  log: { at: string; label: string; skill: string | null }[]
}

export type SkillStatus = 'live' | 'shadow' | 'draft' | 'retired'
export interface SkillCan {
  trial: boolean
  live: boolean
  off: boolean
  again: boolean
  edit: boolean
  delete: boolean
  restore: boolean
}
export interface SkillItem {
  id: string
  name: string
  version: number
  description: string
  trigger: string
  status: SkillStatus
  source: 'custom' | 'card' | 'system'
  sandbox: string
  runs: number
  blocked: number
  ready: boolean  // the trial gate before going live: enough runs, at least one trial draft, and the owner has read them
  drafts: number  // trial drafts of the current text (since its last edit)
  read_at: string | null  // when the owner confirmed reading them
  waiting_for: 'runs' | 'drafts' | 'read' | null
  waiting_text: string | null
  can: SkillCan
  deleted: boolean
}
export interface SkillList {
  items: SkillItem[]
  counts: Record<'all' | SkillStatus | 'deleted', number>
  min_trial_runs: number
}
export interface SkillHistory {
  id: string
  at: string
  actor: string
  summary: string
  changes: { field: string; before: unknown; after: unknown }[]
  restorable: boolean
}
export interface SkillDetail extends SkillItem {
  created_at: string
  deleted_at: string | null
  deleted_by: string | null
  form: SkillSpec | null
  history: SkillHistory[]
  min_trial_runs: number
  trial_drafts: { asked: string; text: string; blocked: boolean }[]
  tools: string[]
  must_handoff: string[]
  never_say_count: number
  limits: Record<string, unknown>
  sends: boolean
}
export interface FormOptions {
  templates: { id: 'khach_im' | 'dung_hen'; label: string }[]
  intents: { id: string; label: string }[]
  has_sandbox: boolean
  locked: string[]
  always: string
}
export interface SkillSpec {
  template: 'khach_im' | 'dung_hen'
  slug: string
  description: string
  instructions: string
  after_hours: number
  intent: string | null
  max_touches: number
  never_say: string[]
  must_handoff: string[]
  examples?: { khach: string; tra_loi: string }[]
}
export interface SkillPreview {
  errors: string[]
  summary: { trigger: string; tools: string[]; locked: string[]; always: string; never_say_count: number; must_handoff: string[] }
}

export interface SandboxItem {
  id: string
  title: string
  purpose: string
  about: string
  status: 'active' | 'paused'
  send_mode: 'auto' | 'manual'
  customer_facing: boolean
  flow: string | null  // what comes in and where the output goes, for sandboxes that do not talk to customers
  budget: { runs_per_day: number | null; tokens_per_day: number | null; drafts_per_staff_per_day: number | null }
  usage: { runs: number; tokens: number }
  skills: { live: number; shadow: number }
  channels: { kind: string; status: string; sends: boolean }[]
}
export interface SandboxTemplate {
  id: 'customer_care' | 'owner_digest' | 'student_care'
  label: string
  description: string
  available: boolean
  reason?: string
}
export interface SandboxList {
  items: SandboxItem[]
  templates: SandboxTemplate[]
}

export interface Proposal {
  id: string
  kind: string
  signal: string
  sandbox: string
  skill: string | null
  change: { field: string; from: unknown; to: unknown } | null
  action: string
  evidence: string[]
  danger: boolean
}
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}
export interface ChatReply {
  reply: string
  refused: boolean
  verified: boolean
}

export interface AuditItem {
  id: string
  seq: number
  at: string
  actor: string
  role: string
  category: string
  action: string
  result: 'success' | 'denied' | 'failed'
  summary: string
  object: { type: string; id: string; label: string | null } | null
  ip: string | null
  has_metadata: boolean
}
export interface AuditDetail extends AuditItem {
  user_agent: string | null
  request_id: string | null
  session_id: string | null
  metadata: Record<string, unknown>
  hash: string
}
export interface AuditList {
  items: AuditItem[]
  total: number
  page: number
  page_size: number
  pages: number
  page_sizes: number[]
  actors: string[]
  categories: Record<string, string>
}
export interface AuditQuery {
  page: number
  page_size: number
  date_from?: string
  date_to?: string
  actor?: string
  category?: string
  result?: string
  q?: string
}
export interface AuditVerify {
  ok: boolean
  checked: number
  total?: number
  first_bad?: string
}

export type ToolLevel = 'read' | 'internal' | 'customer' | 'external'
export interface ToolRow {
  name: string
  label: string
  about: string
  level: ToolLevel
  level_label: string
}
export interface ToolList {
  items: (ToolRow & { sandboxes: { id: string; title: string; on: boolean }[]; skills: number })[]
  levels: Record<ToolLevel, string>
  counts: { tools: number; sources: number; channels: number }
}
export type Cell = 'uses' | 'allowed' | 'blocked' | 'off' | 'locked'
export interface SandboxDetail {
  id: string
  title: string
  purpose: string
  about: string
  status: 'active' | 'paused'
  profile: { id: string; version: number; ceiling: string; max_tool_calls: number }
  inputs: {
    channels: { kind: string; status: string; sends: boolean }[]
    catalog_items: number
    sources: { id: string; name: string; kind: string; status: string }[]
  }
  facing: { customer: boolean; tools: boolean }  // what this kind of sandbox has, so the page shows only that
  feeds: { id: string; kind: string; label: string; where: string; active: boolean; since: string; noun: string; unit: string; lessons: { done: number; failed: number; waiting: number } }[]
  pushes: { id: string; kind: string; label: string; where: string; active: boolean }[]
  tools: (ToolRow & { on: boolean; skills: string[] })[]
  skills: { id: string; name: string; status: SkillStatus; source: 'custom' | 'system'; trigger: string; cells: Record<string, Cell>; uses: number; total: number }[]
  levels: Record<ToolLevel, string>
  send: {
    mode: 'auto' | 'manual'
    auto_possible: boolean
    skills: { name: string; can_auto: boolean; effective: 'auto' | 'manual'; why: string }[]
    channels: { kind: string; can_send: boolean; problems: string[] }[]
  }
}
export interface ToolInSandbox extends ToolRow {
  on: boolean
  skills: string[]
  sandbox: string
  safety: string[]
  if_off: string | null
}

export type SourceState = 'active' | 'locked' | 'alert' | 'deleted'
export interface SourceItem {
  id: string
  name: string
  kind: 'http_readonly' | 'mcp'
  kind_label: string
  host: string
  description: string
  state: SourceState
  alert: string | null
  alert_code: string | null
  pinned_tools: string[]
  sandbox: { id: string; title: string } | null
  deleted_at: string | null
  deleted_by: string | null
  calls_7d: number
  errors_7d: number
  last_at: string | null
}
export interface SourceList {
  items: SourceItem[]
  counts: { all: number; deleted: number }
  attachable: { id: string; title: string }[]
  blocked: { id: string; title: string }[]
}
export interface SourceDetail extends SourceItem {
  url: string
  allow_hosts: string[]
  auth_saved: boolean
  auth_header: string | null
  pin: string
  pin_ok: boolean
  attachable: { id: string; title: string }[]
}
export interface NewSource {
  kind: 'http_readonly' | 'mcp'
  name: string
  description: string
  url: string
  host: string
  auth_header?: string
  secret?: string
  sandbox_id: string
  tool?: string
  arg?: string
}
export interface McpTool {
  name: string
  description: string
  read_only: boolean
}

export interface Member {
  mfa: boolean  // two-step sign-in is on (the owner may turn it off for staff and teachers)
  id: string
  email: string
  name: string
  role: Role
  staff_ref: string
  status: 'active' | 'disabled'
  invited: boolean
  phone: string | null
  birth_date: string | null
  national_id: string | null
  last_login_at: string | null
  created_at: string
  sessions: number
  you: boolean
  classes: { id: string; name: string }[]  // the classes a teacher is in charge of
}
export interface MySession {
  id: string
  current: boolean
  created_at: string
  last_seen_at: string
  ip: string | null
  user_agent: string | null
}

export interface LessonItem {
  id: string; storage: 'store' | 'drive' | null; origin: string | null; has_media: boolean; media_type: 'video' | 'audio' | null; language: string | null; name: string; status: 'queued' | 'working' | 'done' | 'failed'; status_label: string; attempts: number; sandbox: string
  created_at: string; finished_at: string | null; has_recap: boolean; problem: string | null; class_id: string; class_name: string | null
  released: boolean; released_at: string | null; released_by: string | null; awaiting_release: boolean  // a recap of a class set to "review" waits here for a person
  classroom: { state: 'posted' | 'waiting' | 'held' | 'failed'; course: string | null; published: boolean; error: string | null } | null
  session_id?: string | null  // the lesson day it belongs to (WP56)
  stage?: 'preparing' | 'transcribing' | 'summarizing' | null  // while working (WP59; preparing: WP64)
}
export interface LessonList { items: LessonItem[]; limit: number; can_upload: boolean; max_mb: number; classes: { id: string; name: string; can_upload: boolean; lessons: number }[] }
export type RecapMode = 'auto' | 'review'
export type GradingMode = 'manual' | 'review' | 'auto_write'
/** What `POST /classes` made: the class, its Drive folder (when Cortex made it), the Classroom course it is tied to, and whether grading was connected. */
export interface NewClassResult {
  id: string; name: string; folder_url: string | null; grading: boolean
  classroom: { course_id: string; course: string | null; url: string | null; created: boolean } | null
}
export interface ClassItem {
  id: string; name: string; sandbox_id: string | null; sandbox: string; grader_sandbox_id: string | null; account: string | null; account_id: string | null; linked: boolean; active: boolean; since: string; folder: string; folder_url: string | null; owned: boolean; can_upload: boolean
  webhook: string | null; has_webhook: boolean; lessons: { done: number; failed: number; waiting: number; held: number }
  classroom: { course_id: string; course: string | null; account_id: string | null } | null
  policy: { recap_mode: RecapMode; grading_mode: GradingMode; assignment_post_mode: 'manual' }
  students?: { sees_notes: boolean }  // the student page (WP58): whether approved remarks show there
  can_grade: boolean; grading: { assignments: number; to_review: number; pending: number; waiting: number; done: number }
}
export interface LessonDetail extends LessonItem {
  recap: { summary: string; topics: string[]; sections?: { title: string; points: string[] }[]; homework: { task: string; due: string | null }[]; class_notes: string } | null
  message: string | null; transcript: string | null
}

export type GradeStatus = 'pending' | 'queued' | 'working' | 'proposed' | 'approved' | 'rejected' | 'skipped' | 'failed'
export interface GradeItem {
  id: string; class_id: string; assignment_id: string; work_title: string; student: string; status: GradeStatus; status_label: string; ours: boolean; max_points: number | null
  total: number | null; flags: string[]; problems: number; reason: string | null; written: boolean; created_at: string
}
export interface GradeList { items: GradeItem[]; counts: Record<'pending' | 'proposed' | 'approved' | 'rejected' | 'skipped' | 'failed' | 'waiting', number>; limit: number }
export interface Criterion { id: string; label: string; points: number; descriptor: string }
export interface GradeCriterion { id: string; label: string; points: number; score: number; proposed: number | null; quote: string; comment: string; verified: boolean }
export interface GradeProposal { criteria: GradeCriterion[]; total: number; max_points: number; feedback: string; concerns: string[]; problems: string[]; flags: string[]; transcript?: string }
export interface GradeDetail extends GradeItem {
  content: string | null
  content_kind: string[]  // what the work was read from: text, pdf, docx, audio, video
  guide: { title: string; max_points: number; criteria: Criterion[]; answer_key: string | null; check_prompt?: string | null } | null
  proposal: GradeProposal | null
  final: { scores: Record<string, number>; total: number; max_points: number; write: string; feedback: string; manual?: boolean } | null
  decided_by: string | null; decided_at: string | null
  attachments: SubmissionFile[]  // what the student attached (WP57), listed once the submission is read
  by_hand: boolean  // a teacher may grade it themselves now
  previous?: { status: 'approved' | 'rejected'; final: { total: number; max_points: number } | null; decided_by: string | null; decided_at: string | null; written: boolean }[]  // decisions on earlier hand-ins
  link: string | null  // the submission in Classroom
}
/** One attachment: a Drive file opened through Cortex (`url`), a link as it is, or something only Classroom can open (`url` null). */
export interface SubmissionFile { kind: 'text' | 'pdf' | 'docx' | 'image' | 'audio' | 'video' | 'google' | 'link' | 'other'; title: string; url: string | null; size?: number; mime?: string }
export interface GradeDecision { action: 'approve' | 'reject'; scores?: Record<string, number>; feedback?: string }  // where the grade goes is the class's policy, not a choice per submission
export type AssignmentDraft = {
  id: string; class_id: string; course: string | null; title: string; description: string; max_points: number; criteria: Criterion[]; answer_key: string | null; check_prompt?: string | null; language: string | null; origin: 'teacher' | 'ai'; materials: Material[]
  status: 'draft' | 'created' | 'rejected' | 'failed'; due: string | null; publish: boolean; error: string | null; created_by: string | null; created_at: string
} & PostingInfo
/** Where a piece of work stands in Classroom: not made yet, a draft there, waiting for its time, out to the students, or made by a teacher in Classroom. */
export type Posting = 'draft' | 'classroom_draft' | 'scheduled' | 'published' | 'classroom' | 'deleted'
export interface PostingInfo { posting: Posting; topic: { id: string | null; name: string | null } | null; scheduled: string | null; assignees: { id: string; name: string }[] | null }
export type Material = { kind: 'drive'; id: string; title: string; share: 'VIEW' | 'EDIT' | 'STUDENT_COPY' } | { kind: 'link'; url: string; title: string }
  | { kind: 'youtube'; id: string; title: string; url: string } | { kind: 'form'; url: string; title: string }
export interface MaterialIn { url: string; title?: string; share: 'VIEW' | 'EDIT' | 'STUDENT_COPY' }
export interface AssignmentList { items: AssignmentDraft[]; sources: { id: string; label: string }[] }
export interface NewAssignment {
  class_id: string; title: string; description: string; max_points: number; criteria: Criterion[]; answer_key: string | null; check_prompt?: string | null; language: string | null; materials: MaterialIn[]
  due?: string | null; publish?: boolean; scheduled?: string | null; topic_name?: string | null; assignees?: { id: string; name: string }[]
  session_id?: string | null
}
/** Only the fields that are sent change; null clears a due date, a topic or a schedule. */
export interface AssignmentEdit {
  title?: string; description?: string; max_points?: number; criteria?: Criterion[]; answer_key?: string | null; check_prompt?: string | null
  due?: string | null; scheduled?: string | null; topic_name?: string | null
}
export interface ClassroomOptions { topics: { id: string; name: string }[]; students: { id: string; name: string }[]; problems: Record<string, string> }

export interface GoogleAccount {
  id: string; label: string; email: string | null; status: 'active' | 'revoked'; can: { classroom: boolean; classroom_post: boolean; classroom_create: boolean; drive: boolean; drive_read: boolean }
  connected_at: string; connected_by: string; used_by: { kind: 'classroom' | 'drive' | 'folder'; name: string; sandbox: string }[]
  refs: GoogleRef[]
}
/** One thing that signs in as an account: it keeps its data when the account is deleted and waits to be linked to another. */
export interface GoogleRef { kind: 'folder' | 'post' | 'classroom' | 'target'; id: string; name: string; active: boolean }
export interface GoogleList {
  configured: boolean; items: GoogleAccount[]; sources: GoogleSource[]; sandboxes: { id: string; title: string; purpose: string }[]
  kinds: { id: 'classroom' | 'classroom_post' | 'classroom_create' | 'drive' | 'drive_read'; label: string }[]
}
export interface GoogleSource {
  kind: 'classroom' | 'drive' | 'folder'; id: string; name: string; sandbox: string; active: boolean; account: string | null; account_id: string | null; legacy: boolean
}
export interface GoogleFolder { id: string; name: string; connected: boolean }
export interface GoogleCourse { id: string; name: string; section: string; connected: boolean }

/** One piece of work of a class, with where its submissions stand: the rows of a class page's "Bài tập" tab. */
export type ClassAssignment = {
  session_id?: string | null
  id: string; title: string; state: 'draft' | 'created'; ours: boolean; gradable: boolean; max_points: number | null; due: string | null; created_at: string
  counts: Record<'pending' | 'proposed' | 'approved' | 'rejected' | 'skipped' | 'failed' | 'waiting', number>; submissions: number
  description: string | null; criteria: Criterion[]; materials: Material[]; answer_key: string | null; check_prompt: string | null; language: string | null
} & PostingInfo
export interface ClassAssignments { class: { id: string; name: string; grading_mode: GradingMode }; items: ClassAssignment[] }

// --- Bảng theo dõi học sinh (giai đoạn 1) ---
export type WorkState = 'graded' | 'turned_in' | 'missing' | 'open'
export interface WorkMark { state: WorkState; late: boolean; score: number | null; source: 'classroom' | 'cortex' | null }
export interface StudentSummary { given: number; done: number; late: number; missing: number; graded: number; average: number | null }
export interface BoardWork { id: string; title: string; max_points: number | null; due: string | null; assignment_id: string | null; given: number; done: number }
export interface BoardStudent { id: string; name: string; active: boolean; summary: StudentSummary; marks: Record<string, WorkMark | null> }
export interface StudentBoard { class: { id: string; name: string }; can_sync: boolean; synced_at: string | null; works: BoardWork[]; students: BoardStudent[] }
export interface StudentCriterion { label: string; score: number; points: number; percent: number; works: number }
export type NoteKind = 'praise' | 'needs_work' | 'reminder'
/** An approved note on the day page. `own`: the teacher wrote it for the day (no video, `lesson_id` null), rather than approving the AI's (DESIGN 2026-12-07). */
export interface DayNote { id: string; kind: NoteKind; note: string; lesson_id: string | null; own: boolean }
/** An approved note in a student's record. `own`: the teacher wrote it for the day (no video); `day`: the lesson day it is from, when it has one. */
export interface StudentLessonNote { id: string; lesson_id: string | null; lesson: string; at: string; kind: NoteKind; note: string; quote: string; day_id?: string | null; day?: string | null; own?: boolean }
export interface StudentDetail {
  student: { id: string; name: string; active: boolean; aliases: string[]; portal?: PortalState }; summary: StudentSummary; criteria: StudentCriterion[]
  works: (Omit<BoardWork, 'given' | 'done'> & { mark: WorkMark | null; link: string | null; item_id: string | null; day_id?: string | null })[]
  lesson_notes: StudentLessonNote[]
  // Hồ sơ học sinh: the same student's roll call, watching and questions, and all of it lesson day by lesson day
  class: { id: string; name: string; active: boolean }; synced_at: string | null
  notes_waiting: { day_id: string | null; day: string | null; count: number }[]
  attendance: AttendanceTally; videos: VideoCounts; quiz: QuizCounts; flags: StudentFlag[]; days: StudentDayRow[]
}
// --- Hồ sơ học sinh (DESIGN 2026-12-07) ---
/** A rule of "cần chú ý" the student breaks, counted by the server (`progress/attention.py`). */
export type FlagCode = 'missing' | 'often_late' | 'away' | 'owes_video' | 'needs_work'
export interface StudentFlag { code: FlagCode; count: number }
export interface NoteCounts { praise: number; needs_work: number; reminder: number }
/** Recordings a student can play; `watched`: to the end; `owed`: of days they were away from, not yet watched enough. */
export interface VideoCounts { total: number; watched: number; owed: number }
export interface QuizCounts { asked: number; answered: number; right_first: number }
/** Who the student is. `email` and `account_id` are the owner's to see: null for a teacher. `id`: the row a link to the student names. */
export interface PersonWho { id: string; name: string; aliases: string[]; portal: PortalState; email: string | null; account_id: string | null }
export interface PersonPlace { id: string; name: string; student_id: string; current: boolean }
export interface PersonRow extends PersonWho {
  active: boolean; classes: PersonPlace[]; summary: Omit<StudentSummary, 'graded' | 'average'>; attendance: AttendanceTally; notes: NoteCounts; videos: VideoCounts
  flags: (StudentFlag & { class_id: string; class_name: string })[]
}
export interface PeopleOverview { classes: { id: string; name: string; active: boolean }[]; synced_at: string | null; people: PersonRow[] }
export interface PersonClass {
  class: { id: string; name: string; active: boolean }; student_id: string; active: boolean; current: boolean; synced_at: string | null
  summary: StudentSummary; attendance: AttendanceTally; notes: NoteCounts; videos: VideoCounts; quiz: QuizCounts; flags: StudentFlag[]
}
export interface PersonProfile { student: PersonWho; classes: PersonClass[] }
export interface StudentDayLesson { id: string; name: string; at: string; view: { pct: number; done: boolean; last_at: string | null } | null; must_watch: boolean; met: boolean; quiz: QuizCounts }
/** One lesson day of the student's; `id` null: what is not filed under any day. `works` and `notes` are ids into the detail's lists. */
export interface StudentDayRow {
  id: string | null; title: string | null; held_on: string | null; attendance: { status: AttendanceStatus; note: string | null } | null
  lessons: StudentDayLesson[]; works: string[]; notes: string[]; waiting: number; empty: boolean
}
// --- Học sinh thêm trong Cortex (WP60) ---
export interface StudentPlace { id: string; name: string; from_classroom: boolean; active: boolean }
export interface StudentAccount { id: string; name: string; email: string | null; state: 'waiting' | 'active' | 'disabled'; last_login_at: string | null; added_by: string | null; classes: StudentPlace[] }
/** What became of the student's mail. `file`: a development server wrote it to a file, nobody got it; `off`: the server cannot send mail. */
export type StudentMail = 'sent' | 'file' | 'failed' | 'off'
export interface StudentAccounts { items: StudentAccount[]; classes: { id: string; name: string }[] }
// --- Buổi học (WP56) ---
// --- Điểm danh tay (Q2) ---
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused'
/** Counted by the server from the marks a teacher typed; `rate`: days there (present or late) over days marked, null when none is marked. */
export interface AttendanceTally { marked: number; present: number; late: number; absent: number; excused: number; rate: number | null }
export interface AttendanceRow { id: string; name: string; active: boolean; status: AttendanceStatus | null; note: string | null; marked_at: string | null }
export interface AttendanceRoll { session: { id: string; title: string }; students: AttendanceRow[]; summary: AttendanceTally & { students: number } }
export interface ClassDay { id: string; title: string; held_on: string | null; in_classroom: boolean; lessons: number; held?: number; works: number; attendance?: AttendanceTally; created_at: string }
export interface ClassDays {
  class: { id: string; name: string }; in_classroom: boolean; items: ClassDay[]
  unsorted: { lessons: { id: string; name: string; status: LessonItem['status']; created_at: string }[]; assignments: { id: string; title: string; state: string }[]; classroom_works: { id: string; title: string }[] }
}
export interface DayStudent { id: string; name: string; active: boolean; aliases: string[]; summary: StudentSummary; marks: Record<string, WorkMark>; notes: DayNote[]; portal?: PortalState
  present?: AttendanceStatus | null; attendance?: AttendanceTally }  // this day's mark; the roll across the class's days
/** A student's access to the student page (WP58): when they last signed in (null: never), and whether the centre locked them out. */
export interface PortalState { account: boolean; signed_in_at: string | null; locked: boolean }
/** A document of a lesson day (WP62). `kind`: how the page shows it; `file` is only downloaded. */
export interface DayMaterial { id: string; name: string; size: number; kind: 'pdf' | 'image' | 'audio' | 'video' | 'text' | 'file'; at: string; preparing?: boolean }
export interface ClassDayDetail {
  materials: DayMaterial[]; material_max_mb: number
  session: ClassDay; class: { id: string; name: string }
  lessons: { id: string; name: string; status: LessonItem['status']; status_label: string; has_recap: boolean; awaiting_release: boolean; notes_to_review: number; created_at: string }[]
  works: BoardWork[]; drafts: { id: string; title: string; state: string }[]; students: DayStudent[]
}
// --- Nhận xét riêng từng học sinh trong buổi học (WP55) ---
export interface LessonNoteItem {
  id: string; student: { id: string; name: string } | null; candidates: { id: string; name: string }[]; kind: NoteKind; note: string; quote: string
  status: 'draft' | 'approved' | 'rejected'; decided_by: string | null; decided_at: string | null
}
export interface LessonNotes { state: 'off' | 'no_students' | 'waiting' | 'done' | 'failed'; error: string | null; items: LessonNoteItem[]; students: { id: string; name: string }[] }

// --- Câu hỏi trong video bài giảng (WP61) ---
export type QuestionKind = 'single' | 'multi' | 'true_false' | 'fill' | 'order' | 'match' | 'open' | 'speak'
export interface QuestionSpec {
  kind: QuestionKind; prompt: string; lead: string; follow: string; options: string[]; correct: number[]; truth: boolean | null; accept: string[]; pairs: [string, string][]; sample: string; explanation: string
  speak: 'read' | 'answer'; passage: string; max_s: number; voice_lang: 'vi' | 'en' | 'auto'; ai_grade: boolean; grade_prompt: string; points: number
  /** speak, open: the score that passes the AI's grade; null = half the points, rounded up */
  pass_at?: number | null
}
export type AskedAs = 'choose' | 'yes_no' | 'complete' | 'recall' | 'list' | 'steps' | 'pair' | 'explain' | 'produce' | 'read_aloud'
export type QuizMode = 'auto' | 'same' | 'similar'
export interface LessonQuestion { asked_as: AskedAs | null; mode: 'same' | 'similar' | null; id: string; at: number; cut_to: number | null; quote: string; spec: QuestionSpec; origin: 'ai' | 'teacher'; status: 'draft' | 'approved'; answered: number }
export interface LessonQuiz {
  ai: boolean; ai_voice: boolean; status: 'queued' | 'working' | 'done' | 'failed'; drafted: boolean; has_times: boolean; error: string | null; published_at: string | null; items: LessonQuestion[]
  seen: { at: number; quote: string; asked_as: AskedAs; why: string }[]
  /** what the drafting box starts from: this lesson's last drafting, else the class's, else the default */
  setup: QuizSetup
}
export interface QuizSetup { kinds: QuestionKind[]; prefer: QuestionKind[]; mode: QuizMode; max_items: number }
export interface QuestionIn { at: number; cut_to: number | null; spec: QuestionSpec }
export interface VoiceAnswer {
  /** a typed answer to an open question, graded the same way: no sound */
  written: boolean
  id: string; seconds: number; has_audio: boolean; status: 'queued' | 'working' | 'done' | 'failed'; transcript: string | null; points: number; pass_at: number; error: string | null
  proposal: { score: number; feedback: string; quote: string; concerns: string[]; match: number | null } | null
  /** the AI's grade, final and shown to the student at once (no teacher step since 2026-12-01) */
  final: { score: number; points: number; feedback: string; passed?: boolean; pass_at?: number } | null
}
/** WP65: how much of the recording one student has watched. `to_watch_s`: the recording without the parts cut for questions. */
export interface StudentWatch { pct: number; watched_s: number; to_watch_s: number; position: number; done: boolean; opens: number; spent_s: number; ranges: [number, number][]; last_at: string }
export interface QuizResults {
  questions: { id: string; at: number; prompt: string; kind: QuestionKind }[]; marked: number
  students: { id: string; name: string; answered: number; right_first: number; view: StudentWatch | null; answers: { question_id: string; text: string; correct: boolean | null; first_correct: boolean | null; tries: number; voice: VoiceAnswer | null }[] }[]
}

// --- Cài đặt (WP39-43) ---
export interface BusinessSettings {
  name: string
  timezone: string
  hours: { start: string; end: string }
  hours_differ: boolean
  hours_by_job: { title: string; start: string; end: string }[]
  ai_name: string | null
  disclosure: string
}
export interface NotifyTarget {
  id: string
  kind: 'telegram' | 'mezon'
  address: string  // masked by the server
  label: string | null
  sandbox_id: string | null
  sandbox: string | null
  created_at: string
}
export interface NotifyTargets {
  items: NotifyTarget[]
  telegram_ready: boolean
  sandboxes: { id: string; title: string }[]
}
export interface ChannelItem {
  id: string
  kind: string
  status: 'active' | 'disabled'
  sandbox: string | null
  sandbox_id: string
  sends: boolean
  created_at: string
  last_event_at: string | null
}
export interface Channels {
  items: ChannelItem[]
  kinds: string[]
  sandboxes: { id: string; title: string }[]
  ingest_url: string | null
}
export interface NewChannelResult {
  id: string
  kind: string
  secret: string
  ingest_url: string | null
}
export interface AiOverview {
  disclosure: string
  queued: number  // queued sends the kill switch would cancel
  sandboxes: { id: string; title: string; send_mode: 'auto' | 'manual'; status: 'active' | 'paused'; reply_after_s: number | null; skill_reply_after_s: number | null; skills: { name: string; status: string; sends: boolean }[]; never_say: string[]; must_handoff: string[] }[]
}
export interface EraseResult {
  erased: Record<string, number>
  not_reached: string[]
}

export interface CatalogRow {
  code: string
  name: string
  category: string | null
  price: number | null
  unit: string | null
  valid_until: string | null
  version: number
  state: 'ok' | 'soon' | 'expired'
}
export interface CatalogList {
  items: CatalogRow[]
  categories: string[]
  stats: { active: number; soon: number; expired: number; last_import_at: string | null }
  can_import: boolean
}
export interface CatalogImport {
  new: number
  changed: number
  unchanged: number
  errors: { line: number; message: string }[]
  to_save: number
  dry_run: boolean
}

export interface ClassKind { id: string; name: string; templates: number }
/** The compose form's fields, all optional but the name; picking one fills the form. */
export interface AssignmentTemplateIn {
  name: string; title: string | null; description: string | null; max_points: number | null; criteria: Criterion[] | null; answer_key: string | null
  check_prompt: string | null; language: string | null; topic_name: string | null; materials: MaterialIn[]
}
export interface AssignmentTemplate extends AssignmentTemplateIn { id: string; kind_id: string; criteria: Criterion[]; created_by: string | null; created_at: string }

/** The Drive picker: which connected accounts can open Google's file dialog, and which to start with. */
export interface PickerInfo { configured: boolean; default_account_id: string | null; browse: boolean; accounts: { id: string; label: string; email: string | null; can_pick: boolean }[] }
/** A one-hour access token narrowed to `drive.file`, for the browser only. */
export interface PickerToken { token: string; expires_in: number; api_key: string; app_id: string; email: string | null }

/** What sign-in answers: the person, or a request for the second step (the password was right; no session yet). */
export type LoginResult = Me | { mfa_required: true }
export interface MfaStatus { enabled: boolean; enabled_at: string | null; recovery_left: number }
export interface MfaSetup { secret: string; uri: string }
export type MfaWithCodes = MfaStatus & { recovery_codes: string[] }

/** Cài đặt AI of a page: the skills the page uses, each with its instructions and the few numbers the owner may change. */
export type AiPage = 'lessons' | 'assignments'
export interface AiParam { key: string; label: string; unit: string; min: number; max: number; step: number; hint: string; shipped: number; value: number }
export interface AiSkillSetting {
  name: string; title: string; description: string; trigger: string; status: string; status_label: string; version: number
  shipped_body: string; body: string; body_changed: boolean; params: AiParam[]
  /** value null = the default; choices = what the operator has cleared; dropped = a pick that was taken off the list */
  model: { value: string | null; default: string | null; choices: string[]; dropped: string | null }
  changed: boolean; changed_by: string | null; changed_at: string | null; shipped_newer: boolean
  /** «Câu hỏi trong video» only: the kinds it may draft and the ones it puts first, for every class */
  kinds?: { kinds: QuestionKind[]; prefer: QuestionKind[]; shipped: { kinds: QuestionKind[]; prefer: QuestionKind[] } }
}
export interface AiSettings { page: AiPage; items: AiSkillSetting[] }

/* WP69 — ôn tập: question sets of the business, tied to lesson days (`console/practice.py`). */
export interface Rate { asked: number; right: number; pct: number | null }
export interface PracticeQuestion { id: string; spec: QuestionSpec; origin: 'teacher' | 'video' | 'import' | 'ai'; version: number; rate: Rate }
export interface QuestionSetRow { id: string; name: string; topic: string | null; questions: number; classes: number; created_by: string | null; created_at: string; archived: boolean }
export interface DayPractice { session: { id: string; title: string }; video_questions: number; sets: (Omit<QuestionSetRow, 'questions'> & { editable: boolean; questions: PracticeQuestion[] })[]; suggested: QuestionSetRow[] }

/** Lịch học. `start_min` is minutes after midnight on the business's clock; `weekday` 0 = Monday. */
export type LessonStatus = 'regular' | 'moved' | 'cancelled' | 'makeup'
export interface TimetableLesson {
  class_id: string; class_name: string; date: string; start_min: number; minutes: number; place: string | null; status: LessonStatus; note: string | null
  slot_id: string | null; slot_date: string | null; change_id: string | null; session_id: string | null
}
export interface Timetable { today: string; classes: { id: string; name: string }[]; items: TimetableLesson[] }
export interface ScheduleSlot { id: string; weekday: number; start_min: number; minutes: number; place: string | null; valid_from: string; valid_to: string | null }
export interface WeeklySlot extends ScheduleSlot { class_id: string; class_name: string }
export interface ClassSchedule { class: { id: string; name: string }; today: string; slots: ScheduleSlot[] }
