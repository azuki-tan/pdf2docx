# Báo cáo Spike M0 — Công thức (OMML / MathType), Vẽ hình Sandbox & AI Bake-off

**Ngày cập nhật:** 28/12/2026  
**Phạm vi:** Milestone M0 theo mục 11, 14, 16, 17, 20 của đặc tả.

---

## 1. Spike xuất DOCX: Word Equation (OMML) và MathType (OLE / MTEF)

### 1.1. Môi trường thử nghiệm
- Python 3.13 (Windows host venv) và Docker image Python 3.12 (Linux server `10.0.3.10`).
- Bộ thử nghiệm: **60 công thức toán THPT Việt Nam** (phân số, căn bậc hai/n, tích phân, giới hạn, hệ phương trình, vectơ, tổng, logarit, ma trận, tổ hợp...). File dữ liệu thô: `docs/spike-samples/spike_results.json`.

### 1.2. Kết quả đo thật

| Thành phần | Thư viện & phiên bản | Giấy phép | Kết quả | Thời gian | Ghi chú |
|---|---|---|---|---|---|
| LaTeX → MathML | `latex2mathml` 3.81.1 | MIT | **60/60** | — | Ổn định, hỗ trợ đầy đủ ký hiệu THPT |
| MathML → OMML | `mathml2omml` 0.0.2 (vá trong bộ nhớ) | **UNKNOWN** trên PyPI | **59/60** | 0,028 s | 1 lỗi còn lại: `\left\{ \begin{aligned} x+y&=2 \\ x-y&=0 \end{aligned} \right.` sinh `&` thô chưa escape trong MathML. Đã vá 2 lỗi thẻ đóng `</m:groupChrPr>` trong `export_docx.py` không sửa `site-packages`. |
| MathML → OMML (loại) | `docx-equation` 0.3.0 (`mathml_to_omml`) | MIT | 56/60 | 0,083 s | **Loại:** gây `RecursionError` với mọi `\sqrt{...}`. |
| MathML → MTEF + OLE | `docx-equation` 0.3.0 (`mathml_to_mtef`, `build_mathtype_ole_object`) | MIT | **60/60** | 0,027 s | Sinh OLE CFB hợp lệ có stream `Equation Native`, MTEF 5.0, ProgID `Equation.DSMT4`. |

### 1.3. Kiểm chứng cấu trúc DOCX đầu ra
Hai file mẫu sinh từ cùng một IR (`docs/spike-samples/sample-ir.json`, gồm 5 công thức và 1 hình):
- `docs/spike-samples/sample-omml.docx` (39.232 byte): `5` thẻ `<m:oMath>`, `0` OLE embedding, `1` hình; `verify_docx()` đạt 100%, mở lại bằng `python-docx` không lỗi.
- `docs/spike-samples/sample-mathtype.docx` (57.079 byte): `5` OLE `Equation.DSMT4` hợp lệ CFB (có stream `Equation Native`), `0` thẻ `<m:oMath>`, `0` `mc:AlternateContent` (nhúng `<w:object>` thuần để tránh namespace lạ `dxeq`), `5` ảnh preview PNG (tạo bằng matplotlib mathtext 300 DPI / fallback placeholder, không bao giờ thay thế OLE), `1` hình; `verify_docx()` đạt 100%.

### 1.4. Rủi ro và điểm chưa kiểm chứng được
1. **Giấy phép `mathml2omml` 0.0.2:** PyPI ghi `UNKNOWN`. Dùng tạm cho nội bộ trường kèm bản vá trong `export_docx.py`. Nếu Azuki yêu cầu giấy phép MIT/BSD rõ ràng 100%, sẽ thay bằng bộ chuyển MathML → OMML tự viết (~600 dòng) mà không đổi kiến trúc hay schema.
2. **Mở trên Microsoft Word + MathType thật (CHƯA KIỂM CHỨNG ĐƯỢC):** Môi trường dev/server không cài Microsoft Word + MathType. Đã xuất sẵn file mẫu tại `docs/spike-samples/sample-omml.docx` và `docs/spike-samples/sample-mathtype.docx` để Azuki/giáo viên mở thử, kiểm tra hiển thị và bấm đúp sửa công thức. Trạng thái nút xuất MathType trên UI vẫn hiển thị rõ nhãn *(đang chờ xác nhận trên Word + MathType thật)* cho tới khi Azuki xác nhận.

