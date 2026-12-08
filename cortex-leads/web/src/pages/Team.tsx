import { KeyRound, LogOut, Monitor, Plus, ShieldOff, UserCheck, UserX } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { explain } from '../api/client'
import { useAddStudent, useStudentAccounts, useAddMember, useClasses, useEndMemberSessions, useSendMemberLink, useSetTeacherClasses, useTeam, useUpdateMember, useTeamMfaOff } from '../api/hooks'
import { Role } from '../api/enums'
import type { Member, StudentMail } from '../api/types'
import { ROLE_LABEL, ROLE_OPTIONS } from '../components/can'
import { Time } from '../components/Time'
import { SField } from '../components/settingsUi'
import { Avatar, Badge, Button, DialogActions, EqualRow, ErrorBox, Loading, Modal, MultiSelect, Notice, Page, SearchField, STACK_CELL, STACK_ROW, TABLE, TD, TH_ROW, TR, Tabs, fieldCls } from '../components/ui'
import { MailNotice, StudentClasses, TeamStudents } from './TeamStudents'
import { Pager } from '../components/Pager'

const input = fieldCls
const STUDENT = 'student'  // not a console role: see TeamStudents
/** A select that sits in a row of filters: one grid cell, the same height as the search box beside it. */
const filter = `${fieldCls} pr-8`
type Sent = { email: string; mail_sent: boolean; kind: 'invite' | 'reset' }

/** What happened to the mail. The page never holds a password or a link: the person opens the link from their own inbox. */
function SentBox({ s, onClose }: { s: Sent; onClose: () => void }) {
  return (
    <Notice tone={s.mail_sent ? 'ok' : 'warn'}><span className="flex flex-col gap-2">
      {s.mail_sent
        ? <><b>Đã gửi thư {s.kind === 'invite' ? 'mời' : 'đặt lại mật khẩu'} tới {s.email}.</b>
          <span>{s.kind === 'invite' ? 'Họ mở liên kết trong thư để tự chọn mật khẩu rồi đăng nhập. ' : 'Mật khẩu hiện tại vẫn dùng được cho tới khi họ dùng liên kết. '}Nếu chưa thấy, nhờ họ kiểm tra thư mục spam.</span></>
        : <><b>Chưa gửi được thư tới {s.email}.</b><span>Tài khoản đã được tạo nhưng chưa ai vào được. Bấm Gửi lại lời mời ở dòng của họ sau khi kiểm tra cấu hình gửi thư.</span></>}
      <span><Button onClick={onClose}>Đóng</Button></span></span></Notice>
  )
}

