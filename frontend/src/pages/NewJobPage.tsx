import React, { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError, Job, User } from "../api/client";

interface Props {
  user: User;
  maxFileMb: number;
  maxPages: number;
  onCreated: (jobId: string) => void;
}

const MODES = [
  {
    value: "clean_exam",
    label: "Đề in/scan sạch",
    desc: "Chép toàn bộ nội dung in trên trang.",
  },
  {
    value: "restore_clean",
    label: "Đề có vết khoanh của học sinh",
    desc: "Bỏ vết khoanh/gạch mực, khôi phục nội dung đề sạch và đánh dấu chỗ bị che.",
  },
  {
    value: "handwriting",
    label: "Chữ viết tay",
    desc: "Chép chữ viết tay thành văn bản và công thức sửa được.",
  },
  {
    value: "auto",
    label: "Tự nhận diện",
    desc: "Hệ thống tự gợi ý chế độ phù hợp theo từng trang.",
  },
] as const;

export const NewJobPage: React.FC<Props> = ({ maxFileMb, maxPages, onCreated }) => {
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<string>("auto");
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setFiles((prev) => [...prev, ...arr]);
    if (!title && arr[0]?.name) {
      setTitle(arr[0].name.replace(/\.[^.]+$/, ""));
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pasted: File[] = [];
      for (const it of Array.from(items)) {
        if (it.kind === "file") {
          const f = it.getAsFile();
          if (f) pasted.push(f);
        }
      }
      if (pasted.length > 0) {
        addFiles(pasted);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [title]);

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (files.length === 0) {
      setError("Vui lòng chọn ít nhất một tệp PDF hoặc ảnh.");
      return;
    }
    const maxBytes = maxFileMb * 1024 * 1024;
    for (const f of files) {
      if (f.size > maxBytes) {
        setError(`Tệp "${f.name}" vượt quá giới hạn ${maxFileMb} MB.`);
        return;
      }
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      for (const f of files) fd.append("files", f);
      fd.append("mode", mode);
      fd.append("title", title.trim());
      fd.append("shared_with_department", "false");
      const res = await apiFetch<{ job: Job }>("/api/jobs", {
        method: "POST",
        body: fd,
      });
      onCreated(res.job.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể tải tệp lên.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container">
      <div className="card">
        <h1>Tạo tài liệu mới</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Hỗ trợ PDF, JPG, PNG, WebP. Tối đa {maxFileMb} MB mỗi tệp và {maxPages} trang mỗi tài liệu. Có thể dán ảnh trực tiếp bằng Ctrl+V.
        </p>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="job-title">Tên tài liệu</label>
            <input
              id="job-title"
              className="input"
              placeholder="Ví dụ: Đề kiểm tra giữa kỳ 1 - Toán 12"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label>Tệp đề thi</label>
            <div
              className={`dropzone ${dragOver ? "dragover" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <p style={{ margin: "0 0 8px 0" }}>
                Kéo-thả tệp PDF hoặc ảnh vào đây, hoặc dán ảnh bằng <strong>Ctrl+V</strong>
              </p>
              <button type="button" className="btn">
                Chọn file PDF hoặc ảnh
              </button>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".pdf,image/jpeg,image/png,image/webp"
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
          </div>

          {files.length > 0 && (
            <div className="form-group">
              <label>Danh sách tệp đã chọn ({files.length} tệp)</label>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Tên tệp</th>
                      <th>Dung lượng</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((f, idx) => (
                      <tr key={`${f.name}-${idx}`}>
                        <td>{f.name}</td>
                        <td>{(f.size / (1024 * 1024)).toFixed(2)} MB</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => removeFile(idx)}
                          >
                            Bỏ
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="form-group">
            <label>Chế độ xử lý</label>
            {MODES.map((m) => (
              <label
                key={m.value}
                className={`mode-option ${mode === m.value ? "selected" : ""}`}
              >
                <input
                  type="radio"
                  name="mode"
                  value={m.value}
                  checked={mode === m.value}
                  onChange={() => setMode(m.value)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <div style={{ fontWeight: 600 }}>{m.label}</div>
                  <div className="muted">{m.desc}</div>
                </div>
              </label>
            ))}
          </div>

          <div className="row" style={{ marginTop: 16 }}>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Đang tải đề lên..." : "Bắt đầu chuyển"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
