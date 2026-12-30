# Kiến trúc hệ thống "Chuyển đề sang Word"

Tài liệu này mô tả thiết kế triển khai bám theo đặc tả `dac-ta-opencode-claude-opus.md` (phiên bản 1.0, 28/12/2026). Mọi quyết định dưới đây tuân thủ ràng buộc cứng C1–C10 của đặc tả.

## 1. Mục tiêu và phạm vi

- Hệ thống nội bộ cho giáo viên trường: tải lên PDF/JPG/PNG đề thi (bản in, scan, ảnh chụp, có vết khoanh mực, chữ viết tay), hệ thống đọc từng trang bằng AI nhiều vai, giáo viên soát/sửa nóng cạnh ảnh gốc, xuất Word sửa được với công thức ở chuẩn Word Equation (OMML) hoặc MathType (OLE/MTEF).
- Ngoài phạm vi: thanh toán/credit/báo giá (C2), đăng ký công khai (C1), app mobile native, giải bài, trộn đề.

## 2. Ràng buộc cứng đã cố định

| Mã | Ràng buộc | Cách hiện thực trong bản này |
|---|---|---|
| C1 | Nội bộ trường | Chỉ admin tạo/import tài khoản; không có route đăng ký |
| C2 | Không tính tiền | Không có bảng, màn hình, thông báo nào nhắc tiền với giáo viên; chi phí ước tính chỉ ở API admin và trang quản trị |
| C3 | Docker Compose | `docker compose up --build` dựng cả `app` lẫn `worker` từ một Dockerfile multi-stage |
| C4 | Một port public | `8112:8112` cho API, frontend tĩnh và download cùng origin |
| C5 | SQLite trước | SQLite WAL qua SQLAlchemy 2.x + Alembic; mọi truy cập dữ liệu gói trong `app/repositories/` |
| C6 | AI qua `.env` | `app/config.py` đọc toàn bộ biến môi trường; mock xác định khi `AI_MOCK=true` |
| C7 | UI nội bộ plain | Bảng màu `#F7F8FA/#1F2937/#1D4ED8/#D1D5DB`, không gradient/glassmorphism/emoji |
| C8 | Chép trung thành | Prompt cấm giải bài; kiểm tra cứng chỉ cảnh báo; `needs_review` bắt buộc có lý do tiếng Việt |
| C9 | Hai chuẩn công thức | Cùng một IR xuất hai bản DOCX: `oMath` (OMML) và OLE `Equation.DSMT4` (MTEF); không có công thức dạng ảnh trong hai bản |
| C10 | Sửa nóng | Editor hai cột ảnh gốc ↔ IR, highlight bbox hai chiều, lưu IR version mới mỗi lần sửa |

## 3. Sơ đồ thành phần

```text
Trình duyệt giáo viên / quản trị
        │  http://<server>:8112  (cookie phiên HttpOnly, SameSite=Lax)
        ▼
┌───────────────────────────────────────────────────────────────┐
│ Container exam2word-app  (APP_ROLE=app)                        │
│  FastAPI                                                       │
│   ├─ /api/auth, /api/me, /api/jobs, /api/jobs/{id}/pages/…     │
│   ├─ /api/admin/*  (user, tổ, usage, settings, audit)          │
│   ├─ /api/downloads/{token}  (link tải có hạn, ký HMAC)        │
│   ├─ /healthz                                                  │
│   └─ phục vụ frontend tĩnh (React/Vite build) + SPA fallback   │
│  Alembic upgrade head khi khởi động (idempotent)               │
└───────────────┬───────────────────────────────────────────────┘
                │ đọc/ghi ngắn, transaction riêng
                ▼
┌───────────────────────────────────────────────────────────────┐
│ Volume /data                                                   │
│  app.db (SQLite WAL, foreign_keys=ON, busy_timeout=5000)       │
│  uploads/<job_id>/<file_id>.<ext>    file gốc                  │
│  pages/<job_id>/p<n>.png (+ p<n>_orig.png nếu đã nắn)          │
│  assets/<job_id>/…                   crop hình, hình vẽ lại    │
│  outputs/<job_id>/…                  DOCX đã xuất              │
└───────────────▲───────────────────────────────────────────────┘
                │ nhận task từ bảng tasks (lease 10 phút, tối đa 3 lần)
┌───────────────┴───────────────────────────────────────────────┐
│ Container exam2word-worker  (APP_ROLE=worker, cùng image)      │
│  vòng lặp: claim task → xử lý → ghi kết quả (idempotent)       │
│   ├─ render_pages : tách trang PDF/ảnh, tiền xử lý, tạo task   │
│   │                 process_page cho từng trang                │
│   ├─ process_page : planner → extractor → specialist →         │
│   │                 kiểm tra cứng → verifier → adjudicator     │
│   │                 → lưu IR version "verified"                │
│   └─ cleanup      : dọn file gốc hết TTL, output hết TTL       │
│  Gọi AI gateway (OpenAI-compatible) bằng httpx                 │
└───────────────┬───────────────────────────────────────────────┘
                │ HTTPS, Bearer AI_API_KEY (từ .env)
                ▼
        AI API gateway (OpenAI-compatible) — hoặc AI_MOCK=true
```

