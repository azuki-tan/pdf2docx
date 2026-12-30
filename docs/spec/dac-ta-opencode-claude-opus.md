# ĐẶC TẢ THIẾT KẾ & TRIỂN KHAI — HỆ THỐNG NỘI BỘ CHUYỂN ĐỀ SANG WORD

**Dành cho:** Claude Opus thiết kế và triển khai trên OpenCode  
**Người giao việc:** Azuki  
**Ngày:** 28/12/2026  
**Phiên bản đặc tả:** 1.0  
**Tài liệu kèm theo:** `phan-tich-va-task.md`, `dac-ta-trien-khai.md` (nếu có mâu thuẫn, file này thắng)

---

## 0. CHỈ THỊ BẮT BUỘC CHO CLAUDE OPUS / OPENCODE

Đọc toàn bộ đặc tả này trước khi viết bất kỳ dòng code nào. Sau đó làm đúng trình tự:

1. Tạo `docs/ARCHITECTURE.md` trình bày thiết kế của bạn bám theo đặc tả: sơ đồ thành phần, luồng dữ liệu, quyết định công nghệ, điểm chưa rõ. Thiết kế phải khớp các ràng buộc cứng ở mục 1; không tự ý đổi stack, port, database hay phạm vi.
2. Tạo `PROGRESS.md` với checklist milestone ở mục 17. Cập nhật sau mỗi bước: đã làm, lệnh test đã chạy và kết quả thật, quyết định đã chốt, việc cần Azuki quyết.
3. Triển khai theo milestone M0 → M5. Không nhảy cóc. Mỗi milestone chỉ được đánh dấu xong khi đạt tiêu chí nghiệm thu và test pass.
4. Chạy được bằng **một lệnh** `docker compose up --build` và mở tại `http://localhost:8112`. Đây là tiêu chí nghiệm thu xuyên suốt, kiểm tra lại ở cuối mỗi milestone.
5. Không bịa kết quả. Không nói “đã test” nếu chưa chạy. Không giả lập dữ liệu rồi báo như dữ liệu thật. Chỗ nào cần API key/file mẫu thật mới kiểm chứng được, ghi rõ vào `PROGRESS.md` mục “Chưa kiểm chứng được”.
6. Không commit secret. Mọi khóa qua `.env`; repo chỉ có `.env.example` chứa tên biến và giá trị mẫu vô hại.
7. Gặp điểm đặc tả chưa rõ: ghi câu hỏi vào `PROGRESS.md`, chọn phương án mặc định an toàn nhất đã nêu trong đặc tả, và làm tiếp phần không phụ thuộc. Chỉ dừng chờ Azuki khi quyết định đó làm thay đổi kiến trúc hoặc dữ liệu.
8. Code, comment, tên biến: tiếng Anh. Giao diện, thông báo cho giáo viên, tài liệu vận hành: tiếng Việt có dấu đầy đủ.
9. Ưu tiên code đơn giản, đọc được, ít phụ thuộc. Không thêm thư viện lớn nếu thư viện chuẩn hoặc thư viện đã có làm được. Mỗi dependency mới phải ghi lý do vào `PROGRESS.md`.
10. Mọi thay đổi schema database phải có migration và chạy được trên database cũ có dữ liệu.

## 1. RÀNG BUỘC CỨNG

| # | Ràng buộc | Chi tiết |
|---|---|---|
| C1 | Nội bộ trường | Chỉ giáo viên/quản trị trong trường dùng. Không đăng ký công khai. |
| C2 | Không tính tiền | Tuyệt đối không xây thanh toán, credit, báo giá, gói, hoàn tiền, trang giá. Giáo viên không thấy tiền ở bất kỳ màn hình nào. |
| C3 | Docker Compose | Toàn hệ thống chạy bằng Docker Compose. Không yêu cầu cài Python/Node trên máy host để chạy sản phẩm. |
| C4 | Port 8112 | Chỉ một port public duy nhất: `8112:8112`. Frontend, API, file tải đều qua port này. |
| C5 | SQLite trước | Database là SQLite (file trong volume). Chưa dùng PostgreSQL/Redis/MinIO. Thiết kế lớp truy cập dữ liệu để sau này chuyển PostgreSQL không phải viết lại nghiệp vụ. |
| C6 | AI API qua `.env` | Base URL, API key, tên model từng vai đều đọc từ `.env`. Không hard-code khóa hay model trong code. Có chế độ mock để dev/test không tốn API. |
| C7 | Giao diện app nội bộ | Plain, rõ ràng, mật độ thông tin vừa phải, như phần mềm quản lý nội bộ. Cấm phong cách “AI màu mè”: không gradient neon, không glassmorphism, không animation phô trương, không hero marketing, không emoji trang trí. |
| C8 | Chép trung thành | Hệ thống chép lại đề, không giải bài, không tự sửa số liệu. Không chắc thì đánh dấu cần xem lại. |
| C9 | Hai chuẩn công thức | Xuất DOCX chọn được Word Equation (OMML) hoặc MathType (OLE/MTEF). Không xuất công thức thành ảnh trong hai bản này. |
| C10 | Sửa nóng | Giáo viên soát/sửa ngay trên web cạnh ảnh gốc trước khi tải Word. |

## 2. BỐI CẢNH VÀ MỤC TIÊU

Anh Hoàng yêu cầu làm một bản riêng cho giáo viên, tham khảo trang chuyển PDF/ảnh sang Word của tailieuchuan.vn nhưng làm tốt hơn cho nhu cầu nội bộ. Giáo viên thường có đề ở dạng PDF in, bản scan, ảnh chụp điện thoại, ảnh đề đã có vết khoanh mực của học sinh, hoặc chữ viết tay. Gõ lại thủ công rất tốn thời gian, nhất là công thức toán.

Hệ thống cần:

- Nhận PDF/JPG/PNG, xử lý trên server theo từng trang.
- Dùng nhiều AI API theo vai: xem xét/phân loại, lên task, tách chữ/công thức/bảng/hình, vẽ lại hình, đối chiếu và luận biện ngược để bắt lỗi.
- Cho giáo viên sửa nóng từng phần lỗi cạnh ảnh gốc.
- Xuất Word sửa được, công thức dạng Word Equation hoặc MathType.
- Vận hành đơn giản trên một server trường: một lệnh Docker Compose, một port, một file SQLite, một thư mục dữ liệu để sao lưu.

Ngoài phạm vi: thanh toán; người dùng ngoài trường; app mobile native; giải bài; tự sinh đề mới; thư viện đề công khai; trộn đề (có thể làm giai đoạn sau, không làm trong bản này).

## 3. NGƯỜI DÙNG, VAI TRÒ, PHÂN QUYỀN

