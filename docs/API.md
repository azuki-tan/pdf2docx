# Tài liệu API — Hệ thống Chuyển đề sang Word

Mọi endpoint nghiệp vụ có tiền tố `/api`, định dạng JSON. Phiên đăng nhập sử dụng cookie `HttpOnly` (`exam2word_session`, `SameSite=Lax`, bật `Secure` khi qua HTTPS).

Mọi lỗi đều trả về dạng chuẩn:
```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Thầy/cô không có quyền truy cập tài liệu này."
  }
}
```

## 1. Hệ thống & Xác thực

| Method & Path | Quyền | Mô tả |
|---|---|---|
| `GET /healthz` | Public | Trả `{"status": "ok"}` |
| `GET /api/system/public` | Public | Tên ứng dụng, thông báo hệ thống, giới hạn file/trang |
| `POST /api/auth/login` | Public | Body `{"username", "password"}` → đặt cookie phiên |
| `POST /api/auth/logout` | User | Xoá phiên và cookie |
| `GET /api/me` | User | Thông tin tài khoản hiện tại (+ cảnh báo cấu hình nếu là `admin`) |
| `POST /api/me/password` | User | Đổi mật khẩu cá nhân |

## 2. Tài liệu (Jobs)

| Method & Path | Quyền | Mô tả |
|---|---|---|
| `POST /api/jobs` | teacher+ | Multipart: `files[]`, `mode` (`clean_exam\|restore_clean\|handwriting\|auto`), `title`, `shared_with_department` |
| `GET /api/jobs` | User | Query: `scope=mine\|shared\|all`, `status`, `q`, `page`, `page_size` |
| `GET /api/jobs/{id}` | owner/shared/admin | Chi tiết tài liệu và tiến trình từng trang (admin mở bài người khác ghi `audit_logs`) |
| `PATCH /api/jobs/{id}/share` | owner | Body `{"shared_with_department": true\|false}` |
| `POST /api/jobs/{id}/cancel` | owner/admin | Huỷ job đang chờ hoặc đang xử lý |
| `DELETE /api/jobs/{id}` | owner/admin | Xoá job và toàn bộ tệp trong volume `/data` |

## 3. Soát / Sửa nóng & Xuất Word

| Method & Path | Quyền | Mô tả |
|---|---|---|
| `GET /api/jobs/{id}/pages/{n}` | owner/shared/admin | Ảnh trang (URL ký có hạn) + IR mới nhất + danh sách hình |
| `PUT /api/jobs/{id}/pages/{n}/ir` | owner | Lưu bản giáo viên sửa (tạo `ir_versions` mới, không ghi đè bản cũ) |
| `POST /api/jobs/{id}/pages/{n}/retry` | owner/admin | Chạy lại trang lỗi |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/reread` | owner | Đọc lại một block độc lập, trả bản đề xuất (không tự ghi đè) |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/redraw` | owner | Vẽ lại hình trong sandbox, trả asset chờ duyệt |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/figure-decision` | owner | Body `{"decision": "keep_original"\|"use_redraw"}` |
| `POST /api/jobs/{id}/export` | owner/shared | Body `{"formula": "omml"\|"mathtype"}` → trả `download_url` có hạn và thống kê số công thức |
| `GET /api/files/{kind}/{target_id}?exp=&sig=` | Signed URL | Tải ảnh trang / hình / tệp DOCX khi chữ ký HMAC còn hạn |

## 4. Quản trị (`admin`)

| Method & Path | Mô tả |
|---|---|
| `GET / POST /api/admin/departments` | Xem / tạo tổ bộ môn |
| `GET / POST /api/admin/users` | Xem / tạo tài khoản |
| `PATCH /api/admin/users/{id}` | Sửa vai trò, tổ, khoá/mở, đặt lại mật khẩu |
| `POST /api/admin/users/import` | Import CSV (`username,full_name,department,role,password`) |
| `GET /api/admin/usage` | Mức dùng, chi phí API ước tính theo model/vai, danh sách job lỗi |
| `GET / PUT /api/admin/settings` | Hạn mức mềm, TTL lưu tệp, thông báo hệ thống |
| `GET /api/admin/audit-logs` | Nhật ký kiểm tra 100 hành động gần nhất |
