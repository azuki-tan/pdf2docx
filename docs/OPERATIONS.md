# Tài liệu Vận hành Nội bộ — Chuyển đề sang Word

## 1. Bảo mật mạng và port 8112

- **Cảnh báo bắt buộc:** Hệ thống chỉ mở một cổng duy nhất `8112:8112`. **Không mở trực tiếp cổng 8112 ra Internet công cộng** khi chưa có reverse proxy HTTPS (Nginx/Caddy) và kiểm soát truy cập mạng nội bộ (LAN/VPN trường).
- Khi chạy sau reverse proxy HTTPS, đảm bảo proxy gửi header `X-Forwarded-Proto: https` để cookie phiên tự động bật cờ `Secure`.
- Mọi secret (`APP_SECRET`, `AI_API_KEY`, `ADMIN_PASSWORD`) chỉ lưu trong `.env` trên server, cấp quyền `chmod 600 .env`, tuyệt đối không commit vào Git.

## 2. Chính sách dữ liệu khi dùng AI API

- **Cảnh báo bắt buộc (mục 10.4):** Mọi model gọi qua nhà trung gian (gateway) cần được kiểm chứng đúng tên model, khả năng vision và chính sách không lưu/không huấn luyện trên dữ liệu gửi lên.
- **Không gửi đề thi chưa công bố hoặc dữ liệu cá nhân học sinh** qua các biến thể model "Uncensored" hoặc nhà trung gian chưa rõ chính sách lưu dữ liệu.
- Môi trường dev/test chỉ dùng `AI_MOCK=true` hoặc bộ đề mẫu giả/đã công bố trong `tests/golden/`.

## 3. Tạo tài khoản và quản lý người dùng

- Tạo/đặt lại mật khẩu admin:
  ```bash
  docker compose exec app python -m app.cli create-admin --username admin
  ```
- Import giáo viên bằng CSV qua CLI (hoặc giao diện Quản trị):
  ```bash
  docker compose exec app python -m app.cli import-users /data/teachers.csv --default-password MatKhauTam123
  ```
- Chạy dọn dẹp tệp hết hạn thủ công (ngoài lịch tự động mỗi giờ của worker):
  ```bash
  docker compose exec app python -m app.cli cleanup
  ```

## 4. Sao lưu và Khôi phục

### 4.1. Sao lưu
Toàn bộ dữ liệu nằm trong thư mục `./data` (`app.db`, `uploads/`, `pages/`, `assets/`, `outputs/`).
- **Cách 1 (khuyến nghị khi đang chạy):** dùng lệnh backup online của SQLite trước khi nén `./data`:
  ```bash
  docker compose exec app python -m app.cli backup /data/app.db.backup
  tar -czf /backup/exam2word-$(date +%Y%m%d-%H%M).tar.gz ./data
  rm -f ./data/app.db.backup
  ```
- **Cách 2 (khi dừng hẳn hệ thống):**
  ```bash
  docker compose down
  tar -czf /backup/exam2word-$(date +%Y%m%d-%H%M).tar.gz ./data
  docker compose up -d
  ```
- **Lưu ý:** Sao lưu `.env` ở vị trí bảo mật riêng. Mất `.env` đồng nghĩa mất `AI_API_KEY` và làm vô hiệu toàn bộ phiên đăng nhập (`APP_SECRET`).

### 4.2. Khôi phục trên máy sạch
```bash
docker compose down
rm -rf ./data
tar -xzf /backup/exam2word-YYYYMMDD-HHMM.tar.gz
# Nếu khôi phục từ file app.db.backup:
# mv ./data/app.db.backup ./data/app.db && rm -f ./data/app.db-wal ./data/app.db-shm
docker compose up -d
curl -s http://localhost:8112/healthz
```

## 5. Cập nhật và Quay lại bản cũ

1. Sao lưu `./data` trước khi cập nhật.
2. Kéo mã mới và dựng lại container:
   ```bash
   git pull
   docker compose up --build -d
   ```
   Migration Alembic tự chạy khi container `app` khởi động và an toàn khi chạy lại.
3. Nếu cần quay lại bản cũ: dừng container (`docker compose down`), `git checkout <tag-cu>`, khôi phục `./data` từ bản sao lưu trước cập nhật, rồi `docker compose up --build -d`.

## 6. Xử lý sự cố thường gặp

- **Trang xử lý báo lỗi "Chưa cấu hình khóa AI":** Kiểm tra `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL_*` (hoặc `AI_MODEL_FALLBACK`) trong `.env`, sau đó `docker compose up -d`.
- **Worker bị treo hoặc dừng:** Xem log bằng `docker compose logs -f worker`. Task quá hạn lease 10 phút sẽ tự động được trả về hàng đợi (tối đa 3 lần thử).
- **Lỗi quyền ghi `/data`:** Đảm bảo thư mục `./data` trên host cho phép user trong container (hoặc `chmod -R 775 ./data` / `chown -R 1000:1000 ./data`) ghi dữ liệu.
