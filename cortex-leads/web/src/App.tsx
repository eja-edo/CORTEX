import { useQueryClient } from '@tanstack/react-query'
import { DayPage } from './pages/Sessions'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { onSignedOut } from './api/client'
import { useSession } from './api/hooks'
import { AI_OPS_PAUSED, can, homeOf } from './components/can'
import { Shell } from './components/Shell'
import { Card, Empty, ErrorBox, Loading, Page } from './components/ui'
import { AgreeTerms } from './pages/AgreeTerms'
import { AssignmentPage } from './pages/AssignmentPage'
import { Audit } from './pages/Audit'
import { Account } from './pages/Account'
import { Assistant } from './pages/Assistant'
import { Data } from './pages/Data'
import { Settings } from './pages/Settings'
import { GradingLink } from './pages/Grading'
import { Inbox } from './pages/Inbox'
import { ClassPage, LessonLink } from './pages/ClassPage'
import { Lessons } from './pages/Lessons'
import { People } from './pages/People'
import { PersonClassPage, PersonPage } from './pages/PersonPage'
import { Forgot, ResetPassword } from './pages/Recovery'
import { Login, type LoginState } from './pages/Login'
import { SandboxDetail } from './pages/SandboxDetail'
import { SkillForm } from './pages/SkillForm'
import { SkillDetail } from './pages/SkillDetail'
import { Skills } from './pages/Skills'
import { SourceNew } from './pages/SourceNew'
import { Team } from './pages/Team'
import { Templates } from './pages/Templates'
import { Tools } from './pages/Tools'
import { Perm } from './api/enums'
import { AdminApp } from './admin/AdminApp'
import { SchedulePage } from './pages/Schedule'
import { StudentApp } from './student/StudentApp'

/** A page the person's role does not have goes back to where they start instead of showing a wall of refusals. */
function Needs({ perm, children }: { perm: Perm; children: ReactNode }) {
  const { data: me } = useSession()
  return can(me, perm) ? <>{children}</> : <Navigate to={homeOf(me)} replace />
}

function Home() {
  const { data: me } = useSession()
  return <Navigate to={homeOf(me)} replace />
}

/** An address that leads nowhere says so, instead of silently landing on the start page. */
function NotFound() {
  const { data: me } = useSession()
  return (
    <Page title="Không tìm thấy trang này">
      <Card><Empty>Địa chỉ này không có trang nào, hoặc bạn không có quyền xem. <Link to={homeOf(me)} className="font-semibold text-accent hover:underline">Về trang chính</Link></Empty></Card>
    </Page>
  )
}

function RedirectClass() {
  const { classId = '' } = useParams()
  return <Navigate to={`/classes/${classId}`} replace />
}

/** A page of the paused "Vận hành AI" (DESIGN 2026-12-07): its API is not mounted, so it leads to Cài đặt → AI instead of a broken page. */
function AiOps({ children }: { children: ReactNode }) {
  return AI_OPS_PAUSED ? <Navigate to="/settings?tab=ai" replace /> : <>{children}</>
}

