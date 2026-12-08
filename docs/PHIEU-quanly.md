# Phiếu L7 — Quản lý lớp học không dùng AI (gói Q1–Q5)

> Trạng thái 2026-11-23: **phiếu, chưa xây.** Chủ dự án tạm dừng mảng tư vấn (DESIGN, nhật ký 2026-11-23) và chọn làm trước các tính năng **không gọi LLM**. Mọi con số trong các gói dưới đây đều do code đếm từ các dòng trong DB, theo đúng cách `progress/board.py` đang làm.

## 1. L1 — ba câu hỏi

1. **Thuộc cổng / gói nào?** Hướng "quản lý và trợ giảng" (DESIGN 2026-11-23), nối tiếp WP48 (bảng theo dõi học sinh), WP55 (nhận xét theo buổi) và WP56 (buổi học).
2. **Đưa tới cổng bằng cách nào?** Giáo viên mở console là thấy việc phải làm hôm nay và em nào cần để ý. Chủ trung tâm thấy lớp nào đang trượt mà không phải hỏi từng giáo viên. Đây là bản "không để rơi" áp sang học sinh đang học.
3. **Bằng chứng?** `docs/customers/` còn trống. Ghi trung thực: **chưa có bằng chứng từ khách.** Đối thủ (CenterUp trong nước; LeadSquared, Wise ở nước ngoài) đều có cảnh báo học viên và báo cáo chuyên cần, nhưng đó chỉ là dấu hiệu thị trường. Dùng Q1 làm câu hỏi khi phỏng vấn chủ trung tâm.

**Không gọi LLM trong mọi gói ở đây**, nên bất biến "che dữ liệu cá nhân trước lời gọi LLM" không bị chạm. Tên học sinh vẫn chỉ hiện cho người có quyền với lớp đó (`console/scope.py`).

## 2. Thứ tự

**Tiêu chí xếp hạng (chủ dự án, 2026-11-23):** làm trước thứ phục vụ **học sinh và giáo viên**, thay được việc họ đang làm tay khi không có phần mềm (bớt thời gian, bớt chi phí), và **nâng chất lượng đào tạo**. Việc quản trị thuần cho chủ xếp sau.

| Gói | Nội dung | Việc tay nó thay | Chất lượng đào tạo | Cần dữ liệu mới? |
|---|---|---|---|---|
| **Q1** | Việc hôm nay + học sinh cần chú ý | Mở từng bài trên Classroom để xem ai chưa nộp, ai tụt | Phát hiện em tụt sớm, không đợi cuối khoá | Không |
| **Q1b** | Nhắc nộp bài tự động cho học sinh | Nhắn từng em / nhóm Zalo "nhớ nộp bài" | Tăng tỉ lệ nộp đúng hạn | Bảng nhắc đã gửi |
| **Q2** | Điểm danh tay + **bù bài cho em vắng** | Điểm danh giấy rồi nhập Excel; gửi lại video, bài tập cho từng em nghỉ | Em vắng không bị hổng bài | Bảng `attendance` |
| **Q4** | Phiếu kết quả học sinh (cho phụ huynh) | Tự gom điểm, chuyên cần, nhận xét vào Word mỗi tháng | Phụ huynh nắm tiến độ, đồng hành cùng con | Không |
| **Q3** | Thời khoá biểu lặp lại, đổi lịch, học bù | Tạo buổi tay, báo đổi lịch | Ít | Bảng `class_schedule` |
| **Q5** | Học phí, nhắc phí, bảo lưu | — | Không | **Chỉ khi khách thật đòi** (chồng lên CenterUp, trái §1.4) |

Hiện **chưa đo** được mỗi gói tiết kiệm bao nhiêu giờ. Khi phỏng vấn giáo viên, hỏi xem mỗi việc ở cột "Việc tay nó thay" tốn bao lâu mỗi tuần và ghi vào `docs/customers/`. Đó là cách kiểm thứ tự này.

### Q1b — Nhắc nộp bài (phác thảo)

- Trước hạn 24 giờ: em chưa nộp nhận một **thông báo trên Classroom chỉ gửi riêng em đó** (`courses.announcements` với `assigneeMode = INDIVIDUAL_STUDENTS`). Quá hạn mà vẫn chưa nộp: nhắc thêm một lần, rồi thôi.
- Theo từng lớp: tắt / bật, mặc định **tắt**. Giáo viên xem trước danh sách em sẽ được nhắc. Mẫu câu nhắc cố định, có tên bài và hạn nộp, không dùng LLM.
- Bảng `work_reminder` `(tenant, work, student, kind: before | after, sent_at)` chống nhắc trùng.
- **Phải kiểm trên Classroom thật trước:** quyền ghi announcement, học sinh có nhận được thông báo không, và thông báo riêng có lộ cho cả lớp không (R160).
- Đây là tin gửi tới học sinh, nhưng không qua đường `send_message`/outbox của A9: A9 là đường gửi cho *khách* trên kênh tư vấn. Ghi rõ điều này vào DESIGN khi xây.

