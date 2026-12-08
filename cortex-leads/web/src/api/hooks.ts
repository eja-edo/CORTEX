import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, get, post, put, retryBackoff, retryTransient, setCsrf, uploadParts, type UploadTicket } from './client'
import { setTimezone } from '../components/format'
import { keepPreviousData } from '@tanstack/react-query'
import type { NoticeFeed, NoticeSource } from '../components/NoticeBell'
import type { ClassSchedule, Timetable, WeeklySlot, AiOverview, AiPage, AiSettings, AiSkillSetting, AssignmentEdit, AssignmentList, AssignmentTemplate, AssignmentTemplateIn, AttendanceRoll, AttendanceStatus, AuditDetail, AuditList, AuditQuery, AuditVerify, BusinessSettings, CatalogImport, CatalogList, Channels, ChatReply, ChatTurn, ClassAssignments, ClassDay, ClassDayDetail, ClassDays, ClassItem, ClassKind, ClassroomOptions, Conversation, ConvFilter, ConvList, DayMaterial, DayNote, EraseResult, FormOptions, GoogleCourse, GoogleFolder, GoogleList, GradeDecision, GradeDetail, GradeList, GradingMode, LessonDetail, LessonList, LessonNoteItem, LessonNotes, DayPractice, LessonQuiz, LoginResult, QuestionSetRow, QuestionSpec, McpTool, Me, Member, MfaSetup, MfaStatus, MfaWithCodes, MySession, NewAssignment, NewChannelResult, NewClassResult, NewSource, NoteKind, NotifyTargets, PeopleOverview, PersonProfile, PickerInfo, PickerToken, PortalState, Proposal, QuestionIn, QuestionKind, QuizMode, QuizResults, RecapMode, Role, SandboxDetail, SandboxList, SkillDetail, SkillList, SkillPreview, SkillSpec, SourceDetail, SourceList, StudentAccount, StudentAccounts, StudentBoard, StudentDetail, StudentMail, SubmissionFile, Terms, ToolInSandbox, ToolList } from './types'

/** null = not signed in (a 401 is an answer here, not an error). */
export function useSession() {
  return useQuery({
    queryKey: ['session'],
    retry: retryTransient,  // a flaky network or a server restarting is asked again; a 401 is an answer and never retried
    retryDelay: retryBackoff,
    refetchInterval: 30_000,  // keeps going after a failure too, so the page reconnects on its own
    queryFn: async (): Promise<Me | null> => {
      try {
        const me = await get<Me>('/session')
        setCsrf(me.csrf)
        setTimezone(me.timezone)
        return me
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
  })
}

function signedIn(qc: ReturnType<typeof useQueryClient>, me: Me) {
  setCsrf(me.csrf)
  setTimezone(me.timezone)
  qc.setQueryData(['session'], me)
}

/** The password step. With two-step sign-in on, the answer is `{ mfa_required: true }` and nobody is signed in until `useLoginCode`. */
export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { email: string; password: string }) => post<LoginResult>('/session/login', b),
    onSuccess: (r) => { if ('csrf' in r) signedIn(qc, r) },
  })
}

/** The code step: a 6-digit code from the app, or one recovery code. */
export function useLoginCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (code: string) => post<Me & { recovery_left?: number }>('/session/mfa', { code }),
    onSuccess: (me) => signedIn(qc, me),
  })
}

export const useMfaStatus = () => useQuery({ queryKey: ['mfa'], queryFn: () => get<MfaStatus>('/account/mfa') })
function useMfaChange<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['mfa'] }) })
}
export const useMfaSetup = () => useMutation({ mutationFn: (password: string) => post<MfaSetup>('/account/mfa/setup', { password }) })
export const useMfaEnable = () => useMfaChange((code: string) => post<MfaWithCodes>('/account/mfa/enable', { code }))
export const useMfaDisable = () => useMfaChange((b: { password: string; code: string }) => post<MfaStatus>('/account/mfa/disable', b))
export const useMfaNewCodes = () => useMfaChange((b: { password: string; code: string }) => post<MfaWithCodes>('/account/mfa/recovery-codes', b))
/** The owner, for a staff member or teacher who lost their phone. */
export function useTeamMfaOff() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { id: string; password: string }) => post<{ mfa: false; sessions_ended: number }>(`/team/${b.id}/mfa/disable`, { password: b.password }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
  })
}

/** The owner agrees, for the business, to the version they were shown (WP67). The session comes back with it. */
export function useAgreeTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (version: string) => post<Terms>('/terms/accept', { version, consent_confirmed: true }),
    onSuccess: (terms) => qc.setQueryData<Me | null>(['session'], (me) => (me ? { ...me, terms } : me)),
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post('/session/logout'),
    onSuccess: () => {
      qc.clear()
      qc.setQueryData(['session'], null)
    },
  })
}

export function useKillSwitch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (paused: boolean) => post('/kill-switch', { paused }),
    onSuccess: () => qc.invalidateQueries(),
  })
}

export const useConversations = (filter: ConvFilter) =>
  useQuery({ queryKey: ['conversations', filter], queryFn: () => get<ConvList>(`/conversations?filter=${filter}`), refetchInterval: 15_000 })
export const useConversation = (id: string | undefined) =>
  useQuery({ queryKey: ['conversation', id], queryFn: () => get<Conversation>(`/conversations/${id}`), enabled: !!id, refetchInterval: 10_000 })

/** Every inbox action ends the same way: what the server now says replaces what we showed. */
export function useInboxAction<V>(run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['conversations'] })
      qc.invalidateQueries({ queryKey: ['conversation'] })
      qc.invalidateQueries({ queryKey: ['session'] })
    },
  })
}

