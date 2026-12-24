# Bảo mật

## Báo lỗ hổng

Dùng mục **Security → Report a vulnerability** của kho mã này. Đừng mở issue công khai và đừng thử trên dữ liệu của người khác.

## Đối chiếu OWASP Top 10

| Nhóm rủi ro | Cách xử lý |
|---|---|
| Kiểm soát truy cập | Mọi đường dẫn khai báo vai trò được vào. Mọi truy vấn lọc theo chủ sở hữu hoặc thành viên lớp; dữ liệu không được xem trả về 404. Đáp án không bao giờ gửi tới học sinh trước khi được phép xem. |
| Mật mã | Mật khẩu băm bằng Argon2id, muối riêng. Phiên là 32 byte ngẫu nhiên, cơ sở dữ liệu chỉ giữ SHA-256 của nó. Cookie `HttpOnly`, `SameSite=Lax`, và `__Host-` cùng `Secure` khi chạy thật. |
| Chèn mã | SQL luôn dùng tham số. React tự thoát chữ, không dùng `dangerouslySetInnerHTML`. CSP chặn mọi script và style nội tuyến. |
| CSRF | Mọi yêu cầu thay đổi dữ liệu phải có `Origin` đúng tên miền. |
| Cấu hình | Chế độ production không khởi động nếu thiếu tên miền HTTPS. Lỗi máy chủ không lộ chi tiết. |
| Thư viện | CI chạy `npm audit` ở mỗi lần đẩy mã. |
| Đăng nhập | Khoá 15 phút sau 10 lần sai, giới hạn tần suất, câu trả lời như nhau cho email có và không tồn tại. Mật khẩu tạm bắt buộc đổi. Đổi mật khẩu thì các thiết bị khác bị đăng xuất. |
| Tệp tải lên | Chỉ nhận PDF, Word, Excel, PowerPoint và ảnh; kiểm tra nội dung thật thay vì tên tệp; tối đa 25 MB và có hạn mức cho từng người; lưu ngoài thư mục web hoặc trong kho S3 riêng tư, với tên ngẫu nhiên. Người dùng luôn mở tệp qua máy chủ, sau khi kiểm tra quyền; kho không có đường dẫn công khai. |
| Kết nối AI | Khoá là 32 byte ngẫu nhiên, chỉ lưu SHA-256, có hạn dùng và phải nhập mật khẩu mới tạo được. Khoá chỉ mở `/api/mcp`; muốn tải tệp thì khoá có quyền ghi xin một phiếu 15 phút chỉ dùng để tải lên, ngắt khoá thì phiếu cũng hết dùng. Mọi việc đi qua đúng các bước kiểm tra quyền của chủ khoá, không có lệnh xoá. Học sinh không tạo được khoá. Đổi mật khẩu, đổi vai trò hoặc khoá tài khoản thì mọi khoá mất hiệu lực. Email học sinh không gửi cho AI. |
| Nhật ký | Ghi đăng nhập, thay đổi tài khoản, giao đề, sửa điểm, xoá dữ liệu và mọi thay đổi do AI thực hiện; giữ một năm. |

## Giới hạn đã biết

- Giáo viên thêm đồng nghiệp bằng email, nên thử một email sẽ biết nó có phải tài khoản giáo viên hay không. Chỉ giáo viên thử được, tối đa 15 lần mỗi phút.
- Chưa có xác thực hai lớp và chưa gửi email. Quản trị viên cấp lại mật khẩu bằng tay.
- Số lần rời trang chỉ là gợi ý cho giáo viên, không chứng minh gian lận.
- AI đã kết nối đọc bài làm của học sinh, nên một bài làm có thể chứa lời dụ AI làm việc khác. Máy chủ dặn AI coi đó là dữ liệu nhưng không thể bảo đảm; hãy dùng khoá *Chỉ xem* khi không cần AI thay đổi gì.
- Tệp tải lên chưa được quét virus.
