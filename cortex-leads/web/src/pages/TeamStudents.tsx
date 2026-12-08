import { useMemo, useState } from 'react'
import { explain } from '../api/client'
import { useEditStudent, useSendStudentMail, useSetStudentClasses, useStudentAccounts } from '../api/hooks'
import type { StudentAccount, StudentMail } from '../api/types'
import { Pager, usePaged } from '../components/Pager'
import { Time } from '../components/Time'
import { SField } from '../components/settingsUi'
import { Badge, Button, DialogActions, ErrorBox, Label, Loading, Modal, MultiSelect, Notice, SearchField, STACK_CELL, STACK_ROW, TABLE, TD, TH_ROW, TR, fieldCls, type Tone } from '../components/ui'

/* Học sinh trong Nhân viên & quyền (WP60). A student signs in to the student page with Google, under the Gmail written here; there is no password. A mail
   with the page's address goes to them when they are added, and again from Sửa. A class the student is in through Classroom is shown but only Classroom changes it. */
const STATE: Record<StudentAccount['state'], [string, Tone]> = { waiting: ['Chờ đăng nhập lần đầu', 'warn'], active: ['Đang dùng', 'ok'], disabled: ['Đã khoá', 'bad'] }
export const portalUrl = () => `${window.location.origin}/app/student`

const MAIL: Record<StudentMail, (email: string) => string> = {
  sent: (e) => `Đã gửi thư tới ${e}. Nếu chưa thấy, nhờ học sinh kiểm tra thư mục spam.`,
  file: (e) => `Máy chủ này đang ở chế độ thử: thư cho ${e} chỉ được ghi ra tệp, chưa tới hòm thư của học sinh.`,
  failed: (e) => `Chưa gửi được thư tới ${e}. Học sinh vẫn đăng nhập được; hãy gửi lại thư ở Sửa hoặc tự gửi địa chỉ ${portalUrl()}.`,
  off: (e) => `Chưa gửi thư tới ${e}: máy chủ chưa cấu hình gửi thư. Học sinh vẫn đăng nhập được; hãy tự gửi địa chỉ ${portalUrl()}.`,
}
export function MailNotice({ mail, email }: { mail: StudentMail; email: string }) {
  return <Notice tone={mail === 'sent' ? 'ok' : 'warn'}>{MAIL[mail](email)}</Notice>
}

/** Which classes the student is given. `fixed`: the ones that come from Classroom, shown and not changeable here. */
export function StudentClasses({ picked, onChange }: { picked: string[]; onChange: (ids: string[]) => void }) {
  const q = useStudentAccounts()
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  return (
    <div className="flex flex-col gap-2">
      <span className="text-footnote text-ink-2">Lớp học</span>
      <MultiSelect noun="lớp" addLabel="Thêm lớp" searchLabel="Tìm theo tên lớp…" value={picked} onChange={onChange}
        options={q.data.classes.map((c) => ({ id: c.id, label: c.name }))} />
    </div>)
}

function EditStudent({ x, onClose }: { x: StudentAccount; onClose: () => void }) {
  const edit = useEditStudent()
  const give = useSetStudentClasses()
  const mail = useSendStudentMail()
  const fromClassroom = x.classes.filter((c) => c.from_classroom)
  const start = x.classes.filter((c) => !c.from_classroom).map((c) => c.id)
  const [name, setName] = useState(x.name)
  const [picked, setPicked] = useState<string[]>(start)
  const changed = picked.length !== start.length || picked.some((id) => !start.includes(id))
  const save = async () => {
    try {
      if (name.trim() !== x.name) await edit.mutateAsync({ id: x.id, name: name.trim() })
      if (changed) await give.mutateAsync({ id: x.id, class_ids: picked })
      onClose()
    } catch { /* the error is shown below */ }
  }
  const failed = edit.error ?? give.error ?? mail.error
  return (
    <Modal title="Sửa học sinh" onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        <SField label="Họ tên"><input className={fieldCls} value={name} onChange={(e) => setName(e.target.value)} /></SField>
        <p className="text-footnote text-ink-2">Gmail đăng nhập: <b className="text-ink">{x.email ?? 'chưa rõ'}</b></p>
        <StudentClasses picked={picked} onChange={setPicked} />
        {fromClassroom.length > 0 && <div className="flex flex-col gap-1"><Label>Từ Google Classroom</Label>
          <p className="flex flex-wrap gap-1.5">{fromClassroom.map((c) => <Badge key={c.id}>{c.name}</Badge>)}</p>
          <p className="text-footnote text-ink-2">Các lớp này lấy theo danh sách trên Classroom, không bỏ ở đây được.</p></div>}
        {mail.data && x.email && <MailNotice mail={mail.data.mail} email={x.email} />}
        {failed && <p role="alert" className="text-footnote text-bad">{explain(failed)}</p>}
        <DialogActions>
          {x.state !== 'disabled' && x.email && <Button busy={mail.isPending} onClick={() => mail.mutate(x.id)}>Gửi lại thư</Button>}
          <Button variant={x.state === 'disabled' ? 'secondary' : 'danger'} busy={edit.isPending} onClick={() => edit.mutate({ id: x.id, status: x.state === 'disabled' ? 'active' : 'disabled' }, { onSuccess: onClose })}>{x.state === 'disabled' ? 'Mở khoá' : 'Khoá truy cập'}</Button>
          <Button onClick={onClose}>Huỷ</Button>
          <Button variant="primary" busy={edit.isPending || give.isPending} disabled={name.trim().length < 2 || (name.trim() === x.name && !changed)} onClick={save}>Lưu</Button>
        </DialogActions>
      </div>
    </Modal>)
}