export const useSkills = () => useQuery({ queryKey: ['skills'], queryFn: () => get<SkillList>('/skills') })
export const useSkill = (id: string | undefined) => useQuery({ queryKey: ['skill', id], queryFn: () => get<SkillDetail>(`/skills/${id}`), enabled: !!id })
export const useFormOptions = () => useQuery({ queryKey: ['skill-options'], queryFn: () => get<FormOptions>('/skills/form-options') })
export const usePreviewSkill = () => useMutation({ mutationFn: (spec: SkillSpec) => post<SkillPreview>('/skills/preview', spec) })
export function useCreateSkill() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (spec: SkillSpec) => post<{ id: string }>('/skills', spec),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['skills'] }),
  })
}
function useSkillChange<V>(run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['skills'] })
      qc.invalidateQueries({ queryKey: ['skill'] })
      qc.invalidateQueries({ queryKey: ['audit'] })
    },
  })
}
export const useEditSkill = (id: string) => useSkillChange((spec: SkillSpec) => put(`/skills/${id}`, spec))
export const useRevertSkill = (id: string) => useSkillChange((event_id: string) => post(`/skills/${id}/revert`, { event_id }))

export function useSkillVerb() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: 'trial' | 'live' | 'off' | 'again' | 'delete' | 'restore' }) => post(`/skills/${id}/${verb}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['skills'] })
      qc.invalidateQueries({ queryKey: ['skill'] })
    },
  })
}

/** The owner confirms reading a skill's trial drafts: the last step before it may go live. */
export function useSkillTrialRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => post(`/skills/${id}/trial-read`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['skills'] })
      qc.invalidateQueries({ queryKey: ['skill'] })
    },
  })
}

export const useSandboxes = () => useQuery({ queryKey: ['sandboxes'], queryFn: () => get<SandboxList>('/sandboxes'), refetchInterval: 20_000 })
export function useCreateSandbox() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { template: string; title: string }) => post('/sandboxes', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sandboxes'] }),
  })
}
export function useSandboxVerb() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: 'pause' | 'resume' }) => post(`/sandboxes/${id}/${verb}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['sandboxes'] })
      qc.invalidateQueries({ queryKey: ['session'] })
    },
  })
}

export const useProposals = (enabled: boolean) =>
  useQuery({ queryKey: ['proposals'], queryFn: () => get<{ items: Proposal[] }>('/proposals'), enabled })
export function useProposalVerb() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: 'accept' | 'dismiss' }) => post(`/proposals/${id}/${verb}`),
    onSettled: () => qc.invalidateQueries(),
  })
}
export const useChat = () => useMutation({ mutationFn: (messages: ChatTurn[]) => post<ChatReply>('/assistant/chat', { messages }) })

export const auditQueryString = (q: { [K in keyof AuditQuery]?: AuditQuery[K] | undefined }) =>
  Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
/** The page you are leaving stays on screen while the next one loads, so the table never flashes empty. */
export const useAudit = (q: AuditQuery) =>
  useQuery({ queryKey: ['audit', q], queryFn: () => get<AuditList>(`/audit?${auditQueryString(q)}`), placeholderData: keepPreviousData })
export const useAuditEvent = (id: string | null) =>
  useQuery({ queryKey: ['audit-event', id], queryFn: () => get<AuditDetail>(`/audit/${id}`), enabled: !!id })
export const useAuditVerify = () => useMutation({ mutationFn: () => get<AuditVerify>('/audit/verify') })

export const useTools = () => useQuery({ queryKey: ['tools'], queryFn: () => get<ToolList>('/tools') })
export const useSandbox = (id: string | undefined) => useQuery({ queryKey: ['sandbox', id], queryFn: () => get<SandboxDetail>(`/sandboxes/${id}`), enabled: !!id })
export const useToolInSandbox = (sandbox: string | undefined, tool: string | null) =>
  useQuery({ queryKey: ['sandbox-tool', sandbox, tool], queryFn: () => get<ToolInSandbox>(`/sandboxes/${sandbox}/tools/${tool}`), enabled: !!sandbox && !!tool })
