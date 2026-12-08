# Phiếu L7 — Cổng học sinh (WP58)

> Trạng thái 2026-11-23: **WP58a đã xây trên dữ liệu giả lập** (đăng nhập Google, lớp, bài tập, kết quả, khoá truy cập; S1–S5 có test). Còn **WP58-0** (kiểm trên Google thật), **WP58b** (video + chia sẻ Drive), nhóm C. Bốn lựa chọn ở mục 2 do chủ dự án chọn ngày 2026-11-23. Đổi số gói từ WP57 sang WP58 vì phiên làm chấm tay đã dùng WP57.

## 1. L1 — ba câu hỏi

1. **Thuộc cổng / gói nào?** Hướng "quản lý và trợ giảng" (DESIGN 2026-11-23), theo tiêu chí phục vụ học sinh và giáo viên. Dựa trên WP48 (bảng theo dõi), WP55 (nhận xét), WP56 (buổi học), và sau này Q2 (điểm danh, [`PHIEU-quanly.md`](PHIEU-quanly.md)).
2. **Đưa tới cổng bằng cách nào?** Thay việc giáo viên gửi lại video và tổng kết qua Zalo, và trả lời câu "em được mấy điểm, còn thiếu bài nào". Học sinh tự xem tiến độ của mình, nên tự giác hơn. Đây là giả thuyết.
3. **Bằng chứng?** `docs/customers/` còn trống: **chưa có bằng chứng từ khách.** Đây cũng là lần đầu người **ngoài doanh nghiệp, thường là trẻ vị thành niên**, đăng nhập vào Cortex. Vì vậy **nhóm C (DESIGN §7.2) bắt buộc trước khi có học sinh thật**: đồng ý của phụ huynh theo Nghị định 13/2023 về dữ liệu trẻ em, chính sách quyền riêng tư cho học sinh, repo private, backup.

## 2. Quyết định đã chốt

| Chủ đề | Chọn | Hệ quả |
|---|---|---|
| Đăng nhập | **Google**, đúng tài khoản đang học trên Classroom | Không mật khẩu. Ai không có trong danh sách lớp nào thì bị từ chối |
| Video | **Cortex tự chia sẻ tệp Drive** cho tài khoản của học sinh trong lớp, thu hồi khi em rời lớp | Xem bằng trình xem của Google, không tốn băng thông máy chủ. **Chỉ với tệp Cortex tải lên** (`drive.file`, WP36/37) |
| Số liệu | Tình trạng bài tập, điểm từng bài + trung bình, nhận xét của giáo viên, chuyên cần (khi có Q2) | Chỉ điểm và nhận xét **người đã duyệt**. Đề xuất của AI không bao giờ hiện |
| Vị trí | **Cổng riêng** `/app/student`, đăng nhập riêng, API riêng | Học sinh không bao giờ chạm API `console/`. Cùng mẫu với trang quản trị nền tảng (WP47) |

## 3. Bất biến mới

| # | Bất biến | Test chặn |
|---|---|---|
| S1 | Danh tính học sinh **chỉ lấy từ token** (Google `sub` → `student_login`), không bao giờ từ body hay tham số (giống A3) | Mỗi endpoint `student/` nhận đúng một phụ thuộc `current_student`. Test duyệt mọi route của router |
| S2 | Một học sinh chỉ thấy **lớp có em trong danh sách** và **dòng của chính em**. Ngoài phạm vi trả 404 như thứ không tồn tại | Test: hai em cùng lớp, hai lớp, hai doanh nghiệp. Đổi id trong URL không lộ gì |
| S3 | Chỉ hiện thứ **đã phát hành hoặc đã duyệt**: bài giảng có `released_at`, `lesson_note.status = approved`, điểm Classroom hoặc `grade_item.final`. Không hiện `transcript`, `proposal`, nhận xét nháp | Test từng loại ở trạng thái chưa duyệt |
| S4 | Token học sinh **không mở được** API console và ngược lại (cookie khác tên, `aud` khác) | Test chéo hai chiều |
| S5 | Trang học sinh không gọi LLM | Không import `llm/` trong `student/` (test import) |

