import React, { useEffect, useState } from 'react';
import {
  ApiError,
  apiFetch,
  AUDIT_LABELS,
  formatDateVi,
  formatVnd,
  ROLE_LABELS,
  UserProfile,
} from '../api';

export const ProfileModal: React.FC<{
  user: UserProfile;
  onClose: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogoutAll: () => void;
  onGoBilling: () => void;
  onToast: (msg: string) => void;
}> = ({ user, onClose, onUserUpdated, onLogoutAll, onGoBilling, onToast }) => {
  const [tab, setTab] = useState<'profile' | 'security'>('profile');
  const [fullName, setFullName] = useState(user.full_name || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  const [sessionsData, setSessionsData] = useState<{
    active_sessions_count: number;
    login_history: Array<{ id: string; action: string; created_at: string | null }>;
  } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (tab === 'security' && !sessionsData) {
      apiFetch<any>('/api/me/sessions')
        .then(setSessionsData)
        .catch(() => {});
    }
  }, [tab, sessionsData]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/me/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName.trim() }),
      });
      onUserUpdated(res.user);
      onToast('Đã cập nhật hồ sơ cá nhân.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không cập nhật được hồ sơ.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 6) {
      setError('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setSavingPwd(true);
    try {
      await apiFetch('/api/me/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onToast('Đổi mật khẩu thành công.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không đổi được mật khẩu.');
    } finally {
      setSavingPwd(false);
    }
  };

  const handleLogoutAll = async () => {
    try {
      await apiFetch('/api/me/logout-all', { method: 'POST' });
      onLogoutAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể đăng xuất tất cả thiết bị.');
    }
  };

  const initials = (user.full_name || user.username || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(15, 23, 42, 0.48)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="ui-moi-card"
        style={{
          width: '100%',
          maxWidth: 520,
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: 22,
          background: '#ffffff',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#0f172a' }}>Hồ sơ cá nhân</h3>
          <button
            type="button"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', fontSize: 20, cursor: 'pointer', color: '#647471' }}
          >
            ×
          </button>
        </div>

        {/* User summary banner */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 14,
            borderRadius: 12,
            border: '1px solid #e2eae7',
            background: '#f8fbfa',
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="ui-moi-avatar" style={{ width: 44, height: 44, fontSize: 16 }}>
              {initials}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>
                {user.full_name || user.username}
              </div>
              <div style={{ fontSize: 12.5, color: '#647471' }}>
                {user.email || user.username}
              </div>
            </div>
          </div>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: '#0f172a',
              color: '#ffffff',
            }}
          >
            {ROLE_LABELS[user.role] || user.role}
          </span>
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 6,
            padding: 4,
            borderRadius: 10,
            background: '#f1f5f9',
            marginBottom: 16,
          }}
        >
          <button
            type="button"
            onClick={() => {
              setTab('profile');
              setError('');
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: 'none',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: 13.5,
              background: tab === 'profile' ? '#ffffff' : 'transparent',
              color: tab === 'profile' ? '#0f172a' : '#647471',
              boxShadow: tab === 'profile' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
            }}
          >
            Cá nhân
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('security');
              setError('');
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: 'none',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: 13.5,
              background: tab === 'security' ? '#ffffff' : 'transparent',
              color: tab === 'security' ? '#0f172a' : '#647471',
              boxShadow: tab === 'security' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
            }}
          >
            Bảo mật
          </button>
        </div>

        {error && (
          <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#fef2f2', color: '#b91c1c', fontSize: 13 }}>
            {error}
          </div>
        )}

        {tab === 'profile' ? (
          <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                Họ và tên
              </label>
              <input
                className="ui-moi-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                  Tên đăng nhập
                </label>
                <input className="ui-moi-input" value={user.username} disabled />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                  Email
                </label>
                <input className="ui-moi-input" value={user.email || 'Chưa cập nhật'} disabled />
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '12px 14px',
                borderRadius: 10,
                background: '#f0fdfa',
                border: '1px solid #ccfbf1',
              }}
            >
              <div>
                <div style={{ fontSize: 12, color: '#0f766e', fontWeight: 600 }}>Số dư ví hiện tại</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#0f766e' }}>
                  {formatVnd(user.balance_vnd || 0)}
                </div>
              </div>
              <button
                type="button"
                className="ui-moi-btn ui-moi-btn-primary"
                style={{ height: 34 }}
                onClick={() => {
                  onClose();
                  onGoBilling();
                }}
              >
                + Nạp tiền
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button type="button" className="ui-moi-btn ui-moi-btn-outline" onClick={onClose}>
                Đóng
              </button>
              <button type="submit" className="ui-moi-btn ui-moi-btn-primary" disabled={savingProfile}>
                {savingProfile ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <form
              onSubmit={handleChangePassword}
              style={{ padding: 14, borderRadius: 10, border: '1px solid #e2eae7', display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>Đổi mật khẩu</div>
              <input
                type="password"
                className="ui-moi-input"
                placeholder="Mật khẩu hiện tại"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
              <input
                type="password"
                className="ui-moi-input"
                placeholder="Mật khẩu mới (tối thiểu 6 ký tự)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={6}
                required
              />
              <input
                type="password"
                className="ui-moi-input"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={6}
                required
              />
              <button type="submit" className="ui-moi-btn ui-moi-btn-primary" disabled={savingPwd}>
                {savingPwd ? 'Đang đổi mật khẩu...' : 'Cập nhật mật khẩu'}
              </button>
            </form>

            <div style={{ padding: 14, borderRadius: 10, border: '1px solid #e2eae7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>Thiết bị &amp; lịch sử đăng nhập</div>
                <div style={{ fontSize: 12, color: '#647471' }}>
                  Đang có {sessionsData?.active_sessions_count ?? '—'} phiên hoạt động
                </div>
              </div>
              <button
                type="button"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 32 }}
                onClick={() => setShowHistory((v) => !v)}
              >
                {showHistory ? 'Ẩn lịch sử' : 'Xem lịch sử'}
              </button>
            </div>

            {showHistory && sessionsData?.login_history && (
              <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid #e2eae7', borderRadius: 8, padding: 8, fontSize: 12.5 }}>
                {sessionsData.login_history.map((h) => (
                  <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 6px', borderBottom: '1px solid #f1f5f9' }}>
                    <span>{AUDIT_LABELS[h.action] || h.action}</span>
                    <span style={{ color: '#647471' }}>{formatDateVi(h.created_at)}</span>
                  </div>
                ))}
              </div>
            )}

            <div style={{ padding: 14, borderRadius: 10, border: '1px solid #fecaca', background: '#fef2f2', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: '#991b1b' }}>Đăng xuất tất cả thiết bị</div>
                <div style={{ fontSize: 12, color: '#7f1d1d' }}>
                  Thu hồi toàn bộ phiên đăng nhập đang mở trên mọi trình duyệt.
                </div>
              </div>
              <button
                type="button"
                className="ui-moi-btn ui-moi-btn-outline"
                style={{ height: 32, color: '#b91c1c', borderColor: '#fca5a5', whiteSpace: 'nowrap' }}
                onClick={handleLogoutAll}
              >
                Đăng xuất tất cả
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