export function useSwitchTool(sandbox: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ tool, on }: { tool: string; on: boolean }) => post(`/sandboxes/${sandbox}/tools/${tool}/${on ? 'on' : 'off'}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sandbox'] })
      qc.invalidateQueries({ queryKey: ['sandbox-tool'] })
      qc.invalidateQueries({ queryKey: ['tools'] })
    },
  })
}

export const useSources = () => useQuery({ queryKey: ['sources'], queryFn: () => get<SourceList>('/sources') })
export const useSource = (id: string | null) => useQuery({ queryKey: ['source', id], queryFn: () => get<SourceDetail>(`/sources/${id}`), enabled: !!id })
function useSourceChange<V, R = unknown>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sources'] })
      qc.invalidateQueries({ queryKey: ['source'] })
      qc.invalidateQueries({ queryKey: ['tools'] })
    },
  })
}
export const useSourceVerb = () => useSourceChange(({ id, verb }: { id: string; verb: 'lock' | 'unlock' | 'review' }) => post(`/sources/${id}/${verb}`))
export const useMoveSource = () => useSourceChange(({ id, sandbox_id }: { id: string; sandbox_id: string }) => put(`/sources/${id}/sandbox`, { sandbox_id }))
export const useCreateSource = () => useSourceChange((b: NewSource) => post<{ id: string }>('/sources', b))
export const useDescribeMcp = () =>
  useMutation({ mutationFn: (b: { url: string; host: string; auth_header?: string; secret?: string }) => post<{ tools: McpTool[] }>('/sources/mcp/describe', b) })

export const useChangePassword = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { current: string; new: string }) => post<{ other_sessions_ended: number }>('/session/password', b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['session'] }),
  })
}
export const useMySessions = () => useQuery({ queryKey: ['my-sessions'], queryFn: () => get<{ items: MySession[] }>('/session/sessions') })
export function useRevokeSession() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: string) => post(`/session/sessions/${id}/revoke`), onSuccess: () => qc.invalidateQueries({ queryKey: ['my-sessions'] }) })
}
export function useLogoutAll() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post('/session/logout-all'),
    onSuccess: () => {
      qc.clear()
      qc.setQueryData(['session'], null)
    },
  })
}

export const useStudentAccounts = (enabled = true) => useQuery({ queryKey: ['student-accounts'], enabled, queryFn: () => get<StudentAccounts>('/students') })
function useStudentChange<V, R = StudentAccount>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: () => { for (const k of ['student-accounts', 'students', 'day']) qc.invalidateQueries({ queryKey: [k] }) } })
}
export const useAddStudent = () => useStudentChange((b: { name: string; email: string; class_ids: string[] }) => post<StudentAccount & { mail: StudentMail }>('/students', b))
export const useSendStudentMail = () => useStudentChange((id: string) => post<{ mail: StudentMail }>(`/students/${id}/send-mail`))
export const useSetStudentClasses = () => useStudentChange((v: { id: string; class_ids: string[] }) => put<StudentAccount>(`/students/${v.id}/classes`, { class_ids: v.class_ids }))
export const useEditStudent = () => useStudentChange(({ id, ...b }: { id: string; name?: string; status?: 'active' | 'disabled' }) => api<StudentAccount>('PATCH', `/students/${id}`, b))
export const useTeam = () => useQuery({ queryKey: ['team'], queryFn: () => get<{ items: Member[]; min_password: number }>('/team') })
function useTeamChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }) })
}
export const useAddMember = () => useTeamChange((b: { email: string; name: string; role: Role }) => post<{ id: string; email: string; staff_ref: string; mail_sent: boolean; kind: 'invite' | 'reset' }>('/team', b))
export const useUpdateMember = () => useTeamChange(({ id, ...b }: { id: string; role?: Role; status?: 'active' | 'disabled'; name?: string; email?: string; phone?: string; birth_date?: string | null; national_id?: string }) => api<Member & { mail_sent?: boolean }>('PATCH', `/team/${id}`, b))
export const useSetTeacherClasses = () => useTeamChange(({ id, class_ids }: { id: string; class_ids: string[] }) => api<Member>('PUT', `/team/${id}/classes`, { class_ids }))
export const useSendMemberLink = () => useTeamChange((id: string) => post<{ id: string; email: string; mail_sent: boolean; kind: 'invite' | 'reset' }>(`/team/${id}/send-link`))
export const useEndMemberSessions = () => useTeamChange((id: string) => post<{ ended: number }>(`/team/${id}/end-sessions`))

/** null = follow the skill. The owner's wait before the AI answers a customer who just wrote. */
export function useReplyWait(sandbox: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (seconds: number | null) => post<{ reply_after_s: number | null; changed: boolean }>(`/sandboxes/${sandbox}/reply-wait`, { seconds }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'ai'] }),
  })
}

export function useSendMode(sandbox: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (mode: 'auto' | 'manual') => post<{ send_mode: string; changed: boolean }>(`/sandboxes/${sandbox}/send-mode`, { mode }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sandbox'] })
      qc.invalidateQueries({ queryKey: ['sandboxes'] })
      qc.invalidateQueries({ queryKey: ['settings', 'ai'] })
      qc.invalidateQueries({ queryKey: ['session'] })
    },
  })
}

export const useLessons = (classId?: string) => useQuery({ queryKey: ['lessons', classId ?? 'all'], queryFn: () => get<LessonList>(classId ? `/lessons?class_id=${classId}` : '/lessons'),
  refetchInterval: (q) => (q.state.data?.items.some((l) => l.status === 'queued' || l.status === 'working') ? 4_000 : 15_000), placeholderData: keepPreviousData })  // faster while a recording is being worked on
export const useLesson = (id: string | null) => useQuery({ queryKey: ['lesson', id], queryFn: () => get<LessonDetail>(`/lessons/${id}`), enabled: !!id,
  refetchInterval: (q) => (q.state.data && (q.state.data.status === 'queued' || q.state.data.status === 'working') ? 4_000 : false) })  // the recap appears by itself when it is written

/** `scope` narrows the list and its counts to one class or one piece of work. */
export const useGrading = (status: string, scope: { assignmentId?: string; classId?: string } = {}) => useQuery({
  queryKey: ['grading', status, scope.assignmentId ?? '', scope.classId ?? ''],
  queryFn: () => get<GradeList>(`/grading?status=${status}${scope.assignmentId ? `&assignment_id=${scope.assignmentId}` : ''}${scope.classId ? `&class_id=${scope.classId}` : ''}`),
  refetchInterval: 15_000,
})
export const useClassAssignments = (classId: string) => useQuery({ queryKey: ['class-assignments', classId], queryFn: () => get<ClassAssignments>(`/classes/${classId}/assignments`), refetchInterval: 15_000 })
export function useAskGrading() {
  const qc = useQueryClient()
  const done = () => { qc.invalidateQueries({ queryKey: ['grading'] }); qc.invalidateQueries({ queryKey: ['class-assignments'] }); qc.invalidateQueries({ queryKey: ['classes'] }) }
  return {
    one: useMutation({ mutationFn: (id: string) => post<{ queued: number }>(`/grading/${id}/grade`, {}), onSettled: done }),
    all: useMutation({ mutationFn: (assignmentId: string) => post<{ queued: number }>(`/assignments/${assignmentId}/grade`, {}), onSettled: done }),
  }
}
export function useReleaseLesson() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: string) => post<{ released: string }>(`/lessons/${id}/release`, {}), onSettled: () => { qc.invalidateQueries({ queryKey: ['lessons'] }); qc.invalidateQueries({ queryKey: ['lesson'] }); qc.invalidateQueries({ queryKey: ['classes'] }) } })
}
export const useGradeItem = (id: string | null) => useQuery({ queryKey: ['grade', id], queryFn: () => get<GradeDetail>(`/grading/${id}`), enabled: !!id })
export function useGradeDecision(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: GradeDecision) => post<{ status: string; total?: number; written?: boolean }>(`/grading/${id}/decision`, b),
    onSettled: () => { qc.invalidateQueries({ queryKey: ['grading'] }); qc.invalidateQueries({ queryKey: ['grade', id] }); qc.invalidateQueries({ queryKey: ['sandboxes'] }); qc.invalidateQueries({ queryKey: ['class-assignments'] }); qc.invalidateQueries({ queryKey: ['classes'] }) },
  })
}
export function useReadSubmission(id: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => post<{ content: string | null; attachments: SubmissionFile[]; notes: string[] }>(`/grading/${id}/read`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['grade', id] }) })
}
export function useGradeByHand(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { scores: Record<string, number>; feedback: string; write: 'none' | 'draft' | 'return' }) => post<{ status: string; total: number; written: boolean }>(`/grading/${id}/manual`, b),
    onSettled: () => { for (const k of ['grading', 'grade', 'class-assignments', 'classes', 'day']) qc.invalidateQueries({ queryKey: [k] }) },
  })
}
export const useAssignments = (classId?: string) => useQuery({ queryKey: ['assignments', classId ?? 'all'], queryFn: () => get<AssignmentList>(classId ? `/assignments?class_id=${classId}` : '/assignments') })
function useAssignmentChange<V, R = unknown>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSettled: () => { for (const k of ['assignments', 'class-assignments', 'day', 'days']) qc.invalidateQueries({ queryKey: [k] }) } })
}
export const useCreateAssignment = () => useAssignmentChange((b: NewAssignment) => post('/assignments', b))
/** «Đăng»: the draft is saved, then approved by the same person in the same click, so it goes to Classroom as the form says (now, as a
 *  Classroom draft, or at a time). Two calls, not a second way in: the approval is the one that always runs. When the second fails the draft is
 *  kept and the error says so (`saved`). */
export const useCreateAndPost = () => useAssignmentChange(async (b: NewAssignment) => {
  const d = await post<{ id: string }>('/assignments', b)
  try {
    return await post(`/assignments/${d.id}/decision`, { action: 'approve', publish: b.publish ?? true, due: b.due ?? null, scheduled: b.scheduled ?? null })
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { saved: true })
  }
})
export const useAiAssignment = () => useAssignmentChange((b: { class_id: string; topic: string; level: string; minutes: number; session_id?: string | null }) => post('/assignments/ai', b))
export const useAssignmentDecision = () =>
  useAssignmentChange((b: { id: string; action: 'approve' | 'reject'; publish?: boolean; due?: string | null; scheduled?: string | null }) =>
    post(`/assignments/${b.id}/decision`, { action: b.action, publish: b.publish ?? false, due: b.due ?? null, scheduled: b.scheduled ?? null }))
export const useEditAssignment = () => useAssignmentChange(({ id, ...b }: { id: string } & AssignmentEdit) => api('PATCH', `/assignments/${id}`, b))
export const usePublishAssignment = () => useAssignmentChange((id: string) => post(`/assignments/${id}/publish`))
export const useDeleteAssignment = () => useAssignmentChange((id: string) => api('DELETE', `/assignments/${id}`))
/** The course's topics and students, to choose from when posting. */
export const useStudentBoard = (classId: string, enabled = true) =>
  useQuery({ queryKey: ['students', classId], enabled, queryFn: () => get<StudentBoard>(`/classes/${classId}/students`) })
/** Locks a student out of the student page (WP58), or lets them back in; their sign-ins end at once. */
export function useLockPortal(classId: string, studentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (locked: boolean) => put<{ portal: PortalState }>(`/classes/${classId}/students/${studentId}/portal`, { locked }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['day'] }); void qc.invalidateQueries({ queryKey: ['students', classId] }) },
  })
}
/** Hồ sơ học sinh: every student of the caller's classes, one row per child; and one child with the classes of theirs the caller may see. */
export const usePeople = () => useQuery({ queryKey: ['people'], queryFn: () => get<PeopleOverview>('/students/overview') })
export const usePerson = (id: string) => useQuery({ queryKey: ['people', id], queryFn: () => get<PersonProfile>(`/students/people/${id}`) })
export const useStudentDetail = (classId: string, studentId: string | null) =>
  useQuery({ queryKey: ['students', classId, studentId], enabled: !!studentId, queryFn: () => get<StudentDetail>(`/classes/${classId}/students/${studentId}`) })
export function useSyncStudents(classId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => post<{ students: number; works: number; submissions: number }>(`/classes/${classId}/students/sync`, {}),
    onSettled: () => { qc.invalidateQueries({ queryKey: ['students', classId] }); qc.invalidateQueries({ queryKey: ['day'] }); qc.invalidateQueries({ queryKey: ['days', classId] }) } })
}
export const useLessonNotes = (lessonId: string, enabled = true) =>
  useQuery({ queryKey: ['lesson-notes', lessonId], enabled, queryFn: () => get<LessonNotes>(`/lessons/${lessonId}/student-notes`) })
export function useDecideNote(lessonId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { id: string; action: 'approve' | 'reject'; student_id?: string; note?: string }) =>
    post<LessonNoteItem>(`/lesson-notes/${v.id}/decision`, { action: v.action, ...(v.student_id ? { student_id: v.student_id } : {}), ...(v.note ? { note: v.note } : {}) }),
    onSettled: () => { qc.invalidateQueries({ queryKey: ['lesson-notes', lessonId] }); qc.invalidateQueries({ queryKey: ['students'] }) } })
}
/** A teacher's own word on a student's notes for a day (DESIGN 2026-12-07): change an approved one, take it back, or write one. */
export const useEditNote = () => useDayChange((v: { id: string; kind: NoteKind; note: string }) => api<DayNote>('PATCH', `/lesson-notes/${v.id}`, { kind: v.kind, note: v.note }))
export const useRemoveNote = () => useDayChange((id: string) => api<{ removed: string }>('DELETE', `/lesson-notes/${id}`))
export const useWriteNote = (sessionId: string) =>
  useDayChange((v: { student_id: string; kind: NoteKind; note: string }) => post<DayNote>(`/sessions/${sessionId}/student-notes`, v))
export function useRedoNotes(lessonId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => post<{ dropped: number }>(`/lessons/${lessonId}/student-notes/redo`, {}), onSettled: () => qc.invalidateQueries({ queryKey: ['lesson-notes', lessonId] }) })
}
// --- Câu hỏi trong video bài giảng (WP61) ---
export const useLessonQuiz = (lessonId: string) =>
  useQuery({ queryKey: ['lesson-quiz', lessonId], queryFn: () => get<LessonQuiz>(`/lessons/${lessonId}/quiz`),
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'queued' || q.state.data.status === 'working') ? 5_000 : false) })
export const useQuizResults = (lessonId: string, enabled: boolean) =>
  useQuery({ queryKey: ['lesson-quiz', lessonId, 'results'], enabled, queryFn: () => get<QuizResults>(`/lessons/${lessonId}/quiz/results`),
    refetchInterval: (q) => (q.state.data?.students.some((s) => s.answers.some((a) => a.voice?.status === 'queued' || a.voice?.status === 'working')) ? 5_000 : false) })
function useQuizChange<V>(lessonId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ['lesson-quiz', lessonId] }) })
}
export const useDraftQuiz = (lessonId: string) => useQuizChange(lessonId, (v: { max_items: number; mode: QuizMode }) => post(`/lessons/${lessonId}/quiz`, v))
export const useSaveQuestion = (lessonId: string) => useQuizChange(lessonId, ({ id, ...v }: QuestionIn & { id?: string }) =>
  (id ? put(`/lesson-questions/${id}`, v) : post(`/lessons/${lessonId}/quiz/questions`, v)))
export const useDecideQuestion = (lessonId: string) => useQuizChange(lessonId, (v: { id: string; action: 'approve' | 'reject' }) => post(`/lesson-questions/${v.id}/decision`, { action: v.action }))
const voicePath = (lessonId: string, id: string) => `/lessons/${lessonId}/quiz/voices/${id}`
export const useDropVoice = (lessonId: string) => useQuizChange(lessonId, (id: string) => api('DELETE', `${voicePath(lessonId, id)}/audio`))
export const usePublishQuiz = (lessonId: string) => useQuizChange(lessonId, (on: boolean) => post(`/lessons/${lessonId}/quiz/publish`, { on }))
export function useSetAliases(classId: string, studentId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (aliases: string[]) => put<{ aliases: string[] }>(`/classes/${classId}/students/${studentId}/aliases`, { aliases }),
    onSettled: () => { qc.invalidateQueries({ queryKey: ['students', classId] }); qc.invalidateQueries({ queryKey: ['day'] }); qc.invalidateQueries({ queryKey: ['people'] }) } })
}
export const useClassDays = (classId: string) => useQuery({ queryKey: ['days', classId], queryFn: () => get<ClassDays>(`/classes/${classId}/sessions`) })
export const useClassDay = (id: string) => useQuery({ queryKey: ['day', id], queryFn: () => get<ClassDayDetail>(`/sessions/${id}`),
  refetchInterval: (q) => (q.state.data?.lessons.some((l) => l.status === 'queued' || l.status === 'working') ? 4_000 : 15_000) })  // a video uploaded into the day joins it once the watcher finds it
function useDayChange<V, R = unknown>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSettled: () => { for (const k of ['days', 'day', 'lessons', 'class-assignments', 'assignments']) qc.invalidateQueries({ queryKey: [k] }) } })
}
export const useAddDay = (classId: string) => useDayChange((b: { title: string; held_on: string | null }) => post<ClassDay & { topic_problem: string | null }>(`/classes/${classId}/sessions`, b))
export const useEditDay = () => useDayChange(({ id, ...b }: { id: string; title?: string; held_on?: string | null }) => api<ClassDay>('PATCH', `/sessions/${id}`, b))
export const useDeleteDay = () => useDayChange((id: string) => api('DELETE', `/sessions/${id}`))
export const usePlaceLesson = () => useDayChange((v: { id: string; session_id: string | null }) => put(`/lessons/${v.id}/session`, { session_id: v.session_id }))
export const usePlaceAssignment = () => useDayChange((v: { id: string; session_id: string | null }) => put(`/assignments/${v.id}/session`, { session_id: v.session_id }))
/** The roll of a lesson day (Q2): the class's students and their marks. */
export const useAttendance = (sessionId: string) => useQuery({ queryKey: ['attendance', sessionId], queryFn: () => get<AttendanceRoll>(`/sessions/${sessionId}/attendance`) })
export function useMarkAttendance(sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (marks: { student_id: string; status: AttendanceStatus | null; note: string | null }[]) => put<AttendanceRoll>(`/sessions/${sessionId}/attendance`, { marks }),
    onSuccess: (roll) => { qc.setQueryData(['attendance', sessionId], roll); void qc.invalidateQueries({ queryKey: ['day'] }); void qc.invalidateQueries({ queryKey: ['days'] }) },
  })
}
export const useClassroomOptions = (classId: string, enabled = true) =>
  useQuery({ queryKey: ['classroom-options', classId], enabled, retry: false, queryFn: () => get<ClassroomOptions>(`/classes/${classId}/classroom-options`) })
export function useUploadLesson() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { file: File; language: string; classId?: string; sessionId?: string; onProgress?: (percent: number) => void }) => {
      const ticket = await post<UploadTicket>('/lessons/upload/session',
        { name: v.file.name, size: v.file.size, language: v.language, ...(v.classId ? { class_id: v.classId } : {}), ...(v.sessionId ? { session_id: v.sessionId } : {}) })
      await uploadParts(v.file, ticket, v.onProgress)  // the bytes go to Cortex's store, not through this server
      await post('/lessons/upload/done', { upload_id: ticket.upload_id })  // checked, put together, and into the queue
      return { name: ticket.name }
    },
    onSettled: () => { for (const k of ['lessons', 'day', 'days']) qc.invalidateQueries({ queryKey: [k] }) },
  })
}

/** A document for a lesson day: sent straight to Cortex's store, then listed. */
export function useUploadMaterial(dayId: string) {
  return useDayChange(async (v: { file: File; onProgress?: (percent: number) => void }) => {
    const ticket = await post<UploadTicket>(`/sessions/${dayId}/materials/upload`, { name: v.file.name, size: v.file.size })
    await uploadParts(v.file, ticket, v.onProgress)
    return post<DayMaterial>(`/sessions/${dayId}/materials`, { upload_id: ticket.upload_id })
  })
}
export const useDeleteMaterial = (dayId: string) => useDayChange((id: string) => api('DELETE', `/sessions/${dayId}/materials/${id}`))

export const useClasses = () => useQuery({ queryKey: ['classes'], queryFn: () => get<{ items: ClassItem[] }>('/classes') })
function useClassChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: () => { qc.invalidateQueries({ queryKey: ['classes'] }); qc.invalidateQueries({ queryKey: ['lessons'] }); qc.invalidateQueries({ queryKey: ['google'] }); qc.invalidateQueries({ queryKey: ['class-assignments'] }); qc.invalidateQueries({ queryKey: ['grading'] }) } })
}
export const useAddClass = () => useClassChange((b: { sandbox_id: string; account_id: string; name: string; folder: string; webhook_url?: string; classroom_account_id?: string; classroom_course_id?: string; classroom_course_name?: string; recap_mode?: RecapMode; classroom_new?: boolean; grade_sandbox_id?: string }) => post<NewClassResult>('/classes', b))
export const useEditClass = () => useClassChange(({ id, ...b }: { id: string; name?: string; webhook_url?: string | null; active?: boolean; classroom_account_id?: string; classroom_course_id?: string; classroom_course_name?: string; recap_mode?: RecapMode; grading_mode?: GradingMode; student_sees_notes?: boolean }) => api<ClassItem>('PATCH', `/classes/${id}`, b))
export const useRelinkClass = () => useClassChange((b: { id: string; account_id: string; folder: string }) => api<ClassItem>('POST', `/classes/${b.id}/relink`, { account_id: b.account_id, folder: b.folder }))
export const useDeleteClass = () => useClassChange((id: string) => api<{ deleted: string }>('DELETE', `/classes/${id}`))
export const useDeleteLesson = () => {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api<{ deleted: string }>('DELETE', `/lessons/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['lessons'] }); qc.invalidateQueries({ queryKey: ['classes'] }) } })
}
export const useGoogle = () => useQuery({ queryKey: ['google'], queryFn: () => get<GoogleList>('/google/accounts') })
export const useGoogleCourses = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['google', 'courses', id], enabled, retry: false, queryFn: () => get<{ items: GoogleCourse[] }>(`/google/accounts/${id}/courses`) })
export const useConnectGoogle = () => useMutation({ mutationFn: (b: { label: string; kinds: string[] }) => post<{ url: string }>('/google/accounts/connect', b) })
function useGoogleChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: () => { qc.invalidateQueries({ queryKey: ['google'] }); qc.invalidateQueries({ queryKey: ['sandbox'] }); qc.invalidateQueries({ queryKey: ['lessons'] }) } })
}
export const useReconnectGoogle = () => useMutation({ mutationFn: (b: { id: string; kinds: string[] }) => post<{ url: string }>(`/google/accounts/${b.id}/reconnect`, { kinds: b.kinds }) })
export const useDeleteGoogle = () => useGoogleChange((id: string) => api<{ deleted: string }>('DELETE', `/google/accounts/${id}`))
export const useRevokeGoogle = () => useGoogleChange((id: string) => post(`/google/accounts/${id}/revoke`))
export const useAddClassroom = () => useGoogleChange((b: { sandbox_id: string; account_id: string; course_id: string; label?: string }) => post('/google/classroom-sources', b))
export const useGoogleFolders = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['google', 'folders', id], enabled, retry: false, queryFn: () => get<{ items: GoogleFolder[]; full: boolean }>(`/google/accounts/${id}/folders`) })
export const useSwitchSource = () => useGoogleChange((b: { kind: string; id: string; active: boolean }) => post(`/google/sources/${b.kind}/${b.id}/active`, { active: b.active }))

