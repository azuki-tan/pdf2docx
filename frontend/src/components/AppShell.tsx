import React, { useState } from 'react';
import {
  FileText,
  Home,
  FolderOpen,
  FilePlus2,
  Settings,
  LogOut,
  Menu,
  X,
  Bell,
  CircleUserRound,
  ArrowLeft,
} from 'lucide-react';
import { ApiError, apiFetch, ROLE_LABELS, UserProfile } from '../api';

export interface BreadcrumbConfig {
  parentLabel: string;
  parentHref?: string;
  showBackArrow?: boolean;
  currentLabel: string;
}

interface AppShellProps {
  appName: string;
  currentPath: string;
  user: UserProfile;
  totalDocsCount: number | null;
  announcement: string;
  configWarnings?: string[];
  breadcrumb: BreadcrumbConfig;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  wide?: boolean;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  appName,
  currentPath,
  user,
  totalDocsCount,
  announcement,
  configWarnings,
  breadcrumb,
  onNavigate,
  onLogout,
  wide = false,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const go = (path: string) => {
    setDrawerOpen(false);
    onNavigate(path);
  };

  const isJobProcessingOrNew = currentPath === '/new';
  const isDocs =
    currentPath === '/documents' ||
    (currentPath.startsWith('/jobs/') && breadcrumb.showBackArrow);
  const isJobActiveNew =
    currentPath.startsWith('/jobs/') && !breadcrumb.showBackArrow;

  const hasNotif = Boolean(announcement) || Boolean(configWarnings && configWarnings.length > 0);
  const initials = (user.full_name || user.username || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

  return (
    <div className="app-layout">
      <div
        className={`sidebar-backdrop ${drawerOpen ? 'open' : ''}`}
        onClick={() => setDrawerOpen(false)}
      />

      <aside className={`sidebar ${drawerOpen ? 'open' : ''}`} aria-label="Thanh điều hướng chính">
        <div className="sidebar-brand">
          <div className="sidebar-brand-left" onClick={() => go('/')}>
            <span className="brand-icon-box">
              <FileText size={16} strokeWidth={2} />
            </span>
            <span className="brand-title">{appName || 'Chuyển đề sang Word'}</span>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            aria-label="Đóng menu"
            onClick={() => setDrawerOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <button
            type="button"
            className={`sidebar-link ${currentPath === '/' ? 'active' : ''}`}
            onClick={() => go('/')}
          >
            <span className="sidebar-link-main">
              <Home size={18} strokeWidth={1.85} />
              <span>Trang chủ</span>
            </span>
          </button>

          <button
            type="button"
            className={`sidebar-link ${isDocs ? 'active' : ''}`}
            onClick={() => go('/documents')}
          >
            <span className="sidebar-link-main">
              <FolderOpen size={18} strokeWidth={1.85} />
              <span>Tài liệu của tôi</span>
            </span>
            {totalDocsCount !== null && (
              <span className="sidebar-count-pill">{totalDocsCount}</span>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-link ${isJobProcessingOrNew || isJobActiveNew ? 'active' : ''}`}
            onClick={() => go('/new')}
          >
            <span className="sidebar-link-main">
              <FilePlus2 size={18} strokeWidth={1.85} />
              <span>Tạo mới</span>
            </span>
          </button>

          {user.role === 'admin' && (
            <button
              type="button"
              className={`sidebar-link ${currentPath === '/admin' ? 'active' : ''}`}
              onClick={() => go('/admin')}
            >
              <span className="sidebar-link-main">
                <Settings size={18} strokeWidth={1.85} />
                <span>Quản trị</span>
              </span>
            </button>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="user-avatar" aria-hidden="true">
              {initials || 'U'}
            </div>
            <div className="user-meta">
              <div className="user-name" title={user.full_name || user.username}>
                {user.full_name || user.username}
              </div>
              <div className="user-sub" title={user.email || `${user.username}@hethong.vn`}>
                {user.email || `${user.username}@hethong.vn`}
              </div>
            </div>
          </div>

          <button type="button" className="logout-btn" onClick={onLogout}>
            <LogOut size={16} strokeWidth={1.85} />
            <span>Đăng xuất</span>
          </button>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar-header">
          <div className="topbar-left">
            <button
              type="button"
              className="hamburger-btn"
              aria-label="Mở menu điều hướng"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={18} />
            </button>

            <div className="breadcrumb">
              <button
                type="button"
                className="breadcrumb-parent"
                onClick={() => breadcrumb.parentHref && go(breadcrumb.parentHref)}
              >
                {breadcrumb.showBackArrow && <ArrowLeft size={15} strokeWidth={2} />}
                <span>{breadcrumb.parentLabel}</span>
              </button>
              <span className="breadcrumb-sep">/</span>
              <span className="breadcrumb-current" title={breadcrumb.currentLabel}>
                {breadcrumb.currentLabel}
              </span>
            </div>
          </div>

          <div className="topbar-right">
            <div className="role-chip">
              <CircleUserRound size={17} strokeWidth={1.8} />
              <span>{ROLE_LABELS[user.role] || user.role}</span>
            </div>

            <button
              type="button"
              className="icon-bell-btn"
              aria-label="Thông báo hệ thống"
              onClick={() => setNotifOpen((o) => !o)}
            >
              <Bell size={17} strokeWidth={1.8} />
              {hasNotif && <span className="bell-dot" />}
            </button>

            {notifOpen && (
              <div className="notif-popover">
                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>
                  Thông báo hệ thống
                </div>
                {announcement ? (
                  <p style={{ margin: '0 0 8px', fontSize: 13, whiteSpace: 'pre-wrap' }}>
                    {announcement}
                  </p>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    Không có thông báo mới.
                  </p>
                )}
                {configWarnings && configWarnings.length > 0 && (
                  <div className="alert-banner alert-warn" style={{ marginTop: 8, marginBottom: 0 }}>
                    <strong>Cảnh báo cấu hình:</strong>
                    <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                      {configWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className={wide ? 'page-content-wide' : 'page-content'}>{children}</main>
      </div>
    </div>
  );
};

export const LoginPage: React.FC<{
  appName: string;
  onLogin: (user: UserProfile) => void;
}> = ({ appName, onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể đăng nhập lúc này.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-screen">
      <div className="login-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <span className="brand-icon-box" style={{ width: 34, height: 34 }}>
            <FileText size={18} strokeWidth={2} />
          </span>
          <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--text-strong)' }}>
            {appName || 'Chuyển đề sang Word'}
          </span>
        </div>

        <p style={{ margin: '0 0 20px', fontSize: 13.5, color: 'var(--text-muted)' }}>
          Hệ thống nội bộ nhà trường. Đăng nhập bằng tài khoản được cấp để chuyển đề PDF/ảnh sang Word sửa được.
        </p>

        {error && <div className="alert-banner alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field-group">
            <label className="field-label" htmlFor="login-username">
              Tên đăng nhập
            </label>
            <input
              id="login-username"
              className="ui-input"
              autoComplete="username"
              placeholder="Nhập tên đăng nhập"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="login-password">
              Mật khẩu
            </label>
            <input
              id="login-password"
              type="password"
              className="ui-input"
              autoComplete="current-password"
              placeholder="Nhập mật khẩu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 4 }}
            disabled={loading}
          >
            {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </div>
  );
};
