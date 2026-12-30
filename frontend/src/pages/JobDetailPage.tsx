import React, { useEffect, useState } from "react";
import {
  apiFetch,
  ApiError,
  formatDateTimeVN,
  Job,
  modeLabel,
  PageSummary,
  statusLabel,
} from "../api/client";
import { PageEditorSection } from "../components/PageEditorSection";

interface Props {
  jobId: string;
  onNavigate: (route: string) => void;
}

interface ReviewReport {
  status: string;
  summary_vi: string;
  page_issues: Array<{ page_index: number; reason: string; severity: string }>;
  model?: string;
  checked_at?: string;
}

export const JobDetailPage: React.FC<Props> = ({ jobId }) => {
  const [job, setJob] = useState<Job | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [reviewReport, setReviewReport] = useState<ReviewReport | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [exportMsg, setExportMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [onlyReview, setOnlyReview] = useState(false);

  const load = async () => {
    try {
      const data = await apiFetch<{ job: Job; pages: PageSummary[]; review_report?: ReviewReport | null }>(
        `/api/jobs/${jobId}`
      );
      setJob(data.job);
      setPages(data.pages);
      setReviewReport(data.review_report || null);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được thông tin tài liệu.");
    }
  };

  const handleVerifyWholeJob = async () => {
    setVerifying(true);
    setError("");
    try {
      await apiFetch(`/api/jobs/${jobId}/verify`, { method: "POST" });
      setExportMsg("Đã gửi yêu cầu AI kiểm tra tổng thể toàn bộ tài liệu. Kết quả sẽ cập nhật sau khoảng 30–60 giây.");
      window.setTimeout(() => load(), 4000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể chạy kiểm tra tổng thể.");
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    load();
  }, [jobId]);

  useEffect(() => {
    if (!job || !["queued", "processing"].includes(job.status)) return;
    const timer = window.setInterval(() => {
      load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [job?.status, jobId]);

  const handleCancel = async () => {
    if (!window.confirm("Huỷ xử lý tài liệu này?")) return;
    try {
      await apiFetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể huỷ.");
    }
  };

  const handleRetryPage = async (pageIndex: number) => {
    try {
      await apiFetch(`/api/jobs/${jobId}/pages/${pageIndex}/retry`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể chạy lại trang.");
    }
  };

  const handleExport = async (formula: "omml" | "mathtype") => {
    setExporting(true);
    setExportMsg("");
    setError("");
    try {
      const res = await apiFetch<{
        download_url: string;
        filename: string;
        formula_exported: number;
        needs_review_warning: string | null;
      }>(`/api/jobs/${jobId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ formula }),
      });
      if (res.needs_review_warning) {
        setExportMsg(`Đã xuất "${res.filename}" (${res.formula_exported} công thức). Lưu ý: ${res.needs_review_warning}`);
      } else {
        setExportMsg(`Đã xuất "${res.filename}" (${res.formula_exported} công thức).`);
      }
      window.location.href = res.download_url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể xuất tệp Word.");
    } finally {
      setExporting(false);
    }
  };

  const scrollToPage = (pageIndex: number) => {
    const el = document.getElementById(`page-section-${pageIndex}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const progressText = () => {
    if (!job) return "";
    if (job.status === "queued") return "Đang xếp hàng chờ tách trang...";
    if (job.status === "processing") {
      if (job.total_pages === 0) return "Đang tách trang từ tệp tải lên...";
      if (job.done_pages < job.total_pages) {
        return `Đang đọc trang ${Math.min(job.done_pages + 1, job.total_pages)}/${job.total_pages} (${job.progress_pct}%)`;
      }
      return `Đã đọc đủ ${job.total_pages} trang, đang hoàn tất dữ liệu (${job.progress_pct}%)`;
    }
    if (job.status === "needs_review") {
      return `Đã đọc xong ${job.done_pages}/${job.total_pages} trang. Còn ${job.review_count} chỗ cần thầy/cô xem lại.`;
    }
    if (job.status === "completed") {
      return `Đã hoàn thành toàn bộ ${job.total_pages} trang.`;
    }
    return job.error_message || statusLabel(job.status);
  };

  return (
    <div className="container-wide">
      {error && <div className="alert alert-error">{error}</div>}
      {exportMsg && <div className="alert alert-ok">{exportMsg}</div>}

      {job && (
        <>
          <div className="card">
            <div className="row-between" style={{ marginBottom: 8 }}>
              <div>
                <h1 style={{ margin: 0 }}>{job.title}</h1>
                <div className="muted" style={{ marginTop: 4 }}>
                  Chế độ: {modeLabel(job.mode)} · Tạo lúc: {formatDateTimeVN(job.created_at)} ·
                  Hạn lưu tệp kết quả: {formatDateTimeVN(job.output_expires_at)}
                </div>
              </div>
              <span className={`badge badge-${job.status}`}>{statusLabel(job.status)}</span>
            </div>

            <p style={{ margin: "8px 0" }}>{progressText()}</p>

            {job.error_message && <div className="alert alert-warn">{job.error_message}</div>}

            <div className="row-between" style={{ marginTop: 12 }}>
              <div className="row">
                {["queued", "processing"].includes(job.status) && (
                  <button type="button" className="btn btn-danger" onClick={handleCancel}>
                    Huỷ xử lý
                  </button>
                )}
                {job.done_pages > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={exporting}
                      onClick={() => handleExport("omml")}
                    >
                      Tải Word (Word Equation)
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={exporting}
                      onClick={() => handleExport("mathtype")}
                    >
                      Tải Word (MathType)
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={verifying}
                      onClick={handleVerifyWholeJob}
                    >
                      {verifying ? "Đang gửi kiểm tra..." : "AI kiểm tra tổng thể toàn file"}
                    </button>
                  </>
                )}
              </div>

              {job.done_pages > 0 && (
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => setZoom((z) => Math.max(60, z - 15))}>
                    Thu nhỏ ảnh
                  </button>
                  <span className="muted">{zoom}%</span>
                  <button type="button" className="btn btn-sm" onClick={() => setZoom((z) => Math.min(180, z + 15))}>
                    Phóng to ảnh
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${onlyReview ? "btn-primary" : ""}`}
                    onClick={() => setOnlyReview((v) => !v)}
                  >
                    Chỉ xem chỗ cần soát ({job.review_count})
                  </button>
                </div>
              )}
            </div>

            {job.done_pages > 0 && (
              <p className="muted" style={{ margin: "8px 0 0 0" }}>
                Chọn <strong>Word Equation</strong> nếu máy không cài MathType; chọn{" "}
                <strong>MathType</strong> nếu máy có cài MathType để bấm đúp sửa công thức.
              </p>
            )}
          </div>

          {reviewReport && (
            <div className="card">
              <div className="row-between" style={{ marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>Kết quả AI đối chiếu tổng thể toàn tài liệu</h2>
                <span className={`badge ${reviewReport.status === "ok" ? "badge-completed" : "badge-needs_review"}`}>
                  {reviewReport.status === "ok" ? "Khớp tốt" : `Phát hiện ${reviewReport.page_issues.length} lưu ý`}
                </span>
              </div>
              <p style={{ margin: "4px 0 8px 0" }}>{reviewReport.summary_vi}</p>
              {reviewReport.page_issues.length > 0 && (
                <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                  {reviewReport.page_issues.map((iss, i) => (
                    <li key={i} style={{ marginBottom: 4 }}>
                      <strong>Trang {iss.page_index + 1}:</strong> {iss.reason}{" "}
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ marginLeft: 6 }}
                        onClick={() => scrollToPage(iss.page_index)}
                      >
                        Xem trang {iss.page_index + 1}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {reviewReport.checked_at && (
                <div className="muted" style={{ marginTop: 6 }}>
                  Kiểm tra lúc: {formatDateTimeVN(reviewReport.checked_at)}
                </div>
              )}
            </div>
          )}

          <div className="card">
            <h2>Tiến trình từng trang</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Toàn bộ các trang trải dài ngay bên dưới theo thứ tự. Bấm "Đi tới trang" để cuộn nhanh tới trang cần xem.
            </p>
            {pages.length === 0 ? (
              <p className="muted">Đang chuẩn bị danh sách trang...</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Trang</th>
                      <th>Trạng thái</th>
                      <th>Cần xem lại</th>
                      <th>Ghi chú</th>
                      <th>Hành động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pages.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <strong>Trang {p.page_index + 1}</strong>
                        </td>
                        <td>
                          <span className={`badge badge-${p.status}`}>{statusLabel(p.status)}</span>
                        </td>
                        <td>{p.review_count > 0 ? `${p.review_count} chỗ` : "0"}</td>
                        <td className="muted">{p.error_message || "—"}</td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => scrollToPage(p.page_index)}
                            >
                              Đi tới trang {p.page_index + 1}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleRetryPage(p.page_index)}
                            >
                              Đọc lại trang
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All pages rendered sequentially below — no next/prev page clicking needed */}
          {pages.map((p) => (
            <PageEditorSection
              key={p.id}
              jobId={job.id}
              pageIndex={p.page_index}
              pageStatus={p.status}
              zoom={zoom}
              onlyReview={onlyReview}
              onStatusChanged={load}
            />
          ))}
        </>
      )}
    </div>
  );
};
