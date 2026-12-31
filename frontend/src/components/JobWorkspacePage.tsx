import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileDown,
  Italic,
  Lightbulb,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Table as TableIcon,
  Underline,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import {
  ApiError,
  apiFetch,
  AssetInfo,
  formatDateVi,
  IRBlock,
  IRRun,
  JobItem,
  JobPageItem,
  PageIR,
  ReviewReport,
  statusLabel,
} from '../api';
import { StatusBadge } from './HomeAndDocuments';

/* ============ KATEX CHIP & MATHLIVE MODAL ============ */
export const MathChip: React.FC<{
  latex: string;
  display?: boolean;
  onClick?: () => void;
  title?: string;
}> = ({ latex, display = false, onClick, title }) => {
  const rendered = useMemo(() => {
    try {
      return {
        ok: true,
        html: katex.renderToString(latex || '', {
          displayMode: Boolean(display),
          throwOnError: false,
          strict: false,
        }),
      };
    } catch {
      return { ok: false, html: '' };
    }
  }, [latex, display]);

  if (rendered.ok) {
    return (
      <span
        className="math-chip"
        onClick={(e) => {
          if (onClick) {
            e.stopPropagation();
            onClick();
          }
        }}
        title={title || 'Bấm để sửa công thức'}
        style={display ? { display: 'block', textAlign: 'center', margin: '8px 0' } : undefined}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    );
  }

  return (
    <span
      className="math-chip"
      onClick={(e) => {
        if (onClick) {
          e.stopPropagation();
          onClick();
        }
      }}
      title={title || 'Bấm để sửa công thức'}
    >
      <code>{latex}</code>
    </span>
  );
};

const MathEditModal: React.FC<{
  initialLatex: string;
  initialDisplay?: boolean;
  onSave: (latex: string, display: boolean) => void;
  onClose: () => void;
}> = ({ initialLatex, initialDisplay = false, onSave, onClose }) => {
  const [latex, setLatex] = useState(initialLatex);
  const [display, setDisplay] = useState(Boolean(initialDisplay));
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fieldRef = useRef<any>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.innerHTML = '';
    const mf: any = document.createElement('math-field');
    mf.value = initialLatex;
    mf.style.width = '100%';
    mf.style.padding = '10px 12px';
    mf.style.border = '1px solid #D1D5DB';
    mf.style.borderRadius = '8px';
    mf.style.fontSize = '18px';
    mf.style.background = '#FFFFFF';
    const onInput = () => {
      setLatex(mf.value || '');
    };
    mf.addEventListener('input', onInput);
    el.appendChild(mf);
    fieldRef.current = mf;
    return () => {
      mf.removeEventListener('input', onInput);
    };
  }, [initialLatex]);

  const handleRawChange = (val: string) => {
    setLatex(val);
    if (fieldRef.current && fieldRef.current.value !== val) {
      fieldRef.current.value = val;
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Sửa công thức toán">
      <div className="modal-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Sửa công thức toán</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={15} />
            <span>Đóng</span>
          </button>
        </div>

        <div className="field-group">
          <label className="field-label">Trình soạn công thức trực quan (MathLive)</label>
          <div ref={containerRef} />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="raw-latex-input">
            Mã LaTeX (có thể sửa trực tiếp)
          </label>
          <input
            id="raw-latex-input"
            className="ui-input"
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace' }}
            value={latex}
            onChange={(e) => handleRawChange(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}>
            <input
              type="checkbox"
              checked={display}
              onChange={(e) => setDisplay(e.target.checked)}
            />
            <span>Công thức đứng riêng một dòng (căn giữa trong Word)</span>
          </label>
        </div>

        <div className="field-group">
          <label className="field-label">Xem trước</label>
          <div
            style={{
              padding: '12px 14px',
              border: '1px solid var(--border)',
              borderRadius: 8,
              background: '#FAFBF9',
              minHeight: 48,
            }}
          >
            <MathChip latex={latex} display={display} />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onSave(latex.trim(), display)}
          >
            Lưu công thức
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============ SEAMLESS INLINE WORD TEXT RUN ============ */
const EditableTextRun: React.FC<{
  value: string;
  canEdit: boolean;
  onChange: (next: string) => void;
}> = ({ value, canEdit, onChange }) => {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    if (document.activeElement !== el && el.textContent !== value) {
      el.textContent = value;
    }
  }, [value]);

  if (!canEdit) {
    return <span>{value}</span>;
  }

  return (
    <span
      ref={spanRef}
      className="word-inline-text"
      contentEditable
      suppressContentEditableWarning
      onInput={(e) => {
        onChange(e.currentTarget.textContent || '');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLElement).blur();
        }
      }}
    />
  );
};

/* ============ HTML TABLE HELPERS (EXACT ORIGINAL ROUNDTRIP) ============ */
function parseTableHtml(html?: string | null): string[][] {
  try {
    const doc = new DOMParser().parseFromString(html || '<table></table>', 'text/html');
    const rows = Array.from(doc.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th,td')).map((cell) => cell.textContent || '')
    );
    return rows.length > 0 ? rows : [['']];
  } catch {
    return [['']];
  }
}

function serializeTableHtml(rows: string[][]): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (rows.length === 0) return '<table></table>';
  const [head, ...body] = rows;
  const thead = `<thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>`;
  const tbody =
    body.length > 0
      ? `<tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`
      : '';
  return `<table>${thead}${tbody}</table>`;
}