| Vai | Quyền |
|---|---|
| `teacher` | Đăng nhập; tạo job; xem/sửa/tải/xoá job của mình; chia sẻ job cho tổ bộ môn nếu bật tuỳ chọn chia sẻ. |
| `department_head` | Như teacher; xem danh sách job đã chia sẻ trong tổ mình; quản lý thành viên tổ mình. |
| `admin` | Quản lý user/tổ; xem mọi job khi hỗ trợ (có ghi audit log); xem mức dùng và chi phí API nội bộ; cấu hình hạn mức, thời gian lưu file, model mặc định. |

Quy tắc:

- Không có đăng ký tự do. Admin tạo tài khoản hoặc import danh sách giáo viên bằng CSV.
- Mật khẩu băm bằng Argon2id hoặc bcrypt. Không lưu mật khẩu gốc, không ghi mật khẩu vào log.
- Phiên đăng nhập bằng cookie `HttpOnly`, `SameSite=Lax`; bật `Secure` khi chạy HTTPS. Có đăng xuất và hết hạn phiên cấu hình được.
- Mọi API kiểm tra quyền ở server. Giáo viên A không đọc/sửa/tải được job của giáo viên B nếu chưa được chia sẻ. Test phân quyền là bắt buộc.
- Admin mở file của giáo viên khác phải ghi `audit_logs`: ai, khi nào, job nào, hành động gì.

## 4. KIẾN TRÚC TỔNG THỂ

### 4.1. Thành phần

```text
Trình duyệt giáo viên
        │ http://<server>:8112
        ▼
┌─────────────────────────────────────────────┐
│ Container app (port 8112)                   │
│  FastAPI: REST API + phục vụ frontend build │
│  Auth, job, editor API, export DOCX         │
└───────────────┬─────────────────────────────┘
                │ đọc/ghi
                ▼
┌─────────────────────────────────────────────┐
│ Volume /data                                │
│  app.db (SQLite, WAL)                       │
│  uploads/  pages/  assets/  outputs/        │
└───────────────▲─────────────────────────────┘
                │ nhận task từ bảng tasks trong SQLite
┌───────────────┴─────────────────────────────┐
│ Container worker (cùng image với app)       │
│  Render trang, tiền xử lý ảnh, gọi AI API,  │
│  kiểm chứng, vẽ lại hình, dọn file hết hạn  │
└───────────────┬─────────────────────────────┘
                │ HTTPS, khóa từ .env
                ▼
        AI API gateway (OpenAI-compatible)
```

Quyết định kiến trúc và lý do:

- **Một image, hai container** (`app`, `worker`) dùng chung volume `/data`. Đơn giản để triển khai và sao lưu; worker chết không làm sập web.
- **Hàng đợi nằm trong SQLite** (bảng `tasks` có trạng thái, lease, retry). Chưa dùng Redis vì quy mô nội bộ và yêu cầu SQLite trước. Mặc định chạy **1 worker** để tránh tranh chấp ghi SQLite; code phải an toàn nếu sau này tăng worker bằng cơ chế lease.
- **Frontend build tĩnh** (Vite + React + TypeScript), FastAPI phục vụ file tĩnh và API cùng origin, tránh CORS và chỉ cần một port.
- **File lưu trên filesystem** trong volume, database chỉ lưu metadata và đường dẫn tương đối. Không lưu file nhị phân lớn vào SQLite.
- Lớp `repositories/` tách truy cập dữ liệu khỏi nghiệp vụ để sau này chuyển PostgreSQL.

### 4.2. Stack bắt buộc

| Lớp | Công nghệ |
|---|---|
| Frontend | React + TypeScript + Vite; MathLive sửa công thức; KaTeX render preview (nếu KaTeX thiếu ký hiệu cần thiết thì ghi rõ và chuyển MathJax) |
| Backend | Python 3.12 + FastAPI + Pydantic |
| ORM/migration | SQLAlchemy 2.x + Alembic, SQLite WAL |
| Worker | Python, cùng codebase, entrypoint riêng |
| PDF/ảnh | PyMuPDF, Pillow, OpenCV (headless) |
| DOCX | python-docx + module exporter riêng cho OMML/MathType |
| Test | pytest (backend), Vitest (frontend nếu có logic đáng test), Playwright cho luồng chính nếu thời gian cho phép |
| Đóng gói | Docker multi-stage, Docker Compose |

Không dùng Next.js, không dùng microservice tách nhỏ, không dùng message broker ngoài ở bản này.

### 4.3. Cấu trúc repo

```text
repo/
  docker-compose.yml
  Dockerfile
  .env.example
  README.md                  # hướng dẫn chạy, sao lưu, tạo admin
  PROGRESS.md
  docs/
    ARCHITECTURE.md          # Opus viết ở bước đầu
    API.md
    OPERATIONS.md            # vận hành, sao lưu, khôi phục, xử lý sự cố
  backend/
    pyproject.toml
    alembic/
    app/
      main.py                # FastAPI app, phục vụ frontend tĩnh
      config.py              # đọc .env, validate
      db.py                  # engine SQLite WAL, session
      models.py              # SQLAlchemy models
      schemas.py             # Pydantic schemas
      security.py            # mật khẩu, phiên, phân quyền
      repositories/
      services/
        jobs.py  editor.py  export_docx.py  retention.py
      ai/
        client.py            # OpenAI-compatible client + mock
        prompts.py           # prompt từng vai, có version
        planner.py  extractor.py  specialist.py
        verifier.py  adjudicator.py  figure.py
      pipeline/
        preprocess.py  page_pipeline.py  checks.py
      worker.py              # vòng lặp nhận task
      cli.py                 # tạo admin, import user, dọn file
    tests/
  frontend/
    package.json
    src/
      main.tsx  App.tsx
      pages/  components/  api/  styles/
  tests/
    golden/                  # mẫu kiểm thử, không chứa đề mật thật
```

## 5. DOCKER COMPOSE, PORT, BIẾN MÔI TRƯỜNG

### 5.1. docker-compose.yml (mẫu bắt buộc bám theo)

```yaml
services:
  app:
    build: .
    container_name: exam2word-app
    restart: unless-stopped
    ports:
      - "8112:8112"
    env_file: .env
    environment:
      APP_ROLE: app
      DATA_DIR: /data
      DATABASE_URL: sqlite:////data/app.db
    volumes:
      - ./data:/data
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8112/healthz')"]
      interval: 30s
      timeout: 5s
      retries: 3

  worker:
    build: .
    container_name: exam2word-worker
    restart: unless-stopped
    env_file: .env
    environment:
      APP_ROLE: worker
      DATA_DIR: /data
      DATABASE_URL: sqlite:////data/app.db
    volumes:
      - ./data:/data
    depends_on:
      app:
        condition: service_healthy
```