// --- Cài đặt (WP39-43) ---
export const useBusiness = () => useQuery({ queryKey: ['settings', 'business'], queryFn: () => get<BusinessSettings>('/settings/business') })
export function useSaveBusiness() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { name: string; timezone: string; hours?: { start: string; end: string }; ai_name: string | null }) => put<BusinessSettings>('/settings/business', b),  // no hours = keep each AI job's own
    onSuccess: (data) => {
      qc.setQueryData(['settings', 'business'], data)
      qc.invalidateQueries({ queryKey: ['session'] })  // the name in the sidebar and the time zone of every time shown
      qc.invalidateQueries({ queryKey: ['settings', 'ai'] })
    },
  })
}
export const useNotifyTargets = () => useQuery({ queryKey: ['settings', 'notify'], queryFn: () => get<NotifyTargets>('/settings/notify-targets') })
function useNotifyChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'notify'] }) })
}
export const useAddTarget = () => useNotifyChange((b: { kind: 'telegram' | 'mezon'; address: string; label?: string; sandbox_id?: string | null }) => post('/settings/notify-targets', b))
export const useRemoveTarget = () => useNotifyChange((id: string) => api('DELETE', `/settings/notify-targets/${id}`))
export const useTestTarget = () => useMutation({ mutationFn: (id: string) => post<{ ok: boolean }>(`/settings/notify-targets/${id}/test`) })

