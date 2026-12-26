# QuizQuiz

Nơi giáo viên quản lý lớp, giao đề, chấm bài và chia sẻ tài liệu. Đề theo đúng cấu trúc thi tốt nghiệp THPT từ 2025: trắc nghiệm, đúng/sai (10 – 25 – 50 – 100%), trả lời ngắn, và thêm tự luận.

## Ba vai trò

| Vai trò | Làm được gì |
|---|---|
| Học sinh | Xin vào lớp bằng mã, làm bài trên phiếu tô, chụp ảnh vở nộp bài tập về nhà, xem điểm và lời giải khi giáo viên cho phép, tải tài liệu |
| Giáo viên | Tạo lớp, duyệt học sinh, thêm giáo viên dạy cùng, soạn đề hoặc nhập cả đề từ Word, giao đề, giao và chấm bài tập về nhà, chấm tự luận, xem thống kê, xuất bảng điểm, chia sẻ tài liệu |
| Quản trị viên | Mọi quyền của giáo viên trên toàn hệ thống, thêm duyệt, khoá và tạo tài khoản, cấp lại mật khẩu, xem nhật ký |

Học sinh tự đăng ký là dùng được. Giáo viên tự đăng ký phải chờ quản trị viên duyệt.

Một lớp có thể có nhiều giáo viên. Mọi giáo viên của lớp duyệt học sinh, đăng bài, giao đề của mình, xem điểm và chấm bài. Chỉ người tạo lớp thêm bớt giáo viên và lưu trữ lớp; chỉ người giao đề hoặc người tạo lớp sửa và xoá bài giao. Kho đề và tài liệu gốc vẫn là của riêng từng người.

## Chạy trên máy

Cần Node.js 24.7 trở lên. Không cần cài cơ sở dữ liệu: khi `DATABASE_URL` trống, hệ thống dùng Postgres nhúng (PGlite) lưu trong `data/`.

```sh
npm install
npm run build
npm run admin -- email-cua-ban@example.com "Họ và tên"
npm start
```

Lệnh `admin` in ra mật khẩu tạm. Mở http://127.0.0.1:3000, đăng nhập rồi đặt mật khẩu mới. Với cơ sở dữ liệu nhúng, hãy chạy lệnh này khi máy chủ đang tắt.

Khi lập trình, chạy `npm run dev` (máy chủ) và `npm run dev:web` (giao diện ở cổng 5173). Kiểm tra bằng `npm run typecheck` và `npm test`.

## Nhập đề từ Word

Trong trang soạn đề, bấm **Nhập từ Word** và chọn file `.docx`:

- Mỗi câu bắt đầu bằng `Câu 1.`, `Câu 2.`…
- Gạch chân chữ cái của phương án đúng (`A.`) hoặc ý đúng (`a)`).
- Câu trả lời ngắn có dòng `Đáp án: 7,54`. Có thể thêm dòng `Lời giải:`.
- Công thức gõ bằng Equation của Word được đổi sang LaTeX, hình được giữ lại. Công thức MathType bị bỏ qua (có cảnh báo). Bảng của Word chỉ giữ lại chữ, nên bảng số liệu hay bảng biến thiên hãy dán dưới dạng hình.

File được đọc ngay trong trình duyệt. **Dán văn bản** dùng cùng quy tắc, đánh dấu đáp án đúng bằng `*`.

## Kết nối AI agent (MCP)

Claude Code, Codex, Cursor và các agent hỗ trợ [MCP](https://modelcontextprotocol.io) có thể xem lớp, soạn đề, giao đề, giao và chấm bài tập về nhà, đọc điểm, chấm tự luận và tải tài liệu lên thay giáo viên.

1. Vào **Cài đặt → Kết nối AI → Thêm kết nối**, chọn *Chỉ xem* hoặc *Xem, soạn, giao và chấm*.
2. Chép lệnh hiện ra và chạy trong terminal. Với Claude Code:

```sh
claude mcp add --transport http quizquiz http://127.0.0.1:3000/api/mcp --header "Authorization: Bearer <khoá>"
```

Với Codex, đặt khoá vào biến môi trường `QUIZQUIZ_KEY` rồi chạy:

```sh
codex mcp add quizquiz --url http://127.0.0.1:3000/api/mcp --bearer-token-env-var QUIZQUIZ_KEY
```

Agent có đúng quyền của người tạo khoá, và không xoá được lớp, đề hay bài làm. Để tải tệp, agent xin một phiếu 15 phút rồi gửi tệp thẳng lên máy chủ, nên agent phải chạy được lệnh trên máy có tệp đó. Ứng dụng chỉ nhận MCP qua đăng nhập OAuth (như trang web Claude hay ChatGPT) chưa kết nối được.

## Đưa lên mạng

1. Chép `.env.example` thành `.env`, đặt `NODE_ENV=production`, `PUBLIC_ORIGIN=https://ten-mien-cua-ban`, `DATABASE_URL` trỏ tới Postgres, `DATA_DIR` là thư mục lưu tệp.
2. Đặt một reverse proxy có HTTPS (Caddy, Nginx…) phía trước và khai `TRUST_PROXY=loopback` nếu proxy chạy cùng máy.
3. `npm ci && npm run build && npm run admin -- … && npm start`, và để systemd hoặc công cụ tương tự giữ tiến trình chạy.
4. Sao lưu hằng ngày cả Postgres lẫn `DATA_DIR`. Thiếu một trong hai thì khôi phục không đủ.
5. Muốn để tệp tải lên ở kho S3 riêng tư (như Cloudflare R2) thì đặt `S3_URL`, `S3_KEY_ID` và `S3_SECRET`. Tệp cũ trên đĩa tự chuyển sang.

Bảng dữ liệu tự cập nhật khi khởi động. Hãy chạy một tiến trình duy nhất.

## Cấu trúc

```
server/            API Fastify, kiểm tra quyền, chấm bài
  migrations/      lược đồ cơ sở dữ liệu
  routes/          mỗi nhóm chức năng một file
web/src/           giao diện React
  import/          đọc đề từ Word và văn bản
  pages/           mỗi trang một file
test/              kiểm thử chức năng, phân quyền và bảo mật
```

Các biện pháp bảo mật và cách báo lỗi: [SECURITY.md](SECURITY.md).
