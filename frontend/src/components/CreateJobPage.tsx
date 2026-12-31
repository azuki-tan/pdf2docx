import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  FileText,
  Image as ImageIcon,
  Lightbulb,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, apiFetch, modeLabel, PROCESSING_MODES } from '../api';

interface SelectedFileMeta {
  file: File;
  previewUrl: string;
  isPdf: boolean;
  pageCount: number;
}

async function detectPdfPageCount(file: File): Promise<number> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    return 1;
  }
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    // Decode latin1 slice to count /Type /Page occurrences
    let text = '';
    const chunkSize = 32768;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunkSize)));
    }
    const matches = text.match(/\/Type\s*\/Page\b/g);
    if (matches && matches.length > 0) {
      return matches.length;
    }
  } catch {
    // fallback
  }
  return 1;
}

export const CreateJobPage: React.FC<{
  maxFileMb: number;
  maxPages: number;
  onCreated: (jobId: string) => void;
}> = ({ maxFileMb, maxPages, onCreated }) => {
  const [filesMeta, setFilesMeta] = useState<SelectedFileMeta[]>([]);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<string>('auto');
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewItem, setPreviewItem] = useState<SelectedFileMeta | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const addFiles = async (incoming: FileList | File[]) => {
    const list = Array.from(incoming);
    if (list.length === 0) return;

    if (!title && list[0]?.name) {
      setTitle(list[0].name.replace(/\.[^.]+$/, ''));
    }

    const metas: SelectedFileMeta[] = await Promise.all(
      list.map(async (f) => {
        const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
        const pageCount = await detectPdfPageCount(f);
        const previewUrl = URL.createObjectURL(f);
        return {
          file: f,
          previewUrl,
          isPdf,
          pageCount,
        };
      })
    );

    setFilesMeta((prev) => [...prev, ...metas]);
  };

  // Keep Ctrl+V clipboard paste feature 100% intact
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pasted: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) pasted.push(f);
        }
      }
      if (pasted.length > 0) {
        addFiles(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [title]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      filesMeta.forEach((m) => URL.revokeObjectURL(m.previewUrl));
    };
  }, []);

  const removeFileAt = (idx: number) => {
    setFilesMeta((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  };

  const totalDetectedPages = useMemo(
    () => filesMeta.reduce((acc, item) => acc + item.pageCount, 0),
    [filesMeta]
  );

  const estimatedSeconds = useMemo(() => {
    if (filesMeta.length === 0) return 20;
    return Math.max(8, totalDetectedPages * 4);
  }, [filesMeta.length, totalDetectedPages]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');
    if (filesMeta.length === 0) {
      setError('Vui lòng chọn ít nhất một tệp PDF hoặc ảnh (hoặc dán ảnh bằng Ctrl+V).');
      return;
    }
    const maxBytes = maxFileMb * 1024 * 1024;
    for (const item of filesMeta) {
      if (item.file.size > maxBytes) {
        setError(`Tệp "${item.file.name}" vượt quá giới hạn ${maxFileMb} MB.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      for (const item of filesMeta) {
        formData.append('files', item.file);
      }
      formData.append('mode', mode);
      formData.append('title', title.trim());
      formData.append('shared_with_department', 'false');

      const res = await apiFetch<{ job: { id: string } }>('/api/jobs', {
        method: 'POST',
        body: formData,
      });
      onCreated(res.job.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể tải tệp lên.');
    } finally {
      setSubmitting(false);
    }
  };

  const summaryDocName =
    title.trim() || (filesMeta[0]?.file.name ? filesMeta[0].file.name : 'Chưa đặt tên');

  return (
    <form onSubmit={handleSubmit}>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Tạo tài liệu mới</h1>
          <p className="page-subtitle">
            Tải lên tài liệu PDF hoặc ảnh đề thi, chuyển đổi thành tệp Word sửa được (hỗ trợ dán ảnh Ctrl+V, tối đa {maxFileMb} MB/tệp, {maxPages} trang)
          </p>
        </div>

        {/* Prominent top-right CTA button per Image 2 */}
        <button
          type="submit"
          className="btn btn-primary btn-lg"
          disabled={submitting}
        >
          <span>{submitting ? 'Đang tải đề lên...' : 'Bắt đầu chuyển'}</span>
          <ArrowRight size={17} />
        </button>
      </div>

      {error && <div className="alert-banner alert-error">{error}</div>}

      <div className="create-grid">
        {/* Left Column */}
        <div>
          <div className="field-group">
            <label className="field-label" htmlFor="job-title">
              Tên tài liệu
            </label>
            <input
              id="job-title"
              className="ui-input"
              placeholder="Ví dụ: Đề kiểm tra giữa kỳ 1 - Toán 12"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="field-group">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <label className="field-label" style={{ marginBottom: 0 }}>
                Tệp đề thi
              </label>
              {filesMeta.length > 0 && (
                <button
                  type="button"
                  className="text-action-btn"
                  style={{ color: 'var(--forest)', fontWeight: 600 }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  + Thêm tệp khác / Dán Ctrl+V
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,image/jpeg,image/png,image/webp"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {filesMeta.length === 0 ? (
              <div
                className={`upload-dropzone ${dragOver ? 'dragover' : ''}`}
                onClick={() => fileInputRef.current?.click()}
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
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 10,
                    background: 'var(--forest-tint)',
                    color: 'var(--forest)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 10,
                  }}
                >
                  <Upload size={20} />
                </div>
                <div style={{ fontWeight: 600, color: 'var(--text-strong)', marginBottom: 4 }}>
                  Kéo-thả tệp PDF hoặc ảnh đề thi vào đây
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                  Hỗ trợ PDF, JPG, PNG, WebP · Hoặc nhấn <strong>Ctrl+V</strong> để dán ảnh chụp màn hình
                </div>
                <button type="button" className="btn">
                  Chọn tệp từ máy tính
                </button>
              </div>
            ) : (
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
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
                {filesMeta.map((item, idx) => {
                  const mb = (item.file.size / (1024 * 1024)).toFixed(
                    item.file.size >= 1024 * 1024 ? 1 : 2
                  );
                  return (
                    <div key={`${item.file.name}-${idx}`} className="uploaded-file-card">
                      <div className="uploaded-file-info">
                        <div className="file-type-badge">
                          {item.isPdf ? (
                            <FileText size={19} strokeWidth={1.8} />
                          ) : (
                            <ImageIcon size={19} strokeWidth={1.8} />
                          )}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="uploaded-file-name" title={item.file.name}>
                            {item.file.name} ({item.pageCount} trang)
                          </div>
                          <div className="uploaded-file-size">{mb} MB</div>
                          <div className="uploaded-ready-pill">
                            <Check size={12} strokeWidth={2.5} />
                            <span>Đã tải lên 100%</span>
                          </div>
                          <div className="uploaded-actions-row">
                            <button
                              type="button"
                              className="text-action-btn"
                              onClick={() => setPreviewItem(item)}
                            >
                              Xem trước
                            </button>
                            <button
                              type="button"
                              className="text-action-btn danger"
                              onClick={() => removeFileAt(idx)}
                            >
                              Xóa
                            </button>
                          </div>
                        </div>
                      </div>

                      <div
                        className="file-thumb-box"
                        title="Bấm để xem trước tệp"
                        onClick={() => setPreviewItem(item)}
                      >
                        {item.isPdf ? (
                          <object
                            data={`${item.previewUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                            type="application/pdf"
                            style={{
                              width: '200%',
                              height: '200%',
                              transform: 'scale(0.5)',
                              transformOrigin: 'top left',
                              pointerEvents: 'none',
                            }}
                          >
                            <FileText size={26} color="#6B7280" />
                          </object>
                        ) : (
                          <img src={item.previewUrl} alt={item.file.name} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Chế độ xử lý</label>
            <div className="modes-grid-2x2">
              {PROCESSING_MODES.map((m) => {
                const selected = mode === m.value;
                return (
                  <div
                    key={m.value}
                    role="radio"
                    aria-checked={selected}
                    tabIndex={0}
                    className={`mode-card ${selected ? 'selected' : ''}`}
                    onClick={() => setMode(m.value)}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        setMode(m.value);
                      }
                    }}
                  >
                    <span className="mode-radio">
                      {selected && <span className="mode-radio-dot" />}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="mode-card-header">
                        <span className="mode-card-title">{m.label}</span>
                        {m.recommended && (
                          <span className="mode-recommend-tag">Khuyên dùng</span>
                        )}
                      </div>
                      <div className="mode-card-desc">{m.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Summary Card per Image 2 */}
        <aside className="ui-card summary-card">
          <h2 className="summary-title">Tóm tắt</h2>

          <div className="summary-row">
            <span className="summary-key">Tài liệu</span>
            <span className="summary-val" title={summaryDocName}>
              {summaryDocName}
            </span>
          </div>

          <div className="summary-row">
            <span className="summary-key">Số trang</span>
            <span className="summary-val">
              {filesMeta.length > 0 ? `${totalDetectedPages} trang` : 'Chưa chọn tệp'}
            </span>
          </div>

          <div className="summary-row">
            <span className="summary-key">Chế độ</span>
            <span className="summary-val">{modeLabel(mode)}</span>
          </div>

          <div className="summary-row">
            <span className="summary-key">Ước tính</span>
            <span className="summary-val">
              {filesMeta.length > 0 ? `~${estimatedSeconds} giây` : '—'}
            </span>
          </div>

          <div className="summary-estimate-box">
            <Clock size={17} style={{ color: 'var(--text-secondary)', marginTop: 2, flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-strong)' }}>
                Thời gian xử lý: ~{estimatedSeconds} giây
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                Hiển thị đếm ngược thời gian còn lại trong khi chờ
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="summary-cta-btn"
            disabled={submitting}
          >
            <div>
              <span className="summary-cta-main">
                {submitting ? 'Đang tải đề lên...' : 'Bắt đầu chuyển'}
              </span>
              <span className="summary-cta-sub">
                {filesMeta.length > 0
                  ? `Ước tính ~${estimatedSeconds} giây`
                  : 'Chọn tệp PDF hoặc ảnh để bắt đầu'}
              </span>
            </div>
            <ArrowRight size={18} />
          </button>

          <div className="summary-hint">
            <Lightbulb size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Có chế độ đếm ngược thời gian thực và mẹo hay trong khi chờ xử lý</span>
          </div>
        </aside>
      </div>

      {/* File Preview Modal */}
      {previewItem && (
        <div className="modal-overlay" onClick={() => setPreviewItem(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 840 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong style={{ fontSize: 15 }}>{previewItem.file.name}</strong>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPreviewItem(null)}
              >
                <X size={15} />
                <span>Đóng</span>
              </button>
            </div>
            {previewItem.isPdf ? (
              <iframe
                src={previewItem.previewUrl}
                title={previewItem.file.name}
                style={{ width: '100%', height: '72vh', border: '1px solid var(--border)', borderRadius: 8 }}
              />
            ) : (
              <div style={{ textAlign: 'center', maxHeight: '74vh', overflow: 'auto' }}>
                <img
                  src={previewItem.previewUrl}
                  alt={previewItem.file.name}
                  style={{ maxWidth: '100%', height: 'auto', borderRadius: 6 }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </form>
  );
};