A1 (RLS) giữ nguyên: mọi bảng mới có `tenant_id` + RLS FORCE.

## 4. Dữ liệu

### 4.1 `student_login` (bảng mới, RLS FORCE)

Một dòng cho **một tài khoản Google trong một doanh nghiệp**. Cùng một em học nhiều lớp thì vẫn một dòng; các lớp nối qua `student.user_ref = google_sub`.

`id, tenant_id, google_sub, email, display_name, status: active | disabled, token_version, first_login_at, last_login_at`. Unique `(tenant_id, google_sub)`.

- **Giả định phải kiểm ở bước 0:** `userId` của Classroom roster **trùng** `sub` của Google OpenID (cả hai là mã tài khoản Google). Nếu không trùng thì khớp theo email, và khi đó cần thêm quyền `classroom.profile.emails`.
- `email` lấy **lúc đăng nhập** (Google trả về cùng `sub`), dùng để chia sẻ Drive. Không cần thêm quyền Classroom.
- Giáo viên hoặc chủ có nút **Khoá truy cập** cho một em: `status = disabled` và tăng `token_version`, mọi phiên của em kết thúc ngay.

### 4.2 `lesson_share` (bảng mới, RLS FORCE)

`id, tenant_id, lesson_id → lesson (CASCADE), student_login_id → student_login (CASCADE), drive_permission_id, shared_at, revoked_at, error`. Unique `(lesson_id, student_login_id)`.

Biết đã cấp quyền nào để thu hồi đúng, và để thử lại khi Google lỗi.

### 4.3 `class` (thêm cột)

~~`student_portal bool`~~ (**bỏ ngày 2026-11-24, migration 0060**: cổng mở theo tài khoản, em nào được thêm trong Nhân viên & quyền thì vào được) và `student_sees_notes bool` (mặc định true: nhận xét đã duyệt hiện cho em đó).

## 5. Đăng nhập

1. `/app/student` → "Đăng nhập bằng Google" (OAuth `openid email profile`, dùng client OAuth sẵn có, thêm redirect `/api/student/v1/auth/callback`). Kiểm `state` và `nonce`.
2. Callback: lấy `sub`, `email`. Tìm các doanh nghiệp có `student_login` mang `sub` này, hoặc đang chờ đúng email đã xác minh (đổi 2026-11-24). Phải tìm xuyên doanh nghiệp trước khi biết tenant, nên dùng đúng cơ chế đăng nhập email đang dùng để tìm doanh nghiệp, không mở RLS.
   - Không có → trang "Tài khoản này chưa có trong lớp nào dùng Cortex", kèm email đã dùng để em đổi tài khoản.
   - Nhiều doanh nghiệp → em chọn trung tâm.
3. Tạo hoặc cập nhật `student_login`, phát access JWT (`aud = student`, cookie `cl_student`, HttpOnly, SameSite=Lax) + refresh token xoay vòng, theo đúng cách `auth/sessions.py` làm cho console (R170). Throttle theo IP.
4. Nhật ký hoạt động: ghi đăng nhập và lần cấp hoặc thu hồi quyền Drive (actor `student:<id>` / `system`).

## 6. Màn hình (`web/src/student/`, thiết kế cho điện thoại trước)

| Màn | Nội dung |
|---|---|
| **Lớp của em** | Thẻ từng lớp: tên lớp, bài sắp tới hạn, số bài còn thiếu |
| **Lớp → Buổi học** | Danh sách buổi (WP56) mới nhất trước. Mỗi buổi: video (mở Drive), tổng kết đã phát hành, bài tập của buổi với trạng thái của em và link sang Classroom |
| **Bài tập** | Mọi bài của lớp: chưa nộp / đã nộp / trễ / thiếu / có điểm, hạn nộp, link Classroom (`student_work.link`) |
| **Kết quả của em** | Số bài được giao / đã nộp / trễ / thiếu, điểm từng bài, trung bình (`progress.board.summary`, chỉ dòng của em), nhận xét đã duyệt theo buổi, chuyên cần (khi có Q2) |