/** Invites a person. The account is made without a password and a mail with a link goes to them: nobody reads or passes on a password. */
function CreateDialog({ onClose, onDone, onStudent, startStudent }: { onClose: () => void; onDone: (s: Sent) => void; onStudent: (s: { mail: StudentMail; email: string }) => void; startStudent: boolean }) {
  const add = useAddMember()
  const give = useSetTeacherClasses()
  const addStudent = useAddStudent()
  const [f, setF] = useState({ email: '', name: '', role: Role.TEACHER as Role })
  const [student, setStudent] = useState(startStudent)  // a student is not a console account: they sign in to the student page with Google (WP60)
  const [picked, setPicked] = useState<string[]>([])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (student) { addStudent.mutate({ name: f.name.trim(), email: f.email.trim(), class_ids: picked }, { onSuccess: (r) => { onStudent({ mail: r.mail, email: r.email ?? f.email.trim() }); onClose() } }); return }
    add.mutate(f, { onSuccess: async (r) => {
      if (f.role === Role.TEACHER && picked.length > 0) await give.mutateAsync({ id: r.id, class_ids: picked }).catch(() => undefined)  // the account exists; a failure here is shown and the list can be given from Sửa
      onDone({ email: r.email, mail_sent: r.mail_sent, kind: r.kind }); onClose()
    } })
  }
  return (
    <Modal title="Tạo tài khoản" onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="text-footnote text-ink-2">{student ? 'Học sinh đăng nhập cổng học sinh bằng Google, đúng Gmail này. Không có mật khẩu và không vào được trang quản trị. Hệ thống gửi thư kèm địa chỉ cổng tới Gmail này. Cần có sự đồng ý của phụ huynh trước.'
          : 'Hệ thống gửi thư mời tới email này; họ tự chọn mật khẩu, bạn không phải biết hay chuyển mật khẩu cho ai.'}</p>
        <SField label="Họ tên"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Trần Minh" /></SField>
        <SField label={student ? 'Gmail' : 'Email'}><input type="email" className={input} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder={student ? 'hocsinh@gmail.com' : 'minh@trungtam.vn'} /></SField>
        <SField label="Vai trò"><select className={input} aria-describedby="new-role-can" value={student ? STUDENT : f.role}
          onChange={(e) => { const v = e.target.value; setPicked([]); setStudent(v === STUDENT); if (v !== STUDENT) setF({ ...f, role: v as Role }) }}>
          {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}<option value={STUDENT}>Học sinh</option></select></SField>
        {student ? <><p id="new-role-can" className="-mt-1 text-footnote leading-snug text-ink-2">Chỉ xem cổng học sinh: bài, điểm và nhận xét của chính mình.</p><StudentClasses picked={picked} onChange={setPicked} /></>
          : <RoleHint role={f.role} id="new-role-can" />}
        {addStudent.isError && <p role="alert" className="text-footnote text-bad">{explain(addStudent.error)}</p>}
        {!student && f.role === Role.TEACHER && <ClassPicker picked={picked} onChange={setPicked} name={f.name.trim()} />}
        {add.isError && <p role="alert" className="text-footnote text-bad">{explain(add.error)}</p>}
        <DialogActions><Button type="button" onClick={onClose}>Huỷ</Button>
          <Button variant="primary" type="submit" busy={add.isPending || give.isPending || addStudent.isPending} disabled={f.name.trim().length < 2 || !f.email.includes('@')}><Plus aria-hidden />{student ? 'Thêm học sinh' : 'Gửi lời mời'}</Button></DialogActions>
      </form>
    </Modal>
  )
}

/** Which classes a teacher is in charge of. Chosen from a searchable list; saved with the rest of the form, as one list, so two quick changes cannot undo each other. */
function ClassPicker({ picked, onChange, name }: { picked: string[]; onChange: (ids: string[]) => void; name: string }) {
  const classes = useClasses()
  return (
    <div className="flex flex-col gap-2">
      <span className="px-4 text-footnote text-ink-2">Lớp phụ trách</span>
      {classes.isPending ? <Loading /> : classes.isError ? <ErrorBox onRetry={() => classes.refetch()} /> : (
        <MultiSelect noun="lớp" addLabel="Thêm lớp" searchLabel="Tìm theo tên lớp…" value={picked} onChange={onChange}
          options={classes.data.items.map((c) => ({ id: c.id, label: c.name, note: c.active ? undefined : 'đã tắt' }))} />)}
      {picked.length === 0 && <span className="text-footnote text-ink-2">Chưa chọn lớp nào nên {name || 'giáo viên'} chưa thấy lớp nào.</span>}
    </div>
  )
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** One account: its details as a form, and the things that act on it (send a link, sign out, lock). Opened from the row's Sửa.
 *  On your own account the role and standing are fixed and nothing signs you out. */
/** Two-step sign-in of someone else: the owner sees whether it is on and, for staff and teachers who lost their phone, turns it off. Nothing
 * secret appears here: the person signs in with their password and sets it up again on their own screen. Inside the edit form, so Enter in
 * the password box must not save the form. */
function MfaOff({ u }: { u: Member }) {
  const turnOff = useTeamMfaOff()
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const go = () => turnOff.mutate({ id: u.id, password }, { onSuccess: () => { setAsking(false); setPassword('') } })
  return (
    <fieldset className="flex flex-col gap-2.5 rounded-card bg-surface-2 p-4">
      <legend className="px-1.5 text-footnote font-semibold">Xác thực 2 lớp</legend>
      <p className="flex flex-wrap items-center gap-2 text-footnote">{u.mfa ? <Badge tone="ok">Đang bật</Badge> : <Badge>Đang tắt</Badge>}
        <span className="text-footnote text-ink-2">{u.mfa ? 'Họ nhập mã từ điện thoại mỗi lần đăng nhập.' : 'Chỉ chính họ bật được, ở trang Tài khoản của họ.'}</span></p>
      {turnOff.isSuccess && <Notice tone="ok">Đã tắt và đăng xuất mọi thiết bị của {u.name}. Họ đăng nhập lại bằng mật khẩu, rồi tự bật lại nếu muốn.</Notice>}
      {u.mfa && u.role === Role.OWNER && <p className="text-footnote text-ink-2">Không tắt được xác thực 2 lớp của một chủ khác ở đây. Nhờ người hỗ trợ kỹ thuật.</p>}
      {u.mfa && u.role !== Role.OWNER && (asking ? (
        <div className="flex flex-col gap-2 rounded-field bg-warn-soft p-3">
          <p className="text-footnote text-ink-2">Dùng khi {u.name} mất điện thoại và mã dự phòng. Họ sẽ bị đăng xuất khỏi mọi thiết bị và nhận thư báo. Nhập <b>mật khẩu của bạn</b> để xác nhận.</p>
          <input type="password" aria-label="Mật khẩu của bạn" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (password) go() } }} className={input} />
          <EqualRow>
            <Button type="button" variant="dangerSolid" busy={turnOff.isPending} disabled={!password} onClick={go}>Tắt</Button>
            <Button type="button" onClick={() => { setAsking(false); turnOff.reset() }}>Không</Button>
          </EqualRow>
          {turnOff.isError && <p role="alert" className="text-footnote text-bad">{explain(turnOff.error)}</p>}
        </div>)
        : <span><Button type="button" variant="danger" onClick={() => setAsking(true)}><ShieldOff aria-hidden />Tắt xác thực 2 lớp</Button></span>)}
    </fieldset>
  )
}

