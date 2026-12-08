# Phiếu L7 — Ôn tập lại cho học sinh (WP69)

> Trạng thái 2026-12-07: **P1 đang xây trên dữ liệu giả lập.** Thiết kế chốt qua trao đổi với chủ dự án cùng ngày; mô phỏng và nguồn nghiên cứu ở mục 7.

## 1. L1 — ba câu hỏi

1. **Thuộc hướng nào?** "Quản lý và trợ giảng" (DESIGN 2026-11-23). Nối tiếp WP61 (câu hỏi trong video), WP61g (AI chấm tự luận/nói), WP65 (theo dõi xem bài) và cổng học sinh WP58.
2. **Đưa tới người dùng thế nào?** Học sinh mở cổng là thấy thẻ "Ôn tập hôm nay · ~7 phút" của từng lớp. Câu lấy nhiều hơn từ buổi em sai nhiều. Giáo viên soạn câu một lần và dùng lại cho nhiều lớp, nhiều khoá.
3. **Bằng chứng?** `docs/customers/` còn trống: **chưa có bằng chứng từ khách.** Cơ sở là nghiên cứu về ôn cách quãng và tự kiểm tra (mục 7). Câu hỏi phỏng vấn: trung tâm có cho học sinh ôn ở nhà không, và đang làm bằng cách nào?

## 2. Quyết định

| Chủ đề | Quyết định |
|---|---|
| Đơn vị kiến thức | **Buổi học.** Không có bảng kỹ năng chung, không có kho câu của Cortex. Dàn ý "dạng" trong buổi để P3 |
| Nơi chứa câu | **Bộ câu** (`question_set`) của trung tâm. Một buổi gắn với một hay nhiều bộ; một bộ gắn được vào nhiều buổi của nhiều lớp, nhiều khoá. Mặc định là gắn (dùng chung), "Tạo bản riêng" để chép ra |
| Nguồn câu của một buổi | Câu trong các bộ gắn với buổi + câu hỏi video đã phát hành của buổi đó (tự có, không phải nhập lại) |
| Dạng câu | **Cả 8 dạng.** Tự luận và nói do AI chấm qua đường WP61g; đạt điểm đạt thì tính là đúng. Tối đa 2 câu tự luận/nói mỗi lượt |
| Chia câu | Theo mức sai của từng buổi, làm mịn `(sai+1)/(làm+2)`, câu cũ nhẹ dần (nửa đời 14 ngày), câu luyện tập tính nửa trọng số. Sàn 1 câu/buổi, trần 60% lượt |
| Độ dài lượt | Tính theo **thời gian**: mặc định 7 phút. Ước tính 40 giây/câu chấm bằng code, 90 giây câu nói, 120 giây tự luận |
| Chọn câu trong buổi | Câu đến hạn ôn lại (sai: sau 1 ngày; đúng lần 1: 3 ngày; đúng lần 2: 7 ngày; đúng lần 3: đã thuộc) → câu chưa gặp → câu lâu chưa làm. Không hỏi lại câu vừa đúng trong 3 ngày |
| Thời điểm | Không ấn định giờ. Mỗi ngày (theo múi giờ trung tâm) mỗi lớp có tối đa một lượt; em làm lúc nào cũng được, dừng giữa chừng được. Bỏ nhiều ngày thì lượt sau vẫn chỉ 7 phút, không dồn nợ |
| Nhắc | P1 chỉ có thẻ trong cổng học sinh. Web push / email chờ nhóm C |
| AI khi học sinh làm bài | Không có, trừ chấm tự luận/nói ở worker (S5, như WP61g) |

## 3. Bất biến