## 4. Luồng dữ liệu chính

1. **Đăng nhập**: `POST /api/auth/login` → Argon2id verify → tạo token ngẫu nhiên, DB lưu SHA-256 của token trong `sessions`, cookie `HttpOnly; SameSite=Lax; Path=/` (thêm `Secure` khi request là HTTPS hoặc có `X-Forwarded-Proto: https`).
2. **Tạo job**: `POST /api/jobs` (multipart) → kiểm tra magic bytes (PDF `%PDF`, JPEG `FF D8 FF`, PNG `89 50 4E 47`), dung lượng từng file ≤ `MAX_FILE_MB`, số trang PDF ≤ `MAX_PAGES_PER_JOB`, hạn mức mềm `MAX_ACTIVE_JOBS_PER_USER` → lưu file vào `uploads/<job_id>/<file_id>.<ext>` → tạo `jobs` (queued) + `job_files` + task `render_pages`.
3. **Worker render_pages**: PDF render 250 DPI bằng PyMuPDF; ảnh giữ nguyên sau khi áp EXIF orientation; tổng số trang mọi file > `MAX_PAGES_PER_JOB` → job failed với thông báo rõ. Mỗi trang: chuẩn hoá ảnh (xoay theo EXIF, khử nghiêng nhẹ bằng OpenCV nếu phát hiện; giữ bản gốc nếu can thiệp), ghi `pages/<job_id>/p<n>.png` (+`_orig`), upsert `pages`, tạo task `process_page`.
4. **Worker process_page** (chi tiết mục 6) → IR page → lưu `ir_versions` (source `verified`, version tăng dần, không ghi đè) → cập nhật `pages.status/review_count`, `jobs.done_pages/review_count/status`.
5. **Editor**: `GET /api/jobs/{id}/pages/{n}` trả IR mới nhất + URL ảnh có hạn (ký HMAC). Giáo viên sửa → `PUT …/ir` (chỉ owner) → tạo `ir_versions` version mới source `teacher`.
6. **Xuất DOCX**: `POST /api/jobs/{id}/export {"formula": "omml"|"mathtype"}` → dựng DOCX từ IR mới nhất của từng trang (thứ tự trang tăng dần) → kiểm tra sau xuất (mở lại bằng python-docx + đếm công thức khớp IR, không có ảnh công thức) → lưu `assets(kind=export)` → trả link tải có hạn ký HMAC.
7. **TTL**: task `cleanup` chạy định kỳ trong worker: xoá file gốc khi quá `original_expires_at` (`ORIGINAL_TTL_HOURS`), xoá ảnh trang/IR/asset/output khi quá `output_expires_at` (`OUTPUT_TTL_DAYS`), ghi log số file đã xoá.

## 5. Quyết định công nghệ và lý do

### 5.1. Backend, dữ liệu, hàng đợi