export const useChannels = () => useQuery({ queryKey: ['settings', 'channels'], queryFn: () => get<Channels>('/settings/channels') })
function useChannelChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings', 'channels'] })
      qc.invalidateQueries({ queryKey: ['sandboxes'] })
    },
  })
}
export const useAddChannel = () => useChannelChange((b: { kind: string; sandbox_id: string }) => post<NewChannelResult>('/settings/channels', b))
export const useRemoveChannel = () => useChannelChange((id: string) => api('DELETE', `/settings/channels/${id}`))
export const useAiOverview = () => useQuery({ queryKey: ['settings', 'ai'], queryFn: () => get<AiOverview>('/settings/ai') })

export const useRecovery = () => useQuery({ queryKey: ['recovery'], queryFn: () => get<{ enabled: boolean }>('/auth/recovery'), retry: false })
export const useForgot = () => useMutation({ mutationFn: (email: string) => post('/auth/forgot', { email }) })
export const useResetPassword = () => useMutation({ mutationFn: (b: { token: string; password: string }) => post('/auth/reset', b) })
export const useEraseCustomer = () => useMutation({ mutationFn: (conversationId: string) => post<EraseResult>(`/customers/${conversationId}/erase`, { confirm: true }), onSuccess: () => undefined })

export const useCatalog = () => useQuery({ queryKey: ['catalog'], queryFn: () => get<CatalogList>('/catalog') })
export const getCatalogTemplate = () => get<{ filename: string; csv: string }>('/catalog/template')
/** `dry_run` only reports; the second call (dry_run false) saves, and then the list is read again. */
export function useImportCatalog() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { csv: string; dry_run: boolean }) => post<CatalogImport>('/catalog/import', b),
    onSuccess: (r) => { if (!r.dry_run) { void qc.invalidateQueries({ queryKey: ['catalog'] }) } },
  })
}