function Authed() {
  const { data: me, isPending, isError, refetch } = useSession()
  const qc = useQueryClient()
  const at = useLocation()
  const [expired, setExpired] = useState(false)
  const signedIn = Boolean(me)
  // Any call that finds the sign-in over (a 401 no refresh could save) ends it here, once for every page: the session becomes "nobody" and the
  // redirect below takes the person to the login page with a word on why.
  useEffect(() => {
    if (!signedIn) return
    onSignedOut(() => { setExpired(true); void qc.cancelQueries({ queryKey: ['session'] }); qc.setQueryData(['session'], null) })  // a check still on its way must not bring the old answer back
    return () => onSignedOut(null)
  }, [signedIn, qc])
  if (isPending) return <Loading />
  // A background check that fails keeps the last answer: the person goes on working instead of losing the page to one dropped request.
  if (me) return me.terms.must_agree ? <AgreeTerms me={me} /> : <Shell me={me} />  // WP67: the owner agrees for the business before anything else
  if (isError) return <ErrorBox onRetry={() => refetch()}>Không kết nối được máy chủ. Trang sẽ tự kết nối lại khi mạng ổn định.</ErrorBox>
  const state: LoginState = { from: `${at.pathname}${at.search}`, expired }
  return <Navigate to="/login" replace state={state} />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset" element={<ResetPassword />} />
      <Route path="/admin/*" element={<AdminApp />} />  {/* the platform admin page (WP47): its own sign-in, never the console's session */}
      <Route path="/student/*" element={<StudentApp />} />  {/* the student page (WP58): its own sign-in (Google), never the console's session */}
      <Route element={<Authed />}>
        <Route path="/" element={<Home />} />
        <Route path="/inbox/:id?" element={<Needs perm={Perm.INBOX_USE}><Inbox /></Needs>} />
        <Route path="/schedule" element={<Needs perm={Perm.LESSONS_READ}><SchedulePage /></Needs>} />
        <Route path="/classes" element={<Needs perm={Perm.LESSONS_READ}><Lessons /></Needs>} />
        <Route path="/classes/:classId" element={<Needs perm={Perm.LESSONS_READ}><ClassPage /></Needs>} />
        <Route path="/classes/:classId/assignments/:assignmentId" element={<Needs perm={Perm.GRADING_USE}><AssignmentPage /></Needs>} />
        <Route path="/classes/:classId/sessions/:sessionId" element={<Needs perm={Perm.LESSONS_READ}><DayPage /></Needs>} />
        {/* the links in team messages, and the old menu entries, keep working */}
        <Route path="/lessons" element={<Navigate to="/classes" replace />} />
        <Route path="/lessons/classes/:classId" element={<RedirectClass />} />
        <Route path="/lessons/:id" element={<Needs perm={Perm.LESSONS_READ}><LessonLink /></Needs>} />
        <Route path="/grading/:id?" element={<Needs perm={Perm.GRADING_USE}><GradingLink /></Needs>} />
        <Route path="/assignments" element={<Navigate to="/classes" replace />} />
        <Route path="/students" element={<Needs perm={Perm.GRADING_USE}><People /></Needs>} />
        <Route path="/students/:id" element={<Needs perm={Perm.GRADING_USE}><PersonPage /></Needs>} />
        <Route path="/students/:id/classes/:classId" element={<Needs perm={Perm.GRADING_USE}><PersonClassPage /></Needs>} />
        <Route path="/templates" element={<Needs perm={Perm.GRADING_USE}><Templates /></Needs>} />
        {/* "Vận hành AI" is paused (DESIGN 2026-12-07): its addresses lead to where skills are tuned now */}
        <Route path="/skills" element={<AiOps><Needs perm={Perm.SKILLS_READ}><Skills /></Needs></AiOps>} />
        <Route path="/skills/new" element={<AiOps><Needs perm={Perm.SKILLS_READ}><SkillForm /></Needs></AiOps>} />
        <Route path="/skills/:id" element={<AiOps><Needs perm={Perm.SKILLS_READ}><SkillDetail /></Needs></AiOps>} />
        <Route path="/skills/:id/edit" element={<AiOps><Needs perm={Perm.SKILLS_READ}><SkillForm /></Needs></AiOps>} />
        {/* a sandbox is not something to manage: the jobs live in Cài đặt → AI, and every job exists from the first day */}
        <Route path="/sandboxes" element={<Navigate to="/settings?tab=ai" replace />} />
        <Route path="/sandboxes/:id" element={<AiOps><Needs perm={Perm.SANDBOXES_MANAGE}><SandboxDetail /></Needs></AiOps>} />
        <Route path="/tools" element={<AiOps><Needs perm={Perm.TOOLS_MANAGE}><Tools /></Needs></AiOps>} />
        <Route path="/tools/sources/new" element={<AiOps><Needs perm={Perm.SOURCES_MANAGE}><SourceNew /></Needs></AiOps>} />
        <Route path="/settings" element={<Needs perm={Perm.SETTINGS_MANAGE}><Settings /></Needs>} />
        <Route path="/data" element={<Needs perm={Perm.CATALOG_READ}><Data /></Needs>} />
        <Route path="/start" element={<Home />} />  {/* the old Bắt đầu page: gone; its address still leads somewhere */}
        <Route path="/google" element={<Navigate to="/settings" replace />} />
        <Route path="/assistant" element={<AiOps><Needs perm={Perm.ASSISTANT_USE}><Assistant /></Needs></AiOps>} />
        <Route path="/audit" element={<Audit />} />
        <Route path="/account" element={<Account />} />
        <Route path="/team" element={<Needs perm={Perm.TEAM_MANAGE}><Team /></Needs>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