---

## 2. Spike vẽ lại hình trong Subprocess Sandbox

### 2.1. Thiết kế an toàn (mục 10.6)
- AI **không sinh code Python tùy ý**; AI chỉ trả về JSON đặc tả hình học bị giới hạn (`FIGURE_SPEC_SYSTEM`: hệ trục, điểm, đoạn thẳng, đường tròn, đa giác, đồ thị hàm số 1 biến `x`).
- Bộ vẽ (`backend/app/ai/figure.py`) chạy trong **subprocess cách ly**: thư mục tạm riêng, biến môi trường tối giản (loại bỏ toàn bộ API key/proxy), giới hạn thời gian **10 giây**, và kiểm tra biểu thức hàm số bằng **AST whitelist** (chỉ cho phép `+ - * / ^`, `abs, sqrt, sin, cos, tan, exp, ln, log`, `pi, e`).
- **Cấm hoàn toàn** model diffusion sinh ảnh cho hình đề thi.

### 2.2. Kết quả thử nghiệm 3 hình mẫu
Chạy kiểm thử tự động `backend/tests/test_figure.py`:
1. **Đồ thị parabol `y = x^2 - 2x`** có trục toạ độ, lưới và điểm đỉnh `I(1;-1)`: xuất PNG hợp lệ (> 200x200 px, rõ nét).
2. **Hình học phẳng tam giác ABC, đường cao AH nét đứt, đường tròn ngoại tiếp**: xuất PNG hợp lệ, không trục toạ độ, nhãn đúng vị trí.
3. **Đồ thị lượng giác `y = sin(x)`**: xuất PNG hợp lệ.
4. **Kiểm tra an toàn sandbox:** biểu thức độc hại `__import__('os').system(...)` bị AST whitelist chặn ngay lập tức và ném `RuntimeError`.
5. **Kiểm tra sạch biên crop (mục 20.5):** ảnh có nét mực dính sát viền 3px (> 12%) tự động gắn cờ cảnh báo để giáo viên kiểm tra hoặc chọn "Vẽ lại".

---

## 3. AI Client & Bake-off Model trên Bộ mẫu vàng

### 3.1. AI Client OpenAI-compatible + Mock
- `backend/app/ai/client.py` vượt qua 8/8 unit test (`backend/tests/test_ai_client.py`):
  - Chế độ `AI_MOCK=true` xác định theo SHA-256 của ảnh, sinh IR hợp lệ vượt qua validator `PageIR`.
  - Bóc rào ` ```json `, sửa JSON lỗi 1 lần, retry với backoff cho 429/5xx/mạng, không retry 401/403, fallback 1 lần sang `AI_MODEL_FALLBACK`.
  - Thiếu `AI_API_KEY` khi `AI_MOCK=false` trả lỗi cấu hình tiếng Việt rõ ràng thay vì treo.

### 3.2. Bộ mẫu vàng khung (Golden Set Scaffold)
- `tests/golden/generate_golden.py` sinh 10 trang mẫu giả lập không chứa đề mật thật, phủ đủ 10 nhóm mục 14.2 và yêu cầu mục 20.1 (đề in sạch, scan thẳng, ảnh nghiêng có bóng, **ảnh độ phân giải thấp 72 DPI mờ có watermark**, vết khoanh mực học sinh, chữ viết tay, bảng biến thiên, hình học/đồ thị, đề tiếng Anh, trang nhiều công thức).

### 3.3. Bake-off Model thật — CHƯA KIỂM CHỨNG ĐƯỢC
- **Lý do:** Chưa được cung cấp `AI_BASE_URL`, `AI_API_KEY` và danh sách model thật từng vai (Planner / Extractor / Specialist / Verifier / Adjudicator / Figure).
- **Kế hoạch khi có khóa thật:** chạy script đánh giá trên bộ mẫu vàng (mở rộng ≥ 30 trang từ các đề công khai/giả lập), đo CER tiếng Việt, tỷ lệ công thức đúng, tỷ lệ phát hiện lỗi qua `needs_review`, chi phí VND/trang và độ trễ; so sánh 4 cấu hình kiểm chứng và cập nhật bảng số đo thật vào báo cáo này.
