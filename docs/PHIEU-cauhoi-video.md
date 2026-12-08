# Phiếu L7 — Câu hỏi trong video bài giảng (WP61)

> Trạng thái 2026-11-24: đã xây trên dữ liệu giả lập. Chưa chạy với LLM thật, Drive thật, học sinh thật.

## 1. L1 — ba câu hỏi

1. **Thuộc gói nào?** Hướng "quản lý và trợ giảng" (DESIGN 2026-11-23), nối tiếp WP31 (bản ghi), WP58b (bài giảng trong cổng học sinh).
2. **Đưa tới cổng bằng cách nào?** Học sinh xem lại một mình thì đoạn thầy hỏi cả lớp là thời gian chết. Bỏ đoạn đó và hỏi thẳng em thì em phải nghĩ, và giáo viên thấy em hiểu tới đâu. Đây là giả thuyết.
3. **Bằng chứng?** Yêu cầu của chủ dự án 2026-11-24. `docs/customers/` còn trống: **chưa có bằng chứng từ khách.** Câu trả lời của học sinh là dữ liệu trẻ em: nhóm C bắt buộc trước khi có học sinh thật.

## 2. Quyết định

| Chủ đề | Chọn | Vì sao |
|---|---|---|
| Cắt video | **Cắt lúc phát**: trình phát bỏ qua đoạn, tệp gốc trên Drive giữ nguyên | Không dựng lại video (máy chủ t3.small, 1 GB mỗi buổi); sửa mốc hay thu hồi có hiệu lực ngay; không mất gì nếu AI cắt sai |
| Mốc thời gian | Whisper trả mốc từng câu, lưu `lesson.segments`; bài cũ nghe lại một lần khi giáo viên nhờ soạn | Bản chữ cũ không có mốc |
| Ai quyết | AI soạn **nháp**; giáo viên sửa, duyệt từng câu, rồi Phát hành | AI có thể cắt sai hoặc sai đáp án |
| Mạch bài | AI liệt kê mọi câu giáo viên hỏi và kiểu hỏi; hỏi lại nguyên câu hoặc câu tương tự; dạng câu theo kiểu hỏi; có lời dẫn và lời nối | Bài không bị tách rời (WP61b) |
| Ghi âm (WP61c) | Một lần gửi, 10–180 giây; AI chỉ đề xuất theo hướng dẫn chấm của giáo viên; giáo viên duyệt; không chấm phát âm | Giọng trẻ em, chấm từ bản chữ |
| Dạng câu | một đáp án, nhiều đáp án, đúng/sai, điền từ, sắp xếp, nối cặp, tự luận ngắn | Sáu dạng đầu chấm bằng code; tự luận không chấm, hiện câu mẫu |
| Lượt trả lời | 2 lượt (đúng/sai và tự luận 1 lượt); xong mới thấy đáp án; kết quả tính **lần đầu** | |
| Tua | Tua qua câu chưa trả lời thì quay về câu đó | |

## 3. Bất biến

- Model không thấy tên học sinh (che cả bản ghi trước khi gửi) và không thấy giây: nó trả **số thứ tự câu**, code đổi ra mốc.
- Câu hỏi bị bỏ nếu: số câu không có thật, câu trích không nằm trong đoạn, dạng không được chọn, còn nhãn tên trong chữ học sinh đọc, có đường dẫn, đoạn cắt quá 5 phút, hoặc chồng đoạn khác.
- Cổng học sinh giữ S1–S5: đáp án đúng **không** rời máy chủ trước khi em làm xong câu; vị trí lựa chọn xáo theo id câu nên không lộ đáp án; chấm không gọi LLM.
- Câu trả lời của học sinh không vào nhật ký, không gửi LLM, xoá theo bản ghi.

## 4. Giới hạn đã biết

- Đoạn bị bỏ chỉ không được **phát**; ai lấy được địa chỉ bản ghi trong phiên của mình vẫn tải được cả tệp (giống trước WP61). Không dùng cắt để giấu nội dung nhạy cảm.
- Bộ chép lời qua API không trả mốc (`verbose_json`) thì chỉ thêm câu bằng tay được.
- Whisper nghe sai thuật ngữ thì câu hỏi AI sai theo: giáo viên phải đọc trước khi duyệt.
- Sandbox đã có không tự nhận kỹ năng mới: `sync-skills` rồi `promote-skill` `cau-hoi-trong-video`.
