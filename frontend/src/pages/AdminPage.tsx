import React, { useEffect, useState } from "react";
import { apiFetch, ApiError, formatDateTimeVN, Job, statusLabel, User } from "../api/client";

interface UsageData {
  summary: { total_jobs: number; total_pages: number; total_cost_vnd: number };
  ai_calls_by_model: Array<{
    model: string;
    role: string;
    calls: number;
    input_tokens: number;
    output_tokens: number;
    cost_vnd: number;
  }>;
  failed_jobs: Job[];
}

interface AdminSettings {
  announcement: string;
  max_active_jobs_per_user: number;
  original_ttl_hours: number;
  output_ttl_days: number;
  config_warnings: string[];
}

interface AuditItem {
  id: string;
  created_at: string | null;
  actor: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
}

interface Props {
  onNavigate: (route: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  teacher: "Giáo viên",
  admin: "Quản trị viên",
};

const ACTION_LABELS: Record<string, string> = {
  login: "Đăng nhập",
  logout: "Đăng xuất",
  create_job: "Tạo tài liệu mới",
  export_docx: "Xuất tệp Word",
  cancel_job: "Huỷ xử lý tài liệu",
  delete_job: "Xoá tài liệu",
  retry_page: "Đọc lại trang",
  recrop_figure: "Chọn lại vùng cắt hình",
  redraw_figure: "Vẽ lại hình",
  create_user: "Tạo tài khoản",
  update_user: "Cập nhật tài khoản",
  update_settings: "Cập nhật cấu hình",
  admin_view_job: "Quản trị xem tài liệu",
  admin_view_page: "Quản trị xem trang",
  admin_export_job: "Quản trị xuất Word",
  admin_delete_job: "Quản trị xoá tài liệu",
};

export const AdminPage: React.FC<Props> = ({ onNavigate }) => {
  const [tab, setTab] = useState<"users" | "usage" | "settings" | "audit">("users");
  const [users, setUsers] = useState<User[]>([]);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [audits, setAudits] = useState<AuditItem[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [newUser, setNewUser] = useState({
    username: "",
    full_name: "",
    password: "",
    role: "teacher",
  });

  const loadAll = async () => {
    setError("");
    try {
      const [uRes, useRes, setRes, audRes] = await Promise.all([
        apiFetch<{ items: User[] }>("/api/admin/users"),
        apiFetch<UsageData>("/api/admin/usage"),
        apiFetch<AdminSettings>("/api/admin/settings"),
        apiFetch<{ items: AuditItem[] }>("/api/admin/audit-logs"),
      ]);
      setUsers(uRes.items);
      setUsage(useRes);
      setSettings(setRes);
      setAudits(audRes.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được dữ liệu quản trị.");
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiFetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newUser),
      });
      setNewUser({ username: "", full_name: "", password: "", role: "teacher" });
      setNotice("Đã tạo tài khoản mới.");
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lỗi tạo tài khoản.");
    }
  };