- **FastAPI + Pydantic v2 + SQLAlchemy 2.x + Alembic + Uvicorn** đúng stack bắt buộc. Cấu hình đọc từ biến môi trường bằng `pydantic.BaseModel` tự viết (`app/config.py`), không thêm `pydantic-settings` để giữ ít phụ thuộc.
- **Hàng đợi trong bảng `tasks`**: claim bằng `BEGIN IMMEDIATE` (transaction ngắn) → `SELECT … WHERE status='queued' OR (status='running' AND lease_until < now) ORDER BY priority DESC, created_at LIMIT 1` → cập nhật `status='running', lease_until=now+10 phút, worker_id, attempts=attempts+1`. Task quá lease được nhận lại; `attempts > 3` → `failed` kèm `last_error`. Handler idempotent: `render_pages` upsert theo `(job_id, page_index)`; `process_page` luôn tạo version IR mới thay vì sửa bản cũ; export tạo tên file theo timestamp + version để không đè bản cũ.
- **Một worker mặc định** (service `worker` trong compose). Cơ chế lease cho phép chạy nhiều worker nếu cần; SQLite bật WAL + `busy_timeout=5000`.
- **Repository layer**: mỗi aggregate một module trong `app/repositories/` nhận `Session` và chỉ dùng API SQLAlchemy trung lập (không câu SQL đặc thù SQLite ngoài `BEGIN IMMEDIATE` duy nhất ở `tasks.claim_next`). Khi chuyển PostgreSQL chỉ thay `db.py`, `claim_next` (`FOR UPDATE SKIP LOCKED`) và chuỗi kết nối.

### 5.2. Lưu trữ file

- DB chỉ lưu đường dẫn tương đối so với `DATA_DIR` (ví dụ `pages/<job_id>/p0.png`); không lưu blob.
- Tên file lưu sinh tự động từ UUID; tên gốc chỉ lưu metadata. Mọi thao tác đường dẫn đều đi qua `safe_join(root, rel)` chặn `..` và đường dẫn tuyệt đối.

### 5.3. Xuất DOCX — kết quả spike và lựa chọn

Spike chạy thật trên bộ 60 công thức THPT Việt Nam (chi tiết số đo trong `docs/spike-report.md`):

| Đường | Thư viện | Kết quả 60 công thức | Giấy phép | Ghi chú |
|---|---|---|---|---|
| OMML | `latex2mathml` 3.81.1 → `mathml2omml` 0.0.2 | 59/60 (1 lỗi do `\begin{aligned}` chứa `&` làm MathML sai) | MIT / **PyPI ghi "UNKNOWN"** | Bản 0.0.2 có 2 lỗi thiếu thẻ đóng `</m:groupChrPr>` (gặp ở `\vec`, `\overrightarrow`, `\underbrace`); vá bằng thay chuỗi cố định trong `services/export_docx.py` |
| OMML (loại) | `latex2mathml` → `docx_equation.mathml_to_omml` | 56/60 (RecursionError với mọi `\sqrt`) | MIT | Không dùng cho OMML |
| MathType | `docx-equation` 0.3.0 (`mathml_to_mtef` + OLE CFB `Equation Native`) | 60/60 | MIT | OLE chứa MTEF 5.0 header `DSMT4`, có ảnh preview PNG |

Quyết định:
- **OMML**: `latex2mathml.convert(latex)` → `mathml2omml.convert(mathml)` (vá lỗi đóng thẻ) → chèn `<m:oMath>` (inline) hoặc `<m:oMathPara><m:oMath>` (display) vào đoạn bằng python-docx/lxml. Nếu một công thức không chuyển được, vẫn ghi LaTeX gốc dạng text kèm cảnh báo trong kết quả xuất (không tạo ảnh công thức).
- **MathType**: dùng `docx-equation` để sinh OLE `Equation.DSMT4` + preview và nhúng bằng thẻ `<w:object>` thuần (chế độ `embed_mode="png-preview"` của thư viện, tức KHÔNG bọc trong `mc:AlternateContent` với namespace lạ `dxeq`). Lý do: `build_equation_docx` mặc định bọc `<mc:Choice Requires="dxeq">` – Word không hiểu namespace `dxeq` nên sẽ bỏ qua OLE và dùng bản fallback OMML; nhúng `<w:object>` trực tiếp giống file do MathType sinh là cách tương thích nhất. Ảnh preview PNG do Chromium headless (có trong image) chụp MathML; nếu không có Chromium thì dùng ảnh preview dự phòng của thư viện.
- **Kiểm chứng tương thích Word thật** (bấm đúp mở MathType) chưa làm được trong môi trường này — đã ghi vào `PROGRESS.md` mục "Chưa kiểm chứng được"; file mẫu đặt tại `docs/spike-samples/` để Azuki mở thử.