Không có bảng xếp hạng hay so sánh với bạn cùng lớp. Không hiện điểm trung bình của lớp.

## 7. Chia sẻ video Drive

> **Đổi 2026-11-24:** không cấp quyền Drive. Bản ghi trong lớp hiện ngay (tổng kết AI vẫn chờ duyệt) và được phát qua Cortex (`/api/student/lessons/{id}/media`), không có `lesson_share`. Phần dưới chỉ để tra cứu.

- Khi bài giảng có `released_at` **và** có `drive_file_id` (tệp do Cortex tải lên, WP37): cấp quyền `reader` (`permissions.create`, `sendNotificationEmail = false`) cho email của mỗi em đã có `student_login` trong lớp, ghi `lesson_share`.
- Em đăng nhập lần đầu sau khi bài đã phát hành → cấp bù lúc đăng nhập (job nền, không chặn đăng nhập).
- Em rời danh sách lớp (`student.active = false` khi đồng bộ), bị khoá, hoặc lớp tắt cổng → thu hồi (`permissions.delete`), ghi `revoked_at`.
- Bài giảng từ **thư mục Drive giáo viên có sẵn** (`drive_read`, không phải tệp Cortex tạo): Cortex **không** cấp quyền được. Màn hiện link kèm dòng "Giáo viên cần chia sẻ thư mục này cho lớp", và màn giáo viên cảnh báo lớp đó.
- Rủi ro: email cá nhân của học sinh bị lộ cho chủ tệp Drive (giáo viên). Chấp nhận được vì giáo viên đã có email đó qua Classroom. Ghi vào chính sách quyền riêng tư.

## 8. Chia gói

| Gói | Nội dung | Phụ thuộc |
|---|---|---|
| **WP58-0** | Kiểm trên Google thật: `sub` = roster `userId`; `permissions.create` với `drive.file` trên tệp do trình duyệt tải lên (WP37) | Một lớp Classroom thử + một tài khoản học sinh thử |
| **WP58a** | Migration (`student_login`, cột `class`), đăng nhập Google, router `student/`, bất biến S1–S5, màn **Lớp của em**, **Bài tập**, **Kết quả của em**; ở console: công tắc cổng theo lớp + nút Khoá truy cập | WP58-0 |
| **WP58b** | **Buổi học**: tổng kết đã phát hành + video, bảng `lesson_share`, cấp và thu hồi quyền Drive | WP58a |
| **WP58c** *(sau)* | Nộp bài qua Cortex: tải tệp lên, Cortex nộp vào Classroom thay em (`studentSubmissions.modifyAttachments` + `turnIn`). Cần học sinh cấp quyền Classroom của chính em, nên sẽ có phiếu riêng | WP58a, chỉ khi có nhu cầu thật |
| — | ~~Chuyên cần hiện trong **Kết quả của em** khi Q2 xong~~ **Đã làm 2026-12-03** thành trang riêng **Điểm danh** trên thanh bên (`GET /api/student/attendance`): từng lớp, tỉ lệ, các buổi đã điểm danh và trạng thái. Không gửi ghi chú lý do vắng của giáo viên | Q2 |

Ước tính WP58a ≈ 700 dòng Python + 600 dòng TS gồm test; WP58b ≈ 300 + 200.

## 9. Nghiệm thu WP58a

1. S1–S5 có test và xanh; `test_conventions` xanh; pytest + vitest xanh.
2. Chạy trên lớp thử thật: một học sinh thử đăng nhập Google, thấy đúng lớp, đúng bài, đúng điểm đã trả. Tài khoản không có trong lớp bị từ chối.
3. Khoá truy cập → phiên của em hết hiệu lực trong ≤ 15 phút (hết hạn access token), refresh bị từ chối ngay.
4. Nhóm C: **không** mở cho học sinh thật trước khi có mẫu đồng ý của phụ huynh và chính sách quyền riêng tư.