/* ============ TIPS DURING PROCESSING ============ */
const PROCESSING_TIPS = [
  {
    title: 'Xem trước các trang đã hoàn thành',
    body: 'Bạn có thể bấm "Xem trang" ở những trang đã xử lý xong để kiểm tra nội dung trước mà không cần chờ toàn bộ tài liệu.',
  },
  {
    title: 'Chỉnh sửa trực tiếp công thức Toán',
    body: 'Ở màn hình So sánh & Chỉnh sửa, bấm vào bất kỳ công thức nào để mở hộp sửa trực quan MathLive hoặc mã LaTeX.',
  },
  {
    title: 'Hỗ trợ cả Word Equation và MathType',
    body: 'Khi tải file Word (.docx), hệ thống tạo công thức chuẩn chỉnh sửa được ngay trong Microsoft Word hoặc MathType.',
  },
];

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/* ============ MAIN JOB WORKSPACE (SCREEN 3 & SCREEN 4) ============ */
export const JobWorkspacePage: React.FC<{
  jobId: string;
  initialPageIndex?: number;
  onBreadcrumbChange?: (mode: 'processing' | 'editor', title: string) => void;
}> = ({ jobId, initialPageIndex, onBreadcrumbChange }) => {
  const [job, setJob] = useState<JobItem | null>(null);
  const [pages, setPages] = useState<JobPageItem[]>([]);
  const [reviewReport, setReviewReport] = useState<ReviewReport | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [pagesDrawerOpen, setPagesDrawerOpen] = useState(false);
  const [reportExpanded, setReportExpanded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Screen mode: while processing, defaults to 'processing' unless user clicks "Xem trang"
  const [viewMode, setViewMode] = useState<'processing' | 'editor'>(
    typeof initialPageIndex === 'number' ? 'editor' : 'processing'
  );
  const [activePageIndex, setActivePageIndex] = useState<number>(initialPageIndex ?? 0);

  // Countdown state for Screen 3
  const [remainingSec, setRemainingSec] = useState<number>(20);
  const [estimatedTotalSec, setEstimatedTotalSec] = useState<number>(35);
  const startWallRef = useRef<number>(Date.now());
  const [tipIndex, setTipIndex] = useState(0);
  const [firstCompletedPreview, setFirstCompletedPreview] = useState<{
    pageNumber: number;
    ir: PageIR | null;
  } | null>(null);

  // Screen 4 Editor states
  const [mobilePane, setMobilePane] = useState<'image' | 'word'>('word');
  const [zoom, setZoom] = useState<number>(100);
  const [fullscreenPane, setFullscreenPane] = useState<'none' | 'image'>('none');
  const [onlyReview, setOnlyReview] = useState<boolean>(false);

  // Formatting toolbar states (visual paper presentation)
  const [fontFamily, setFontFamily] = useState<string>('Times New Roman');
  const [fontSizePt, setFontSizePt] = useState<number>(13);
  const [textBold, setTextBold] = useState<boolean>(false);
  const [textItalic, setTextItalic] = useState<boolean>(false);
  const [textUnderline, setTextUnderline] = useState<boolean>(false);
  const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('left');

  // Active page IR & Editor states (100% locked original logic)
  const [pageMeta, setPageMeta] = useState<JobPageItem | null>(null);
  const [ir, setIr] = useState<PageIR | null>(null);
  const [undoStack, setUndoStack] = useState<PageIR[]>([]);
  const [assets, setAssets] = useState<Record<string, AssetInfo>>({});
  const [canEdit, setCanEdit] = useState<boolean>(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string>('Tự động lưu');
  const [pageLoading, setPageLoading] = useState<boolean>(false);
  const [editingMath, setEditingMath] = useState<{
    blockId: string;
    choiceIdx: number | null;
    runIdx: number;
    latex: string;
    display?: boolean;
  } | null>(null);
  const [rereadProposal, setRereadProposal] = useState<{
    blockId: string;
    proposed: IRBlock;
    model?: string;
  } | null>(null);
  const [busyBlockId, setBusyBlockId] = useState<string | null>(null);

  // Recrop pointer drag states
  const [recropBlockId, setRecropBlockId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurr, setDragCurr] = useState<{ x: number; y: number } | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const blockElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const saveTimerRef = useRef<number | null>(null);

  const loadJob = async () => {
    try {
      const res = await apiFetch<{
        job: JobItem;
        pages: JobPageItem[];
        review_report?: ReviewReport | null;
      }>(`/api/jobs/${jobId}`);
      setJob(res.job);
      setPages(res.pages || []);
      setReviewReport(res.review_report || null);
      setError('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được thông tin tài liệu.');
    }
  };

  useEffect(() => {
    startWallRef.current = Date.now();
    loadJob();
  }, [jobId]);

  // Poll every 2s while queued or processing (exact original behavior)
  useEffect(() => {
    if (!job || !['queued', 'processing'].includes(job.status)) return;
    const timer = window.setInterval(() => {
      loadJob();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [job?.status, jobId]);

  // Automatically switch viewMode when job transitions out of processing
  useEffect(() => {
    if (!job) return;
    const isRunning = job.status === 'queued' || job.status === 'processing';
    if (!isRunning && job.done_pages > 0) {
      setViewMode('editor');
    }
  }, [job?.status, job?.done_pages]);

  // Notify AppShell breadcrumb
  useEffect(() => {
    if (!job) return;
    const isRunning = (job.status === 'queued' || job.status === 'processing') && viewMode === 'processing';
    onBreadcrumbChange?.(isRunning ? 'processing' : 'editor', job.title);
  }, [job?.status, job?.title, viewMode]);

  // Real-time countdown calibration & smooth 1-second ticking
  useEffect(() => {
    if (!job || !['queued', 'processing'].includes(job.status)) return;
    const totalP = Math.max(1, job.total_pages || 5);
    const baseTotal = Math.max(15, totalP * 7);
    const pct = Math.max(3, Math.min(98, job.progress_pct || Math.round((job.done_pages / totalP) * 100) || 8));

    const elapsedSec = Math.max(1, (Date.now() - startWallRef.current) / 1000);
    let calibratedTotal = baseTotal;
    if (pct >= 15 && elapsedSec > 3) {
      const projected = Math.round((elapsedSec / pct) * 100);
      calibratedTotal = Math.round(baseTotal * 0.4 + Math.min(240, Math.max(12, projected)) * 0.6);
    }
    setEstimatedTotalSec(calibratedTotal);

    const targetRem = Math.max(2, Math.round(calibratedTotal * (1 - pct / 100)));
    setRemainingSec((prev) => {
      if (Math.abs(prev - targetRem) > 5) return targetRem;
      return Math.max(1, Math.min(prev, targetRem + 2));
    });
  }, [job?.progress_pct, job?.done_pages, job?.total_pages, job?.status]);

  useEffect(() => {
    if (!job || !['queued', 'processing'].includes(job.status)) return;
    const tick = window.setInterval(() => {
      setRemainingSec((prev) => (prev > 1 ? prev - 1 : 1));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [job?.status]);

  // Rotate helpful tips every 8 seconds during processing
  useEffect(() => {
    if (viewMode !== 'processing') return;
    const t = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % PROCESSING_TIPS.length);
    }, 8000);
    return () => window.clearInterval(t);
  }, [viewMode]);

  // Load real mini-preview of first completed page for the "Mẹo trong lúc chờ" card
  useEffect(() => {
    if (!job || viewMode !== 'processing') return;
    const donePage = pages.find((p) => p.status === 'completed' || p.status === 'needs_review');
    if (!donePage) {
      setFirstCompletedPreview(null);
      return;
    }
    if (firstCompletedPreview?.pageNumber === donePage.page_index + 1) return;

    let active = true;
    apiFetch<{ ir: PageIR }>(`/api/jobs/${jobId}/pages/${donePage.page_index}`)
      .then((res) => {
        if (active) {
          setFirstCompletedPreview({
            pageNumber: donePage.page_index + 1,
            ir: res.ir,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pages, viewMode, jobId]);

  // Load active page IR when in Editor view
  const currentPageObj = useMemo(
    () => pages.find((p) => p.page_index === activePageIndex) || pages[0] || null,
    [pages, activePageIndex]
  );

  useEffect(() => {
    if (pages.length > 0 && !pages.some((p) => p.page_index === activePageIndex)) {
      setActivePageIndex(pages[0].page_index);
    }
  }, [pages, activePageIndex]);

  const currentPageReady =
    currentPageObj?.status === 'completed' || currentPageObj?.status === 'needs_review';

  useEffect(() => {
    if (viewMode !== 'editor' || !currentPageObj || !currentPageReady) {
      return;
    }
    let active = true;
    setPageLoading(true);
    setUndoStack([]);
    setSelectedBlockId(null);
    setRecropBlockId(null);

    apiFetch<{
      page: JobPageItem;
      ir: PageIR;
      assets?: Record<string, AssetInfo>;
      can_edit: boolean;
    }>(`/api/jobs/${jobId}/pages/${currentPageObj.page_index}`)
      .then((res) => {
        if (!active) return;
        setPageMeta(res.page);
        setIr(res.ir);
        setAssets(res.assets || {});
        setCanEdit(Boolean(res.can_edit));
        setSaveStatus('Tự động lưu');
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu trang.');
        }
      })
      .finally(() => {
        if (active) setPageLoading(false);
      });

    return () => {
      active = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [jobId, viewMode, currentPageObj?.page_index, currentPageReady]);

  /* ============ ORIGINAL API HANDLERS (100% LOCKED) ============ */
  const persistIR = async (nextIr: PageIR) => {
    if (!canEdit || !currentPageObj) return;
    setSaveStatus('Đang lưu...');
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${currentPageObj.page_index}/ir`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextIr),
      });
      const hm = new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date());
      setSaveStatus(`Tự động lưu (${hm})`);
      loadJob();
    } catch (err) {
      setSaveStatus('Lưu thất bại');
      setError(err instanceof ApiError ? err.message : 'Không thể lưu thay đổi.');
    }
  };

  const mutateIR = (updater: (draft: PageIR) => PageIR, immediate = false) => {
    setIr((prev) => {
      if (!prev) return prev;
      setUndoStack((stk) => [...stk.slice(-19), prev]);
      const next = updater(structuredClone(prev));
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (immediate) {
        persistIR(next);
      } else {
        setSaveStatus('Đang lưu...');
        saveTimerRef.current = window.setTimeout(() => persistIR(next), 900);
      }
      return next;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((stk) => stk.slice(0, -1));
    setIr(prev);
    persistIR(prev);
  };

  const handleCancelJob = async () => {
    if (!window.confirm('Huỷ xử lý tài liệu này?')) return;
    try {
      await apiFetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
      await loadJob();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể huỷ.');
    }
  };

  const handleRetryPage = async (pageIdx: number) => {
    try {
      setNotice('');
      await apiFetch(`/api/jobs/${jobId}/pages/${pageIdx}/retry`, { method: 'POST' });
      setNotice(`Đã gửi yêu cầu đọc lại Trang ${pageIdx + 1}.`);
      await loadJob();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể chạy lại trang.');
    }
  };

  const handleVerifyAll = async () => {
    setVerifying(true);
    setError('');
    try {
      await apiFetch(`/api/jobs/${jobId}/verify`, { method: 'POST' });
      setNotice(
        'Đã gửi yêu cầu AI kiểm tra tổng thể toàn bộ tài liệu. Kết quả sẽ cập nhật sau khoảng 30–60 giây.'
      );
      window.setTimeout(() => loadJob(), 4000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể chạy kiểm tra tổng thể.');
    } finally {
      setVerifying(false);
    }
  };

  const handleExport = async (formulaType: 'omml' | 'mathtype') => {
    setExportMenuOpen(false);
    setExporting(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{
        filename: string;
        formula_exported: number;
        needs_review_warning?: string | null;
        download_url: string;
      }>(`/api/jobs/${jobId}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formula: formulaType }),
      });
      if (res.needs_review_warning) {
        setNotice(
          `Đã xuất "${res.filename}" (${res.formula_exported} công thức). Lưu ý: ${res.needs_review_warning}`
        );
      } else {
        setNotice(`Đã xuất "${res.filename}" (${res.formula_exported} công thức).`);
      }
      window.location.href = res.download_url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể xuất tệp Word.');
    } finally {
      setExporting(false);
    }
  };

  const handleRereadBlock = async (blockId: string) => {
    if (!currentPageObj) return;
    setBusyBlockId(blockId);
    setError('');
    try {
      const res = await apiFetch<{ proposed: IRBlock; model?: string }>(
        `/api/jobs/${jobId}/pages/${currentPageObj.page_index}/blocks/${blockId}/reread`,
        { method: 'POST' }
      );
      setRereadProposal({
        blockId,
        proposed: res.proposed,
        model: res.model,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể đọc lại phần này.');
    } finally {
      setBusyBlockId(null);
    }
  };

  const handleRecropBlock = async (blockId: string, bbox: [number, number, number, number]) => {
    if (!currentPageObj) return;
    setBusyBlockId(blockId);
    setError('');
    try {
      const res = await apiFetch<{ asset: AssetInfo; ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${currentPageObj.page_index}/blocks/${blockId}/recrop`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bbox }),
        }
      );
      setAssets((prev) => ({ ...prev, [res.asset.id]: res.asset }));
      setIr(res.ir);
      loadJob();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể cắt lại vùng hình.');
    } finally {
      setBusyBlockId(null);
      setRecropBlockId(null);
    }
  };

  const handleRedrawFigure = async (blockId: string) => {
    if (!currentPageObj) return;
    setBusyBlockId(blockId);
    setError('');
    try {
      const res = await apiFetch<{ asset: AssetInfo; ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${currentPageObj.page_index}/blocks/${blockId}/redraw`,
        { method: 'POST' }
      );
      setAssets((prev) => ({ ...prev, [res.asset.id]: res.asset }));
      setIr(res.ir);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể vẽ lại hình.');
    } finally {
      setBusyBlockId(null);
    }
  };

  const handleFigureDecision = async (
    blockId: string,
    decision: 'use_redraw' | 'keep_original'
  ) => {
    if (!currentPageObj) return;
    setBusyBlockId(blockId);
    setError('');
    try {
      const res = await apiFetch<{ ir: PageIR }>(
        `/api/jobs/${jobId}/pages/${currentPageObj.page_index}/blocks/${blockId}/figure-decision`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        }
      );
      setIr(res.ir);
      loadJob();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể lưu lựa chọn hình.');
    } finally {
      setBusyBlockId(null);
    }
  };

  // Pointer drag coordinates for recrop
  const getNormPoint = (e: React.PointerEvent) => {
    const rect = imageStageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (!recropBlockId) return;
    e.preventDefault();
    const pt = getNormPoint(e);
    if (pt) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragStart(pt);
      setDragCurr(pt);
    }
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!recropBlockId || !dragStart) return;
    const pt = getNormPoint(e);
    if (pt) setDragCurr(pt);
  };

  const onStagePointerUp = (e: React.PointerEvent) => {
    if (!recropBlockId || !dragStart) return;
    const end = getNormPoint(e) || dragCurr || dragStart;
    const x1 = Math.min(dragStart.x, end.x);
    const y1 = Math.min(dragStart.y, end.y);
    const x2 = Math.max(dragStart.x, end.x);
    const y2 = Math.max(dragStart.y, end.y);
    setDragStart(null);
    setDragCurr(null);
    if (x2 - x1 >= 0.02 && y2 - y1 >= 0.02) {
      handleRecropBlock(recropBlockId, [x1, y1, x2, y2]);
    }
  };

  const selectBlock = (blockId: string, scrollIntoView = false) => {
    setSelectedBlockId(blockId);
    if (scrollIntoView) {
      setMobilePane('word');
      window.setTimeout(() => {
        blockElsRef.current[blockId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 40);
    }
  };

  const openFirstMathInSelection = () => {
    if (!ir || !canEdit) return;
    const targetBlock =
      ir.blocks.find((b) => b.id === selectedBlockId) ||
      ir.blocks.find((b) => b.runs.some((r) => r.t === 'math'));
    if (!targetBlock) return;
    const runIdx = targetBlock.runs.findIndex((r) => r.t === 'math');
    if (runIdx !== -1) {
      const r = targetBlock.runs[runIdx];
      if (r.t === 'math') {
        setEditingMath({
          blockId: targetBlock.id,
          choiceIdx: null,
          runIdx,
          latex: r.latex,
          display: r.display,
        });
        return;
      }
    }
    for (let ci = 0; ci < targetBlock.choices.length; ci++) {
      const ri = targetBlock.choices[ci].runs.findIndex((r) => r.t === 'math');
      if (ri !== -1) {
        const r = targetBlock.choices[ci].runs[ri];
        if (r.t === 'math') {
          setEditingMath({
            blockId: targetBlock.id,
            choiceIdx: ci,
            runIdx: ri,
            latex: r.latex,
            display: r.display,
          });
          return;
        }
      }
    }
  };

  if (!job) {
    return (
      <div>
        {error ? (
          <div className="alert-banner alert-error">{error}</div>
        ) : (
          <div style={{ padding: '32px 0', color: 'var(--text-muted)' }}>
            Đang tải thông tin tài liệu...
          </div>
        )}
      </div>
    );
  }

  const isJobRunning = job.status === 'queued' || job.status === 'processing';
  const showProcessingScreen =
    (isJobRunning && viewMode === 'processing') ||
    ((job.status === 'failed' || job.status === 'cancelled') && job.done_pages === 0);

  /* =========================================================================
     SCREEN 3: ĐANG XỬ LÝ TÀI LIỆU (IMAGE 3)
     ========================================================================= */
  if (showProcessingScreen) {
    const totalP = job.total_pages || pages.length || 0;
    const pct =
      job.status === 'completed' || job.status === 'needs_review'
        ? 100
        : Math.max(
            0,
            Math.min(
              99,
              job.progress_pct ||
                (totalP > 0 ? Math.round((job.done_pages / totalP) * 100) : 5)
            )
          );

    const activeReadingPage =
      totalP > 0 ? Math.min(job.done_pages + 1, totalP) : 1;

    const statusLineText =
      job.status === 'queued'
        ? '0% • Đang xếp hàng chờ tách trang...'
        : job.status === 'processing'
        ? totalP === 0
          ? `${pct}% • Đang tách trang từ tệp tải lên...`
          : job.done_pages < totalP
          ? `${pct}% • Đang đọc trang ${activeReadingPage}/${totalP}`
          : `${pct}% • Đang hoàn tất tệp Word...`
        : job.error_message || statusLabel(job.status);

    // 4-step statuses
    const step1Status: 'done' | 'active' | 'pending' = 'done';
    const step2Status: 'done' | 'active' | 'pending' =
      totalP > 0 && (pct >= 20 || job.done_pages >= 1)
        ? 'done'
        : isJobRunning
        ? 'active'
        : 'pending';
    const step3Status: 'done' | 'active' | 'pending' =
      totalP > 0 && job.done_pages >= totalP
        ? 'done'
        : step2Status === 'done' && isJobRunning
        ? 'active'
        : 'pending';
    const step4Status: 'done' | 'active' | 'pending' =
      job.status === 'completed' || job.status === 'needs_review'
        ? 'done'
        : step3Status === 'done' && isJobRunning
        ? 'active'
        : 'pending';

    const steps = [
      { num: 1, label: 'Tải tệp', state: step1Status },
      { num: 2, label: 'Nhận diện bố cục', state: step2Status },
      { num: 3, label: 'Tách công thức', state: step3Status },
      { num: 4, label: 'Tạo file Word', state: step4Status },
    ];

    const currentTip = PROCESSING_TIPS[tipIndex];

    return (
      <div>
        {error && <div className="alert-banner alert-error">{error}</div>}
        {notice && <div className="alert-banner alert-ok">{notice}</div>}

        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="page-title">{job.title}</h1>
            {isJobRunning ? (
              <span className="status-badge status-processing">
                <span className="pulse-dot" />
                <span>{statusLabel(job.status)}</span>
              </span>
            ) : (
              <StatusBadge status={job.status} />
            )}
          </div>

          {isJobRunning && (
            <button type="button" className="btn" onClick={handleCancelJob}>
              <XCircle size={16} />
              <span>Huỷ xử lý</span>
            </button>
          )}
        </div>

        {/* Main Countdown & 4-Step Card */}
        <div className="ui-card countdown-hero">
          {isJobRunning ? (
            <>
              <div className="countdown-caption">Thời gian còn lại dự kiến</div>
              <div className="countdown-timer-row">
                <Clock size={26} strokeWidth={2.1} />
                <span>{formatCountdown(remainingSec)}</span>
              </div>
              <div className="countdown-total-est">
                Ước tính tổng thời gian ~{estimatedTotalSec} giây
              </div>
            </>
          ) : (
            <div className="alert-banner alert-warn" style={{ marginBottom: 8 }}>
              <strong>Trạng thái: {statusLabel(job.status)}</strong>
              {job.error_message ? ` — ${job.error_message}` : ''}
            </div>
          )}

          <div className="progress-status-line">{statusLineText}</div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="stepper-row">
            {steps.map((st, idx) => (
              <div key={st.num} className={`step-item ${st.state}`}>
                <span className={`step-circle ${st.state}`}>
                  {st.state === 'done' ? (
                    <Check size={13} strokeWidth={2.6} />
                  ) : st.state === 'active' ? (
                    <Loader2 size={13} className="spin-icon" />
                  ) : null}
                </span>
                <div className="step-text-wrap">
                  <div className="step-title">
                    {st.num}. {st.label}
                  </div>
                  <div className="step-sub">
                    {st.state === 'done'
                      ? 'Hoàn thành'
                      : st.state === 'active'
                      ? 'Đang xử lý...'
                      : 'Chờ xử lý'}
                  </div>
                </div>
                {idx < steps.length - 1 && (
                  <div className={`step-connector ${st.state === 'done' ? 'done' : ''}`} />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Bottom 2-Column Section: Per-Page Progress + Helpful Tips */}
        <div className="processing-bottom-grid">
          <div className="ui-card">
            <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700, color: 'var(--text-strong)' }}>
              Tiến trình từng trang
            </h2>

            {pages.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', margin: '8px 0' }}>
                Đang chuẩn bị danh sách trang...
              </p>
            ) : (
              <div className="page-progress-list">
                {pages.map((p) => {
                  const canView =
                    p.status === 'completed' || p.status === 'needs_review';
                  const canRetry =
                    p.status === 'failed' ||
                    p.status === 'completed' ||
                    p.status === 'needs_review' ||
                    !isJobRunning;
                  return (
                    <div key={p.id} className="page-progress-row">
                      <div className="page-progress-left">
                        <span className="page-progress-name">
                          Trang {p.page_index + 1}
                        </span>
                        {p.status === 'processing' ? (
                          <span className="status-badge status-processing-amber">
                            <Loader2 size={12} className="spin-icon" />
                            <span>Đang xử lý</span>
                          </span>
                        ) : (
                          <StatusBadge status={p.status} />
                        )}
                        {p.error_message && (
                          <span style={{ fontSize: 12, color: 'var(--red-text)' }}>
                            {p.error_message}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {canRetry && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => handleRetryPage(p.page_index)}
                            title="Đọc lại trang này"
                          >
                            <RotateCcw size={13} />
                            <span>Đọc lại trang</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!canView}
                          onClick={() => {
                            setActivePageIndex(p.page_index);
                            setViewMode('editor');
                          }}
                        >
                          Xem trang
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="ui-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5, color: 'var(--text-strong)' }}>
                <Lightbulb size={18} color="var(--forest)" />
                <span>Mẹo trong lúc chờ</span>
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                {PROCESSING_TIPS.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Mẹo ${idx + 1}`}
                    onClick={() => setTipIndex(idx)}
                    style={{
                      width: idx === tipIndex ? 16 : 6,
                      height: 6,
                      borderRadius: 99,
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      background: idx === tipIndex ? 'var(--forest)' : '#D1D5DB',
                      transition: 'width 0.2s ease',
                    }}
                  />
                ))}
              </div>
            </div>

            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-strong)', marginBottom: 6 }}>
              {currentTip.title}
            </div>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              {currentTip.body}
            </p>

            {/* Live mini-preview from real completed page when available */}
            {firstCompletedPreview && firstCompletedPreview.ir && (
              <div
                className="tip-mini-preview"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setActivePageIndex(firstCompletedPreview.pageNumber - 1);
                  setViewMode('editor');
                }}
                title="Bấm để mở trang này"
              >
                <span className="tip-preview-badge">
                  Trang {firstCompletedPreview.pageNumber} • Đã hoàn thành
                </span>
                <div
                  style={{
                    fontFamily: "'Times New Roman', Times, serif",
                    fontSize: 12.5,
                    color: '#1F2937',
                    lineHeight: 1.55,
                    paddingTop: 6,
                  }}
                >
                  {firstCompletedPreview.ir.blocks.slice(0, 4).map((blk) => (
                    <div key={blk.id} style={{ marginBottom: 5 }}>
                      {blk.runs.map((r, ri) =>
                        r.t === 'text' ? (
                          <span key={ri}>{r.s} </span>
                        ) : (
                          <MathChip key={ri} latex={r.latex} display={false} />
                        )
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* =========================================================================
     SCREEN 4: SO SÁNH & CHỈNH SỬA (IMAGE 4)
     ========================================================================= */
  const totalPagesCount = Math.max(pages.length, job.total_pages || 1);
  const currentPos = pages.findIndex((p) => p.page_index === activePageIndex);
  const hasPrev = currentPos > 0;
  const hasNext = currentPos !== -1 && currentPos < pages.length - 1;

  const pageReviewCount = ir ? ir.blocks.filter((b) => b.needs_review).length : 0;
  const visibleBlocks = ir
    ? onlyReview
      ? ir.blocks.filter((b) => b.needs_review)
      : ir.blocks
    : [];

  const renderRunsInline = (
    block: IRBlock,
    runs: IRRun[],
    choiceIdx: number | null
  ) => (
    <span className="word-runs-flow">
      {runs.map((run, runIdx) =>
        run.t === 'text' ? (
          <EditableTextRun
            key={runIdx}
            value={run.s}
            canEdit={canEdit}
            onChange={(nextText) => {
              mutateIR((draft) => {
                const blk = draft.blocks.find((b) => b.id === block.id);
                if (!blk) return draft;
                const targetRun =
                  choiceIdx === null
                    ? blk.runs[runIdx]
                    : blk.choices[choiceIdx]?.runs[runIdx];
                if (targetRun && targetRun.t === 'text') {
                  targetRun.s = nextText;
                }
                return draft;
              });
            }}
          />
        ) : (
          <MathChip
            key={runIdx}
            latex={run.latex}
            display={run.display}
            onClick={
              canEdit
                ? () =>
                    setEditingMath({
                      blockId: block.id,
                      choiceIdx,
                      runIdx,
                      latex: run.latex,
                      display: run.display,
                    })
                : undefined
            }
          />
        )
      )}
    </span>
  );

  return (
    <div>
      {error && <div className="alert-banner alert-error">{error}</div>}
      {notice && <div className="alert-banner alert-ok">{notice}</div>}

      {/* AI Whole-Document Review Report (compact collapsible bar by default so 50/50 workspace stays right at top) */}
      {reviewReport && (
        <div className="ui-card" style={{ marginBottom: 14, padding: '10px 16px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              cursor: 'pointer',
            }}
            onClick={() => setReportExpanded((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0 }}>
              <Sparkles size={15} color="var(--forest)" />
              <strong style={{ fontSize: 13.5 }}>
                Kết quả AI đối chiếu tổng thể
              </strong>
              <span
                className={`status-badge ${
                  reviewReport.status === 'ok' ? 'status-completed' : 'status-needs_review'
                }`}
              >
                {reviewReport.status === 'ok'
                  ? 'Khớp tốt'
                  : `Phát hiện ${reviewReport.page_issues.length} lưu ý`}
              </span>
            </div>
            <button type="button" className="btn btn-xs">
              {reportExpanded ? 'Thu gọn' : 'Xem chi tiết'}
            </button>
          </div>

          {reportExpanded && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-soft)' }}>
              <p style={{ margin: '0 0 6px', fontSize: 13.5 }}>{reviewReport.summary_vi}</p>
              {reviewReport.page_issues.length > 0 && (
                <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 13 }}>
                  {reviewReport.page_issues.map((iss, idx) => (
                    <li key={idx} style={{ marginBottom: 4 }}>
                      <strong>Trang {iss.page_index + 1}:</strong> {iss.reason}{' '}
                      <button
                        type="button"
                        className="btn btn-xs"
                        style={{ marginLeft: 6 }}
                        onClick={() => setActivePageIndex(iss.page_index)}
                      >
                        Xem trang {iss.page_index + 1}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {reviewReport.checked_at && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                  Kiểm tra lúc: {formatDateVi(reviewReport.checked_at)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Top Compare & Edit Action Bar per Image 4 */}
      <div className="compare-header-bar">
        <div className="compare-title-group">
          <h1 className="compare-doc-title" title={job.title}>
            {job.title}
          </h1>

          {job.review_count > 0 ? (
            <button
              type="button"
              className="status-badge status-needs_review"
              style={{
                border: onlyReview ? '1.5px solid #D97706' : '1px solid transparent',
                cursor: 'pointer',
              }}
              onClick={() => setOnlyReview((v) => !v)}
              title="Bấm để lọc riêng các chỗ cần xem lại"
            >
              Cần xem lại: {job.review_count} chỗ
            </button>
          ) : (
            <StatusBadge status={job.status} />
          )}

          {isJobRunning && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setViewMode('processing')}
            >
              <Loader2 size={13} className="spin-icon" />
              <span>Tiến trình ({job.done_pages}/{job.total_pages})</span>
            </button>
          )}
        </div>

        <div className="compare-actions-group">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setPagesDrawerOpen(true)}
            title="Xem danh sách trang & đọc lại từng trang"
          >
            <ListChecks size={15} />
            <span>Các trang</span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={verifying}
            onClick={handleVerifyAll}
            title="AI đối chiếu tổng thể toàn bộ tài liệu"
          >
            <Sparkles size={14} />
            <span>{verifying ? 'Đang kiểm tra...' : 'AI kiểm tra'}</span>
          </button>

          {/* Page Selector < Trang 1 / 5 > */}
          <div className="page-nav-pill">
            <button
              type="button"
              className="page-nav-arrow"
              aria-label="Trang trước"
              disabled={!hasPrev}
              onClick={() => hasPrev && setActivePageIndex(pages[currentPos - 1].page_index)}
            >
              <ChevronLeft size={16} />
            </button>

            <select
              className="page-nav-select"
              aria-label="Chọn trang"
              value={activePageIndex}
              onChange={(e) => setActivePageIndex(Number(e.target.value))}
            >
              {pages.map((p) => (
                <option key={p.id} value={p.page_index}>
                  Trang {p.page_index + 1} / {totalPagesCount}
                  {p.review_count > 0 ? ` (${p.review_count} cần soát)` : ''}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="page-nav-arrow"
              aria-label="Trang tiếp"
              disabled={!hasNext}
              onClick={() => hasNext && setActivePageIndex(pages[currentPos + 1].page_index)}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {/* Forest Green Download Word (.docx) Split Button */}
          <div className="export-split-group">
            <button
              type="button"
              className="btn btn-primary export-main-btn"
              disabled={exporting || job.done_pages === 0}
              onClick={() => handleExport('omml')}
            >
              <FileDown size={16} />
              <span>{exporting ? 'Đang tạo Word...' : 'Tải file Word (.docx)'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary export-caret-btn"
              aria-label="Tuỳ chọn định dạng công thức Word"
              disabled={exporting || job.done_pages === 0}
              onClick={() => setExportMenuOpen((o) => !o)}
            >
              <ChevronDown size={15} />
            </button>

            {exportMenuOpen && (
              <div className="export-dropdown">
                <button
                  type="button"
                  className="export-option"
                  onClick={() => handleExport('omml')}
                >
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-strong)' }}>
                    Word Equation (.docx)
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Chuẩn Microsoft Word, không cần cài thêm phần mềm
                  </div>
                </button>
                <button
                  type="button"
                  className="export-option"
                  onClick={() => handleExport('mathtype')}
                >
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-strong)' }}>
                    MathType (.docx)
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Dành cho máy tính có cài MathType để bấm đúp sửa
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Tab Switcher: [Ảnh đề gốc] vs [Bản Word sửa được] */}
      <div className="mobile-pane-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'image'}
          className={`mobile-pane-tab ${mobilePane === 'image' ? 'active' : ''}`}
          onClick={() => setMobilePane('image')}
        >
          Ảnh đề gốc
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'word'}
          className={`mobile-pane-tab ${mobilePane === 'word' ? 'active' : ''}`}
          onClick={() => setMobilePane('word')}
        >
          Bản Word sửa được
        </button>
      </div>

      {/* 50/50 Split Workspace */}
      <div
        className="compare-split-50"
        style={
          fullscreenPane === 'image'
            ? { gridTemplateColumns: '1fr' }
            : undefined
        }
      >
        {/* LEFT PANE: ẢNH ĐỀ GỐC */}
        <section
          className={`compare-pane-card ${
            mobilePane !== 'image' ? 'mobile-hidden' : ''
          }`}
          aria-label="Ảnh đề gốc"
        >
          <div className="pane-top-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pane-heading">Ảnh đề gốc</span>
              {currentPageObj && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => handleRetryPage(currentPageObj.page_index)}
                  title="Đọc lại toàn bộ trang này bằng AI"
                >
                  <RotateCcw size={12} />
                  <span>Đọc lại trang</span>
                </button>
              )}
            </div>

            <div className="zoom-controls">
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)', minWidth: 38, textAlign: 'right' }}>
                {zoom}%
              </span>
              <div className="zoom-pill">
                <button
                  type="button"
                  className="zoom-btn"
                  aria-label="Thu nhỏ ảnh"
                  onClick={() => setZoom((z) => Math.max(50, z - 15))}
                >
                  <Minus size={14} />
                </button>
                <span className="zoom-divider" />
                <button
                  type="button"
                  className="zoom-btn"
                  aria-label="Phóng to ảnh"
                  onClick={() => setZoom((z) => Math.min(200, z + 15))}
                >
                  <Plus size={14} />
                </button>
              </div>
              <button
                type="button"
                className="zoom-btn"
                style={{ border: '1px solid var(--border)', borderRadius: 6 }}
                aria-label="Mở rộng khung ảnh"
                title={fullscreenPane === 'image' ? 'Thu về chia đôi 50/50' : 'Mở rộng ảnh gốc'}
                onClick={() =>
                  setFullscreenPane((f) => (f === 'image' ? 'none' : 'image'))
                }
              >
                {fullscreenPane === 'image' ? (
                  <Minimize2 size={14} />
                ) : (
                  <Maximize2 size={14} />
                )}
              </button>
            </div>
          </div>

          {recropBlockId && (
            <div
              style={{
                padding: '8px 14px',
                background: 'var(--forest-tint)',
                borderBottom: '1px solid var(--forest-tint-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 13,
                color: 'var(--forest)',
              }}
            >
              <span>Giữ chuột trái kéo khung mới quanh hình vẽ trên ảnh bên dưới.</span>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  setRecropBlockId(null);
                  setDragStart(null);
                  setDragCurr(null);
                }}
              >
                Huỷ cắt
              </button>
            </div>
          )}

          <div className="orig-canvas-scroll">
            {!currentPageReady ? (
              <div style={{ padding: 36, color: 'var(--text-muted)' }}>
                Trang này đang ở trạng thái <strong>{statusLabel(currentPageObj?.status || 'queued')}</strong>.
              </div>
            ) : pageMeta?.image_url ? (
              <div
                ref={imageStageRef}
                className="page-image-stage"
                style={{
                  width: `${zoom}%`,
                  cursor: recropBlockId ? 'crosshair' : 'default',
                  userSelect: recropBlockId ? 'none' : 'auto',
                }}
                onPointerDown={onStagePointerDown}
                onPointerMove={onStagePointerMove}
                onPointerUp={onStagePointerUp}
              >
                <img
                  src={pageMeta.image_url}
                  alt={`Ảnh đề gốc trang ${(currentPageObj?.page_index ?? 0) + 1}`}
                  draggable={false}
                />

                {ir?.blocks.map((blk) => (
                  <div
                    key={blk.id}
                    className={`bbox-overlay ${blk.needs_review ? 'needs-review' : ''} ${
                      selectedBlockId === blk.id ? 'selected' : ''
                    }`}
                    style={{
                      left: `${blk.bbox[0] * 100}%`,
                      top: `${blk.bbox[1] * 100}%`,
                      width: `${Math.max(1, (blk.bbox[2] - blk.bbox[0]) * 100)}%`,
                      height: `${Math.max(1, (blk.bbox[3] - blk.bbox[1]) * 100)}%`,
                      pointerEvents: recropBlockId ? 'none' : 'auto',
                    }}
                    title={
                      blk.needs_review
                        ? blk.review_reason || 'Cần xem lại'
                        : 'Bấm để nhảy tới đoạn tương ứng'
                    }
                    onClick={() => selectBlock(blk.id, true)}
                  />
                ))}

                {dragStart && dragCurr && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${Math.min(dragStart.x, dragCurr.x) * 100}%`,
                      top: `${Math.min(dragStart.y, dragCurr.y) * 100}%`,
                      width: `${Math.abs(dragCurr.x - dragStart.x) * 100}%`,
                      height: `${Math.abs(dragCurr.y - dragStart.y) * 100}%`,
                      border: '2px dashed var(--forest)',
                      background: 'rgba(27, 67, 50, 0.16)',
                      pointerEvents: 'none',
                      zIndex: 10,
                    }}
                  />
                )}
              </div>
            ) : (
              <div style={{ padding: 36, color: 'var(--text-muted)' }}>
                Đang tải ảnh đề gốc...
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: BẢN WORD SỬA ĐƯỢC */}
        {fullscreenPane !== 'image' && (
          <section
            className={`compare-pane-card ${
              mobilePane !== 'word' ? 'mobile-hidden' : ''
            }`}
            aria-label="Bản Word sửa được"
          >
            <div className="pane-top-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="pane-heading">Bản Word sửa được</span>
                {pageReviewCount > 0 && (
                  <span style={{ fontSize: 12, color: 'var(--amber-text)', background: 'var(--amber-bg)', padding: '1px 8px', borderRadius: 999, fontWeight: 500 }}>
                    {pageReviewCount} chỗ cần soát
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: saveStatus.includes('thất bại') ? 'var(--red-text)' : 'var(--forest-badge-text)', fontWeight: 500 }}>
                <Check size={14} strokeWidth={2.3} />
                <span>{saveStatus}</span>
              </div>
            </div>

            {/* Word Formatting & Review Toolbar per Image 4 */}
            <div className="word-format-toolbar">
              <select
                className="toolbar-select"
                value={fontFamily}
                onChange={(e) => setFontFamily(e.target.value)}
                aria-label="Phông chữ"
              >
                <option value="Times New Roman">Times New Roman</option>
                <option value="Arial">Arial</option>
                <option value="Calibri">Calibri</option>
              </select>

              <select
                className="toolbar-select"
                value={fontSizePt}
                onChange={(e) => setFontSizePt(Number(e.target.value))}
                aria-label="Cỡ chữ"
                style={{ width: 54 }}
              >
                <option value={11}>11</option>
                <option value={12}>12</option>
                <option value={13}>13</option>
                <option value={14}>14</option>
                <option value={15}>15</option>
              </select>

              <span className="toolbar-sep" />

              <button
                type="button"
                className={`toolbar-icon-btn ${textBold ? 'active' : ''}`}
                title="Đậm (áp dụng cho khối đang chọn khi xuất Word)"
                onClick={() => {
                  const next = !textBold;
                  setTextBold(next);
                  if (canEdit && selectedBlockId) {
                    mutateIR((draft) => {
                      const blk = draft.blocks.find((b) => b.id === selectedBlockId);
                      if (blk) {
                        blk.runs.forEach((r) => {
                          if (r.t === 'text') r.bold = next;
                        });
                      }
                      return draft;
                    }, true);
                  }
                }}
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${textItalic ? 'active' : ''}`}
                title="Nghiêng (áp dụng cho khối đang chọn khi xuất Word)"
                onClick={() => {
                  const next = !textItalic;
                  setTextItalic(next);
                  if (canEdit && selectedBlockId) {
                    mutateIR((draft) => {
                      const blk = draft.blocks.find((b) => b.id === selectedBlockId);
                      if (blk) {
                        blk.runs.forEach((r) => {
                          if (r.t === 'text') r.italic = next;
                        });
                      }
                      return draft;
                    }, true);
                  }
                }}
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${textUnderline ? 'active' : ''}`}
                title="Gạch chân (áp dụng cho khối đang chọn khi xuất Word)"
                onClick={() => {
                  const next = !textUnderline;
                  setTextUnderline(next);
                  if (canEdit && selectedBlockId) {
                    mutateIR((draft) => {
                      const blk = draft.blocks.find((b) => b.id === selectedBlockId);
                      if (blk) {
                        blk.runs.forEach((r) => {
                          if (r.t === 'text') r.underline = next;
                        });
                      }
                      return draft;
                    }, true);
                  }
                }}
              >
                <Underline size={14} />
              </button>
              <button
                type="button"
                className={`toolbar-icon-btn ${onlyReview ? 'active' : ''}`}
                title="Chỉ hiện các chỗ cần kiểm tra"
                onClick={() => setOnlyReview((v) => !v)}
                style={{ fontWeight: 700, borderBottom: '2.5px solid #F59E0B', width: 'auto', padding: '0 6px' }}
              >
                A
              </button>

              <span className="toolbar-sep" />

              {(['left', 'center', 'right'] as const).map((al) => (
                <button
                  key={al}
                  type="button"
                  className={`toolbar-icon-btn ${textAlign === al ? 'active' : ''}`}
                  title={al === 'left' ? 'Căn trái' : al === 'center' ? 'Căn giữa' : 'Căn phải'}
                  onClick={() => {
                    setTextAlign(al);
                    if (canEdit && selectedBlockId) {
                      mutateIR((draft) => {
                        const blk = draft.blocks.find((b) => b.id === selectedBlockId);
                        if (blk) blk.align = al;
                        return draft;
                      }, true);
                    }
                  }}
                >
                  {al === 'left' ? (
                    <AlignLeft size={14} />
                  ) : al === 'center' ? (
                    <AlignCenter size={14} />
                  ) : (
                    <AlignRight size={14} />
                  )}
                </button>
              ))}

              <span className="toolbar-sep" />

              <button
                type="button"
                className="toolbar-icon-btn"
                title="Sửa công thức Toán (MathLive / LaTeX)"
                disabled={!canEdit}
                onClick={openFirstMathInSelection}
                style={{ fontStyle: 'italic', fontWeight: 700, fontFamily: 'serif' }}
              >
                fx
              </button>

              <button
                type="button"
                className="toolbar-icon-btn"
                title="Nhảy tới bảng dữ liệu"
                onClick={() => {
                  const tbl = ir?.blocks.find((b) => b.table_html);
                  if (tbl) selectBlock(tbl.id, true);
                }}
              >
                <TableIcon size={14} />
              </button>

              <span className="toolbar-sep" />

              <button
                type="button"
                className="toolbar-icon-btn"
                title="Hoàn tác (Undo)"
                disabled={!canEdit || undoStack.length === 0}
                onClick={handleUndo}
              >
                <Undo2 size={14} />
              </button>

              {canEdit && ir && (
                <button
                  type="button"
                  className="btn btn-xs"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => persistIR(ir)}
                  title="Lưu ngay thay đổi trang này"
                >
                  Lưu ngay
                </button>
              )}
            </div>

            {/* Editable Word Document Sheet */}
            <div className="word-paper-scroll">
              {!currentPageReady ? (
                <div style={{ padding: 32, color: 'var(--text-muted)', textAlign: 'center' }}>
                  Trang {(currentPageObj?.page_index ?? 0) + 1} đang ở trạng thái{' '}
                  <strong>{statusLabel(currentPageObj?.status || 'queued')}</strong>. Khi đọc xong nội dung sẽ tự động hiển thị tại đây.
                </div>
              ) : pageLoading || !ir ? (
                <div style={{ padding: 32, color: 'var(--text-muted)', textAlign: 'center' }}>
                  Đang tải bản dựng Word...
                </div>
              ) : visibleBlocks.length === 0 ? (
                <div style={{ padding: 32, color: 'var(--text-muted)', textAlign: 'center' }}>
                  Không còn mục nào cần xem lại trên trang này.{' '}
                  {onlyReview && (
                    <button
                      type="button"
                      className="text-action-btn"
                      style={{ color: 'var(--forest)', fontWeight: 600 }}
                      onClick={() => setOnlyReview(false)}
                    >
                      Hiện toàn bộ trang
                    </button>
                  )}
                </div>
              ) : (
                <div
                  className="word-paper-sheet"
                  style={{
                    fontFamily: `'${fontFamily}', Times, serif`,
                    fontSize: `${fontSizePt + 2}px`,
                    fontWeight: textBold ? 700 : 400,
                    fontStyle: textItalic ? 'italic' : 'normal',
                    textDecoration: textUnderline ? 'underline' : 'none',
                    textAlign,
                  }}
                >
                  {visibleBlocks.map((block) => {
                    const isSelected = selectedBlockId === block.id;
                    const isHeading =
                      block.type === 'heading' || block.type === 'header' || block.type === 'title';

                    return (
                      <div
                        key={block.id}
                        ref={(el) => {
                          blockElsRef.current[block.id] = el;
                        }}
                        className={`word-block ${block.needs_review ? 'needs-review' : ''} ${
                          isSelected ? 'selected' : ''
                        }`}
                        style={
                          isHeading
                            ? { textAlign: 'center', fontWeight: 700, marginBottom: 10 }
                            : undefined
                        }
                        onClick={() => selectBlock(block.id, false)}
                      >
                        {/* Text & Math Runs */}
                        {block.runs.length > 0 && (
                          <div>{renderRunsInline(block, block.runs, null)}</div>
                        )}

                        {/* Multiple Choice Options A / B / C / D */}
                        {block.choices.length > 0 && (
                          <div className="choices-grid">
                            {block.choices.map((ch, ci) => (
                              <div key={ci} className="choice-item">
                                <strong style={{ flexShrink: 0 }}>{ch.label}</strong>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  {renderRunsInline(block, ch.runs, ci)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Editable HTML Table */}
                        {block.table_html && (
                          <div className="table-scroll" style={{ marginTop: 8 }}>
                            {(() => {
                              const matrix = parseTableHtml(block.table_html);
                              return (
                                <table className="word-table">
                                  <tbody>
                                    {matrix.map((row, ri) => (
                                      <tr key={ri}>
                                        {row.map((cell, ci) => (
                                          <td key={ci}>
                                            <input
                                              value={cell}
                                              disabled={!canEdit}
                                              onChange={(e) => {
                                                const clone = matrix.map((r) => [...r]);
                                                clone[ri][ci] = e.target.value;
                                                const nextHtml = serializeTableHtml(clone);
                                                mutateIR((draft) => {
                                                  const target = draft.blocks.find(
                                                    (b) => b.id === block.id
                                                  );
                                                  if (target) target.table_html = nextHtml;
                                                  return draft;
                                                });
                                              }}
                                            />
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              );
                            })()}
                          </div>
                        )}

                        {/* Figure Crop & Redraw */}
                        {block.type === 'figure' && block.figure && (
                          <div style={{ marginTop: 10, fontFamily: 'Inter, sans-serif', fontStyle: 'normal', fontWeight: 400 }}>
                            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                              {block.figure.asset_id && assets[block.figure.asset_id] && (
                                <div style={{ flex: '1 1 180px' }}>
                                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                                    Hình cắt từ đề gốc
                                  </div>
                                  <img
                                    src={assets[block.figure.asset_id].url}
                                    alt="Hình cắt từ gốc"
                                    style={{ maxWidth: '100%', maxHeight: 220, border: '1px solid var(--border)' }}
                                  />
                                </div>
                              )}
                              {block.figure.redraw_asset_id && assets[block.figure.redraw_asset_id] && (
                                <div style={{ flex: '1 1 180px' }}>
                                  <div style={{ fontSize: 12, color: 'var(--forest)', marginBottom: 4, fontWeight: 600 }}>
                                    Hình vẽ lại ({block.figure.redraw_status === 'approved' ? 'Đã chọn' : 'Chờ duyệt'})
                                  </div>
                                  <img
                                    src={assets[block.figure.redraw_asset_id].url}
                                    alt="Hình vẽ lại"
                                    style={{ maxWidth: '100%', maxHeight: 220, border: '1.5px solid var(--forest)' }}
                                  />
                                </div>
                              )}
                            </div>

                            {canEdit && (
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                                <button
                                  type="button"
                                  className={`btn btn-xs ${recropBlockId === block.id ? 'btn-primary' : ''}`}
                                  disabled={busyBlockId === block.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedBlockId(block.id);
                                    setMobilePane('image');
                                    setRecropBlockId(recropBlockId === block.id ? null : block.id);
                                  }}
                                >
                                  {recropBlockId === block.id ? 'Đang chọn vùng cắt...' : 'Chọn lại vùng cắt'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-xs"
                                  disabled={busyBlockId === block.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRedrawFigure(block.id);
                                  }}
                                >
                                  {busyBlockId === block.id ? 'Đang vẽ lại...' : 'Vẽ lại hình'}
                                </button>
                                {block.figure.redraw_asset_id && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn btn-xs btn-primary"
                                      disabled={busyBlockId === block.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleFigureDecision(block.id, 'use_redraw');
                                      }}
                                    >
                                      Dùng hình vẽ lại
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-xs"
                                      disabled={busyBlockId === block.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleFigureDecision(block.id, 'keep_original');
                                      }}
                                    >
                                      Giữ hình gốc
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Needs Review Floating Pill Bar per Image 4 */}
                        {block.needs_review && (
                          <div style={{ textAlign: 'right' }}>
                            <div className="review-floating-bar">
                              <span className="review-warn-text" title={block.review_reason || ''}>
                                <AlertTriangle size={13} />
                                <span>{block.review_reason || 'Kiểm tra công thức'}</span>
                              </span>

                              {canEdit && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-xs"
                                    disabled={busyBlockId === block.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRereadBlock(block.id);
                                    }}
                                  >
                                    <RefreshCw size={11} />
                                    <span>{busyBlockId === block.id ? 'Đang đọc...' : 'Đọc lại'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    className="review-confirm-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      mutateIR((draft) => {
                                        const target = draft.blocks.find((b) => b.id === block.id);
                                        if (target) {
                                          target.needs_review = false;
                                          target.review_reason = null;
                                        }
                                        return draft;
                                      }, true);
                                    }}
                                  >
                                    <Check size={12} strokeWidth={2.5} />
                                    <span>Xác nhận</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Subtle quick action when a normal block is selected */}
                        {!block.needs_review && isSelected && canEdit && (
                          <div className="block-quick-actions">
                            <button
                              type="button"
                              className="btn btn-xs"
                              disabled={busyBlockId === block.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRereadBlock(block.id);
                              }}
                            >
                              <RefreshCw size={11} />
                              <span>
                                {busyBlockId === block.id ? 'Đang đọc lại...' : 'Đọc lại phần này'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Pages List & Retry Modal */}
      {pagesDrawerOpen && (
        <div className="modal-overlay" onClick={() => setPagesDrawerOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>Danh sách trang ({pages.length} trang)</h2>
              <button type="button" className="btn btn-sm" onClick={() => setPagesDrawerOpen(false)}>
                <X size={15} />
                <span>Đóng</span>
              </button>
            </div>

            <div className="page-progress-list">
              {pages.map((p) => (
                <div key={p.id} className="page-progress-row">
                  <div className="page-progress-left">
                    <span className="page-progress-name">Trang {p.page_index + 1}</span>
                    <StatusBadge status={p.status} />
                    {p.review_count > 0 && (
                      <span style={{ fontSize: 12.5, color: 'var(--amber-text)' }}>
                        {p.review_count} chỗ cần soát
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleRetryPage(p.page_index)}
                    >
                      <RotateCcw size={13} />
                      <span>Đọc lại trang</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setActivePageIndex(p.page_index);
                        setPagesDrawerOpen(false);
                      }}
                    >
                      Mở trang
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MathLive Formula Modal */}
      {editingMath && (
        <MathEditModal
          initialLatex={editingMath.latex}
          initialDisplay={editingMath.display}
          onClose={() => setEditingMath(null)}
          onSave={(nextLatex, nextDisplay) => {
            mutateIR((draft) => {
              const blk = draft.blocks.find((b) => b.id === editingMath.blockId);
              if (!blk) return draft;
              const target =
                editingMath.choiceIdx === null
                  ? blk.runs[editingMath.runIdx]
                  : blk.choices[editingMath.choiceIdx]?.runs[editingMath.runIdx];
              if (target && target.t === 'math') {
                target.latex = nextLatex;
                target.display = nextDisplay;
              }
              return draft;
            }, true);
            setEditingMath(null);
          }}
        />
      )}

      {/* Reread Proposal Comparison Modal */}
      {rereadProposal && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h2 style={{ marginTop: 0, fontSize: 17 }}>Kết quả đọc lại phần đã chọn</h2>
            <p style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
              Thầy/cô so sánh bản mới với bản hiện tại rồi chọn giữ bản cũ hay lấy bản mới.
            </p>
            <div
              style={{
                padding: '14px 16px',
                border: '1px solid var(--border)',
                borderRadius: 8,
                background: '#FAFBF9',
                marginBottom: 16,
                fontFamily: "'Times New Roman', Times, serif",
                fontSize: 15,
              }}
            >
              {rereadProposal.proposed.runs.map((r, idx) =>
                r.t === 'text' ? (
                  <span key={idx}>{r.s}</span>
                ) : (
                  <MathChip key={idx} latex={r.latex} display={r.display} />
                )
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                onClick={() => setRereadProposal(null)}
              >
                Giữ bản cũ
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  mutateIR((draft) => {
                    const idx = draft.blocks.findIndex(
                      (b) => b.id === rereadProposal.blockId
                    );
                    if (idx !== -1) {
                      draft.blocks[idx] = {
                        ...rereadProposal.proposed,
                        id: draft.blocks[idx].id,
                        bbox: draft.blocks[idx].bbox,
                      };
                    }
                    return draft;
                  }, true);
                  setRereadProposal(null);
                }}
              >
                Lấy bản mới
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