### 5.4. AI client và pipeline nhiều vai

- `app/ai/client.py`: `AIClient.complete_json(role, system, user, images, mock)` → `POST {AI_BASE_URL}/chat/completions` với `Authorization: Bearer`, ảnh `image_url` data URL JPEG (cạnh dài ≤ 2048px, crop khó dùng ảnh gốc lớn hơn), `response_format={"type":"json_object"}` (nếu gateway trả 4xx vì không hỗ trợ thì gửi lại không kèm `response_format` — không tính là retry lỗi cấu hình).
- Parser JSON chịu được rào ```json và văn bản bao quanh; JSON hỏng → 1 lượt gọi "sửa JSON" → vẫn hỏng → `AIResponseError` để task fail rõ ràng.
- Retry/backoff (httpx error, 429, 5xx) tối đa `AI_MAX_RETRIES`; 4xx khác không retry; hết retry thử `AI_MODEL_FALLBACK` một lần; mọi lượt ghi `ai_calls` (role, model, prompt_version, tokens, cost_vnd ước tính, latency_ms, status, error).
- Vai trò và prompt version (`app/ai/prompts.py`): planner `plan-v1`, extractor `extract-v1`, specialist `specialist-v1`, verifier `verify-v1`, adjudicator `adjudicate-v1`, figure `figure-spec-v1`, reread dùng specialist `reread-v1`.
- **Trần ngân sách trang** `AI_PAGE_BUDGET_VND`: sau planner ước lượng, pipeline cộng dồn chi phí ước tính từng lượt; khi vượt trần sẽ bỏ lượt specialist/verifier đắt, đánh dấu `needs_review` các block liên quan và ghi `audit_logs` (`budget_exceeded`) để admin thấy. Giáo viên không thấy số tiền.
- **AI_MOCK=true**: mọi vai trả dữ liệu xác định theo `sha256(model + nội dung prompt + hash ảnh)`; planner gợi ý vùng theo hash, extractor trả IR mẫu có câu hỏi/công thức/bảng/hình tùy hash, verifier không nêu nghi vấn, adjudicator chọn A. Nhờ vậy test luồng chạy ổn định không tốn API.

### 5.5. Render IR cho verifier và preview công thức

- Chọn **HTML + KaTeX chụp bằng Chromium headless (Playwright)** khi Chromium có trong image; nếu không có thì fallback **Pillow** (vẽ khung block + text, công thức thành chuỗi LaTeX dễ đọc). Cờ `RENDER_BACKEND=auto|browser|pillow` (mặc định `auto`).
- Lý do: KaTeX + trình duyệt cho ảnh render trung thực để verifier so với ảnh gốc; cùng Chromium đó render preview PNG cho MathType. Đánh đổi: image nặng hơn (~350–450 MB) và một Chromium instance chỉ bật khi cần rồi đóng để tiết kiệm RAM. File KaTeX (`katex.min.css`, `katex.min.js`, fonts) lấy từ `node_modules` của frontend lúc build và copy vào image.

### 5.6. Vẽ lại hình

- Mặc định: crop ảnh gốc quanh bbox hình, khử nền xám, tăng nét (Pillow/OpenCV) → `assets(kind=figure_crop)`.
- "Vẽ lại": AI phân tích crop → spec JSON hạn chế (loại `geometry_graph`, `function_graph`, `generic_diagram`; điểm, đoạn, đường tròn, nhãn, trục, đa giác) → Python dựng script matplotlib **từ template của hệ thống** (không chạy code do model sinh) → chạy trong subprocess sandbox: thư mục tạm riêng, timeout 10 giây, `sitecustomize` chặn `socket` (không mạng), chỉ nhận đường dẫn spec và ghi ảnh PNG → `assets(kind=figure_redraw, approved=false)`. Giáo viên duyệt qua `figure-decision`; chỉ hình `approved=true` được đưa vào DOCX.
- Không dùng model sinh ảnh diffusion (C8 + §10.6).

### 5.7. Frontend

- React 18 + TypeScript + Vite; `react-router-dom` cho 6 màn hình; `katex` để render công thức, `mathlive` (`<math-field>`) trong hộp sửa công thức. Không dùng thư viện UI ngoài; CSS thuần trong `src/styles/app.css`.
- State đơn giản bằng hooks; polling `GET /api/jobs/{id}` mỗi 2 giây khi job chưa kết thúc, dừng khi rời trang.
- Editor lưu IR bằng `PUT` sau 1,2 giây kể từ thay đổi cuối (autosave) + nút "Lưu thay đổi"; undo trong phiên bằng stack snapshot (tối đa 30 bước). Không render HTML thô từ model: bảng được dựng lại bằng DOM API từ các thẻ cho phép.

### 5.8. Bảo mật

- Mật khẩu: Argon2id (`argon2-cffi`), tham số mặc định của thư viện.
- Cookie phiên: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` khi HTTPS; DB chỉ lưu SHA-256 của token; đăng xuất xoá bản ghi.
- Kiểm tra `Origin` với các method không an toàn (nếu header có mặt và khác host → 403) bổ sung cho SameSite.
- Phân quyền ở dependency FastAPI cho từng route; kiểm tra sở hữu ở service; admin xem job người khác → `audit_logs` (`admin_view_job`), xoá → `admin_delete_job`, đổi quyền/đặt lại mật khẩu → audit.
- Upload: magic bytes, kích thước, số trang; PDF xử lý bằng PyMuPDF (không giải nén zip thủ công); mọi đường dẫn qua `safe_join`.
- Link tải và URL ảnh có hạn: token HMAC-SHA256 (`base64url(payload).base64url(sig)`), payload gồm loại, id, `exp`; hết hạn → 403 thông báo tiếng Việt.
- Log stdout có thời gian, mức, `job_id`/`task_id`; không log token, mật khẩu, API key hay nội dung đề.

