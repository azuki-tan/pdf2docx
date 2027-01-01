import React, { useCallback, useEffect, useMemo, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  ApiError,
  apiFetch,
  AssetInfo,
  IRBlock,
  IRRun,
  JobItem,
  JobPageItem,
  PageIR,
  ReviewReport,
  statusLabel,
} from '../api';

interface JobDetailPayload {
  job: JobItem;
  review_report?: ReviewReport | null;
  pages: JobPageItem[];
}

interface PageDetailPayload {
  page: JobPageItem & { image_url?: string | null; orig_image_url?: string | null };
  image_url?: string | null;
  orig_image_url?: string | null;
  ir?: PageIR | null;
  assets?: Record<string, AssetInfo> | AssetInfo[];
}

function renderKatexHtml(latex: string, displayMode = false): string {
  try {
    return katex.renderToString(latex || '', {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return `<code>${(latex || '').replace(/</g, '&lt;')}</code>`;
  }
}

function renderTableHtmlWithKatex(rawHtml: string): string {
  if (!rawHtml) return '';
  // Render inline $...$ and \(...\) inside table cells with KaTeX
  let out = rawHtml.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => renderKatexHtml(expr.trim(), true));
  out = out.replace(/\\\(([\s\S]+?)\\\)/g, (_m, expr) => renderKatexHtml(expr.trim(), false));
  out = out.replace(/\$([^$\n]+?)\$/g, (_m, expr) => renderKatexHtml(expr.trim(), false));
  return out;
}

const RunsView: React.FC<{ runs: IRRun[] }> = ({ runs }) => (
  <>
    {(runs || []).map((run, idx) => {
      if (run.t === 'math') {
        const html = renderKatexHtml(run.latex, Boolean(run.display));
        return run.display ? (
          <div
            key={idx}
            style={{ margin: '6px 0', textAlign: 'center', overflowX: 'auto' }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <span
            key={idx}
            style={{ display: 'inline-block', verticalAlign: 'middle', margin: '0 1px' }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      const style: React.CSSProperties = {
        fontWeight: run.bold ? 700 : undefined,
        fontStyle: run.italic ? 'italic' : undefined,
        textDecoration: run.underline ? 'underline' : undefined,
        whiteSpace: 'pre-wrap',
      };
      return (
        <span key={idx} style={style}>
          {run.s}
        </span>
      );
    })}
  </>
);

export const DocumentReviewWorkspace: React.FC<{
  jobId: string;
  formulaStandard: 'omml' | 'mathtype';
  onFormulaStandardChange: (next: 'omml' | 'mathtype') => void;
  onBackToFiles: () => void;
  onToast: (msg: string) => void;
  onBalanceRefresh: () => void;
}> = ({
  jobId,
  formulaStandard,
  onFormulaStandardChange,
  onBackToFiles,
  onToast,
  onBalanceRefresh,
}) => {
  const [jobDetail, setJobDetail] = useState<JobDetailPayload | null>(null);
  const [activePageIndex, setActivePageIndex] = useState<number>(0); // 0-based!
  const [pageDetail, setPageDetail] = useState<PageDetailPayload | null>(null);
  const [irDraft, setIrDraft] = useState<PageIR | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [error, setError] = useState('');

  const [zoom, setZoom] = useState<number>(100);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [editRuns, setEditRuns] = useState<IRRun[]>([]);
  const [editTableHtml, setEditTableHtml] = useState<string>('');

  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const loadJob = useCallback(async () => {
    try {
      const detail = await apiFetch<JobDetailPayload>(`/api/jobs/${jobId}`);
      setJobDetail(detail);
      setError('');
      return detail;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được thông tin tài liệu.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  const loadPage = useCallback(
    async (pageIdx: number) => {
      setPageLoading(true);
      try {
        const res = await apiFetch<PageDetailPayload>(`/api/jobs/${jobId}/pages/${pageIdx}`);
        setPageDetail(res);
        setIrDraft(res.ir || null);
        setDirty(false);
        setEditingBlockId(null);
        if (res.ir?.blocks?.length) {
          setSelectedBlockId((prev) =>
            prev && res.ir!.blocks.some((b) => b.id === prev) ? prev : res.ir!.blocks[0].id
          );
        } else {
          setSelectedBlockId(null);
        }
      } catch (err) {
        setPageDetail(null);
        setIrDraft(null);
        if (err instanceof ApiError && err.status !== 404) {
          onToast(err.message);
        }
      } finally {
        setPageLoading(false);
      }
    },
    [jobId, onToast]
  );

  // Initial load
  useEffect(() => {
    setLoading(true);
    setActivePageIndex(0);
    setPageDetail(null);
    setIrDraft(null);
    loadJob().then((detail) => {
      if (detail && detail.pages.length > 0) {
        const firstIdx = detail.pages[0].page_index ?? 0;
        setActivePageIndex(firstIdx);
        loadPage(firstIdx);
      }
    });
  }, [jobId, loadJob, loadPage]);

  // Poll while job is queued/processing or while active page has no IR yet
  const isJobRunning = Boolean(
    jobDetail?.job &&
      (jobDetail.job.status === 'queued' ||
        jobDetail.job.status === 'processing' ||
        jobDetail.pages.some((p) => p.status === 'pending' || p.status === 'processing'))
  );

  useEffect(() => {
    if (!isJobRunning) return;
    const timer = window.setInterval(async () => {
      const updated = await loadJob();
      if (!updated || updated.pages.length === 0) return;
      const curPage = updated.pages.find((p) => p.page_index === activePageIndex) || updated.pages[0];
      if (curPage) {
        if (!pageDetail || (!irDraft && (curPage.status === 'completed' || curPage.status === 'needs_review'))) {
          setActivePageIndex(curPage.page_index);
          loadPage(curPage.page_index);
        }
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isJobRunning, activePageIndex, pageDetail, irDraft, loadJob, loadPage]);

  const handleSelectPage = (pageIdx: number) => {
    if (dirty && !window.confirm('Bạn có thay đổi chưa lưu trên trang này. Chuyển trang mà không lưu?')) {
      return;
    }
    setActivePageIndex(pageIdx);
    loadPage(pageIdx);
  };

  const assetsById = useMemo(() => {
    const raw = pageDetail?.assets;
    if (!raw) return {} as Record<string, AssetInfo>;
    if (Array.isArray(raw)) {
      const map: Record<string, AssetInfo> = {};
      for (const a of raw) {
        if (a && a.id) map[a.id] = a;
      }
      return map;
    }
    return raw as Record<string, AssetInfo>;
  }, [pageDetail]);

  const selectedBlock = useMemo(
    () => irDraft?.blocks.find((b) => b.id === selectedBlockId) || null,
    [irDraft, selectedBlockId]
  );

  const mutateBlock = (blockId: string, updater: (b: IRBlock) => IRBlock) => {
    setIrDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        blocks: prev.blocks.map((b) => (b.id === blockId ? updater(b) : b)),
      };
    });
    setDirty(true);
  };

  const toggleFormat = (prop: 'bold' | 'italic' | 'underline') => {
    if (!selectedBlockId || !irDraft) return;
    const blk = irDraft.blocks.find((b) => b.id === selectedBlockId);
    if (!blk) return;
    const textRuns = (blk.runs || []).filter((r) => r.t === 'text');
    const allEnabled = textRuns.length > 0 && textRuns.every((r) => r.t === 'text' && Boolean(r[prop]));
    mutateBlock(selectedBlockId, (b) => ({
      ...b,
      runs: (b.runs || []).map((r) => (r.t === 'text' ? { ...r, [prop]: !allEnabled } : r)),
    }));
  };

  const setAlignment = (align: 'left' | 'center' | 'right' | 'justify') => {
    if (!selectedBlockId) return;
    mutateBlock(selectedBlockId, (b) => ({ ...b, align }));
  };

  const startEditingBlock = (b: IRBlock) => {
    setSelectedBlockId(b.id);
    setEditingBlockId(b.id);
    setEditRuns(JSON.parse(JSON.stringify(b.runs || [])));
    setEditTableHtml(b.table_html || '');
  };

  const applyBlockEdit = () => {
    if (!editingBlockId) return;
    mutateBlock(editingBlockId, (b) => ({
      ...b,
      runs: editRuns,
      table_html: b.type === 'table' ? editTableHtml : b.table_html,
      needs_review: false,
      review_reason: null,
    }));
    setEditingBlockId(null);
  };

  const handleSaveIR = async () => {
    if (!irDraft) return;
    setSaving(true);
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${activePageIndex}/ir`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(irDraft),
      });
      setDirty(false);
      onToast(`Đã lưu thay đổi Trang ${activePageIndex + 1}.`);
      loadJob();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không lưu được nội dung trang.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportDocx = async (standard: 'omml' | 'mathtype') => {
    if (dirty) {
      await handleSaveIR();
    }
    setExporting(true);
    try {
      const res = await apiFetch<{ download_url: string; filename?: string }>(
        `/api/jobs/${jobId}/export`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ formula: standard }),
        }
      );
      if (res.download_url) {
        const a = document.createElement('a');
        a.href = res.download_url;
        a.download = res.filename || `${jobDetail?.job.title || 'tai-lieu'}.docx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        onToast(`Đang tải file Word (${standard === 'omml' ? 'OMML' : 'MathType'}).`);
      }
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Chưa thể xuất file Word lúc này.');
    } finally {
      setExporting(false);
    }
  };

  const handleVerifyJob = async () => {
    setVerifying(true);
    try {
      await apiFetch(`/api/jobs/${jobId}/verify`, { method: 'POST' });
      onToast('Đã gửi yêu cầu AI đối chiếu lại toàn bộ bản Word.');
      loadJob();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không chạy được kiểm tra AI.');
    } finally {
      setVerifying(false);
    }
  };

  const handleRetryPage = async () => {
    setActionBusy('retry');
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${activePageIndex}/retry`, { method: 'POST' });
      onToast(`Đã xếp hàng đọc lại Trang ${activePageIndex + 1}.`);
      setIrDraft(null);
      loadJob();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không đọc lại được trang.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRedrawFigure = async (blockId: string) => {
    setActionBusy(`redraw:${blockId}`);
    try {
      const res = await apiFetch<{ ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${activePageIndex}/blocks/${blockId}/redraw`,
        { method: 'POST' }
      );
      setIrDraft(res.ir);
      onToast('AI đã vẽ lại hình học SVG sắc nét.');
      loadPage(activePageIndex);
      onBalanceRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không vẽ lại được hình.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRereadBlock = async (blockId: string) => {
    setActionBusy(`reread:${blockId}`);
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${activePageIndex}/blocks/${blockId}/reread`, {
        method: 'POST',
      });
      onToast('AI đã đọc lại đoạn nội dung.');
      loadPage(activePageIndex);
      onBalanceRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không đọc lại được đoạn.');
    } finally {
      setActionBusy(null);
    }
  };

  if (loading && !jobDetail) {
    return (
      <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
        Đang tải không gian chuyển đổi tài liệu...
      </div>
    );
  }

  if (error && !jobDetail) {
    return (
      <div className="ui-moi-card ui-moi-panel">
        <div style={{ color: '#b91c1c', marginBottom: 12 }}>{error}</div>
        <button type="button" className="ui-moi-btn ui-moi-btn-outline" onClick={onBackToFiles}>
          ← Quay lại danh sách tài liệu
        </button>
      </div>
    );
  }

  if (!jobDetail || !jobDetail.job) {
    return (
      <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
        Đang tải thông tin tài liệu...
      </div>
    );
  }

  const job = jobDetail.job;
  const pages = jobDetail!.pages || [];
  const totalPages = pages.length || job.total_pages || 0;
  const currentPageObj = pages.find((p) => p.page_index === activePageIndex);
  const imgUrl =
    pageDetail?.page?.image_url ||
    pageDetail?.page?.orig_image_url ||
    pageDetail?.image_url ||
    pageDetail?.orig_image_url ||
    currentPageObj?.image_url ||
    '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Thanh điều khiển trên cùng: Tiến trình + Chọn trang + Tải Word */}
      <div
        className="ui-moi-card"
        style={{
          padding: '12px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="ui-moi-btn ui-moi-btn-outline"
            style={{ height: 32 }}
            onClick={onBackToFiles}
          >
            ← Tài liệu của tôi
          </button>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>{job.title}</div>
            <div style={{ fontSize: 12, color: '#647471', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>Trạng thái: <strong>{statusLabel(job.status)}</strong></span>
              <span>•</span>
              <span>Tiến trình: <strong>{job.done_pages}/{totalPages} trang ({job.progress_pct}%)</strong></span>
              {jobDetail?.review_report?.summary_vi && (
                <>
                  <span>•</span>
                  <span style={{ color: '#0f766e' }}>{jobDetail.review_report.summary_vi}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', background: '#f1f5f9', borderRadius: 8, padding: 2 }}>
            <button
              type="button"
              onClick={() => onFormulaStandardChange('omml')}
              style={{
                padding: '5px 10px',
                border: 'none',
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                background: formulaStandard === 'omml' ? '#fff' : 'transparent',
                color: formulaStandard === 'omml' ? '#0f172a' : '#64748b',
              }}
            >
              OMML
            </button>
            <button
              type="button"
              onClick={() => onFormulaStandardChange('mathtype')}
              style={{
                padding: '5px 10px',
                border: 'none',
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                background: formulaStandard === 'mathtype' ? '#fff' : 'transparent',
                color: formulaStandard === 'mathtype' ? '#0f172a' : '#64748b',
              }}
            >
              MathType
            </button>
          </div>

          <button
            type="button"
            className="ui-moi-btn ui-moi-btn-outline"
            style={{ height: 34 }}
            disabled={verifying || isJobRunning}
            onClick={handleVerifyJob}
          >
            {verifying ? 'Đang đối chiếu...' : 'AI kiểm tra lại'}
          </button>

          <button
            type="button"
            className="ui-moi-btn ui-moi-btn-primary"
            style={{ height: 34 }}
            disabled={exporting || job.done_pages === 0}
            onClick={() => handleExportDocx(formulaStandard)}
          >
            {exporting ? 'Đang xuất...' : `Tải Word (${formulaStandard === 'omml' ? 'OMML' : 'MathType'})`}
          </button>
        </div>
      </div>

      {/* Thanh tiến trình trực tiếp khi đang xử lý */}
      {isJobRunning && (
        <div
          className="ui-moi-card"
          style={{ padding: '10px 16px', background: '#f0fdfa', border: '1px solid #99f6e4' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600, color: '#0f766e', marginBottom: 6 }}>
            <span>Đang chuyển đổi đề thi sang Word... Hệ thống sẽ tự động hiển thị ngay khi từng trang hoàn tất.</span>
            <span>{job.progress_pct}%</span>
          </div>
          <div style={{ height: 7, borderRadius: 999, background: '#ccfbf1', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${Math.max(6, job.progress_pct)}%`, background: '#0f766e', transition: 'width 0.3s ease' }} />
          </div>
        </div>
      )}

      {/* Thanh chọn trang (1-based) */}
      {pages.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {pages.map((p) => {
            const isActive = p.page_index === activePageIndex;
            const icon =
              p.status === 'completed'
                ? '✓'
                : p.status === 'needs_review'
                ? '!'
                : p.status === 'failed'
                ? '✕'
                : '⋯';
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPage(p.page_index)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: isActive ? '2px solid #0f766e' : '1px solid #cbd5e1',
                  background: isActive ? '#0f766e' : '#ffffff',
                  color: isActive ? '#ffffff' : '#0f172a',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Trang {p.page_index + 1} <span style={{ opacity: 0.85, marginLeft: 4 }}>{icon}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Không gian 2 cột: TRÁI = Ảnh đề gốc | PHẢI = Trang Word liên tục + Công cụ chỉnh sửa nhanh */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(340px, 1fr) minmax(420px, 1.15fr)',
          gap: 16,
          alignItems: 'start',
        }}
      >
        {/* CỘT TRÁI: ẢNH ĐỀ GỐC */}
        <div className="ui-moi-card" style={{ overflow: 'hidden', position: 'sticky', top: 12 }}>
          <div
            style={{
              padding: '10px 14px',
              borderBottom: '1px solid #e2eae7',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: '#f8fbfa',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
              FILE GỐC — TRANG {activePageIndex + 1} / {Math.max(1, totalPages)}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 26, fontSize: 12, padding: '0 8px' }} onClick={() => setZoom((z) => Math.max(60, z - 15))}>−</button>
              <span style={{ fontSize: 12, fontWeight: 600, minWidth: 38, textAlign: 'center' }}>{zoom}%</span>
              <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 26, fontSize: 12, padding: '0 8px' }} onClick={() => setZoom((z) => Math.min(200, z + 15))}>+</button>
              <button
                type="button"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 26, fontSize: 12, padding: '0 8px' }}
                disabled={actionBusy === 'retry'}
                onClick={handleRetryPage}
              >
                {actionBusy === 'retry' ? 'Đang gửi...' : 'Đọc lại trang'}
              </button>
            </div>
          </div>

          <div
            style={{
              maxHeight: '78vh',
              overflow: 'auto',
              background: '#eef2f6',
              padding: 12,
              textAlign: 'center',
            }}
          >
            {imgUrl ? (
              <img
                src={imgUrl}
                alt={`Trang gốc ${activePageIndex + 1}`}
                style={{
                  width: `${zoom}%`,
                  maxWidth: 'none',
                  borderRadius: 6,
                  boxShadow: '0 2px 10px rgba(15,23,42,0.12)',
                  background: '#fff',
                }}
              />
            ) : (
              <div style={{ padding: '48px 16px', color: '#647471', fontSize: 13.5 }}>
                {isJobRunning
                  ? 'Đang tách ảnh trang từ tệp gốc...'
                  : 'Trang này chưa có ảnh xem trước.'}
              </div>
            )}
          </div>
        </div>

        {/* CỘT PHẢI: TRANG WORD LIÊN TỤC + CÔNG CỤ CHỈNH SỬA NHANH */}
        <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
          {/* Thanh công cụ chỉnh sửa nhanh DOCX */}
          <div
            style={{
              padding: '8px 12px',
              borderBottom: '1px solid #e2eae7',
              background: '#f8fbfa',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              <button
                type="button"
                title="In đậm đoạn đang chọn"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 28, minWidth: 30, padding: '0 8px', fontWeight: 800 }}
                disabled={!selectedBlock}
                onClick={() => toggleFormat('bold')}
              >
                B
              </button>
              <button
                type="button"
                title="In nghiêng đoạn đang chọn"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 28, minWidth: 30, padding: '0 8px', fontStyle: 'italic', fontFamily: 'serif' }}
                disabled={!selectedBlock}
                onClick={() => toggleFormat('italic')}
              >
                I
              </button>
              <button
                type="button"
                title="Gạch chân đoạn đang chọn"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 28, minWidth: 30, padding: '0 8px', textDecoration: 'underline' }}
                disabled={!selectedBlock}
                onClick={() => toggleFormat('underline')}
              >
                U
              </button>

              <span style={{ width: 1, height: 18, background: '#cbd5e1', margin: '0 4px' }} />

              {(
                [
                  { id: 'left', label: 'Trái' },
                  { id: 'center', label: 'Giữa' },
                  { id: 'right', label: 'Phải' },
                  { id: 'justify', label: 'Đều' },
                ] as const
              ).map((al) => (
                <button
                  key={al.id}
                  type="button"
                  className={`ui-moi-btn ${selectedBlock?.align === al.id ? 'ui-moi-btn-primary' : 'ui-moi-btn-outline'}`}
                  style={{ height: 28, fontSize: 12, padding: '0 8px' }}
                  disabled={!selectedBlock}
                  onClick={() => setAlignment(al.id)}
                >
                  {al.label}
                </button>
              ))}

              {selectedBlock && (
                <>
                  <span style={{ width: 1, height: 18, background: '#cbd5e1', margin: '0 4px' }} />
                  <button
                    type="button"
                    className="ui-moi-btn ui-moi-btn-outline"
                    style={{ height: 28, fontSize: 12, padding: '0 9px' }}
                    onClick={() => startEditingBlock(selectedBlock)}
                  >
                    ✎ Sửa đoạn
                  </button>
                  {selectedBlock.type === 'figure' ? (
                    <button
                      type="button"
                      className="ui-moi-btn ui-moi-btn-outline"
                      style={{ height: 28, fontSize: 12, padding: '0 9px' }}
                      disabled={actionBusy === `redraw:${selectedBlock.id}`}
                      onClick={() => handleRedrawFigure(selectedBlock.id)}
                    >
                      {actionBusy === `redraw:${selectedBlock.id}` ? 'Đang vẽ...' : 'AI vẽ lại hình'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ui-moi-btn ui-moi-btn-outline"
                      style={{ height: 28, fontSize: 12, padding: '0 9px' }}
                      disabled={actionBusy === `reread:${selectedBlock.id}`}
                      onClick={() => handleRereadBlock(selectedBlock.id)}
                    >
                      {actionBusy === `reread:${selectedBlock.id}` ? 'Đang đọc...' : 'AI đọc lại đoạn'}
                    </button>
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              className="ui-moi-btn ui-moi-btn-primary"
              style={{ height: 30, fontSize: 12.5 }}
              disabled={!dirty || saving}
              onClick={handleSaveIR}
            >
              {saving ? 'Đang lưu...' : dirty ? 'Lưu thay đổi ●' : 'Đã lưu ✓'}
            </button>
          </div>

          {/* Tờ giấy Word A4 liên tục */}
          <div style={{ maxHeight: '78vh', overflowY: 'auto', background: '#e5e7eb', padding: 18 }}>
            {pageLoading ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#475569' }}>
                Đang tải nội dung trang Word...
              </div>
            ) : !irDraft || irDraft.blocks.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#475569', background: '#fff', borderRadius: 6 }}>
                {currentPageObj?.status === 'failed'
                  ? `Trang ${activePageIndex + 1} gặp lỗi: ${currentPageObj.error_message || 'Vui lòng bấm Đọc lại trang.'}`
                  : 'Trang này đang được AI xử lý sang Word...'}
              </div>
            ) : (
              <div
                style={{
                  background: '#ffffff',
                  color: '#111827',
                  fontFamily: '"Times New Roman", Georgia, Cambria, serif',
                  fontSize: 15.5,
                  lineHeight: 1.62,
                  padding: '32px 38px',
                  borderRadius: 4,
                  boxShadow: '0 2px 12px rgba(15,23,42,0.12)',
                  minHeight: 720,
                }}
              >
                {irDraft.blocks.map((block) => {
                  const isSelected = block.id === selectedBlockId;
                  const isEditing = block.id === editingBlockId;
                  const figAssetId =
                    block.figure?.redraw_status === 'approved' && block.figure?.redraw_asset_id
                      ? block.figure.redraw_asset_id
                      : block.figure?.asset_id;
                  const figUrl = figAssetId ? assetsById[figAssetId]?.url : '';

                  return (
                    <div
                      key={block.id}
                      onClick={() => setSelectedBlockId(block.id)}
                      onDoubleClick={() => startEditingBlock(block)}
                      style={{
                        textAlign: (block.align as any) || (block.type === 'header' ? 'center' : 'left'),
                        padding: '3px 6px',
                        margin: '2px -6px',
                        borderRadius: 4,
                        cursor: 'pointer',
                        outline: isSelected ? '1.5px solid #0f766e' : '1.5px solid transparent',
                        background: isSelected
                          ? 'rgba(15, 118, 110, 0.04)'
                          : block.needs_review
                          ? 'rgba(245, 158, 11, 0.08)'
                          : 'transparent',
                      }}
                      title="Bấm chọn để định dạng, nhấp đúp để sửa nhanh nội dung / công thức"
                    >
                      {isEditing ? (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            fontFamily: 'Inter, sans-serif',
                            fontSize: 13,
                            background: '#f8fafc',
                            border: '1px solid #0f766e',
                            borderRadius: 8,
                            padding: 12,
                            textAlign: 'left',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          <div style={{ fontWeight: 700, color: '#0f766e' }}>
                            Chỉnh sửa nhanh đoạn ({block.type})
                          </div>

                          {block.type === 'table' ? (
                            <textarea
                              className="ui-moi-textarea"
                              style={{ minHeight: 110, fontFamily: 'monospace', fontSize: 12 }}
                              value={editTableHtml}
                              onChange={(e) => setEditTableHtml(e.target.value)}
                            />
                          ) : (
                            editRuns.map((r, rIdx) => (
                              <div key={rIdx} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                {r.t === 'math' ? (
                                  <div style={{ padding: 8, borderRadius: 6, background: '#eef2ff', border: '1px solid #c7d2fe' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                      <span style={{ fontSize: 11.5, fontWeight: 700, color: '#4338ca' }}>Công thức LaTeX</span>
                                      <button
                                        type="button"
                                        style={{ border: 'none', background: 'none', color: '#dc2626', fontSize: 11.5, cursor: 'pointer' }}
                                        onClick={() => setEditRuns(editRuns.filter((_, i) => i !== rIdx))}
                                      >
                                        Xoá
                                      </button>
                                    </div>
                                    <input
                                      className="ui-moi-input"
                                      style={{ fontFamily: 'monospace', fontSize: 12.5 }}
                                      value={r.latex}
                                      onChange={(e) =>
                                        setEditRuns(
                                          editRuns.map((item, i) =>
                                            i === rIdx && item.t === 'math' ? { ...item, latex: e.target.value } : item
                                          )
                                        )
                                      }
                                    />
                                    <div
                                      style={{ marginTop: 6, padding: 6, background: '#fff', borderRadius: 4, textAlign: 'center' }}
                                      dangerouslySetInnerHTML={{ __html: renderKatexHtml(r.latex, Boolean(r.display)) }}
                                    />
                                  </div>
                                ) : (
                                  <div style={{ display: 'flex', gap: 6, alignItems: 'start' }}>
                                    <textarea
                                      className="ui-moi-textarea"
                                      style={{ minHeight: 46, flex: 1 }}
                                      value={r.s}
                                      onChange={(e) =>
                                        setEditRuns(
                                          editRuns.map((item, i) =>
                                            i === rIdx && item.t === 'text' ? { ...item, s: e.target.value } : item
                                          )
                                        )
                                      }
                                    />
                                  </div>
                                )}
                              </div>
                            ))
                          )}

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                            {block.type !== 'table' ? (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="ui-moi-btn ui-moi-btn-outline"
                                  style={{ height: 28, fontSize: 12 }}
                                  onClick={() => setEditRuns([...editRuns, { t: 'text', s: '' }])}
                                >
                                  + Thêm chữ
                                </button>
                                <button
                                  type="button"
                                  className="ui-moi-btn ui-moi-btn-outline"
                                  style={{ height: 28, fontSize: 12 }}
                                  onClick={() => setEditRuns([...editRuns, { t: 'math', latex: 'x^2', display: false }])}
                                >
                                  + Thêm công thức
                                </button>
                              </div>
                            ) : (
                              <span />
                            )}
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 30 }} onClick={() => setEditingBlockId(null)}>
                                Huỷ
                              </button>
                              <button type="button" className="ui-moi-btn ui-moi-btn-primary" style={{ height: 30 }} onClick={applyBlockEdit}>
                                Áp dụng
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          {block.runs && block.runs.length > 0 && (
                            <div style={{ fontWeight: block.type === 'header' ? 700 : undefined }}>
                              <RunsView runs={block.runs} />
                            </div>
                          )}

                          {block.choices && block.choices.length > 0 && (
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                                gap: '4px 16px',
                                marginTop: 4,
                              }}
                            >
                              {block.choices.map((ch, cIdx) => (
                                <div key={cIdx}>
                                  <strong>{ch.label}</strong> <RunsView runs={ch.runs} />
                                </div>
                              ))}
                            </div>
                          )}

                          {block.table_html && (
                            <div
                              className="docx-table-preview"
                              style={{ margin: '8px 0', overflowX: 'auto' }}
                              dangerouslySetInnerHTML={{
                                __html: renderTableHtmlWithKatex(block.table_html),
                              }}
                            />
                          )}

                          {block.type === 'figure' && (
                            <div style={{ margin: '8px 0', textAlign: 'center' }}>
                              {figUrl ? (
                                <img
                                  src={figUrl}
                                  alt="Hình minh hoạ"
                                  style={{ maxWidth: '85%', maxHeight: 280, borderRadius: 4 }}
                                />
                              ) : (
                                <div style={{ fontSize: 12.5, color: '#647471', fontStyle: 'italic' }}>
                                  [Hình vẽ minh hoạ]
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