- **A1:** mọi bảng mới có `tenant_id` + RLS FORCE. Bộ câu là của từng trung tâm, không chia sẻ giữa các trung tâm.
- **S1–S3 của cổng học sinh:** học sinh chỉ thấy lớp mình (roster, lớp đang chạy). Đáp án không bao giờ gửi trước khi em làm xong câu (`questions.public` / `solution`). Chỉ câu đã duyệt/phát hành mới vào lượt ôn.
- **Phiên bản câu:** mỗi câu trả lời lưu kèm bản `spec` lúc làm. Sửa câu sau đó không làm sai kết quả cũ.
- **Quyền:** xem bộ câu cần `lessons.read`; soạn cần `lessons.release`. Sửa bộ đang gắn với lớp ngoài phạm vi của mình cần `templates.manage`, không có thì phải tạo bản riêng. Gắn/gỡ bộ với buổi: `need_class(lessons.release)`.
- **Dữ liệu trẻ em:** câu trả lời và ghi âm thuộc **nhóm C**. Chỉ dữ liệu giả hoặc lớp thử cho tới khi xong nhóm C. Chấm bằng AI che tên trước khi gọi model, như WP61g.

## 4. Dữ liệu (migration 0075)

- `question_set`: tên, chủ đề, người tạo, `archived_at`.
- `practice_question`: thuộc một bộ; `spec` (đúng `lessons.questions.Spec`), nguồn `teacher | video | import | ai`, câu video gốc (nếu chép từ video), `version`, `archived_at` (xoá mềm để lịch sử còn nguyên).
- `session_question_set`: buổi ↔ bộ, kèm `class_id` để lọc theo lớp.
- `practice_round`: lượt ôn của một em trong một lớp trong một ngày; `items` cố định cả ngày.
- `practice_answer`: một lần được hỏi trong một lượt; trỏ tới đúng một trong hai (câu luyện tập hoặc câu video); `spec` chụp lúc hỏi; số lần thử, đúng lần đầu, đúng cuối. Có thêm các cột của hàng đợi chấm (`work.queue`) cho tự luận/nói.

## 5. Các phần

| Phần | Nội dung |
|---|---|
| `practice/pick.py` | Hàm thuần: mức sai từng buổi, chia ngân sách thời gian, chọn câu. Có test cho làm mịn, sàn, trần, đến hạn, bộ trống |
| `practice/rounds.py` | Đọc lịch sử của em, dựng lượt trong ngày, ghi câu trả lời |
| `practice/grading.py` | Lượt chấm của worker cho tự luận/nói, dùng lại `lessons.voice` |
| `console/practice.py` | Bộ câu (liệt kê, tạo, sửa, chép), câu trong bộ, gắn/gỡ bộ với buổi, gợi ý bộ, lưu câu video vào bộ, tỷ lệ đúng từng câu |
| `student/api.py` | `GET /practice`, `GET /practice/{class_id}`, trả lời bằng chữ và bằng ghi âm |
| Web | Tab **Luyện tập** trong trang buổi; trang **Ôn tập** và thẻ trên trang chủ của cổng học sinh |

## 6. Lộ trình

1. **P1 (gói này):** bộ câu + gắn với buổi + lượt ôn hằng ngày + chấm đủ 8 dạng.
2. **P2:** AI soạn nháp câu luyện tập từ transcript và tài liệu của buổi; nhập Excel.
3. **P3:** dàn ý dạng trong buổi, link "xem lại đoạn giảng"; mục tiêu tuần, giờ ôn của em, nhắc trước buổi học; web push sau nhóm C.

Đo khi chạy thật: tỷ lệ hoàn thành lượt ôn, tỷ lệ đúng (mục tiêu 80–90%), thời gian trung vị mỗi câu, trí nhớ sau 2 tuần.

## 7. Cơ sở

- Mô phỏng 300 học sinh × 12 buổi (`cortex-leads/tools/sim_practice.py`, mô hình giả định): chia theo mức sai giúp buổi yếu nhất nhớ tốt gấp khoảng 3 lần chia đều, cùng thời gian. 10 câu/ngày là điểm cân bằng; tổng thời gian ôn quyết định chất lượng.
- Wilson và cộng sự 2019 ("quy tắc 85%"); Cepeda và cộng sự 2008 (khoảng cách ôn); Rawson và cộng sự 2018 (ôn lại qua nhiều buổi: 68% so với 26%).