## 6. Pipeline trang (process_page)

```text
ảnh trang đã chuẩn hoá (pages/<job>/p<n>.png)
  │
  ├─ planner (ảnh trang thu nhỏ ≤2048px) ──► PagePlan {page_type, mode_suggestion, regions[], estimated_calls}
  │     mode = job.mode; nếu "auto" → mode = plan.mode_suggestion (ghi vào IR.mode)
  │
  ├─ extractor (ảnh trang + gợi ý text layer nếu có) ──► blocks[]
  │
  ├─ specialist (crop từng region needs_specialist, ảnh gốc độ phân giải cao) ──► blocks[] độc lập
  │     → đối chiếu theo vùng: khác nội dung ⇒ "tranh chấp"
  │
  ├─ kiểm tra cứng (checks.py): LaTeX parse được; số câu liên tục (chỉ cảnh báo);
  │     đáp án A–D; bảng đủ ô; chồng lấn bất thường; vùng mực lớn có block phụ trách;
  │     ký tự điều khiển lạ (schema đã chặn) → issues[] + needs_review
  │
  ├─ verifier: ảnh gốc (thu nhỏ) + ảnh render IR → issues[] có bbox → gắn needs_review
  │     (nếu vượt ngân sách: bỏ lượt này, đánh dấu mọi block confidence<0.8 needs_review)
  │
  ├─ adjudicator: từng vùng tranh chấp (crop + bản A + bản B) → "A"|"B"|"needs_review"
  │     needs_review ⇒ "Hai lần đọc khác nhau"
  │
  └─ chuẩn hoá cuối: id b1..bn theo thứ tự đọc, làm tròn confidence, mọi needs_review có
     review_reason tiếng Việt, provenance {engine, prompt_version, task_id}
     → ir_versions(source="verified", version=n+1)
```