Yêu cầu:

- Dockerfile multi-stage: stage build frontend bằng Node, stage runtime Python chỉ chứa backend + frontend đã build. Chạy bằng user không phải root nếu khả thi; ghi rõ quyền ghi `/data`.
- Migration chạy tự động khi `app` khởi động, an toàn khi chạy lại. Worker chờ schema sẵn sàng.
- `GET /healthz` trả `{"status":"ok"}` không cần đăng nhập, không lộ thông tin nhạy cảm.
- Sao lưu = sao chép thư mục `./data` khi hệ thống dừng, hoặc dùng lệnh sao lưu SQLite an toàn ghi trong `docs/OPERATIONS.md`. Khôi phục phải được test ít nhất một lần trên dữ liệu mẫu.
- Log ra stdout, có thời gian, mức độ, `job_id`/`task_id` khi liên quan; không log API key, mật khẩu, nội dung đề.

### 5.2. .env.example

```dotenv
# --- Ứng dụng ---
APP_NAME=Chuyển đề sang Word
APP_SECRET=doi-chuoi-bi-mat-nay
SESSION_HOURS=12
MAX_FILE_MB=50
MAX_PAGES_PER_JOB=200
MAX_ACTIVE_JOBS_PER_USER=3
ORIGINAL_TTL_HOURS=24
OUTPUT_TTL_DAYS=30

# --- AI API (OpenAI-compatible) ---
AI_BASE_URL=https://example-gateway/v1
AI_API_KEY=
AI_MOCK=false
AI_TIMEOUT_SECONDS=120
AI_MAX_RETRIES=2
AI_MODEL_PLANNER=
AI_MODEL_EXTRACTOR=
AI_MODEL_SPECIALIST=
AI_MODEL_VERIFIER=
AI_MODEL_ADJUDICATOR=
AI_MODEL_FIGURE=
AI_MODEL_FALLBACK=
AI_PAGE_BUDGET_VND=1000

# --- Admin đầu tiên (chỉ dùng khi tạo lần đầu) ---
ADMIN_USERNAME=admin
ADMIN_PASSWORD=
```

Quy tắc:

- Thiếu `AI_API_KEY` mà `AI_MOCK=false` thì hệ thống vẫn khởi động, giao diện hiện cảnh báo cấu hình cho admin, job AI báo lỗi rõ ràng thay vì treo.
- `AI_MOCK=true`: dùng dữ liệu giả lập xác định (deterministic) cho dev/test, giao diện admin hiện rõ đang ở chế độ mock.
- Tên model để trống thì dùng `AI_MODEL_FALLBACK`; cả hai trống thì báo lỗi cấu hình.
- Không có mật khẩu admin mặc định yếu. Nếu `ADMIN_PASSWORD` trống và chưa có admin, CLI tạo admin yêu cầu nhập tương tác hoặc báo lỗi rõ.

## 6. THIẾT KẾ GIAO DIỆN — APP NỘI BỘ, KHÔNG MÀU MÈ

Người dùng là giáo viên, nhiều người không rành công nghệ, dùng máy tính trường và điện thoại. Giao diện phải giống phần mềm nội bộ đáng tin: rõ, thẳng, ít trang trí, chữ dễ đọc, thao tác ít bước.

### 6.1. Nguyên tắc thị giác

- Màu: nền trắng/xám rất nhạt `#F7F8FA`; chữ chính `#1F2937`; màu nhấn duy nhất xanh dương trầm `#1D4ED8` cho nút chính và liên kết; viền `#D1D5DB`; cảnh báo vàng nhạt, lỗi đỏ nhạt, thành công xanh lá nhạt. Không gradient, không bóng đổ lớn, không bo góc quá mức (tối đa 6px), không hiệu ứng kính, không hình nền trang trí.
- Font: font hệ thống hoặc Inter/Noto Sans; cỡ chữ chính 15–16px; tiêu đề vừa phải, không chữ khổng lồ kiểu landing page.
- Bố cục: thanh trên cùng cố định gồm tên hệ thống, điều hướng chính (Trang chủ, Tài liệu của tôi, Tạo mới, Quản trị nếu có quyền), tên giáo viên và nút đăng xuất. Không sidebar phô trương; nếu dùng sidebar thì hẹp, chữ rõ, thu gọn được.
- Bảng danh sách là trung tâm: cột rõ, hàng có viền nhẹ, trạng thái bằng nhãn chữ (Đang xử lý, Cần xem lại, Hoàn thành, Lỗi), không chỉ dựa vào màu.
- Nút bấm ghi rõ hành động: “Tải đề lên”, “Bắt đầu chuyển”, “Lưu thay đổi”, “Tải Word (MathType)”. Không dùng từ hoa mỹ kiểu “Kích hoạt AI”, “Trải nghiệm kỳ diệu”.
- Không emoji trong giao diện. Icon nếu dùng thì icon nét đơn giản, kèm chữ; không icon đứng một mình cho hành động quan trọng.
- Mọi trạng thái đều có chữ giải thích: đang chờ, đang đọc trang 3/12, trang lỗi vì sao, cần xem lại mấy chỗ. Không spinner vô định không chữ.
- Responsive: điện thoại dùng được để tải ảnh và xem trạng thái; editor sửa nóng tối ưu cho màn hình rộng, trên điện thoại vẫn sửa được từng block theo chiều dọc.
- Truy cập: tương phản đạt WCAG AA, điều hướng bàn phím được, focus nhìn thấy rõ, nhãn form đầy đủ.

### 6.2. Màn hình

**Đăng nhập.** Hộp đăng nhập giữa trang, tên trường/hệ thống, tên đăng nhập, mật khẩu, nút “Đăng nhập”, thông báo lỗi rõ. Không hình minh hoạ lớn, không khẩu hiệu marketing.

**Trang chủ.** Ba khối plain: nút “Tạo tài liệu mới”; danh sách tài liệu gần đây dạng bảng (tên, ngày, số trang, trạng thái, hành động); thông báo hệ thống nếu admin đăng. Không biểu đồ trang trí.

**Tạo mới.** Vùng kéo-thả file có viền đứt nét xám, nút “Chọn file PDF hoặc ảnh”, hỗ trợ dán ảnh Ctrl+V, chọn nhiều file. Chọn chế độ xử lý bằng radio có giải thích một dòng:

- Đề in/scan sạch — chép toàn bộ nội dung.
- Đề có vết khoanh của học sinh — bỏ vết mực, khôi phục đề sạch.
- Chữ viết tay — chép chữ viết tay thành văn bản sửa được.
- Tự nhận diện — hệ thống gợi ý, giáo viên xác nhận.

