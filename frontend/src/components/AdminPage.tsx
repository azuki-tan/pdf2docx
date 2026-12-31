import React, { useEffect, useState } from 'react';
import { RefreshCw, UserPlus } from 'lucide-react';
import {
  ApiError,
  apiFetch,
  AUDIT_LABELS,
  formatDateVi,
  ROLE_LABELS,
} from '../api';
import { StatusBadge } from './HomeAndDocuments';

interface AdminUserItem {
  id: string;
  username: string;
  full_name: string;
  role: string;
}

interface AdminUsageData {
  summary: {
    total_jobs: number;
    total_pages: number;
    total_cost_vnd: number;
  };
  ai_calls_by_model: Array<{
    model: string;
    role: string;
    calls: number;
    input_tokens: number;
    output_tokens: number;
    cost_vnd: number;
  }>;
  failed_jobs: Array<{
    id: string;
    title: string;
    status: string;
    error_message?: string | null;
  }>;
}

interface AdminSettingsData {
  announcement: string;
  max_active_jobs_per_user: number;
  original_ttl_hours: number;
  output_ttl_days: number;
  config_warnings: string[];
}

interface AuditLogItem {
  id: string;
  created_at: string;
  actor?: string | null;
  action: string;
  detail: any;
}

export const AdminPage: React.FC<{
  onNavigate: (path: string) => void;
}> = ({ onNavigate }) => {
  const [tab, setTab] = useState<'users' | 'usage' | 'settings' | 'audit'>('users');
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [usage, setUsage] = useState<AdminUsageData | null>(null);
  const [settings, setSettings] = useState<AdminSettingsData | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [newUser, setNewUser] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'teacher',
  });

  const loadAll = async () => {
    setError('');
    try {
      const [uRes, usRes, sRes, aRes] = await Promise.all([
        apiFetch<{ items: AdminUserItem[] }>('/api/admin/users'),
        apiFetch<AdminUsageData>('/api/admin/usage'),
        apiFetch<AdminSettingsData>('/api/admin/settings'),
        apiFetch<{ items: AuditLogItem[] }>('/api/admin/audit-logs'),
      ]);
      setUsers(uRes.items || []);
      setUsage(usRes);
      setSettings(sRes);
      setAuditLogs(aRes.items || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu quản trị.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newUser),
      });
      setNewUser({ username: '', full_name: '', password: '', role: 'teacher' });
      setOkMsg('Đã tạo tài khoản mới.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Lỗi tạo tài khoản.');
    }
  };

  const handleResetPassword = async (u: AdminUserItem) => {
    const nextPw = window.prompt(
      `Nhập mật khẩu mới cho ${u.username} (tối thiểu 6 ký tự):`
    );
    if (!nextPw) return;
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_password: nextPw }),
      });
      setOkMsg(`Đã đặt lại mật khẩu cho ${u.username}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Lỗi đặt lại mật khẩu.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError('');
    setOkMsg('');
    try {
      const updated = await apiFetch<AdminSettingsData>('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          announcement: settings.announcement,
          max_active_jobs_per_user: settings.max_active_jobs_per_user,
          original_ttl_hours: settings.original_ttl_hours,
          output_ttl_days: settings.output_ttl_days,
        }),
      });
      setSettings(updated);
      setOkMsg('Đã lưu cấu hình hệ thống.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Lỗi lưu cấu hình.');
    }
  };

  return (
    <div>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Quản trị hệ thống</h1>
          <p className="page-subtitle">
            Quản lý tài khoản giáo viên, theo dõi mức sử dụng AI, cấu hình lưu trữ và nhật ký hệ thống
          </p>
        </div>
      </div>

      {error && <div className="alert-banner alert-error">{error}</div>}
      {okMsg && <div className="alert-banner alert-ok">{okMsg}</div>}

      {settings && settings.config_warnings && settings.config_warnings.length > 0 && (
        <div className="alert-banner alert-warn">
          <strong>Cảnh báo cấu hình:</strong>
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            {settings.config_warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* All 4 Admin Tabs preserved 100% */}
      <div className="ui-tabs">
        <button
          type="button"
          className={`ui-tab-btn ${tab === 'users' ? 'active' : ''}`}
          onClick={() => setTab('users')}
        >
          Người dùng ({users.length})
        </button>
        <button
          type="button"
          className={`ui-tab-btn ${tab === 'usage' ? 'active' : ''}`}
          onClick={() => setTab('usage')}
        >
          Mức dùng &amp; Job lỗi
        </button>
        <button
          type="button"
          className={`ui-tab-btn ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          Cấu hình &amp; Lưu trữ
        </button>
        <button
          type="button"
          className={`ui-tab-btn ${tab === 'audit' ? 'active' : ''}`}
          onClick={() => setTab('audit')}
        >
          Nhật ký kiểm tra ({auditLogs.length})
        </button>
      </div>

      {/* TAB 1: USERS */}
      {tab === 'users' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="ui-card">
            <h2 style={{ margin: '0 0 14px', fontSize: 16 }}>Tạo tài khoản giáo viên / quản trị</h2>
            <form
              onSubmit={handleCreateUser}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 12,
                alignItems: 'end',
              }}
            >
              <div>
                <label className="field-label">Tên đăng nhập</label>
                <input
                  className="ui-input"
                  required
                  value={newUser.username}
                  onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Họ tên</label>
                <input
                  className="ui-input"
                  value={newUser.full_name}
                  onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Mật khẩu tạm</label>
                <input
                  type="password"
                  className="ui-input"
                  required
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Vai trò</label>
                <select
                  className="ui-select"
                  value={newUser.role}
                  onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                >
                  <option value="teacher">Giáo viên</option>
                  <option value="admin">Quản trị viên</option>
                </select>
              </div>
              <div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%', height: 40 }}>
                  <UserPlus size={16} />
                  <span>Tạo tài khoản</span>
                </button>
              </div>
            </form>
          </div>

          <div className="ui-card-flush">
            <div className="card-toolbar">
              <h2 className="card-toolbar-title">Danh sách người dùng ({users.length})</h2>
            </div>
            <div className="table-scroll">
              <table className="clean-table">
                <thead>
                  <tr>
                    <th>Tên đăng nhập</th>
                    <th>Họ tên</th>
                    <th>Vai trò</th>
                    <th style={{ textAlign: 'right' }}>Hành động</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.username}</strong>
                      </td>
                      <td>{u.full_name || '—'}</td>
                      <td>
                        <span className="status-badge status-queued">
                          {ROLE_LABELS[u.role] || u.role}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleResetPassword(u)}
                        >
                          Đặt lại MK
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USAGE & FAILED JOBS */}
      {tab === 'usage' && usage && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="stats-grid" style={{ marginBottom: 0 }}>
            <div className="stat-card">
              <div className="stat-label">Tổng số tài liệu</div>
              <div className="stat-value">{usage.summary.total_jobs}</div>
              <div className="stat-caption">Toàn hệ thống</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Tổng số trang đã xử lý</div>
              <div className="stat-value">{usage.summary.total_pages}</div>
              <div className="stat-caption">PDF &amp; ảnh đề thi</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Chi phí API ước tính nội bộ</div>
              <div className="stat-value">
                {usage.summary.total_cost_vnd.toLocaleString('vi-VN')} ₫
              </div>
              <div className="stat-caption">Chỉ quản trị viên thấy</div>
            </div>
          </div>

          <div className="ui-card-flush">
            <div className="card-toolbar">
              <h2 className="card-toolbar-title">Chi tiết lượt gọi AI theo model và vai</h2>
            </div>
            <div className="table-scroll">
              <table className="clean-table">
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
                  {usage.ai_calls_by_model.map((row, idx) => (
                    <tr key={idx}>
                      <td>
                        <strong>{row.model}</strong>
                      </td>
                      <td>{row.role}</td>
                      <td>{row.calls}</td>
                      <td>{row.input_tokens.toLocaleString('vi-VN')}</td>
                      <td>{row.output_tokens.toLocaleString('vi-VN')}</td>
                      <td>{row.cost_vnd.toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ui-card-flush">
            <div className="card-toolbar">
              <h2 className="card-toolbar-title">
                Tài liệu gặp lỗi ({usage.failed_jobs.length})
              </h2>
            </div>
            {usage.failed_jobs.length === 0 ? (
              <div style={{ padding: '22px', color: 'var(--text-muted)' }}>
                Không có tài liệu lỗi nào.
              </div>
            ) : (
              <div className="table-scroll">
                <table className="clean-table">
                  <thead>
                    <tr>
                      <th>Tên tài liệu</th>
                      <th>Trạng thái</th>
                      <th>Lý do</th>
                      <th style={{ textAlign: 'right' }}>Hành động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.failed_jobs.map((fj) => (
                      <tr key={fj.id}>
                        <td className="doc-title-cell">
                          <span className="doc-title-ellipsis" title={fj.title}>
                            {fj.title}
                          </span>
                        </td>
                        <td>
                          <StatusBadge status={fj.status} />
                        </td>
                        <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                          {fj.error_message || '—'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onNavigate(`/jobs/${fj.id}`)}
                          >
                            Mở kiểm tra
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
      )}

      {/* TAB 3: SETTINGS & STORAGE */}
      {tab === 'settings' && settings && (
        <div className="ui-card" style={{ maxWidth: 680 }}>
          <h2 style={{ margin: '0 0 16px', fontSize: 16 }}>Cấu hình vận hành nội bộ</h2>
          <form onSubmit={handleSaveSettings}>
            <div className="field-group">
              <label className="field-label">
                Thông báo hệ thống (hiển thị trên Trang chủ của giáo viên)
              </label>
              <textarea
                className="ui-textarea"
                value={settings.announcement}
                onChange={(e) =>
                  setSettings({ ...settings, announcement: e.target.value })
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">
                Số tài liệu xử lý đồng thời tối đa mỗi giáo viên
              </label>
              <input
                type="number"
                className="ui-input"
                style={{ maxWidth: 180 }}
                min={1}
                max={50}
                value={settings.max_active_jobs_per_user}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    max_active_jobs_per_user: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">
                Thời gian lưu tệp gốc tải lên (giờ)
              </label>
              <input
                type="number"
                className="ui-input"
                style={{ maxWidth: 180 }}
                min={1}
                max={720}
                value={settings.original_ttl_hours}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    original_ttl_hours: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">
                Thời gian lưu trang kết quả và tệp Word (ngày)
              </label>
              <input
                type="number"
                className="ui-input"
                style={{ maxWidth: 180 }}
                min={1}
                max={365}
                value={settings.output_ttl_days}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    output_ttl_days: Number(e.target.value),
                  })
                }
              />
            </div>

            <button type="submit" className="btn btn-primary btn-lg">
              Lưu cấu hình
            </button>
          </form>
        </div>
      )}

      {/* TAB 4: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="ui-card-flush">
          <div className="card-toolbar">
            <h2 className="card-toolbar-title">Nhật ký kiểm tra gần đây</h2>
            <button type="button" className="btn btn-sm" onClick={loadAll}>
              <RefreshCw size={14} />
              <span>Làm mới</span>
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <div style={{ padding: 24, color: 'var(--text-muted)' }}>
              Chưa có bản ghi nhật ký nào.
            </div>
          ) : (
            <div className="table-scroll">
              <table className="clean-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Người thực hiện</th>
                    <th>Hành động</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                        {formatDateVi(log.created_at)}
                      </td>
                      <td>
                        <strong>{log.actor || '—'}</strong>
                      </td>
                      <td>{AUDIT_LABELS[log.action] || log.action}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
                        <code>{JSON.stringify(log.detail)}</code>
                      </td>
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
