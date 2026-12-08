import { useState } from 'react'
import { ApiError, explain } from '../api/client'
import { useAgreeTerms, useLogout } from '../api/hooks'
import type { Me } from '../api/types'
import { Button } from '../components/ui'
import { AuthFrame } from './Recovery'

/* The owner agrees, for the business, to the terms and the privacy policy before working in the console (WP67, DESIGN 2026-12-07). In place
   of the whole console, not over it: nothing behind it to click past, only agreeing or signing out. A new version of the terms asks again.
   The server holds the same line where it matters: no Google account is connected until the business has agreed. */
export function AgreeTerms({ me }: { me: Me }) {
  const agree = useAgreeTerms()
  const logout = useLogout()
  const [confirmed, setConfirmed] = useState(false)
  const changed = agree.error instanceof ApiError && (agree.error.detail as { code?: string } | null)?.code === 'TERMS_CHANGED'
  const doc = 'font-semibold text-accent underline'
  return (
    <AuthFrame wide legal={false} title={me.terms.agreed_at ? 'Điều khoản đã cập nhật' : 'Trước khi bắt đầu'} sub={me.tenant}>
      <div className="flex flex-col gap-4 text-subhead">
        <p>Để dùng Cortex, chủ trung tâm cần đồng ý với <a href="/terms" target="_blank" rel="noreferrer" className={doc}>Điều khoản sử dụng</a> và{' '}
          <a href="/privacy" target="_blank" rel="noreferrer" className={doc}>Chính sách quyền riêng tư</a> (bản {me.terms.version}). Tóm tắt:</p>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-ink-2">
          <li>Trung tâm quyết định dữ liệu nào được đưa vào. Cortex chỉ xử lý thay cho trung tâm, không quảng cáo, không bán dữ liệu.</li>
          <li>Chữ gửi cho AI được che tên, số điện thoại, email. Giọng nói trong bản ghi thì không che được.</li>
          <li>Nội dung AI soạn có thể sai: giáo viên kiểm tra trước khi dùng.</li>
          <li>Cortex đang thử nghiệm miễn phí, có giới hạn mức dùng.</li>
        </ul>
        <label className="flex items-start gap-2.5 rounded-field bg-fill px-4 py-3">
          <input type="checkbox" className="mt-0.5 size-[18px] shrink-0 accent-accent" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>Trung tâm đã thông báo cho học viên rằng buổi học được ghi lại và xử lý bằng AI, và đã có đồng ý của học viên, hoặc của cha mẹ, người giám hộ với học viên chưa thành niên.</span>
        </label>
        {agree.isError && <p role="alert" className="text-footnote text-bad">{changed ? 'Điều khoản vừa được cập nhật. Hãy tải lại trang để đọc bản mới.' : explain(agree.error)}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" busy={logout.isPending} onClick={() => logout.mutate()}>Đăng xuất</Button>
          {changed ? <Button type="button" variant="primary" onClick={() => window.location.reload()}>Tải lại trang</Button>
            : <Button type="button" variant="primary" busy={agree.isPending} disabled={!confirmed} onClick={() => agree.mutate(me.terms.version)}>Tôi đồng ý</Button>}
        </div>
      </div>
    </AuthFrame>
  )
}