Hiện danh sách file đã chọn, số trang ước lượng, cảnh báo file quá lớn/quá nhiều trang. Nút “Bắt đầu chuyển”. Không hiện giá, không hiện credit.

**Tiến trình.** Bảng theo trang: trang, trạng thái, số chỗ cần xem lại, hành động. Trang xong bấm vào soát ngay được, không chờ cả file. Có nút huỷ job và chạy lại trang lỗi.

**Editor soát/sửa (màn hình quan trọng nhất).**

- Hai cột: trái ảnh gốc, phải bản dựng lại. Thanh công cụ trên cùng: chuyển trang, phóng to/thu nhỏ ảnh, danh sách cần xem lại (số lượng), lưu, tải Word.
- Bấm block bên phải thì vùng tương ứng bên trái được viền nổi bật; bấm vùng bên trái thì block bên phải cuộn tới và nổi bật.
- Block cần xem lại có viền vàng và nhãn lý do ngắn: “Chữ mờ”, “Công thức chưa chắc”, “Bị vết mực che”, “Hai lần đọc khác nhau”.
- Sửa text trực tiếp trong block. Bấm công thức mở hộp sửa MathLive kèm xem trước; lưu thì cập nhật LaTeX. Sửa bảng theo ô. Hình có nút “Vẽ lại”, “Giữ hình gốc”, xem hai bản cạnh nhau rồi chọn.
- Nút “Đọc lại phần này” cho từng block; kết quả mới hiện để giáo viên chọn giữ bản cũ hay lấy bản mới, không tự ghi đè.
- Tự lưu nháp sau mỗi thay đổi, hiện “Đã lưu lúc HH:MM”. Có hoàn tác (undo) tối thiểu cho sửa text/công thức trong phiên.
- Nút tải Word có hai lựa chọn rõ: “Word Equation” và “MathType”, kèm một dòng giải thích chọn cái nào khi máy có/không có MathType.

**Tài liệu của tôi.** Bảng tìm kiếm/lọc theo trạng thái, ngày, tổ bộ môn nếu được chia sẻ; hành động mở, tải Word, chia sẻ cho tổ, xoá. Xác nhận trước khi xoá.

**Quản trị.** Bảng user/tổ, tạo/import user, đặt lại mật khẩu, hạn mức mềm, xem job lỗi, mức dùng và chi phí API nội bộ theo tháng/model, cấu hình thời gian lưu file. Mọi số liệu dạng bảng plain, không dashboard màu mè.

### 6.3. Văn phong giao diện

Tiếng Việt plain, tôn trọng giáo viên, không dùng thuật ngữ AI với người dùng cuối. Ví dụ: dùng “Máy chưa đọc chắc phần này, thầy/cô xem lại giúp” thay vì “Độ tin cậy thấp (confidence 0.62)”. Số kỹ thuật chỉ hiện ở trang quản trị.

## 7. CƠ SỞ DỮ LIỆU SQLITE

Bật `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`. Mọi bảng có `id` (UUID dạng text), `created_at`, `updated_at` trừ bảng log. Thời gian lưu UTC, hiển thị Asia/Ho_Chi_Minh.

| Bảng | Cột chính | Ghi chú |
|---|---|---|
| `departments` | name | Tổ bộ môn |
| `users` | username (unique), password_hash, full_name, role, department_id, is_active, last_login_at | Không lưu mật khẩu gốc |
| `sessions` | user_id, token_hash, expires_at | Cookie chứa token gốc, DB chỉ lưu hash |
| `jobs` | owner_id, department_id, title, mode, status, total_pages, done_pages, review_count, shared_with_department, error_message, original_expires_at, output_expires_at | status: queued/processing/needs_review/completed/failed/cancelled |
| `job_files` | job_id, original_name, stored_path, mime, size_bytes, page_count | File gốc trong volume |
| `pages` | job_id, page_index, image_path, width, height, status, review_count, error_message | unique(job_id, page_index) |
| `ir_versions` | page_id, version, source (machine/verified/teacher), ir_json, created_by | Không ghi đè version cũ |
| `assets` | job_id, page_id, kind (figure_crop/figure_redraw/export), path, mime, approved | Hình và file xuất |
| `tasks` | job_id, page_id, kind, status, payload_json, attempts, lease_until, worker_id, last_error, priority | Hàng đợi trong SQLite |
| `ai_calls` | task_id, role, model, prompt_version, input_tokens, output_tokens, cost_vnd, latency_ms, status, error | Chi phí chỉ admin xem |
| `audit_logs` | actor_id, action, target_type, target_id, detail_json | Admin mở file người khác, đổi quyền, xoá |
| `settings` | key, value | Hạn mức, TTL, thông báo hệ thống |

Chỉ mục tối thiểu: `jobs(owner_id, created_at)`, `pages(job_id, page_index)`, `tasks(status, priority, created_at)`, `ai_calls(created_at, model)`, `audit_logs(created_at)`.

Hàng đợi task: worker nhận task bằng transaction ngắn, đặt `status=running`, `lease_until = now + 10 phút`, `worker_id`. Task quá lease mà chưa xong thì được nhận lại, `attempts` tăng; quá 3 lần thì `failed` kèm lỗi rõ. Mọi handler phải idempotent: chạy lại không tạo trùng trang/block/file xuất.

## 8. IR — DỮ LIỆU TRUNG GIAN CỦA TRANG

IR là nguồn sự thật duy nhất cho editor và xuất DOCX. Schema JSON phải được định nghĩa bằng Pydantic và kiểm tra ở mọi điểm ghi.

```json
{
  "schema_version": 1,
  "page_index": 0,
  "size_pt": [595, 842],
  "mode": "clean_exam",
  "blocks": [
    {
      "id": "b1",
      "type": "question",
      "bbox": [0.08, 0.21, 0.92, 0.34],
      "confidence": 0.93,
      "needs_review": false,
      "review_reason": null,
      "runs": [
        {"t": "text", "s": "Câu 1: Cho hàm số "},
        {"t": "math", "latex": "y=\\frac{ax+b}{cx+d}", "display": false},
        {"t": "text", "s": " có đồ thị như hình vẽ."}
      ],
      "choices": [
        {"label": "A", "runs": [{"t": "math", "latex": "y=-1", "display": false}]},
        {"label": "B", "runs": [{"t": "math", "latex": "y=1", "display": false}]}
      ],
      "choice_layout": "2x2",
      "table_html": null,
      "figure": null,
      "provenance": {"engine": "model-name", "prompt_version": "extract-v1", "task_id": "uuid"}
    }
  ]
}
```

Quy ước:

