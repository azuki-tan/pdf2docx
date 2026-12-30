# Chuyển đề sang Word (Hệ thống nội bộ nhà trường)

Hệ thống nội bộ giúp giáo viên chuyển đề thi dạng PDF, bản scan, ảnh chụp điện thoại, đề có vết khoanh mực học sinh hoặc chữ viết tay sang tệp Word (`.docx`) sửa được, hỗ trợ hai chuẩn công thức **Word Equation (OMML)** và **MathType (OLE/MTEF)**, kèm màn hình soát/sửa nóng hai cột cạnh ảnh gốc.

## Chạy nhanh bằng Docker Compose

1. Tạo tệp cấu hình `.env` từ mẫu:
   ```bash
   cp .env.example .env
   ```
2. Chỉnh `.env`:
   - Đổi `APP_SECRET` thành chuỗi ngẫu nhiên dài (ví dụ: `openssl rand -hex 32`).
   - Cấu hình `AI_BASE_URL`, `AI_API_KEY`, và tên model cho từng vai (hoặc đặt `AI_MOCK=true` để chạy thử nghiệm không cần khóa AI).
   - Đặt `ADMIN_PASSWORD` (hoặc để trống và tạo bằng CLI ở bước 4).
3. Khởi động bằng một lệnh duy nhất:
   ```bash
   docker compose up --build -d
   ```
4. Tạo tài khoản quản trị viên đầu tiên (nếu chưa đặt `ADMIN_PASSWORD` trong `.env`):
   ```bash
   docker compose exec app python -m app.cli create-admin --username admin
   ```
5. Mở trình duyệt tại: `http://<ip-server>:8112` (kiểm tra sức khoẻ tại `http://<ip-server>:8112/healthz`).

## Sao lưu và khôi phục nhanh

- **Sao lưu an toàn SQLite khi hệ thống đang chạy:**
  ```bash
  docker compose exec app python -m app.cli backup /data/app.db.bak
  tar -czf backup-$(date +%Y%m%d).tar.gz ./data
  ```
- **Lưu ý:** Sao lưu tệp `.env` riêng ở nơi an toàn (mất `.env` sẽ mất khóa AI và `APP_SECRET`).
- Chi tiết vận hành, bảo mật mạng nội bộ, khôi phục và xử lý sự cố xem tại [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Tài liệu kèm theo

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Kiến trúc hệ thống & quyết định công nghệ
- [docs/API.md](docs/API.md) — Danh sách API REST và mã lỗi
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — Vận hành, bảo mật, sao lưu, khôi phục
- [docs/spike-report.md](docs/spike-report.md) — Báo cáo kiểm chứng OMML / MathType / vẽ hình sandbox
- [PROGRESS.md](PROGRESS.md) — Tiến độ triển khai, kết quả test thật, điểm cần quyết định
