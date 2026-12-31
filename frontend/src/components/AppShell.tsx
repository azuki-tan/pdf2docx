import React, { useEffect, useRef, useState } from 'react';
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

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          language?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TurnstileWidget: React.FC<{
  siteKey: string;
  resetKey: number;
  onToken: (token: string) => void;
}> = ({ siteKey, resetKey, onToken }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: 'light',
        language: 'vi',
        callback: (token: string) => onToken(token),
        'expired-callback': () => onToken(''),
        'error-callback': () => onToken(''),
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existing = document.getElementById('cf-turnstile-script') as HTMLScriptElement | null;
      if (!existing) {
        const script = document.createElement('script');
        script.id = 'cf-turnstile-script';
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        document.head.appendChild(script);
      } else {
        const timer = window.setInterval(() => {
          if (window.turnstile) {
            window.clearInterval(timer);
            renderWidget();
          }
        }, 150);
        return () => {
          cancelled = true;
          window.clearInterval(timer);
        };
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, resetKey]);

  if (!siteKey) return null;
  return (
    <div style={{ margin: '12px 0 14px', display: 'flex', justifyContent: 'center' }}>
      <div ref={containerRef} />
    </div>
  );
};

export const LoginPage: React.FC<{
  appName: string;
  allowRegistration?: boolean;
  googleSsoEnabled?: boolean;
  turnstileSiteKey?: string;
  onLogin: (user: UserProfile) => void;
}> = ({
  appName,
  allowRegistration = false,
  googleSsoEnabled = false,
  turnstileSiteKey = '',
  onLogin,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    if (authError) {
      setError(authError);
      params.delete('auth_error');
      const next = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (next ? `?${next}` : ''));
    }
  }, []);

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
    setTurnstileToken('');
    setTurnstileResetKey((k) => k + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (mode === 'register') {
      if (password.length < 6) {
        setError('Mật khẩu phải có ít nhất 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Mật khẩu nhập lại không khớp.');
        return;
      }
    }

    if (turnstileSiteKey && !turnstileToken) {
      setError('Vui lòng hoàn thành xác minh bảo mật Cloudflare trước khi tiếp tục.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            password,
            turnstile_token: turnstileToken || undefined,
          }),
        });
        onLogin(res.user);
      } else {
        const res = await apiFetch<{ user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: fullName.trim(),
            email: email.trim(),
            password,
            turnstile_token: turnstileToken || undefined,
          }),
        });
        onLogin(res.user);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : mode === 'login'
          ? 'Không thể đăng nhập lúc này.'
          : 'Không thể đăng ký tài khoản lúc này.'
      );
      if (turnstileSiteKey) {
        setTurnstileToken('');
        setTurnstileResetKey((k) => k + 1);
      }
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

        <p style={{ margin: '0 0 18px', fontSize: 13.5, color: 'var(--text-muted)' }}>
          Chuyển đề PDF/ảnh sang file Word sửa được công thức Toán, bảng biểu và hình vẽ.
        </p>

        {allowRegistration && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              padding: 4,
              borderRadius: 10,
              background: 'var(--surface-2, #f1f5f9)',
              marginBottom: 16,
            }}
          >
            <button
              type="button"
              onClick={() => switchMode('login')}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: 'none',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: 13.5,
                background: mode === 'login' ? '#ffffff' : 'transparent',
                color: mode === 'login' ? 'var(--text-strong)' : 'var(--text-muted)',
                boxShadow: mode === 'login' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
              }}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: 'none',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: 13.5,
                background: mode === 'register' ? '#ffffff' : 'transparent',
                color: mode === 'register' ? 'var(--text-strong)' : 'var(--text-muted)',
                boxShadow: mode === 'register' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
              }}
            >
              Đăng ký
            </button>
          </div>
        )}

        {error && <div className="alert-banner alert-error">{error}</div>}

        {googleSsoEnabled && (
          <>
            <a
              href="/api/auth/google/login"
              className="btn btn-secondary btn-lg"
              style={{
                width: '100%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                textDecoration: 'none',
                fontWeight: 600,
                marginBottom: 14,
              }}
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{mode === 'register' ? 'Đăng ký nhanh bằng Google' : 'Đăng nhập bằng Google'}</span>
            </a>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginBottom: 14,
                color: 'var(--text-muted)',
                fontSize: 12.5,
              }}
            >
              <span style={{ flex: 1, height: 1, background: 'var(--border, #e2e8f0)' }} />
              <span>hoặc dùng tài khoản</span>
              <span style={{ flex: 1, height: 1, background: 'var(--border, #e2e8f0)' }} />
            </div>
          </>
        )}

        <form onSubmit={handleSubmit}>
          {mode === 'login' ? (
            <div className="field-group">
              <label className="field-label" htmlFor="login-username">
                Tên đăng nhập hoặc Email
              </label>
              <input
                id="login-username"
                className="ui-input"
                autoComplete="username"
                placeholder="Nhập tên đăng nhập hoặc email"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
          ) : (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="register-fullname">
                  Họ và tên
                </label>
                <input
                  id="register-fullname"
                  className="ui-input"
                  autoComplete="name"
                  placeholder="Nguyễn Văn A"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="register-email">
                  Email
                </label>
                <input
                  id="register-email"
                  type="email"
                  className="ui-input"
                  autoComplete="email"
                  placeholder="ten@truong.edu.vn"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            </>
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="login-password">
              Mật khẩu
            </label>
            <input
              id="login-password"
              type="password"
              className="ui-input"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'login' ? 'Nhập mật khẩu' : 'Tối thiểu 6 ký tự'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === 'register' ? 6 : 1}
              required
            />
          </div>

          {mode === 'register' && (
            <div className="field-group">
              <label className="field-label" htmlFor="register-confirm-password">
                Nhập lại mật khẩu
              </label>
              <input
                id="register-confirm-password"
                type="password"
                className="ui-input"
                autoComplete="new-password"
                placeholder="Nhập lại mật khẩu"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={6}
                required
              />
            </div>
          )}

          <TurnstileWidget
            siteKey={turnstileSiteKey}
            resetKey={turnstileResetKey}
            onToken={setTurnstileToken}
          />

          <button
            type="submit"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 4 }}
            disabled={loading}
          >
            {loading
              ? mode === 'login'
                ? 'Đang đăng nhập...'
                : 'Đang tạo tài khoản...'
              : mode === 'login'
              ? 'Đăng nhập'
              : 'Tạo tài khoản'}
          </button>
        </form>
      </div>
    </div>
  );
};