- `type`: `header`, `paragraph`, `question`, `choices`, `table`, `figure`, `handwriting`, `footer`, `unknown`.
- `bbox`: `[x_min, y_min, x_max, y_max]` chuẩn hoá 0–1, gốc trên-trái của ảnh trang đã nắn.
- Công thức lưu LaTeX, không lưu ảnh công thức trong IR. Text Unicode NFC, giữ dấu tiếng Việt.
- Bảng lưu `table_html` chỉ gồm `table/thead/tbody/tr/th/td` với `rowspan/colspan`; sanitize trước khi lưu/hiển thị.
- Hình: `figure = {asset_id, redraw_asset_id, redraw_status, caption_runs}`.
- Mọi block có `confidence` 0–1 và `provenance`. Block `needs_review=true` bắt buộc có `review_reason` tiếng Việt ngắn.
- Thứ tự block là thứ tự đọc. Đánh số câu giữ nguyên như gốc, không tự đánh lại nếu gốc thiếu số; kiểm tra cứng chỉ cảnh báo.

## 9. API

REST JSON, tiền tố `/api`. Lỗi trả dạng `{"error": {"code": "...", "message": "tiếng Việt cho người dùng"}}`. Không lộ stack trace hay khóa API.

| Method & path | Quyền | Mô tả |
|---|---|---|
| `GET /healthz` | public | Kiểm tra sống |
| `POST /api/auth/login` | public | Đăng nhập, đặt cookie phiên |
| `POST /api/auth/logout` | user | Đăng xuất |
| `GET /api/me` | user | Thông tin tài khoản hiện tại |
| `POST /api/jobs` | teacher+ | Multipart: file(s), `mode`, `title`, `shared_with_department`. Kiểm tra MIME thật, dung lượng, số trang; tạo job + task |
| `GET /api/jobs` | user | Danh sách job của tôi / được chia sẻ; lọc trạng thái, tìm theo tên; phân trang |
| `GET /api/jobs/{id}` | owner/shared/admin | Chi tiết job + tiến trình từng trang |
| `POST /api/jobs/{id}/cancel` | owner/admin | Huỷ job đang chờ/đang chạy |
| `DELETE /api/jobs/{id}` | owner/admin | Xoá job và file liên quan |
| `GET /api/jobs/{id}/pages/{n}` | owner/shared/admin | Ảnh trang (URL có hạn) + IR mới nhất |
| `PUT /api/jobs/{id}/pages/{n}/ir` | owner | Lưu bản giáo viên sửa, tạo version mới |
| `POST /api/jobs/{id}/pages/{n}/retry` | owner/admin | Chạy lại trang lỗi |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/reread` | owner | Đọc lại một block bằng model đối chứng; trả bản đề xuất, không tự ghi đè |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/redraw` | owner | Vẽ lại hình; trả asset chờ duyệt |
| `POST /api/jobs/{id}/pages/{n}/blocks/{block_id}/figure-decision` | owner | Chọn giữ hình gốc / dùng hình vẽ lại |
| `POST /api/jobs/{id}/export` | owner/shared | Body `{"formula": "omml" \| "mathtype"}`; trả link tải có hạn |
| `GET /api/admin/users` / `POST /api/admin/users` | admin | Quản lý user |
| `POST /api/admin/users/import` | admin | Import CSV giáo viên |
| `GET /api/admin/usage` | admin | Mức dùng, chi phí API nội bộ, job lỗi |
| `GET/PUT /api/admin/settings` | admin | Hạn mức, TTL, thông báo hệ thống |

Tiến trình: frontend polling `GET /api/jobs/{id}` mỗi 2 giây khi job đang chạy là đủ cho bản này; không cần WebSocket. Dừng polling khi job kết thúc hoặc người dùng rời trang.

Upload: lưu file vào `/data/uploads/<job_id>/` với tên sinh tự động, không dùng tên gốc làm đường dẫn. Kiểm tra magic bytes, không tin đuôi file. PDF nhiều trang và nhiều ảnh trong một job đều quy về danh sách trang có thứ tự rõ ràng.

## 10. PIPELINE XỬ LÝ TRANG VÀ AI NHIỀU VAI

### 10.1. Các bước

1. **Tách trang:** PDF render 250–300 DPI bằng PyMuPDF; ảnh giữ nguyên, ghi kích thước. PDF có text layer vẫn render ảnh để đọc công thức; text layer chỉ là gợi ý phụ cho extractor, không tin tuyệt đối với toán.
2. **Tiền xử lý:** xoay đúng chiều, khử nghiêng, nắn phối cảnh khi phát hiện khung giấy rõ, tăng tương phản nhẹ. Giữ cả ảnh gốc và ảnh đã nắn; bbox tính theo ảnh đã nắn hiển thị trong editor.
3. **Planner/Triage:** phân loại trang, lập bản đồ vùng, quyết định vùng nào cần specialist, ước lượng số lượt gọi AI. Đầu ra JSON theo schema cố định; planner không chép nội dung.
4. **Extractor:** đọc toàn trang thành IR.
5. **Specialist:** đọc lại vùng khó từ crop: công thức dày, viết tay, bảng biến thiên, vùng bị vết mực che. Lần đọc độc lập không kèm đáp án của extractor.
6. **Kiểm tra cứng:** LaTeX parse được; số câu liên tục; đáp án đủ A–D khi là trắc nghiệm; bảng đủ ô; block không chồng lấn bất thường; mọi vùng mực lớn đều có block phụ trách; text không chứa ký tự điều khiển lạ.
7. **Verifier / luận biện ngược:** render IR thành ảnh trang đơn giản (HTML + KaTeX chụp bằng trình duyệt headless hoặc dựng ảnh bằng Pillow theo block — chọn cách ít phụ thuộc nhất và ghi rõ), so với ảnh gốc, liệt kê khác biệt kèm bbox. Chỉ nghi vấn có bbox mới được giữ.
8. **Adjudicator:** vùng tranh chấp giữa hai lần đọc thì chọn một bản kèm lý do, hoặc đánh dấu `needs_review`. Không tự quyết khi cả hai bản đều yếu.
9. **Hoàn tất trang:** lưu IR version `verified`, cập nhật số chỗ cần xem lại, job chuyển `needs_review` nếu còn chỗ chưa soát hoặc `completed` nếu sạch. Giáo viên vẫn tải Word được khi còn chỗ cần xem, kèm cảnh báo rõ.

### 10.2. Chế độ xử lý

- `clean_exam`: chép toàn bộ nội dung in/viết của đề.
- `restore_clean`: bỏ vết khoanh/gạch/đáp án học sinh, khôi phục chữ in bên dưới. Vùng bị mực che mất ký tự bắt buộc `needs_review` với lý do “Bị vết mực che”. Editor phải cho giáo viên thấy vùng đã can thiệp so với gốc.
- `handwriting`: chép chữ viết tay thành text/công thức; giữ nguyên lỗi viết nếu đọc rõ, không tự chữa thành đáp án đúng.
- `auto`: planner gợi ý chế độ, lưu lại chế độ đã chọn để giáo viên biết và sửa được bằng cách chạy lại trang.

