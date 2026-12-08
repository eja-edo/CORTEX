# Phiếu L7 — Gói "Google Meet": phòng học của lớp → bản ghi → tổng kết, và điểm danh

> Trạng thái 2026-11-23: **tạm gác** (chủ dự án: tài khoản Google miễn phí không ghi hình được). Kế hoạch giữ nguyên để mở lại khi có gói Workspace ghi hình được. Phân tích API ở mục 2; mọi gói việc sau WP49 chờ kết quả buổi thử (WP49).

## 1. L1 — ba câu hỏi

1. **Thuộc cổng / gói nào?** Hướng mở rộng "hỗ trợ học viên" (DESIGN 2026-10-21), nối tiếp WP31 (tổng kết buổi học) và WP48 (bảng theo dõi học sinh).
2. **Đưa tới cổng bằng cách nào?** Giáo viên không phải tải hay thả bản ghi vào thư mục: dạy trên phòng Meet của lớp là đủ để có tổng kết; trung tâm thấy chuyên cần từng em cạnh điểm bài tập.
3. **Bằng chứng?** `docs/customers/` còn trống. Ghi trung thực: **chưa có bằng chứng từ khách**. Giọng nói, giờ có mặt và thời lượng nói của trẻ em là **nhóm C**: chỉ dữ liệu giả hoặc lớp thử của chủ dự án cho tới khi có đồng ý phụ huynh, DPA, thời hạn lưu.

## 2. API dùng được (đã tra tài liệu Google 2026-11-23)

| Việc | API | Trạng thái |
|---|---|---|
| Tạo phòng của lớp | Meet REST `spaces.create`, `spaces.patch` (`accessType`, `entryPointAccess`, moderation) | GA |
| Tự ghi hình / chép lời | `SpaceConfig.artifactConfig` (`recordingConfig`, `transcriptionConfig`) | **Developer Preview** (02/2025) |
| Các buổi đã diễn ra | `conferenceRecords.list` (lọc `space.name`) | GA |
| Bản ghi hình | `conferenceRecords.recordings` → `driveDestination.file` (MP4 trong Drive người tổ chức) | GA |
| Bản chép lời của Meet | `conferenceRecords.transcripts`, `.entries` (từng câu, có người nói) | GA |
| Điểm danh | `conferenceRecords.participants` (`signedinUser.user` = `users/{id}`, `earliestStartTime`, `latestEndTime`), `participantSessions` | GA |
| Sự kiện đẩy | Workspace Events API → Pub/Sub (`recording.fileGenerated`, `participant.joined/left`…) | GA (v1) |

Scope: `meetings.space.created` (sensitive), `meetings.space.settings` (non-sensitive), `drive.readonly` (restricted, **đã dùng** cho `drive_read`).
Ràng buộc: ghi hình/chép lời chỉ có ở Education Plus, Teaching and Learning, Business Standard trở lên; dữ liệu cuộc họp bị Google **xoá sau 30 ngày**; tệp nằm trong Drive của **người tổ chức** (tài khoản Google nối với lớp).

## 3. Mô hình đích

Một lớp có **một phòng Meet cố định** do Cortex tạo (phòng Meet dùng lại được mãi). Mỗi lần họp trong phòng là một **buổi họp** (`class_meeting`). Buổi họp có bản ghi hình thì sinh một `lesson` và chạy **đúng đường WP31 hiện có**; buổi họp nào cũng sinh **điểm danh**.

```
class.meet_space ──(vòng meet: conferenceRecords theo phòng)──> class_meeting
     ├─ recording.driveDestination.file ──> lesson(file_id, meeting_id) ──> Whisper ──> tổng kết ──> duyệt ──> Mezon/Classroom (không đổi)
     └─ participants + sessions ─────────> attendance(student?, phút có mặt) ──> tab Học sinh (WP48): cột chuyên cần
```

Phòng Meet **không thay** thư mục Drive của lớp: lớp vẫn nhận bản ghi tải lên như cũ (WP37). Hai đường gặp nhau ở `lesson`, chống trùng bằng khoá sẵn có `(tenant, sandbox, file_id)`.

### 3.1 `class` (thêm cột, migration mới)

| Cột | Ý nghĩa |
|---|---|
| `meet_space` text | `spaces/{id}` do Cortex tạo; None = lớp chưa có phòng |
| `meet_uri` text, `meet_code` text | link và mã phòng để hiện cho giáo viên, đăng lên Classroom |
| `meet_account_id` uuid → `google_account` | người tổ chức: bản ghi rơi vào Drive của tài khoản này |
| `meet_auto_record` bool | đã bật được tự ghi hình (Developer Preview) hay giáo viên phải tự bấm |