### Q2b — Bù bài cho em vắng (phác thảo, đi cùng Q2)

- Em được điểm danh `absent` hoặc `excused` → giáo viên bấm **"Gửi bài bù"** (hoặc bật tự động theo lớp): Cortex gom video và bài tập của buổi đó, gửi riêng em qua Classroom (announcement riêng em, kèm link video; bài tập của buổi được giao thêm cho em nếu em chưa có).
- Tab Học sinh hiện "đã xem bài bù / đã nộp bài bù" nếu Classroom cho biết.

Song song: chạy thử một lớp trên **Classroom thật** (REVIEW R160). Q1 và Q4 đứng trên dữ liệu đồng bộ từ Classroom.

## 3. Q1 — Việc hôm nay + học sinh cần chú ý

### 3.1 Người dùng thấy gì

Trang **Hôm nay** (`/today`) thành trang bắt đầu của người có quyền xem lớp (`homeOf`). Giáo viên thấy lớp được giao; chủ thấy mọi lớp. Bốn nhóm, nhóm nào trống thì ẩn:

| Nhóm | Lấy từ | Bấm vào thì tới |
|---|---|---|
| **Bài chờ chấm / chờ duyệt** | `grade_item.status in (pending, proposed)` theo bài tập | trang chấm bài |
| **Nhận xét chờ duyệt** | `lesson_note.status = draft`, đếm theo buổi | tab Học sinh của buổi |
| **Bài sắp tới hạn còn em chưa nộp** | `class_work.due_at` trong 48 giờ tới, đếm `student_work` ở trạng thái `open` | trang bài tập |
| **Học sinh cần chú ý** | luật ở 3.2 | panel học sinh của lớp |

Mỗi dòng có tên lớp. Đầu trang hiện **"Số liệu Classroom cập nhật lúc …"** (lấy `synced_at` cũ nhất của các lớp), vì bảng chỉ đúng bằng lần đồng bộ cuối.

### 3.2 Luật "cần chú ý" (code, không mô hình)

Tính trên `progress.board` của từng lớp, chỉ xét bài **đã có hạn và đã qua hạn**:

| Mã | Luật | Bằng chứng kèm theo |
|---|---|---|
| `missing_streak` | Không nộp **2 bài liên tiếp** gần nhất | hai bài đó |
| `often_late` | Nộp trễ **≥ 3 trong 5 bài** gần nhất | các bài trễ |
| `grade_drop` | Trung bình % của 3 bài gần nhất có điểm **thấp hơn ≥ 15 điểm** so với trung bình các bài trước đó (cần ≥ 5 bài có điểm) | các điểm |
| `needs_work` | **≥ 3 nhận xét "cần cải thiện"** đã duyệt trong 30 ngày | các nhận xét |
| `absent_streak` | *(bật khi có Q2)* Vắng không phép **2 buổi liền** | các buổi |

> 2026-12-07: `progress/attention.py` đã có (WP68, bộ lọc của trang Học sinh) với `missing` (≥ 1 bài thiếu), `often_late`, `away` (vắng hoặc có phép ≥ 2 buổi, thay `absent_streak`), `owes_video` (mới, từ WP65 bước 2), `needs_work` (≥ 1 trong 30 ngày). Q1 dùng lại mô-đun này; `missing_streak` và `grade_drop` chưa làm.

Ngưỡng là hằng số trong một mô-đun (`progress/attention.py`), có test cho từng luật và ca biên (vừa đủ ngưỡng, thiếu dữ liệu). Chỉnh ngưỡng theo doanh nghiệp: **không làm ở Q1**, chờ phản hồi của khách.

Điểm do AI mới đề xuất **không bao giờ tính** (giống `board.py`): chỉ điểm Classroom hoặc điểm đã được người duyệt.

### 3.3 Trạng thái "đã xem"

Giai đoạn 1 **không lưu gì**: danh sách tính lại mỗi lần mở, em hết vi phạm luật thì tự rời danh sách. Nếu khi dùng thấy cần "đã xử lý / ẩn 7 ngày" thì thêm bảng ở gói sau. Đây là điểm cần chủ dự án quyết nếu muốn có ngay.

### 3.4 Backend

- `progress/attention.py`: `flags(board, notes, now) -> list[Flag]`, hàm thuần, không I/O.
- `console/today.py`: `GET /api/v1/today` khai `need("lessons.read")`. Lọc lớp bằng `my_classes`. Thêm vào danh sách của `test_every_class_endpoint_says_how_it_keeps_to_a_teachers_classes`.
- Ngày giờ ra API qua `core/timefmt.py` (UTC `Z`).
- Hiệu năng: nạp board từng lớp. Trung tâm nhỏ (≤ 30 lớp) chấp nhận được. Đo bằng test với 30 lớp × 30 em × 20 bài; nếu > 500 ms thì gộp truy vấn.
- **Không** thêm migration.