### 10.3. AI client

- Chuẩn OpenAI-compatible: `POST {AI_BASE_URL}/chat/completions`, header `Authorization: Bearer {AI_API_KEY}`. Ảnh gửi dạng `image_url` với data URL base64 (JPEG đã nén hợp lý, cạnh dài tối đa 2048px trừ khi cần chi tiết công thức nhỏ).
- Yêu cầu JSON: dùng `response_format` JSON nếu gateway hỗ trợ; nếu không, prompt yêu cầu chỉ trả JSON và parser phải chịu được rào ```json. JSON hỏng thì thử sửa một lần bằng prompt sửa JSON, vẫn hỏng thì task lỗi rõ ràng, không đoán.
- Timeout, retry có backoff cho lỗi mạng/429/5xx tối đa `AI_MAX_RETRIES`; lỗi 4xx cấu hình thì không retry vô ích. Mọi lượt gọi ghi `ai_calls`: vai, model, prompt version, token, chi phí ước tính, độ trễ, trạng thái.
- Fallback: model vai chính lỗi sau retry thì thử `AI_MODEL_FALLBACK` một lần, ghi rõ trong provenance. Không vòng lặp fallback vô hạn.
- Trần ngân sách nội bộ theo trang `AI_PAGE_BUDGET_VND`: planner ước lượng, vượt trần thì giảm lượt kiểm chứng đắt và tăng đánh dấu cần xem, đồng thời ghi log cho admin. Giáo viên không thấy tiền.
- `AI_MOCK=true`: trả IR mẫu xác định theo hash ảnh, đủ để test luồng upload → editor → export không cần khóa thật.

### 10.4. Chọn model theo vai (mặc định, cấu hình qua .env)

| Vai | Mặc định đề xuất | Ghi chú |
|---|---|---|
| Planner | Model flash rẻ có vision | Việc nhẹ, cần nhanh |
| Extractor | Claude Sonnet | Vision, tiếng Việt, LaTeX, JSON |
| Specialist | Claude Opus | Vùng khó, viết tay |
| Verifier | Claude Opus hoặc model khác họ đạt test vision | Bắt lỗi tinh vi |
| Đọc mù đối chứng | Model khác họ với extractor | Tính độc lập |
| Adjudicator | Claude Opus | Ít lượt, cần chắc |
| Figure | Claude Sonnet/Opus | Hiểu hình, sinh spec/code vẽ |
| Fallback | Claude Sonnet | Khi model chính lỗi |

Cảnh báo bắt buộc ghi vào `docs/OPERATIONS.md`: model qua nhà trung gian phải kiểm chứng đúng model, khả năng vision, chính sách lưu dữ liệu. Đề thi chưa công bố và dữ liệu học sinh không gửi qua biến thể “Uncensored” hoặc nhà trung gian chưa rõ chính sách dữ liệu. Dev chỉ dùng đề mẫu giả/đã công bố.

### 10.5. Prompt mẫu (lưu trong `prompts.py`, có version)

Extractor:

```text
Bạn là máy chép đề thi. Nhiệm vụ duy nhất: chép trung thành nội dung trong ảnh trang thành JSON theo schema được cung cấp.
- Không giải bài. Không tự sửa số liệu, dấu, hay nội dung dù thấy sai.
- Công thức viết bằng LaTeX trong trường latex, không kèm dấu $.
- Mỗi block kèm bbox chuẩn hoá 0-1 và confidence 0-1.
- Chỗ mờ/không chắc: vẫn chép phần đọc được, đặt needs_review=true và review_reason ngắn bằng tiếng Việt.
- Chế độ xử lý: {mode}. Nếu restore_clean: bỏ vết khoanh/gạch/đáp án học sinh, chỉ chép nội dung đề in; vùng bị che thì đánh dấu cần xem.
- Chỉ trả JSON hợp lệ, không giải thích.
```

Verifier:

```text
Bạn là người soát lỗi khó tính. So ảnh gốc với bản chép và ảnh render từ bản chép.
Hãy tìm mọi chỗ bản chép KHÔNG khớp ảnh gốc: thiếu/thừa dòng, sai số, sai dấu tiếng Việt, sai công thức, trộn đáp án, sai vị trí hình/bảng.
Mỗi nghi vấn bắt buộc gồm bbox, nội dung theo ảnh gốc, nội dung trong bản chép, mức nghiêm trọng (low|medium|high).
Không có bằng chứng vùng ảnh thì không nêu. Không tự sửa bản chép. Chỉ trả JSON theo schema.
```

Planner, specialist, adjudicator, figure viết tương tự: nhiệm vụ hẹp, schema cố định, cấm giải bài, chỉ trả JSON. Mọi prompt có `PROMPT_VERSION` và thay đổi prompt phải chạy lại golden test.

### 10.6. Vẽ lại hình

1. Mặc định cắt hình gốc, khử nền, tăng nét, đặt đúng vị trí.
2. Khi giáo viên bấm “Vẽ lại”: AI phân tích crop thành spec JSON (loại hình, trục, điểm, nhãn, quan hệ), rồi sinh SVG trực tiếp hoặc code matplotlib; code chạy trong subprocess sandbox: không mạng, giới hạn 10 giây, thư mục tạm riêng, không đọc file ngoài crop/spec.
3. Cấm model sinh ảnh diffusion cho hình đề thi.
4. Hình vẽ lại ở trạng thái chờ duyệt; giáo viên xem cạnh gốc và chọn. Chỉ hình đã duyệt mới vào DOCX.
5. Bảng biến thiên/bảng xét dấu: ưu tiên dựng bằng bảng Word/HTML theo template thay vì vẽ ảnh.

## 11. XUẤT DOCX: OMML VÀ MATHTYPE

- Cùng IR xuất hai bản; nội dung giống hệt nhau ngoài chuẩn công thức. Khổ A4, font Times New Roman 13pt mặc định (cấu hình được), lề 2cm, giãn dòng hợp lý cho đề thi.
- Text, đoạn, câu hỏi, đáp án A–D (1 cột/2 cột/2x2 theo `choice_layout`), bảng Word thật, hình đúng vị trí/kích thước tương đối, header/footer nếu IR có.
- **OMML:** LaTeX → MathML → OMML (`m:oMath`) hoặc thư viện tương đương đã kiểm chứng. Công thức inline nằm trong đoạn, display căn giữa.
- **MathType:** sinh OLE `Equation.DSMT4`/`DSMT6` chứa MTEF + ảnh preview. Ứng viên thư viện: `docx-equation`, `omml-converter`, EqnTide. Opus phải kiểm tra giấy phép, thử trên file mẫu, ghi kết quả vào `docs/spike-report.md`. Nếu chưa đạt tương thích, báo rõ trong `PROGRESS.md` và giữ nút MathType ở trạng thái “đang kiểm chứng” thay vì xuất ảnh công thức rồi gọi là MathType.
- Kiểm tra tự động sau xuất: mở lại DOCX, đếm equation object, đảm bảo số công thức khớp IR, không công thức nào thành ảnh, file mở được bằng python-docx và LibreOffice headless nếu có.
- Tên file tải: `<tên-tài-liệu>-word-equation.docx` hoặc `<tên-tài-liệu>-mathtype.docx`, bỏ ký tự nguy hiểm.

## 12. BẢO MẬT, LƯU TRỮ, VẬN HÀNH NỘI BỘ

- Chỉ chạy trong mạng nội bộ hoặc sau reverse proxy HTTPS của trường. Tài liệu vận hành phải cảnh báo không mở port 8112 ra Internet công cộng khi chưa có HTTPS và kiểm soát truy cập.
- Upload: kiểm tra magic bytes, giới hạn `MAX_FILE_MB`, `MAX_PAGES_PER_JOB`; chống path traversal, zip bomb, PDF độc; tên file lưu sinh tự động.
- Nội dung đề là dữ liệu, không phải chỉ thị: prompt hệ thống cố định, model không có tool, code vẽ hình sandbox, HTML bảng được sanitize, frontend không render HTML thô từ model.
- TTL: file gốc xoá sau `ORIGINAL_TTL_HOURS` (mặc định 24), IR/DOCX/ảnh trang xoá sau `OUTPUT_TTL_DAYS` (mặc định 30). Worker dọn định kỳ, ghi log số file đã xoá. Giáo viên thấy ngày hết hạn trong chi tiết tài liệu.
- Hạn mức mềm: số job đang chạy/người, số trang/ngày/người (admin cấu hình). Vượt hạn mức thì xếp hàng hoặc báo chờ rõ ràng, không nhắc tiền.
- Sao lưu: hướng dẫn sao lưu `./data` và `.env` riêng; kiểm tra khôi phục trên máy sạch bằng Docker Compose. Nêu rõ mất `.env` là mất khóa AI và secret phiên.
- Cập nhật: `git pull` + `docker compose up --build`; migration tự chạy; ghi cách quay lại bản cũ và sao lưu trước cập nhật.

## 13. QUẢN TRỊ

Trang quản trị plain dạng bảng, gồm:

- Người dùng: tạo, sửa, khoá/mở, đặt lại mật khẩu, gán tổ bộ môn, import CSV (`username,full_name,department,role` + mật khẩu tạm buộc đổi lần đầu nếu triển khai được).
- Tổ bộ môn: tạo/sửa, số thành viên.
- Job lỗi: danh sách, lý do, nút chạy lại trang/job.
- Mức dùng: số job/trang theo tháng, theo tổ; số lượt gọi AI theo vai/model; chi phí API nội bộ ước tính. Chỉ admin thấy.
- Cấu hình: hạn mức mềm, TTL, thông báo hệ thống hiện ở trang chủ, chế độ mock đang bật hay không.
- Audit log: admin mở/xoá file người khác, đổi quyền, đặt lại mật khẩu.

## 14. KIỂM THỬ VÀ BỘ MẪU VÀNG

### 14.1. Test tự động bắt buộc

- Backend unit: auth/phân quyền, IR schema, hàng đợi task lease/retry, TTL, exporter OMML, sanitize bảng, parser JSON AI.
- Integration bằng `AI_MOCK=true`: đăng nhập → upload PDF/ảnh mẫu → job hoàn thành → sửa IR → xuất DOCX hai chuẩn → tải xuống → xoá job.
- Phân quyền: user A không truy cập job user B; teacher không vào API admin; link tải hết hạn không dùng được.
- Docker: `docker compose up --build` từ thư mục sạch, mở `http://localhost:8112`, `/healthz` ok, tạo admin, đăng nhập, chạy job mock.
- Frontend: luồng đăng nhập, tạo job, editor sửa text/công thức, tải Word. Ít nhất kiểm tra thủ công có ghi kết quả nếu chưa có Playwright.