- `restore_clean`: planner đánh dấu region `ink` (lưu vào `pages.regions_json`, editor vẽ overlay vùng ink để giáo viên thấy vùng đã can thiệp so với ảnh gốc); block giao với region ink → `needs_review=true`, lý do "Bị vết mực che".
- `handwriting`: giữ nguyên lỗi viết nếu đọc rõ (prompt cấm sửa).

## 7. Cơ sở dữ liệu

Bảng và cột đúng mục 7 đặc tả (UUID text, `created_at`/`updated_at` UTC; `ai_calls`, `audit_logs` chỉ có `created_at`). Chỉ mục: `jobs(owner_id, created_at)`, `pages(job_id, page_index)` + unique, `tasks(status, priority, created_at)`, `ai_calls(created_at, model)`, `audit_logs(created_at)`.

Bổ sung nhỏ so với bảng đặc tả (đều phục vụ yêu cầu trong đặc tả, sẽ ghi vào PROGRESS):
- `users.must_change_password` (bool, mặc định false) — cho mật khẩu tạm khi import CSV (§13).
- `pages.regions_json` (text, nullable) — lưu bản đồ vùng của planner (vùng ink để editor hiển thị can thiệp ở chế độ `restore_clean`).
- `ir_versions` unique `(page_id, version)`.
- `settings.key` unique.

## 8. API (tóm tắt; chi tiết ở `docs/API.md`)

Đúng bảng mục 9 đặc tả, bổ sung: `GET /api/meta` (tên hệ thống, cờ mock, thông báo, cảnh báo cấu hình cho admin), `PATCH /api/jobs/{id}/share`, `GET/POST/PATCH /api/admin/departments`, `PATCH /api/admin/users/{id}`, `POST /api/admin/users/{id}/reset-password`, `GET /api/admin/audit-logs`, `GET /api/admin/jobs-failed`. Lỗi luôn có dạng `{"error": {"code": "...", "message": "tiếng Việt"}}`.

## 9. Điểm chưa rõ và phương án mặc định

| # | Điểm chưa rõ | Phương án mặc định đã chọn |
|---|---|---|
| 1 | Giá token để ước tính `cost_vnd` không có trong đặc tả | Hai biến tuỳ chọn `AI_PRICE_INPUT_VND_PER_MTOK`, `AI_PRICE_OUTPUT_VND_PER_MTOK` (mặc định 50.000 / 200.000 VND/1M token, ước tính thận trọng); admin thấy nhãn "ước tính" |
| 2 | `AI_BASE_URL` đã có `/v1` hay chưa | Ghép `{AI_BASE_URL}/chat/completions` đúng đặc tả; `.env.example` ghi `…/v1` |
| 3 | Thời hạn link tải và URL ảnh | Link tải DOCX 60 phút; URL ảnh trang 2 giờ; tuỳ chọn `DOWNLOAD_LINK_MINUTES` |
| 4 | Vùng ink của planner hiển thị ở editor | Lưu `pages.regions_json`; editor vẽ overlay vùng ink khi chế độ `restore_clean` |
| 5 | Hạn mức trang/ngày/người | Setting `daily_page_limit` (0 = không giới hạn), kiểm tra ở task `render_pages` sau khi biết số trang; vượt → job failed thông báo rõ |
| 6 | LibreOffice headless để kiểm tra DOCX | Không có trong server host; không cài vào image (nặng, RAM hạn chế). Kiểm tra sau xuất bằng python-docx + đọc XML; LibreOffice là tuỳ chọn (`soffice` nếu có trong PATH) |
| 7 | Công thức trong ô bảng khi sửa trên editor | Editor sửa ô bảng dạng text thuần (giữ nguyên markup bảng); công thức trong ô bảng không hỗ trợ sửa LaTeX trong bản này |
| 8 | Xác thực gateway khi không có `response_format` | Thử kèm `response_format`; nếu gateway trả 4xx, gửi lại một lần không kèm trường này và ghi chú vào `ai_calls` |