export function TeamStudents() {
  const q = useStudentAccounts()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const items = q.data?.items
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (items ?? []).filter((x) => !s || x.name.toLowerCase().includes(s) || (x.email ?? '').toLowerCase().includes(s))
  }, [items, search])
  const paged = usePaged(rows, 10, search)
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBox onRetry={() => q.refetch()} />
  const one = items?.find((x) => x.id === editing)
  return (
    <>
      <Notice tone="accent">Học sinh có trong danh sách này đăng nhập được ở <b>{portalUrl()}</b> bằng Google, đúng Gmail đã nhập; không có mật khẩu. Khi thêm học sinh, hệ thống gửi thư kèm địa chỉ này tới Gmail đó. Cần có sự đồng ý của phụ huynh trước.</Notice>
      <div className="max-w-md"><SearchField label="Tìm học sinh" placeholder="Tìm theo tên hoặc Gmail" value={search} onChange={setSearch} /></div>
      <div className="overflow-x-auto max-md:overflow-visible">
        <table className={`${TABLE} max-md:block md:min-w-[760px]`}>
          <thead className="max-md:hidden"><tr className={TH_ROW}>{['Họ tên', 'Gmail', 'Lớp', 'Trạng thái', 'Đăng nhập gần nhất', ''].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody className="max-md:block">{paged.rows.map((x) => (
            <tr key={x.id} className={`${TR} ${STACK_ROW}`}>
              <td data-label="Họ tên" className={`${TD} font-medium ${STACK_CELL}`}>{x.name || 'Chưa có tên'}</td>
              <td data-label="Gmail" className={`${TD} text-ink-2 ${STACK_CELL}`}>{x.email ?? '–'}</td>
              <td data-label="Lớp" className={`${TD} ${STACK_CELL}`}><span className="flex flex-wrap gap-1">{x.classes.length === 0 ? <span className="text-ink-3">Chưa có lớp</span> : x.classes.map((c) => <Badge key={c.id}>{c.name}</Badge>)}</span></td>
              <td data-label="Trạng thái" className={`${TD} ${STACK_CELL}`}><Badge tone={STATE[x.state][1]}>{STATE[x.state][0]}</Badge></td>
              <td data-label="Đăng nhập gần nhất" className={`${TD} text-ink-2 ${STACK_CELL}`}>{x.last_login_at ? <Time iso={x.last_login_at} as="when" /> : 'Chưa đăng nhập'}</td>
              <td className={`${TD} text-right ${STACK_CELL}`}><Button size="sm" aria-label={`Sửa ${x.name}`} onClick={() => setEditing(x.id)}>Sửa</Button></td>
            </tr>))}
            {rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-ink-2">{items?.length ? 'Không có học sinh nào khớp.' : 'Chưa có học sinh nào. Bấm Tạo tài khoản, chọn vai trò Học sinh.'}</td></tr>}</tbody>
        </table>
      </div>
      {rows.length > 0 && <Pager {...paged.pager} unit="học sinh" />}
      {one && <EditStudent key={one.id} x={one} onClose={() => setEditing(null)} />}
    </>)
}
