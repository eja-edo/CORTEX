import { Brain } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { explain } from '../api/client'
import { useForgot, useRecovery, useResetPassword } from '../api/hooks'
import { Button, Field, Notice, fieldCls } from '../components/ui'

/** The card every signed-out page sits in: the app wash behind, a 34px sheet, the Cortex mark above the title. Login uses it too. */
/** The public pages a sign-in agrees to (WP67): served by the API outside /app, so plain links, opened beside the form. */
export function LegalLine() {
  const a = 'underline hover:text-ink'
  return (
    <p className="mt-4 text-center text-caption text-ink-2">
      Khi đăng nhập, bạn đồng ý với <a href="/terms" target="_blank" rel="noreferrer" className={a}>Điều khoản sử dụng</a> và{' '}
      <a href="/privacy" target="_blank" rel="noreferrer" className={a}>Chính sách quyền riêng tư</a> của Cortex.
    </p>
  )
}

/** `legal`: false only on the platform admin's own sign-in, which is not a user of the service. */
export function AuthFrame({ title, sub, children, legal = true, wide }: { title: string; sub: string; children: ReactNode; legal?: boolean; wide?: boolean }) {
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-4 sm:p-6">
      <div className={`my-auto w-full ${wide ? 'max-w-lg' : 'max-w-sm'} animate-rise-in`}>
        <div className="rounded-sheet bg-surface p-6 shadow-(--shadow-lift) sm:p-8">
          <div className="mb-7 flex flex-col items-center gap-3 text-center">
            <span className="glass-tint flex size-14 items-center justify-center rounded-menu" aria-hidden><Brain className="size-7" /></span>
            <div><h1 className="text-large-title">{title}</h1><p className="mt-1 text-subhead text-ink-2">{sub}</p></div>
          </div>
          {children}
        </div>
        {legal && <LegalLine />}
      </div>
    </div>
  )
}
const Frame = AuthFrame
const link = 'font-semibold text-accent hover:underline'

/** Ask for a link. The answer is the same whether or not the address has an account, and says so. */
export function Forgot() {
  const status = useRecovery()
  const forgot = useForgot()
  const [email, setEmail] = useState('')
  const submit = (e: FormEvent) => { e.preventDefault(); forgot.mutate(email.trim()) }
  const off = status.isSuccess && !status.data.enabled
  return (
    <Frame title="Quên mật khẩu" sub="Chúng tôi gửi liên kết đặt lại qua email">
      {off ? <Notice tone="warn">Chưa bật gửi thư trên máy chủ này. Hãy liên hệ người quản trị máy chủ để đặt lại mật khẩu cho bạn.</Notice>
        : forgot.isSuccess ? <Notice tone="ok">Nếu email này có tài khoản, một thư kèm liên kết đặt lại mật khẩu đã được gửi. Liên kết dùng được một lần trong 30 phút. Kiểm tra cả thư mục spam.</Notice>
          : <form onSubmit={submit} className="flex flex-col gap-3">
            <Field label="Email đăng nhập">
              <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={fieldCls} placeholder="ten@trungtam.vn" /></Field>
            {forgot.isError && <p role="alert" className="text-footnote text-bad">{explain(forgot.error)}</p>}
            <Button variant="primary" size="lg" className="w-full" type="submit" busy={forgot.isPending} disabled={!email.includes('@')}>Gửi liên kết</Button>
          </form>}
      <p className="mt-5 text-center text-footnote"><Link to="/login" className={link}>Quay lại đăng nhập</Link></p>
    </Frame>
  )
}

/** The page the emailed link opens. The token is in the fragment (`#token=…`): it never reaches a server log or a Referer header,
 *  and it is removed from the address bar as soon as it is read. */
export function ResetPassword() {
  const loc = useLocation()
  const nav = useNavigate()
  const [token] = useState(() => new URLSearchParams(loc.hash.replace(/^#/, '')).get('token') ?? '')  // read on the first render, so there is no flash of "no link"
  const [invite] = useState(() => new URLSearchParams(loc.hash.replace(/^#/, '')).get('kind') === 'invite')  // an invitation says "create", a reset says "new"
  const reset = useResetPassword()
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  useEffect(() => { if (loc.hash) nav({ pathname: loc.pathname, search: loc.search, hash: '' }, { replace: true }) }, [loc.hash, loc.pathname, loc.search, nav])
  const mismatch = again.length > 0 && again !== pw
  const submit = (e: FormEvent) => { e.preventDefault(); reset.mutate({ token, password: pw }) }
  return (
    <Frame title={invite ? 'Tạo mật khẩu' : 'Đặt mật khẩu mới'} sub={invite ? 'Chào mừng! Chọn mật khẩu để vào tài khoản của bạn' : 'Chọn mật khẩu cho tài khoản của bạn'}>
      {reset.isSuccess ? <><Notice tone="ok">{invite ? 'Đã tạo mật khẩu. Bạn đăng nhập bằng email này và mật khẩu vừa chọn.' : 'Đã đặt mật khẩu mới. Mọi thiết bị đang đăng nhập đã bị đăng xuất.'}</Notice>
        <p className="mt-5 text-center text-footnote"><Link to="/login" className={link}>Đăng nhập</Link></p></>
        : !token ? <><Notice tone="bad">Liên kết thiếu hoặc không đầy đủ. Hãy mở đúng liên kết trong thư, hoặc xin liên kết mới.</Notice>
          <p className="mt-5 text-center text-footnote"><Link to="/forgot" className={link}>Xin liên kết mới</Link></p></>
          : <form onSubmit={submit} className="flex flex-col gap-3">
            <Field label="Mật khẩu mới" hint="Ít nhất 10 ký tự, có cả chữ và số, không chứa email hay tên của bạn.">
              <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} className={fieldCls} /></Field>
            <Field label="Nhập lại mật khẩu mới">
              <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={fieldCls} /></Field>
            {mismatch && <p role="alert" className="text-footnote text-bad">Hai mật khẩu chưa giống nhau.</p>}
            {reset.isError && <p role="alert" className="text-footnote text-bad">{explain(reset.error)}</p>}
            {reset.isError && <p className="text-footnote"><Link to="/forgot" className={link}>Xin liên kết mới</Link></p>}
            <Button variant="primary" size="lg" className="w-full" type="submit" busy={reset.isPending} disabled={pw.length < 10 || pw !== again}>Đặt mật khẩu</Button>
          </form>}
    </Frame>
  )
}
