import React, { useEffect, useState } from "react";
import { apiFetch, ApiError, formatDateTimeVN, Job, modeLabel, statusLabel, User } from "../api/client";

interface Props {
  user: User;
  onNavigate: (route: string) => void;
}

export const DocumentsPage: React.FC<Props> = ({ user, onNavigate }) => {
  const [status, setStatus] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ scope: "mine", status, page: "1", page_size: "50" });
      if (query.trim()) params.set("q", query.trim());
      const res = await apiFetch<{ items: Job[] }>(`/api/jobs?${params.toString()}`);
      setJobs(res.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được danh sách tài liệu.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [status]);

  const handleDelete = async (job: Job) => {
    if (!window.confirm(`Thầy/cô chắc chắn muốn xoá tài liệu "${job.title}" và toàn bộ tệp liên quan?`)) {
      return;
    }
    setBusyId(job.id);
    try {
      await apiFetch(`/api/jobs/${job.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể xoá tài liệu.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="container">
      <div className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <h1 style={{ margin: 0 }}>Tài liệu của tôi</h1>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("/new")}>
            Tạo tài liệu mới
          </button>
        </div>

        <div className="row" style={{ marginBottom: 14 }}>
          <select
            className="select"
            style={{ width: "auto" }}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">Mọi trạng thái</option>
            <option value="processing">Đang xử lý</option>
            <option value="needs_review">Cần xem lại</option>
            <option value="completed">Hoàn thành</option>
            <option value="failed">Lỗi</option>
          </select>

          <input
            className="input"
            style={{ maxWidth: 280 }}
            placeholder="Tìm theo tên tài liệu..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") load();
            }}
          />
          <button type="button" className="btn" onClick={load}>
            Tìm
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <p className="muted">Đang tải danh sách...</p>
        ) : jobs.length === 0 ? (
          <p className="muted">Không có tài liệu nào khớp bộ lọc.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên tài liệu</th>
                  <th>Chế độ</th>
                  <th>Ngày tạo</th>
                  <th>Trang</th>
                  <th>Trạng thái</th>
                  <th>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <strong>{j.title}</strong>
                      {j.review_count > 0 && (
                        <div className="muted">Cần xem lại: {j.review_count} chỗ</div>
                      )}
                    </td>
                    <td>{modeLabel(j.mode)}</td>
                    <td>{formatDateTimeVN(j.created_at)}</td>
                    <td>
                      {j.done_pages}/{j.total_pages}
                    </td>
                    <td>
                      <span className={`badge badge-${j.status}`}>{statusLabel(j.status)}</span>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onNavigate(`/jobs/${j.id}`)}
                        >
                          Mở
                        </button>
                        {(j.owner_id === user.id || user.role === "admin") && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={busyId === j.id}
                            onClick={() => handleDelete(j)}
                          >
                            Xoá
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