/** Class kinds and the assignment templates of each (bài tập mẫu). */
export const useClassKinds = () => useQuery({ queryKey: ['class-kinds'], queryFn: () => get<{ items: ClassKind[] }>('/class-kinds') })
function useKindChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: run, onSettled: () => { for (const k of ['class-kinds', 'kind-templates']) qc.invalidateQueries({ queryKey: [k] }) } })
}
export const useCreateKind = () => useKindChange((name: string) => post<ClassKind>('/class-kinds', { name }))
export const useRenameKind = () => useKindChange((b: { id: string; name: string }) => api('PATCH', `/class-kinds/${b.id}`, { name: b.name }))
export const useDeleteKind = () => useKindChange((id: string) => api('DELETE', `/class-kinds/${id}`))
export const useKindTemplates = (kindId: string) =>
  useQuery({ queryKey: ['kind-templates', kindId], enabled: Boolean(kindId), queryFn: () => get<{ kind: { id: string; name: string }; items: AssignmentTemplate[] }>(`/class-kinds/${kindId}/templates`) })
export const useSaveTemplate = () =>
  useKindChange((b: { kindId: string; id?: string; body: AssignmentTemplateIn }) => (b.id ? api<AssignmentTemplate>('PUT', `/assignment-templates/${b.id}`, b.body) : post<AssignmentTemplate>(`/class-kinds/${b.kindId}/templates`, b.body)))
