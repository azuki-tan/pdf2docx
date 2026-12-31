# Chuyển đề sang Word

Hệ thống chuyển đề thi dạng PDF, bản scan, ảnh chụp điện thoại, đề có vết khoanh mực học sinh hoặc chữ viết tay sang tệp Word (`.docx`) sửa được, hỗ trợ hai chuẩn công thức **Word Equation (OMML)** và **MathType (OLE/MTEF)**, kèm màn hình soát/sửa nóng hai cột cạnh ảnh gốc.

## Tính năng chính

- **Đăng nhập & Đăng ký:**
  - Đăng nhập bằng tên đăng nhập hoặc email.
  - Tự đăng ký tài khoản mới (`POST /api/auth/register`, bật/tắt qua `ALLOW_REGISTRATION`).
  - **Google SSO (OAuth 2.0):** `GET /api/auth/google/login` → `GET /api/auth/callback/google`, tự động liên kết hoặc tạo tài khoản mới.
  - **Cloudflare Turnstile:** bảo vệ form đăng nhập và đăng ký chống bot, kèm rate limiting theo IP.
- **Cơ sở dữ liệu & Hiệu năng (~100 người dùng đồng thời):**
  - **PostgreSQL 16** (`exam2word-db`, mạng nội bộ Docker) với connection pool (`DB_POOL_SIZE=20`, `DB_MAX_OVERFLOW=30`).
  - **Uvicorn đa tiến trình** (`WEB_CONCURRENCY=4`, `--limit-concurrency 200`, `--proxy-headers --forwarded-allow-ips='*'`).
  - **Worker đa luồng** (`WORKER_CONCURRENCY=4`) dùng `SELECT ... FOR UPDATE SKIP LOCKED` trên PostgreSQL, tự động dọn session hết hạn định kỳ.
- **Chuyển đổi & Xuất Word:**
  - Pipeline AI đa vai trò (Planner, Extractor, Specialist, Verifier, Adjudicator, Figure) + kiểm tra tổng thể toàn đề (`verify_job`).
  - Xuất `.docx` chuẩn **Word Equation (OMML)** và **MathType (OLE/MTEF)**, giữ định dạng đậm/nghiêng/gạch chân/căn lề, bảng lồng nhau và hình vẽ vector/cắt thủ công.

## Chạy nhanh bằng Docker Compose

1. Tạo tệp cấu hình `.env` từ mẫu:
   ```bash
   cp .env.example .env
   ```
2. Chỉnh `.env`:
   - Đổi `APP_SECRET` và `POSTGRES_PASSWORD` thành chuỗi ngẫu nhiên mạnh.
   - Cấu hình `PUBLIC_BASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (nếu dùng Google SSO).
   - Cấu hình `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (nếu dùng Cloudflare Turnstile).
   - Cấu hình `AI_BASE_URL`, `AI_API_KEY`, và tên model cho từng vai.
   - Đặt `ADMIN_PASSWORD` (hoặc tạo bằng CLI ở bước 4).
3. Khởi động bằng một lệnh duy nhất (gồm `db`, `app`, `worker` — chỉ mở cổng `8112`):
   ```bash
   docker compose up --build -d
   ```
4. Tạo tài khoản quản trị viên đầu tiên (nếu chưa đặt `ADMIN_PASSWORD` trong `.env`):
   ```bash
   docker compose exec app python -m app.cli create-admin --username admin
   ```
5. Chuyển dữ liệu từ SQLite cũ sang PostgreSQL (nếu nâng cấp từ bản cũ):
   ```bash
   docker compose exec app python -m app.migrate_sqlite_to_pg /data/app.db
   ```
6. Mở trình duyệt tại: `https://pdf2docx.myazuki.net` hoặc `http://<ip-server>:8112` (kiểm tra sức khoẻ tại `/healthz`).

## Sao lưu và khôi phục nhanh

- **Sao lưu PostgreSQL và tệp dữ liệu:**
  ```bash
  docker compose exec -T db pg_dump -U exam2word exam2word > backup-$(date +%Y%m%d).sql
  tar -czf backup-data-$(date +%Y%m%d).tar.gz ./data
  ```
- **Lưu ý:** Sao lưu tệp `.env` riêng ở nơi an toàn (không bao giờ commit `.env` lên Git).
- Chi tiết vận hành, bảo mật, khôi phục và xử lý sự cố xem tại [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Tài liệu kèm theo

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Kiến trúc hệ thống & quyết định công nghệ
- [docs/API.md](docs/API.md) — Danh sách API REST và mã lỗi
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — Vận hành, bảo mật, sao lưu, khôi phục
- [docs/spike-report.md](docs/spike-report.md) — Báo cáo kiểm chứng OMML / MathType / vẽ hình sandbox
- [PROGRESS.md](PROGRESS.md) — Tiến độ triển khai và lịch sử kiểm chứng