### 3.2 `class_meeting` (bảng mới, RLS FORCE, xoá theo lớp)

`id, tenant_id, class_id, conference_record (unique theo tenant), started_at, ended_at, recording_file_id, transcript_doc_id, lesson_id → lesson (SET NULL), attendance_at (lần cuối lấy điểm danh), state: live | ended | done | expired`.
`expired`: quá 30 ngày mà chưa lấy đủ, Google đã xoá; giữ dòng để giáo viên thấy buổi đó thiếu số liệu.

### 3.3 `attendance` (bảng mới, RLS FORCE)

`id, tenant_id, meeting_id → class_meeting (CASCADE), student_id → student (SET NULL), participant_ref (users/{id} | anonymous | phone), display_name, first_join, last_leave, minutes, sessions, matched_by: auto | teacher | none`.
Khớp tự động: `participant_ref == "users/" + student.user_ref` (giả định, kiểm ở WP49). Không khớp: `student_id` None, giáo viên gán tay; gán tay lưu bí danh `student.meet_refs text[]` để buổi sau tự khớp. Tên hiển thị là dữ liệu cá nhân của trẻ: RLS, không vào log, không đưa LLM.

### 3.4 `lesson` (thêm cột)

`meeting_id → class_meeting (SET NULL)`: tổng kết biết buổi họp nào, để màn buổi học hiện điểm danh cạnh tổng kết.

## 4. Gói việc

Mỗi gói một commit, có test pytest + vitest, cập nhật PLAN/DESIGN, qua L1 + L7. **WP50 trở đi chỉ mở khi WP49 đã trả lời các câu hỏi ở mục 6.**

### WP49 — Buổi thử trên Google thật + connector Meet (không đụng DB)
- `connectors/meet.py`: `MeetClient` cùng khuôn `ClassroomClient` (lỗi thành mã ngắn `MeetError.code`, không có văn bản ngoại lệ): `create_space`, `patch_space`, `get_space`, `conferences(space)`, `recordings(rec)`, `transcripts(rec)`, `participants(rec)`, `sessions(participant)`. Config `CL_MEET_API_BASE`.
- `dev/local/fake_meet.py`: Meet giả trong bộ nhớ (như `fake_classroom.py`), có 30 ngày hết hạn và người dự ẩn danh.
- `dev/local/meet_probe.py`: script chạy bằng tài khoản đã nối trong `data/local.env`. Tạo phòng, in link, chờ người dùng họp thử, rồi in ra (không lưu): buổi họp, bản ghi, bản chép lời, danh sách người dự, và so `users/{id}` với `userId` Classroom của cùng người.
- `google_accounts.KINDS["meet"] = meetings.space.created + meetings.space.settings`; nhãn trong `console/google.py`.
- **Đầu ra:** bảng trả lời mục 6, ghi vào DESIGN. Test: client trên Meet giả.

### WP50 — Phòng Meet của lớp (M1)
- Migration: cột ở 3.1.
- `POST /classes/{class_id}/meet` (`need_class`, quyền `sources.manage` như nối Classroom): `spaces.create` bằng tài khoản có kind `meet`, `accessType` theo mục 6, thử bật `artifactConfig` (Developer Preview), ghi `meet_auto_record` theo kết quả thật, audit `class.meet_created`. `DELETE` gỡ phòng khỏi lớp (không xoá phòng ở Google).
- Tuỳ chọn "Đăng link lên Classroom": dùng `create_announcement` sẵn có (quyền `classroom_post`).
- Web: thẻ "Phòng học Meet" trong `Connections` của `ClassPage` (link, nút sao chép, trạng thái tự ghi hình; nếu không tự ghi được thì nhắc giáo viên bấm Ghi hình).
- Test: tạo phòng, thiếu scope → `MISSING_SCOPE`, giáo viên lớp khác 404, audit.

### WP51 — Bản ghi Meet tự vào đường tổng kết (M2)
- Migration: `class_meeting`, `lesson.meeting_id`.
- `meet/job.py`, vòng `meet_once` (gọi trong vòng `lessons` sẵn có, trước `discover`): với mỗi lớp có `meet_space`, `conferences` → upsert `class_meeting`; buổi đã kết thúc có `recording.state == FILE_GENERATED` → insert `lesson(file_id = recording_file_id, meeting_id, name = "Buổi học <giờ> <ngày>")`, `on_conflict_do_nothing`.
- `lessons/job.py`: nguồn tải tệp của lesson có `meeting_id` là Drive của `meet_account` (`drive.readonly`); phần còn lại không đổi.
- Lớp có phòng Meet thì **không** cho theo dõi thư mục *Meet Recordings* chung (tránh gán tệp cho lớp khác; Google đổi tên thư mục đó từ 07/2026).
- Test (Meet giả): buổi họp → lesson → tổng kết như tệp tải lên; chạy lại không sinh trùng; buổi chưa có bản ghi thì chờ; tài khoản bị thu hồi → lớp chờ nối lại, không lỗi vòng.