### 3.5 Web

- `pages/Today.tsx` + `today.test.tsx`; menu thêm **Hôm nay** ở đầu mục Nghiệp vụ.
- `homeOf`: người có `LESSONS_READ` bắt đầu ở `/today` (khi `CARE_PAUSED`).
- Dùng lại primitive trong `components/ui.tsx`. Trạng thái trống: "Hôm nay không có việc gì cần làm".

### 3.6 Nghiệm thu

1. Mỗi luật ở 3.2 có test đúng / sai / biên; điểm AI chưa duyệt không làm đổi kết quả.
2. Giáo viên chỉ thấy lớp được giao; truy cập lớp khác qua bất kỳ tham số nào → không lộ (test).
3. pytest + vitest xanh; `test_conventions` xanh.
4. Ước tính ≈ 350 dòng Python + 250 dòng TS (gồm test riêng).

## 4. Q2 — Điểm danh tay

> **2026-12-02: đã xây trên giả lập** (migration 0071, `console/attendance.py`, `progress/attendance.py`, tab Điểm danh ở `web/src/pages/Attendance.tsx`). 2026-12-03: thêm trang **Điểm danh** trong cổng học sinh (`GET /api/student/attendance`). Còn lại: `absent_streak` chờ Q1, Q2b.


- Bảng `attendance` (RLS FORCE, xoá theo buổi): `session_id → class_session`, `student_id → student`, `status: present | late | absent | excused`, `note`, `marked_by`, `marked_at`; unique `(tenant, session, student)`.
- Tab mới **Điểm danh** trong trang buổi: danh sách em, mỗi em một hàng nút; mặc định chưa điểm. "Có mặt tất cả" rồi sửa từng em.
- Tab Học sinh của lớp thêm cột chuyên cần; bật luật `absent_streak` ở Q1.
- Không đồng bộ lên Classroom (Classroom không có điểm danh).
- Phiếu Meet (`PHIEU-meet.md` §3.3) đã phác bảng `attendance` gắn với cuộc họp. Q2 đi trước và **gắn với buổi**; khi mở lại Meet thì Meet chỉ *điền* vào bảng này.

## 5. Q3 — Thời khoá biểu (phác thảo)

> **2026-12-07: đã xây trên giả lập** (DESIGN, nhật ký). Khác phác thảo: buổi chỉ tạo khi tới giờ hoặc khi giáo viên mở; thay đổi từng ngày nằm ở bảng `schedule_change`, không thêm cột `kind`/`cancelled` vào `class_session`; có trang lịch cho học sinh. **Chưa làm:** báo đội qua `notify/` khi đổi lịch (chủ dự án bỏ ở đợt này).

- Bảng `class_schedule`: `class_id`, `weekday`, `starts_at_min` (phút trong ngày, **không lưu giờ thành chữ**, §5.13), `minutes`, `valid_from`, `valid_to`.
- Cron hằng ngày tạo `class_session` cho 7 ngày tới theo lịch (idempotent theo `(class, held_on, slot)`); `class_session` thêm `starts_at`, `kind: regular | makeup`, `cancelled`.
- Đổi lịch hoặc huỷ buổi → báo giáo viên qua kênh thông báo sẵn có (`notify/`). **Không** nhắn phụ huynh hay học sinh ở gói này.
- Trang **Lịch** dạng tuần cho chủ và giáo viên.

## 6. Q4 — Báo cáo bằng số (phác thảo)

- **Phiếu kết quả học sinh**: trang in được / PDF cho một em trong một khoảng ngày, gồm số bài được giao / đã nộp / trễ / thiếu, điểm từng bài, chuyên cần (Q2), nhận xét đã duyệt. Giáo viên tự gửi cho phụ huynh. Cortex **không** gửi (chưa có kênh tới phụ huynh; §11 cấm bot Zalo cá nhân).
- **Tổng quan cho chủ**: theo lớp, gồm tỉ lệ nộp đúng hạn, tỉ lệ chuyên cần, số em cần chú ý, số bài chờ chấm quá 3 ngày. **Không xếp hạng giáo viên** (§11): hiện theo lớp, sắp theo tên lớp.

## 7. Rủi ro

| Rủi ro | Giảm nhẹ |
|---|---|
| Số liệu cũ vì chỉ đồng bộ Classroom khi bấm | Hiện giờ cập nhật; cân nhắc cron đồng bộ hằng đêm (tốn quota Google, tách riêng) |
| Cảnh báo nhầm làm giáo viên mất tin | Mỗi cảnh báo luôn kèm bằng chứng bấm được; ngưỡng bảo thủ |
| Danh sách "cần chú ý" bị dùng như bảng xếp hạng học sinh | Chỉ hiện em vi phạm luật, không sắp theo điểm, không có bảng toàn trường |
| Q5 kéo Cortex thành ERP | Q5 chỉ mở khi có khách đòi, ghi vào `docs/customers/` |
