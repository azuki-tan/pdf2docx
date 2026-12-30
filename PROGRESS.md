# PROGRESS — Hệ thống nội bộ "Chuyển đề sang Word"

Cập nhật: 2026-12-28 (UTC+7). Người giao việc: Azuki.  
Đặc tả ràng buộc: `dac-ta-opencode-claude-opus.md` (v1.0, 28/12/2026). Bản sao đặc tả lưu tại `docs/spec/dac-ta-opencode-claude-opus.md`.

Quy ước: mỗi mục ghi **kết quả thật đã chạy** (lệnh + đầu ra tóm tắt). Phần chưa chạy được ghi rõ ở mục "Chưa kiểm chứng được". Không có kết quả nào được ghi khi chưa chạy.

## Checklist milestone (mục 17 đặc tả)

### M0 — Thiết kế và spike rủi ro
- [x] `docs/ARCHITECTURE.md` bám đặc tả, `PROGRESS.md` khởi tạo.
- [x] Khung repo, Docker Compose port 8112, `/healthz`, SQLite WAL, migration đầu tiên (`Dockerfile`, `docker-compose.yml`, `docker-entrypoint.sh`, `alembic/versions/0001_initial_schema.py`).
- [x] IR schema + IR mẫu; script xuất DOCX OMML từ IR mẫu; test mở lại file (`backend/app/schemas.py`, `backend/app/services/export_docx.py`, `test_schemas.py` 36 test + `test_export_docx.py` 30 test — 66/66 pass).
- [x] Spike MathType OLE bằng thư viện ứng viên; báo cáo giấy phép và tương thích (`docs/spike-report.md`); file mẫu để Azuki mở trên Word thật (`docs/spike-samples/sample-omml.docx`, `sample-mathtype.docx`). *(Lưu ý: phần bấm đúp sửa trên Word + MathType thật ghi ở mục Chưa kiểm chứng được).*
- [x] AI client OpenAI-compatible + mock (`backend/app/ai/client.py`, `test_ai_client.py` 8/8 pass). *(Gọi model bằng khóa thật ghi ở mục Chưa kiểm chứng được).*
- [x] Bộ mẫu khung 10 loại (`tests/golden/generate_golden.py` sinh 10 ảnh + `.ref.json`); vẽ lại thử 3 hình trong subprocess sandbox (`backend/app/ai/figure.py`, `test_figure.py` 5/5 pass).

### M1 — Khung hệ thống nội bộ
- [x] Auth (Argon2id + session cookie `HttpOnly`/`SameSite=Lax`), phân quyền RBAC server-side, admin tạo/import CSV user, tổ bộ môn, audit log (`backend/app/security.py`, `backend/app/main.py`, `backend/app/cli.py`).
- [x] Upload nhiều file/kéo-thả/dán ảnh Ctrl+V, kiểm tra magic bytes & dung lượng & số trang, tạo job, hàng đợi task SQLite (`BEGIN IMMEDIATE`, lease 10 phút, tối đa 3 lần thử), worker xử lý trang (`backend/app/worker.py`, `backend/app/repositories/tasks.py`).
- [x] Danh sách tài liệu, tiến trình theo trang, huỷ/chạy lại trang lỗi, xoá job, TTL dọn file (`backend/app/services/jobs.py`, `backend/app/services/retention.py`).
- [x] Giao diện plain theo mục 6 (không gradient/glassmorphism/emoji, nền `#F7F8FA`, nhấn `#1D4ED8`) cho đăng nhập/trang chủ/tạo mới/tiến trình/tài liệu của tôi (`frontend/src/`).