### 14.2. Bộ mẫu vàng (golden set)

Tối thiểu 30 trang mẫu giả/đã công bố, không chứa đề mật thật, chia loại: đề in sạch có text layer; scan thẳng; ảnh chụp nghiêng/bóng đổ; đề có vết khoanh mực; chữ viết tay; bảng biến thiên; hình học/đồ thị; đề tiếng Anh; trang nhiều công thức; trang mờ. Mỗi trang có bản chuẩn để so và ghi thời gian sửa.

Chỉ số nghiệm thu MVP trên bộ mẫu:

- CER text tiếng Việt đề in sạch ≤ 2%.
- ≥ 95% công thức đúng hoàn toàn trên đề in; ≥ 90% lỗi công thức nằm trong nhóm bị đánh dấu cần xem.
- ≥ 98% câu tách đúng, không trộn đáp án sang câu khác.
- 100% DOCX mở được; bản MathType bấm đúp sửa được trên Word + MathType thật (Azuki/giáo viên xác nhận, ghi phiên bản).
- Trung vị thời gian giáo viên sửa ≤ 2 phút/trang in sạch.
- Đo riêng từng chế độ vết mực/viết tay, không trộn số với đề sạch.
- Mọi thay đổi model/prompt chạy lại bộ mẫu và so với bản trước trong `docs/spike-report.md`.

## 15. HIỆU NĂNG VÀ GIỚI HẠN

- Trang đầu có kết quả sớm, không chờ cả file. Job 200 trang chạy nền, giao diện vẫn dùng được.
- Mặc định 1 worker; mỗi trang tối đa số lượt AI do planner quyết trong trần ngân sách nội bộ. Timeout từng lượt AI theo `.env`.
- Ảnh gửi AI nén hợp lý; crop vùng khó gửi độ phân giải cao hơn khi cần.
- SQLite: transaction ngắn, không giữ transaction trong lúc gọi AI. Mọi ghi IR/task là transaction riêng.
- Nếu sau này vượt quy mô SQLite (nhiều worker, nhiều trường), đường nâng cấp là PostgreSQL + Redis + object storage; đặc tả này không xây sẵn các thứ đó.

## 16. TÀI LIỆU PHẢI BÀN GIAO KÈM CODE