export const useDeleteTemplate = () => useKindChange((id: string) => api('DELETE', `/assignment-templates/${id}`))

/** Google's own file dialog for attachments (the Drive picker). `classId` picks the class's own account to start with. */
export const usePickerInfo = (classId?: string) =>
  useQuery({ queryKey: ['picker', classId ?? ''], retry: false, queryFn: () => get<PickerInfo>(`/google/picker${classId ? `?class_id=${classId}` : ''}`) })
/** Asked each time the dialog opens: the token lives about an hour and is never kept. */
export const usePickerToken = () => useMutation({ mutationFn: ({ accountId, classId }: { accountId: string; classId?: string }) => post<PickerToken>('/google/picker/token', { account_id: accountId, class_id: classId }) })

/** Cài đặt AI of a page (the owner's): a change is the AI's from its next run, for every class. */
export const useAiSettings = (page: AiPage, enabled: boolean) =>
  useQuery({ queryKey: ['ai-settings', page], enabled, queryFn: () => get<AiSettings>(`/ai-settings/${page}`) })
export function useTuneSkill(page: AiPage) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ name, ...v }: { name: string; body: string | null; limits: Record<string, number>; model: string | null; kinds?: QuestionKind[]; prefer?: QuestionKind[] }) =>
      put<AiSkillSetting>(`/ai-settings/${page}/${name}`, v),
    onSettled: () => qc.invalidateQueries({ queryKey: ['ai-settings', page] }) })
}
export function useResetSkill(page: AiPage) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (name: string) => api<AiSkillSetting>('DELETE', `/ai-settings/${page}/${name}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['ai-settings', page] }) })
}

/* WP69 — ôn tập: the sets of a lesson day and the library they come from. */
export const useDayPractice = (dayId: string) => useQuery({ queryKey: ['practice', 'day', dayId], queryFn: () => get<DayPractice>(`/sessions/${dayId}/practice`) })
export const useQuestionSets = (q: string, enabled = true) =>
  useQuery({ queryKey: ['practice', 'sets', q], enabled, placeholderData: keepPreviousData, queryFn: () => get<{ sets: QuestionSetRow[] }>(`/question-sets${q ? `?q=${encodeURIComponent(q)}` : ''}`) })
function usePracticeChange<V, T = unknown>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ['practice'] }) })
}
export const useNewSet = () => usePracticeChange((v: { name: string; topic?: string | null }) => post<QuestionSetRow>('/question-sets', v))
export const useCopySet = () => usePracticeChange((id: string) => post<QuestionSetRow>(`/question-sets/${id}/copy`, {}))
export const useTieSet = (dayId: string) => usePracticeChange((setId: string) => post(`/sessions/${dayId}/practice/sets`, { set_id: setId }))
export const useUntieSet = (dayId: string) => usePracticeChange((setId: string) => api('DELETE', `/sessions/${dayId}/practice/sets/${setId}`))
export const useSaveSetQuestion = () => usePracticeChange(({ id, setId, spec }: { id?: string; setId: string; spec: QuestionSpec }) =>
  (id ? put(`/practice-questions/${id}`, { spec }) : post(`/question-sets/${setId}/questions`, { spec })))
export const useDropSetQuestion = () => usePracticeChange((id: string) => api('DELETE', `/practice-questions/${id}`))
export const useQuestionToSet = () => usePracticeChange(({ id, setId }: { id: string; setId: string }) => post(`/lesson-questions/${id}/to-set`, { set_id: setId }))

/* Lịch học. One key for everything it reads, so a change anywhere refreshes the week, the class's slots and the lists of days. */
export const useTimetable = (first: string, last: string, classId: string) => useQuery({
  queryKey: ['timetable', 'week', first, last, classId], placeholderData: keepPreviousData,
  queryFn: () => get<Timetable>(`/schedule?${new URLSearchParams({ first, last, ...(classId ? { class_id: classId } : {}) })}`),
})
export const useClassSchedule = (classId: string) => useQuery({ queryKey: ['timetable', 'class', classId], retry: false, enabled: !!classId, queryFn: () => get<ClassSchedule>(`/classes/${classId}/schedule`) })
function useTimetableChange<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => { for (const k of ['timetable', 'days', 'day']) void qc.invalidateQueries({ queryKey: [k] }) } })
}
export const useWeeklySlots = () => useQuery({ queryKey: ['timetable', 'slots'], retry: false, queryFn: () => get<{ today: string; slots: WeeklySlot[] }>('/schedule-slots') })
export interface NewSlot { key: number; weekday: number; start: string; minutes: string; place: string; from?: string; to?: string; replaces?: string }
export interface ScheduleSave { classId: string; ended: string[]; added: NewSlot[]; from: string; to: string; onEnded?: (id: string) => void; onAdded?: (key: number) => void }
/** Stops the slots taken out, then makes the new ones, one call each. Each that went through is reported at once, so a retry after a refusal sends only the rest. */
export const useSaveSchedule = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ classId, ended, added, from, to, onEnded, onAdded }: ScheduleSave) => {
      for (const id of ended) { await api('DELETE', `/classes/${classId}/schedule/${id}`); onEnded?.(id) }
      for (const x of added) {
        const [h, min] = x.start.split(':').map(Number)
        await post(`/classes/${classId}/schedule`, { weekdays: [x.weekday], start_min: h * 60 + min, minutes: +x.minutes, place: x.place || null, valid_from: x.from || from || null, valid_to: x.to || to || null })
        onAdded?.(x.key)
      }
    },
    onSettled: () => { for (const k of ['timetable', 'days', 'day']) void qc.invalidateQueries({ queryKey: [k] }) },
  })
}
export const useChangeLesson = () => useTimetableChange(({ classId, ...b }: { classId: string; slot_id: string; date: string; cancelled?: boolean; new_date?: string; start_min?: number; minutes?: number; place?: string | null; note?: string | null }) => put(`/classes/${classId}/schedule-changes`, b))
/** The console's own bell (WP72). Asked again every half minute while the page is in front. */
export function useNotices(person: string): NoticeSource {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['notices'], queryFn: () => get<NoticeFeed>('/notices'), refetchInterval: 30_000 })
  return {
    side: 'staff', person, data: q.data?.items ? q.data : undefined, isError: q.isError, refetch: () => void q.refetch(),
    read: (ids) => void post('/notices/read', { ids }).then(() => qc.invalidateQueries({ queryKey: ['notices'] })),
    save: (v) => put('/push-subscription', v),
    remove: (endpoint) => post('/push-subscription/remove', { endpoint }),
  }
}
export const useSetPlace = () => useTimetableChange(({ classId, ...b }: { classId: string; slot_id?: string; date?: string; change_id?: string; place: string | null }) => put(`/classes/${classId}/schedule-place`, b))
export const useAddMakeup = () => useTimetableChange(({ classId, ...b }: { classId: string; date: string; start_min: number; minutes: number; place: string | null; note: string | null }) => post(`/classes/${classId}/schedule-makeups`, b))
export const useUndoChange = () => useTimetableChange((v: { classId: string; id: string }) => api('DELETE', `/classes/${v.classId}/schedule-changes/${v.id}`))
export const useOpenLesson = () => useTimetableChange(({ classId, ...b }: { classId: string; slot_id?: string; date?: string; change_id?: string }) => post<{ session_id: string }>(`/classes/${classId}/schedule-open`, b))