### M2 — Pipeline AI và editor sửa nóng
- [x] Planner, extractor, specialist, kiểm tra cứng (`checks.py`), verifier luận biện ngược (render preview bằng Pillow), adjudicator; ghi `ai_calls` và provenance; tôn trọng trần ngân sách nội bộ `AI_PAGE_BUDGET_VND` (`backend/app/pipeline/page_pipeline.py`).
- [x] Bốn chế độ xử lý (`clean_exam`, `restore_clean`, `handwriting`, `auto`); vùng vết mực che trong `restore_clean` luôn bị đánh dấu `needs_review=true`.
- [x] Editor hai cột (`frontend/src/pages/EditorPage.tsx`): highlight bbox hai chiều, sửa text, MathLive sửa công thức kèm KaTeX preview (`MathEditModal.tsx`), sửa bảng theo ô, lọc danh sách cần xem lại, đọc lại block không tự ghi đè, tự lưu kèm giờ `HH:MM`, hoàn tác (undo).
- [x] Xuất DOCX OMML & MathType từ cùng IR với kiểm chứng số công thức khớp IR (`verify_docx`).

### M3 — Hình, quản trị, hoàn thiện vận hành
- [x] Cắt/tăng nét hình + kiểm tra sạch biên (mục 20.5); vẽ lại hình trong subprocess sandbox 10s + duyệt cạnh gốc; bảng biến thiên HTML template (`backend/app/ai/figure.py`, `backend/app/services/editor.py`).
- [x] Trang quản trị plain dạng bảng (`frontend/src/pages/AdminPage.tsx`): user/tổ bộ môn/import CSV, job lỗi, mức dùng & chi phí API nội bộ, cấu hình hạn mức/TTL/thông báo, audit log.
- [x] Sao lưu SQLite online (`python -m app.cli backup`) đã kiểm chứng `PRAGMA integrity_check: ok`; tài liệu đầy đủ (`README.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/OPERATIONS.md`, `docs/spike-report.md`).

### M4 — Thử nghiệm nội bộ và sửa theo phản hồi
- [ ] Chạy thử với một tổ bộ môn, ghi thời gian sửa/trang và lỗi thường gặp (cần cấu hình khóa AI thật và thử nghiệm với giáo viên).
- [ ] Tinh chỉnh prompt/model/router dựa trên số đo thực tế trên bộ mẫu vàng.
- [ ] Chốt cấu hình `.env` vận hành, lịch sao lưu, người phụ trách admin.

### M5 — Triển khai và bàn giao vận hành
- [x] Triển khai `/docker/pdf4docx` trên `10.0.3.10`, chạy `docker compose up --build -d`, kiểm tra `/healthz` trả `{"status":"ok"}`, giao diện trả `HTTP 200`, tạo admin, chạy luồng E2E mock (upload → worker → xuất OMML & MathType → xoá), kiểm tra sao lưu SQLite, đồng bộ bản sao đầy đủ tại `E:\Project\Pdf2docx`.

## Nhật ký kiểm thử thật đã chạy

### 2026-12-28 — Kiểm thử tự động Backend (83/83 pass)
- Lệnh: `python -m pytest E:\Project\pdf2docx\backend\tests`
  - `test_schemas.py`: **36 passed**
  - `test_export_docx.py`: **30 passed**
  - `test_ai_client.py`: **8 passed** (mock xác định, bóc rào JSON, sửa JSON 1 lần, retry 5xx, không retry 401, fallback 1 lần, thiếu API key)
  - `test_figure.py`: **5 passed** (vẽ lại 3 hình mẫu trong sandbox, chặn biểu thức độc hại, phát hiện mép crop dính mực, vẽ lại qua mock AI, bảng biến thiên)
  - `test_end_to_end_and_rbac.py`: **4 passed** (luồng E2E mock đầy đủ từ login → upload → worker → RBAC giáo viên A/B/C & audit log admin → chia sẻ tổ → ký link có hạn & link hết hạn 403 → sửa IR → đọc lại block → vẽ lại + duyệt hình → xuất OMML & MathType khớp số công thức → tải về → xoá job; hàng đợi lease/retry 3 lần; hard checks; TTL cleanup)
- Tổng: **83 passed**.

### 2026-12-28 — Build Frontend (TypeScript + Vite)
- Lệnh: `cd E:\Project\pdf2docx\frontend && npm install --no-audit --no-fund && npm run build`
- Kết quả: `tsc && vite build` thành công, 0 lỗi TypeScript, build ra `dist/` trong 2,57 s.