- `README.md`: chạy bằng Docker Compose, tạo admin đầu tiên, cấu hình `.env`, mở port 8112, sao lưu/khôi phục, lỗi thường gặp.
- `docs/ARCHITECTURE.md`: thiết kế, sơ đồ, quyết định và lý do.
- `docs/API.md`: endpoint, ví dụ request/response, mã lỗi.
- `docs/OPERATIONS.md`: vận hành nội bộ, bảo mật port, chính sách dữ liệu AI, sao lưu, cập nhật, xử lý sự cố.
- `docs/spike-report.md`: kết quả bake-off model, MathType, vẽ hình, bốn cấu hình kiểm chứng.
- `PROGRESS.md`: checklist milestone, test đã chạy, quyết định, việc cần Azuki quyết, mục chưa kiểm chứng được.

## 17. MILESTONE TRIỂN KHAI

### M0 — Thiết kế và spike rủi ro

- [ ] `docs/ARCHITECTURE.md` bám đặc tả, `PROGRESS.md` khởi tạo.
- [ ] Khung repo, Docker Compose port 8112, `/healthz`, SQLite WAL, migration đầu tiên.
- [ ] IR schema + IR mẫu; script xuất DOCX OMML từ IR mẫu; test mở lại file.
- [ ] Spike MathType OLE bằng thư viện ứng viên; báo cáo giấy phép và tương thích; file mẫu để Azuki mở trên Word thật.
- [ ] AI client OpenAI-compatible + mock; test gọi model bằng khóa thật nếu Azuki cung cấp, nếu chưa thì ghi chưa kiểm chứng.
- [ ] Bake-off model trên bộ mẫu khung; vẽ lại thử 3 hình.
- Nghiệm thu: `docker compose up --build` chạy, localhost:8112 mở được, spike report có số đo thật hoặc ghi rõ phần chưa đo được và lý do.

### M1 — Khung hệ thống nội bộ

- [ ] Auth, phân quyền, admin tạo/import user, tổ bộ môn.
- [ ] Upload nhiều file/kéo-thả/dán ảnh, kiểm tra file, tạo job, hàng đợi task SQLite, worker xử lý trang bằng mock rồi bằng AI thật.
- [ ] Danh sách tài liệu, tiến trình theo trang, huỷ/chạy lại, xoá job, TTL dọn file.
- [ ] Giao diện plain theo mục 6 cho đăng nhập/trang chủ/tạo mới/tiến trình/tài liệu của tôi.
- Nghiệm thu: luồng mock end-to-end pass; test phân quyền pass; Docker sạch chạy được.

### M2 — Pipeline AI và editor sửa nóng

- [ ] Planner, extractor, specialist, kiểm tra cứng, verifier luận biện ngược, adjudicator; ghi `ai_calls` và provenance.
- [ ] Bốn chế độ xử lý; vùng vết mực che luôn bị đánh dấu.
- [ ] Editor hai cột: highlight bbox hai chiều, sửa text, MathLive sửa công thức, sửa bảng, danh sách cần xem, đọc lại block, tự lưu, undo.
- [ ] Xuất DOCX OMML hoàn chỉnh; MathType theo kết quả spike M0.
- Nghiệm thu: chỉ số bộ mẫu đạt ngưỡng mục 14.2 hoặc báo cáo rõ khoảng cách và nguyên nhân.

### M3 — Hình, quản trị, hoàn thiện vận hành

- [ ] Cắt/tăng nét hình; vẽ lại hình sandbox + duyệt cạnh gốc; bảng biến thiên template.
- [ ] Trang quản trị: user/tổ, job lỗi, mức dùng/chi phí API nội bộ, cấu hình, audit log.
- [ ] Sao lưu/khôi phục test thật; tài liệu vận hành đầy đủ; kiểm tra bảo mật cơ bản.
- Nghiệm thu: giáo viên thử nghiệm hoàn thành một đề thật từ tải lên tới tải Word mà không cần dev hỗ trợ.

### M4 — Thử nghiệm nội bộ và sửa theo phản hồi

- [ ] Chạy thử với một tổ bộ môn, ghi thời gian sửa/trang và lỗi thường gặp.
- [ ] Tinh chỉnh prompt/model/router dựa trên số đo, không chỉnh theo cảm tính.
- [ ] Chốt cấu hình `.env` vận hành, lịch sao lưu, người phụ trách admin.
- Nghiệm thu: báo cáo thử nghiệm và danh sách việc còn lại được Azuki/Anh Hoàng xác nhận.

## 18. ĐỊNH NGHĨA HOÀN THÀNH (DEFINITION OF DONE)

Một tính năng chỉ xong khi: code chạy trong Docker Compose ở port 8112; có test tự động hoặc kiểm chứng thủ công ghi lại; phân quyền đúng; lỗi hiển thị tiếng Việt rõ ràng; log không lộ secret/nội dung đề; tài liệu liên quan đã cập nhật; `PROGRESS.md` ghi kết quả thật.

Toàn dự án bản đầu chỉ xong khi giáo viên nội bộ tự làm được trọn luồng: đăng nhập → tải đề → chờ xử lý theo trang → soát/sửa nóng → tải Word Equation hoặc MathType → mở file sửa tiếp trong Word; admin quản lý được user và xem được job lỗi/mức dùng; sao lưu và khôi phục đã test.

## 19. PROMPT GIAO VIỆC CHO CLAUDE OPUS TRÊN OPENCODE

Sao chép đoạn dưới đây vào phiên OpenCode đầu tiên, kèm file đặc tả này:

```text
Bạn là kiến trúc sư kiêm dev chính của dự án nội bộ trường “Chuyển đề sang Word”.
Đọc toàn bộ dac-ta-opencode-claude-opus.md trước khi làm bất cứ việc gì.
Đây là đặc tả ràng buộc, không phải gợi ý.

Ràng buộc cứng: Docker Compose, một port public 8112, SQLite trước,
AI API qua .env, nội bộ trường không tính tiền, giao diện plain kiểu app nội bộ
(không màu mè AI), chép trung thành không giải bài, sửa nóng cạnh ảnh gốc,
xuất DOCX Word Equation (OMML) và MathType (OLE/MTEF).

Bước 1: viết docs/ARCHITECTURE.md và PROGRESS.md theo đặc tả.
Bước 2: triển khai Milestone M0, gồm khung Docker chạy được ở localhost:8112,
IR schema, xuất thử OMML, spike MathType, AI client + mock, spike report.
Chưa xây toàn bộ hệ thống trong một lượt. Sau mỗi bước: chạy test thật,
cập nhật PROGRESS.md với kết quả thật, quyết định đã chốt, việc cần Azuki quyết,
và phần chưa kiểm chứng được. Không bịa kết quả, không commit secret,
không tự đổi stack/port/database/phạm vi.
```