  const handleResetPassword = async (u: User) => {
    const pw = window.prompt(`Nhập mật khẩu mới cho ${u.username} (tối thiểu 6 ký tự):`);
    if (!pw) return;
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_password: pw }),
      });
      setNotice(`Đã đặt lại mật khẩu cho ${u.username}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lỗi đặt lại mật khẩu.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      const updated = await apiFetch<AdminSettings>("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          announcement: settings.announcement,
          max_active_jobs_per_user: settings.max_active_jobs_per_user,
          original_ttl_hours: settings.original_ttl_hours,
          output_ttl_days: settings.output_ttl_days,
        }),
      });
      setSettings(updated);
      setNotice("Đã lưu cấu hình hệ thống.");
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lỗi lưu cấu hình.");
    }
  };

  return (
    <div className="container">
      <h1>Quản trị hệ thống</h1>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}

      {settings && settings.config_warnings.length > 0 && (
        <div className="alert alert-warn">
          <strong>Cảnh báo cấu hình:</strong>
          <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
            {settings.config_warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="tabs">
        <button className={`tab-btn ${tab === "users" ? "active" : ""}`} onClick={() => setTab("users")}>
          Người dùng
        </button>
        <button className={`tab-btn ${tab === "usage" ? "active" : ""}`} onClick={() => setTab("usage")}>
          Mức dùng & Job lỗi
        </button>
        <button className={`tab-btn ${tab === "settings" ? "active" : ""}`} onClick={() => setTab("settings")}>
          Cấu hình & Lưu trữ
        </button>
        <button className={`tab-btn ${tab === "audit" ? "active" : ""}`} onClick={() => setTab("audit")}>
          Nhật ký kiểm tra ({audits.length})
        </button>
      </div>

      {tab === "users" && (
        <>
          <div className="card">
            <h2>Tạo tài khoản giáo viên</h2>
            <form onSubmit={handleCreateUser} className="row" style={{ alignItems: "flex-end" }}>
              <div>
                <label className="muted">Tên đăng nhập</label>
                <input
                  className="input"
                  required
                  value={newUser.username}
                  onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                />
              </div>
              <div>
                <label className="muted">Họ tên</label>
                <input
                  className="input"
                  value={newUser.full_name}
                  onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                />
              </div>
              <div>
                <label className="muted">Mật khẩu tạm</label>
                <input
                  className="input"
                  type="password"
                  required
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                />
              </div>
              <div>
                <label className="muted">Vai trò</label>
                <select
                  className="select"
                  value={newUser.role}
                  onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                >
                  <option value="teacher">Giáo viên</option>
                  <option value="admin">Quản trị viên</option>
                </select>
              </div>
              <button type="submit" className="btn btn-primary">
                Tạo tài khoản
              </button>
            </form>
          </div>

          <div className="card">
            <h2>Danh sách người dùng ({users.length})</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tên đăng nhập</th>
                    <th>Họ tên</th>
                    <th>Vai trò</th>
                    <th>Hành động</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.username}</strong></td>
                      <td>{u.full_name}</td>
                      <td>{ROLE_LABELS[u.role] || u.role}</td>
                      <td>
                        <button type="button" className="btn btn-sm" onClick={() => handleResetPassword(u)}>
                          Đặt lại MK
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "usage" && usage && (
        <>
          <div className="card">
            <h2>Tổng quan mức dùng & chi phí API nội bộ (chỉ quản trị viên thấy)</h2>
            <table className="data-table">
              <tbody>
                <tr>
                  <th>Tổng số tài liệu</th>
                  <td>{usage.summary.total_jobs}</td>
                </tr>
                <tr>
                  <th>Tổng số trang đã xử lý</th>
                  <td>{usage.summary.total_pages}</td>
                </tr>
                <tr>
                  <th>Chi phí API ước tính nội bộ</th>
                  <td>{usage.summary.total_cost_vnd.toLocaleString("vi-VN")} VND</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2>Chi tiết lượt gọi AI theo model và vai</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Vai</th>
                    <th>Số lượt</th>
                    <th>Token vào</th>
                    <th>Token ra</th>
                    <th>Chi phí ước tính (VND)</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.ai_calls_by_model.map((r, i) => (
                    <tr key={i}>
                      <td>{r.model}</td>
                      <td>{r.role}</td>
                      <td>{r.calls}</td>
                      <td>{r.input_tokens.toLocaleString("vi-VN")}</td>
                      <td>{r.output_tokens.toLocaleString("vi-VN")}</td>
                      <td>{r.cost_vnd.toLocaleString("vi-VN")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2>Tài liệu gặp lỗi ({usage.failed_jobs.length})</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tên tài liệu</th>
                    <th>Trạng thái</th>
                    <th>Lý do</th>
                    <th>Hành động</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.failed_jobs.map((j) => (
                    <tr key={j.id}>
                      <td>{j.title}</td>
                      <td><span className="badge badge-failed">{statusLabel(j.status)}</span></td>
                      <td className="muted">{j.error_message || "—"}</td>
                      <td>
                        <button type="button" className="btn btn-sm" onClick={() => onNavigate(`/jobs/${j.id}`)}>
                          Mở kiểm tra
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "settings" && settings && (
        <div className="card">
          <h2>Cấu hình vận hành nội bộ</h2>
          <form onSubmit={handleSaveSettings}>
            <div className="form-group">
              <label>Thông báo hệ thống (hiển thị trên Trang chủ của giáo viên)</label>
              <textarea
                className="textarea"
                value={settings.announcement}
                onChange={(e) => setSettings({ ...settings, announcement: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Số tài liệu xử lý đồng thời tối đa mỗi giáo viên</label>
              <input
                type="number"
                className="input"
                style={{ maxWidth: 160 }}
                min={1}
                max={50}
                value={settings.max_active_jobs_per_user}
                onChange={(e) =>
                  setSettings({ ...settings, max_active_jobs_per_user: Number(e.target.value) })
                }
              />
            </div>
            <div className="form-group">
              <label>Thời gian lưu tệp gốc tải lên (giờ)</label>
              <input
                type="number"
                className="input"
                style={{ maxWidth: 160 }}
                min={1}
                max={720}
                value={settings.original_ttl_hours}
                onChange={(e) =>
                  setSettings({ ...settings, original_ttl_hours: Number(e.target.value) })
                }
              />
            </div>
            <div className="form-group">
              <label>Thời gian lưu trang kết quả và tệp Word (ngày)</label>
              <input
                type="number"
                className="input"
                style={{ maxWidth: 160 }}
                min={1}
                max={365}
                value={settings.output_ttl_days}
                onChange={(e) =>
                  setSettings({ ...settings, output_ttl_days: Number(e.target.value) })
                }
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Lưu cấu hình
            </button>
          </form>
        </div>
      )}

      {tab === "audit" && (
        <div className="card">
          <div className="row-between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Nhật ký kiểm tra gần đây</h2>
            <button type="button" className="btn btn-sm" onClick={loadAll}>
              Làm mới
            </button>
          </div>
          {audits.length === 0 ? (
            <p className="muted">Chưa có bản ghi nhật ký nào.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Người thực hiện</th>
                    <th>Hành động</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {audits.map((a) => (
                    <tr key={a.id}>
                      <td>{formatDateTimeVN(a.created_at)}</td>
                      <td><strong>{a.actor || "—"}</strong></td>
                      <td>{ACTION_LABELS[a.action] || a.action}</td>
                      <td className="muted"><code>{JSON.stringify(a.detail)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