function EditDialog({ u, onClose, onSent }: { u: Member; onClose: () => void; onSent: (s: Sent) => void }) {
  const upd = useUpdateMember()
  const reset = useSendMemberLink()
  const end = useEndMemberSessions()
  const start = { name: u.name, email: u.email, role: u.role, phone: u.phone ?? '', birth: u.birth_date ?? '', nid: u.national_id ?? '' }
  const given = u.classes.map((c) => c.id)
  const setClasses = useSetTeacherClasses()
  const [f, setF] = useState(start)
  const [picked, setPicked] = useState(given)
  const [ask, setAsk] = useState<'reset' | 'disable' | null>(null)
  const off = u.status === 'disabled'
  const email = f.email.trim().toLowerCase()
  const classesChanged = f.role === Role.TEACHER && !sameIds(picked, given)
  const dirty = classesChanged || f.name.trim() !== u.name || email !== u.email || f.role !== u.role || f.phone.trim() !== start.phone || f.birth !== start.birth || f.nid.trim() !== start.nid
  const err = upd.error ?? setClasses.error ?? reset.error ?? end.error
  const save = (e: FormEvent) => {
    e.preventDefault()
    const body: Parameters<typeof upd.mutate>[0] = { id: u.id }
    if (f.name.trim() !== u.name) body.name = f.name.trim()
    if (email !== u.email) body.email = f.email.trim()
    if (f.role !== u.role) body.role = f.role
    if (f.phone.trim() !== start.phone) body.phone = f.phone.trim()
    if (f.birth !== start.birth) body.birth_date = f.birth || null
    if (f.nid.trim() !== start.nid) body.national_id = f.nid.trim()
    void (async () => {  // the role first: classes can only be given to someone who already is a teacher
      const r = Object.keys(body).length > 1 ? await upd.mutateAsync(body) : undefined
      if (classesChanged) await setClasses.mutateAsync({ id: u.id, class_ids: picked })
      if (r && body.email && r.mail_sent !== undefined) onSent({ email: r.email, mail_sent: r.mail_sent, kind: 'invite' })
      onClose()
    })().catch(() => undefined)  // a failure is shown under the form from the mutation's own state
  }
  return (
    <Modal title="Sửa tài khoản" onClose={onClose} wide>
      <form onSubmit={save} className="flex flex-col gap-3">
        <div className="flex items-center gap-3"><Avatar name={u.name} size={40} active={u.role === Role.OWNER} />
          <span className="flex flex-wrap gap-2"><Badge tone={u.role === Role.OWNER ? 'ai' : 'neutral'}>{ROLE_LABEL[u.role]}</Badge><Badge tone={statusOf(u).tone}>{statusOf(u).text}</Badge></span></div>
        <fieldset className="flex flex-col gap-3 rounded-card bg-surface-2 p-4">
          <legend className="px-1.5 text-footnote font-semibold">Thông tin cá nhân</legend>
          <SField label="Họ và tên"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></SField>
          <div className="grid gap-3 md:grid-cols-2">
            <SField label="Ngày sinh"><input type="date" className={input} value={f.birth} onChange={(e) => setF({ ...f, birth: e.target.value })} /></SField>
            <SField label="Số CCCD"><input inputMode="numeric" className={input} value={f.nid} onChange={(e) => setF({ ...f, nid: e.target.value })} placeholder="12 chữ số" /></SField>
            <SField label="Email đăng nhập"><input type="email" className={input} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></SField>
            <SField label="Số điện thoại"><input type="tel" className={input} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="0912345678" /></SField>
          </div>
          {email !== u.email && <Notice tone="warn">{u.invited ? 'Thư mời sẽ được gửi lại tới địa chỉ mới.' : u.you ? 'Các thiết bị khác của bạn sẽ bị đăng xuất; thiết bị này vẫn đăng nhập. Một thư báo sẽ gửi tới địa chỉ cũ.' : `${u.name} sẽ bị đăng xuất khỏi mọi thiết bị và một thư báo sẽ gửi tới địa chỉ cũ. Mật khẩu của họ không đổi.`}</Notice>}
        </fieldset>
        <fieldset className="flex flex-col gap-3 rounded-card bg-surface-2 p-4">
          <legend className="px-1.5 text-footnote font-semibold">Phân quyền</legend>
          <SField label="Vai trò"><select className={input} aria-describedby="edit-role-can" value={f.role} disabled={u.you} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
              {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}</select>
            {u.you && <span className="px-4 text-footnote text-ink-2">Bạn không tự đổi vai trò của mình được; nhờ một chủ khác.</span>}</SField>
          <RoleHint role={f.role} id="edit-role-can" />
          {f.role === Role.TEACHER && <ClassPicker picked={picked} onChange={setPicked} name={u.name} />}
        </fieldset>
        {!u.you && <MfaOff u={u} />}
        {err && <p role="alert" className="text-footnote text-bad">{explain(err)}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t-[0.5px] border-line pt-3">
          {!u.you && !off && (ask === 'reset' ? <span className="flex w-full flex-col gap-2 rounded-card bg-warn-soft p-3"><span className="text-footnote">Gửi thư {u.invited ? 'mời' : 'đặt lại mật khẩu'} tới {u.email}?</span><EqualRow><Button type="button" variant="primary" busy={reset.isPending} onClick={() => reset.mutate(u.id, { onSuccess: (r) => { onSent(r); onClose() } })}>Gửi</Button><Button type="button" onClick={() => setAsk(null)}>Không</Button></EqualRow></span>
            : <Button type="button" onClick={() => setAsk('reset')}><KeyRound aria-hidden />{u.invited ? 'Gửi lại lời mời' : 'Gửi liên kết đặt lại mật khẩu'}</Button>)}
          {!u.you && !off && <Button type="button" disabled={u.sessions === 0} busy={end.isPending} onClick={() => end.mutate(u.id)}><LogOut aria-hidden />Đăng xuất mọi thiết bị</Button>}
          {!u.you && (off ? <Button type="button" variant="primary" busy={upd.isPending} onClick={() => upd.mutate({ id: u.id, status: 'active' })}><UserCheck aria-hidden />Mở lại tài khoản</Button>
            : ask === 'disable' ? <span className="flex w-full flex-col gap-2 rounded-card bg-bad-soft p-3"><span className="text-footnote">Khoá {u.name} và đăng xuất họ ngay?</span><EqualRow><Button type="button" variant="dangerSolid" busy={upd.isPending} onClick={() => upd.mutate({ id: u.id, status: 'disabled' }, { onSettled: () => setAsk(null) })}>Khoá</Button><Button type="button" onClick={() => setAsk(null)}>Không</Button></EqualRow></span>
              : <Button type="button" variant="danger" onClick={() => setAsk('disable')}><UserX aria-hidden />Khoá tài khoản</Button>)}
        </div>
        <DialogActions><Button type="button" onClick={onClose}>Huỷ</Button>
          <Button variant="primary" type="submit" busy={upd.isPending || setClasses.isPending} disabled={!dirty || f.name.trim().length < 2 || !f.email.includes('@')}>Lưu thay đổi</Button></DialogActions>
      </form>
    </Modal>
  )
}

const statusOf = (u: Member) => u.status === 'disabled' ? { key: 'disabled', tone: 'bad' as const, text: 'Đã khoá' } : u.invited ? { key: 'invited', tone: 'warn' as const, text: 'Chờ kích hoạt' } : { key: 'active', tone: 'ok' as const, text: 'Đang dùng' }

function classesCell(u: Member) {
  if (u.role !== Role.TEACHER) return <span className="text-ink-2">Tất cả lớp</span>
  if (u.classes.length === 0) return <span className="text-ink-2">Chưa giao lớp</span>
  const shown = u.classes.slice(0, 2).map((c) => c.name).join(', ')
  return <span title={u.classes.map((c) => c.name).join(', ')}>{shown}{u.classes.length > 2 && ` +${u.classes.length - 2}`}</span>
}

function Row({ u, onEdit }: { u: Member; onEdit: () => void }) {
  const s = statusOf(u)
  return (
    <tr role="row" className={`${TR} relative max-md:card max-md:mb-3 max-md:border-b-0 max-md:last:mb-0 ${STACK_ROW} ${u.status === 'disabled' ? 'bg-fill/50 text-ink-2' : ''}`}>
      <td data-label="Email đăng nhập" className={`${TD} max-md:order-1 max-md:[overflow-wrap:anywhere] max-md:col-span-2 ${STACK_CELL}`}><span className="font-mono">{u.email}</span></td>
      <td className={`${TD} font-semibold max-md:col-span-2 max-md:p-0`}>{u.name}{u.you && <span className="ml-2 text-footnote text-ink-2">(bạn)</span>}</td>
      <td data-label="Vai trò" className={`${TD} max-md:order-2 ${STACK_CELL}`}><Badge tone={u.role === Role.OWNER ? 'ai' : 'neutral'}>{ROLE_LABEL[u.role]}</Badge></td>
      <td data-label="Lớp phụ trách" className={`${TD} max-w-56 truncate max-md:order-4 max-md:max-w-none ${STACK_CELL}`}>{classesCell(u)}</td>
      <td data-label="Trạng thái" className={`${TD} max-md:order-3 ${STACK_CELL}`}><Badge tone={s.tone}>{s.text}</Badge></td>
      <td data-label="Đăng nhập gần nhất" className={`${TD} text-ink-2 max-md:order-5 ${STACK_CELL}`}>{u.last_login_at ? <Time iso={u.last_login_at} as="when" /> : 'Chưa đăng nhập'}</td>
      <td data-label="Thiết bị" className={`${TD} text-ink-2 max-md:order-6 ${STACK_CELL}`}><span className="inline-flex items-center gap-1"><Monitor className="size-4" aria-hidden />{u.sessions}</span></td>
      <td className={`${TD} text-right max-md:order-7 max-md:col-span-2 max-md:p-0`}><Button size="sm" className="max-md:w-full" onClick={onEdit}>Sửa</Button></td>
    </tr>
  )
}

const ROLE_CAN: Record<Role, string> = {
  [Role.STAFF]: 'Xem hộp thư, duyệt và gửi tin cho khách, đặt lịch. Không thấy lớp học nào; chỉ xem nhật ký của mình.',
  [Role.TEACHER]: 'Chỉ thấy các lớp được giao: bài giảng, tổng kết, bài tập, chấm bài. Không có hộp thư khách, không đổi được kết nối Google, không bật tự ghi điểm.',
  [Role.OWNER]: 'Mọi việc: mọi lớp, kỹ năng, công cụ, cài đặt, dừng khẩn cấp, toàn bộ nhật ký và tài khoản.',
}
/** Outside the label, tied to the select by `aria-describedby`: the select's name stays Vai trò. */
const RoleHint = ({ role, id }: { role: Role; id: string }) => <p id={id} className="-mt-1 text-footnote leading-snug text-ink-2">{ROLE_CAN[role]}</p>


export function Team() {
  const q = useTeam()
  const students = useStudentAccounts()
  const [tab, setTab] = useState<'staff' | 'students'>('staff')
  const [sent, setSent] = useState<Sent | null>(null)
  const [studentMail, setStudentMail] = useState<{ mail: StudentMail; email: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [role, setRole] = useState<'' | Role>('')
  const [status, setStatus] = useState('')
  const [size, setSize] = useState(10)
  const [page, setPage] = useState(1)
  const items = q.data?.items
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (items ?? []).filter((u) => (!s || u.name.toLowerCase().includes(s) || u.email.toLowerCase().includes(s)) && (!role || u.role === role) && (!status || statusOf(u).key === status))
  }, [items, search, role, status])
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const at = Math.min(page, pages)
  const shown = rows.slice((at - 1) * size, at * size)
  const editUser = items?.find((u) => u.id === editing)
  const reset = (fn: () => void) => { fn(); setPage(1) }
  return (
    <Page title="Nhân viên & quyền" subtitle={q.data ? `${q.data.items.length} tài khoản.` : undefined}
      actions={<Button onClick={() => setCreating(true)}><Plus aria-hidden />Tạo tài khoản</Button>}>
      {sent && <SentBox s={sent} onClose={() => setSent(null)} />}
      <div className="w-full sm:max-w-sm"><Tabs full value={tab} onChange={setTab} tabs={[{ id: 'staff', label: 'Nhân viên', count: q.data?.items.length }, { id: 'students', label: 'Học sinh', count: students.data?.items.length }]} /></div>
      {tab === 'students' ? <>{studentMail && <MailNotice {...studentMail} />}<TeamStudents /></> : <>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <SearchField label="Tìm tài khoản" placeholder="Tìm theo tên hoặc email" value={search} onChange={(v) => reset(() => setSearch(v))} />
        <select aria-label="Lọc theo vai trò" className={filter} value={role} onChange={(e) => reset(() => setRole(e.target.value as '' | Role))}>
          <option value="">Tất cả vai trò</option>{Object.values(Role).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
        <select aria-label="Lọc theo trạng thái" className={filter} value={status} onChange={(e) => reset(() => setStatus(e.target.value))}>
          <option value="">Tất cả trạng thái</option><option value="active">Đang dùng</option><option value="invited">Chờ kích hoạt</option><option value="disabled">Đã khoá</option></select>
      </div>
      <div className="-mx-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 max-md:overflow-visible">
        {q.isPending ? <Loading /> : q.isError ? <ErrorBox onRetry={() => q.refetch()} /> : (
          <table className={`${TABLE} max-md:block md:min-w-[880px]`}>
            <thead className="max-md:hidden"><tr className={TH_ROW}>{['Email đăng nhập', 'Họ tên', 'Vai trò', 'Lớp phụ trách', 'Trạng thái', 'Đăng nhập gần nhất', 'Thiết bị', ''].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody className="max-md:block">{shown.map((u) => <Row key={u.id} u={u} onEdit={() => setEditing(u.id)} />)}
              {shown.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-ink-2">Không có tài khoản nào khớp.</td></tr>}</tbody>
          </table>)}
      </div>
      {q.data && <Pager page={at} pages={pages} total={rows.length} size={size} onPage={setPage} onSize={(n) => { setSize(n); setPage(1) }} />}
      </>}
      {creating && <CreateDialog onClose={() => setCreating(false)} onDone={setSent} startStudent={tab === 'students'} onStudent={(s) => { setTab('students'); setStudentMail(s) }} />}
      {editUser && <EditDialog key={editUser.id} u={editUser} onClose={() => setEditing(null)} onSent={setSent} />}
    </Page>
  )
}