### WP52 — Điểm danh (M3)
- Migration: `attendance`, `student.meet_refs`.
- `meet_once` lấy người dự + phiên của buổi đã kết thúc, tính phút có mặt (hợp các phiên, không cộng trùng), khớp học sinh; lấy lại tới khi `ended_at` + 1 giờ rồi chốt; buổi sắp quá 30 ngày mà chưa lấy được → `expired`.
- `progress/board.py`: tóm tắt thêm `meetings`, `attended`, `attendance` (%); một buổi tính "có mặt" khi ≥ ngưỡng phút (mặc định 50% thời lượng buổi, đặt theo lớp sau nếu cần). Không LLM.
- Console: `GET /classes/{class_id}/meetings`, `GET /meetings/{meeting_id}/attendance`, `POST /attendance/{id}/match` (giáo viên gán người dự cho học sinh); thêm `meeting_id` vào `scope._class_behind` để `need_class` bao được.
- Web: tab Học sinh thêm cột chuyên cần; danh sách buổi họp với người dự chưa khớp để gán.
- Test: khớp tự động, ẩn danh không khớp, gán tay rồi buổi sau tự khớp, hợp phiên vào ra nhiều lần, giáo viên lớp khác 404, số chuyên cần trong bảng.

### WP53 — Bản chép lời của Meet (M4, tuỳ chọn)
- Chỉ làm nếu WP49 cho thấy Meet chép được tiếng Việt đủ dùng. Có bản chép lời của Meet thì bỏ Whisper cho buổi đó; tên người nói đổi thành nhãn trước khi gửi LLM (bất biến che dữ liệu cá nhân), lời trong bản chép vẫn qua `redact`.
- Thời lượng nói theo từng em: đếm từ `entries` (chỉ con số), hiện trong chi tiết học sinh.

### WP54 — Sự kiện đẩy (M5, để sau)
- Workspace Events + Pub/Sub thay hỏi định kỳ. Cần dự án Cloud, topic, endpoint công khai, gia hạn đăng ký. Chỉ mở khi số lớp làm việc hỏi định kỳ tốn quota.

## 5. Giữ xanh các bất biến

| # | Cách giữ |
|---|---|
| A1 | ba thứ mới (`class_meeting`, `attendance`, cột mới) có RLS FORCE; tạo bằng migration, thêm vào `WAVE2_TABLES` |
| A3 | lớp, tài khoản Google, người gán lấy từ phiên và đường dẫn; không từ body |
| A9 | không có gì gửi cho khách; link phòng đăng lên Classroom qua đường `classroom_post` sẵn có, không qua `outbox`; thêm route mới vào danh sách của `test_walking_skeleton` |
| Che dữ liệu cá nhân | tên người dự không bao giờ vào prompt; WP53 đổi người nói thành nhãn |
| Phạm vi giáo viên | mọi endpoint mới `need_class`; `meeting_id` vào `_class_behind` |
| Ngày giờ | qua `core/timefmt.py` / `format.ts` |

## 6. Câu hỏi WP49 phải trả lời

1. Tài khoản thử ghi hình được không (gói Workspace nào)? Không được thì WP51, WP53 dừng; WP50, WP52 vẫn làm.
2. `users/{id}` của Meet có bằng `userId` của Classroom không?
3. `artifactConfig` truyền ngay trong `spaces.create` có nhận không, hay phải `patch`; không có Developer Preview thì Google trả gì?
4. `accessType` nào cho học sinh ngoài domain vào được mà không mở cho người lạ (OPEN / TRUSTED / RESTRICTED)?
5. Meet có chép lời tiếng Việt không?
6. Bao lâu sau buổi học thì `recording.state = FILE_GENERATED`? (đặt nhịp vòng `meet_once`)
7. Ứng dụng ở chế độ Testing: scope sensitive xin được cho bao nhiêu tài khoản; lộ trình xác minh nếu mở cho trường thật.

## 7. Thứ tự và cửa chặn

WP49 → (đọc kết quả, ghi DESIGN) → WP50 → WP51 → WP52 → (WP53 nếu câu 5 là có) → WP54 để sau.
Mỗi gói: test riêng trên DB riêng, `make web-test`, cập nhật PLAN (quyền sở hữu tệp) và REVIEW nếu có phát hiện mở.
