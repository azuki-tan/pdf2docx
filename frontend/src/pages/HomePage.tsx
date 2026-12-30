import React, { useEffect, useState } from "react";
import { apiFetch, formatDateTimeVN, Job, statusLabel } from "../api/client";

interface Props {
  announcement: string;
  configWarnings?: string[];
  onNavigate: (route: string) => void;
}

export const HomePage: React.FC<Props> = ({ announcement, configWarnings, onNavigate }) => {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<{ items: Job[] }>("/api/jobs?scope=mine&page=1&page_size=10")
      .then((res) => {
        if (active) setJobs(res.items);
      })
      .catch((err) => {
        if (active) setError(err.message || "Không tải được danh sách tài liệu.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="container">
      {configWarnings && configWarnings.length > 0 && (
        <div className="alert alert-warn">
          <strong>Cảnh báo cấu hình (chỉ quản trị viên thấy):</strong>
          <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
            {configWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {announcement && (
        <div className="card">
          <h2>Thông báo hệ thống</h2>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{announcement}</p>
        </div>
      )}

      <div className="card">
        <div className="row-between">
          <div>
            <h1 style={{ margin: 0 }}>Chuyển đề sang Word</h1>
            <p className="muted" style={{ margin: "4px 0 0 0" }}>
              Tải tệp PDF hoặc ảnh đề thi lên, kiểm tra từng trang cạnh ảnh gốc rồi tải về tệp Word sửa được.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("/new")}>
            Tạo tài liệu mới
          </button>
        </div>
      </div>

      <div className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Tài liệu gần đây</h2>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate("/documents")}>
            Xem tất cả
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {loading ? (
          <p className="muted">Đang tải danh sách tài liệu...</p>
        ) : jobs.length === 0 ? (
          <p className="muted">Chưa có tài liệu nào. Thầy/cô bấm "Tạo tài liệu mới" để bắt đầu.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên tài liệu</th>
                  <th>Ngày tạo</th>
                  <th>Số trang</th>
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
                        <div className="muted">Còn {j.review_count} chỗ cần xem lại</div>
                      )}
                    </td>
                    <td>{formatDateTimeVN(j.created_at)}</td>
                    <td>
                      {j.done_pages}/{j.total_pages}
                    </td>
                    <td>
                      <span className={`badge badge-${j.status}`}>{statusLabel(j.status)}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onNavigate(`/jobs/${j.id}`)}
                      >
                        Mở
                      </button>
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