### 2026-12-28 — Triển khai & Kiểm thử thật trên Server `10.0.3.10:/docker/pdf4docx`
- Lệnh: `docker compose up --build -d`
  - `exam2word-app`: `Up (healthy)` trên `0.0.0.0:8112->8112/tcp`
  - `exam2word-worker`: `Up`
- `curl -fsS http://localhost:8112/healthz` → `{"status":"ok"}`
- `curl -fsS -o /dev/null -w "HTTP %{http_code}\n" http://localhost:8112/` → `HTTP 200`
- `docker compose exec -T app python -m app.cli create-admin --username admin --password ...` → `Đã tạo tài khoản quản trị viên 'admin'.`
- Kiểm thử E2E trực tiếp qua HTTP vào `10.0.3.10:8112` (chế độ `AI_MOCK=true`):
  - Upload `tests/golden/samples/01_clean_printed.png` → `queued 0/1` → `processing 0/1` → `completed 1/1` (trong ~2 giây).
  - Xuất OMML: `Kiem thu Docker-word-equation.docx`, `formulas=6`, `verification.ok=True`.
  - Xuất MathType: `Kiem thu Docker-mathtype.docx`, `formulas=6`, `verification.ok=True`.
  - Xoá job thử nghiệm thành công.
- Kiểm thử sao lưu SQLite online:
  - `docker compose exec -T app python -m app.cli backup /data/test-backup.db` → `PRAGMA integrity_check: ok`, `users: 1`.

## Việc cần Azuki quyết
1. **Giấy phép `mathml2omml` 0.0.2 ghi "UNKNOWN" trên PyPI:** chấp nhận dùng tạm cho nội bộ trường kèm bản vá trong bộ nhớ, hay yêu cầu viết bộ chuyển MathML → OMML riêng (~600 dòng).
2. **Cung cấp cấu hình AI gateway thật trong `/docker/pdf4docx/.env`:** điền `AI_BASE_URL`, `AI_API_KEY`, các biến `AI_MODEL_*`, đặt `AI_MOCK=false`, rồi chạy `docker compose up -d` để chuyển từ chế độ mock sang AI thật và chạy bake-off.
3. **Xác nhận MathType trên Microsoft Word thật:** mở `docs/spike-samples/sample-omml.docx` và `docs/spike-samples/sample-mathtype.docx` trên máy có Word + MathType để xác nhận bấm đúp sửa được.
4. **Đổi mật khẩu admin tạm trên `10.0.3.10`:** chạy `docker compose exec app python -m app.cli create-admin --username admin` để đặt mật khẩu vận hành chính thức.

## Chưa kiểm chứng được
- **Gọi AI gateway thật và bake-off model trên bộ mẫu ≥ 30 trang:** chưa có `AI_BASE_URL`/`AI_API_KEY`/model thật; server `10.0.3.10` hiện chạy với `AI_MOCK=true`.
- **Mở & bấm đúp sửa công thức MathType trên Microsoft Word + MathType thật:** môi trường phát triển/server không có Word/MathType; đã xuất sẵn 2 file mẫu đối chiếu.
- **Kiểm thử trình duyệt tự động Playwright (tùy chọn mục 4.2):** chưa cài Playwright; toàn bộ API E2E + build TypeScript/Vite đã kiểm chứng.

## Dependency mới (ngoài stack bắt buộc) — lý do
- `python-multipart>=0.0.9`: bắt buộc bởi FastAPI để nhận `UploadFile` và `Form` trong endpoint `POST /api/jobs` và `POST /api/admin/users/import`.
- `latex2mathml==3.81.1`, `mathml2omml==0.0.2`, `docx-equation==0.3.0`, `olefile==0.47`, `matplotlib==3.11.2`: chuyển đổi công thức OMML / MathType OLE và vẽ lại hình học/đồ thị trong sandbox.
