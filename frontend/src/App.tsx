import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, PublicSystemInfo, UserProfile } from './api';
import { AppShell, BreadcrumbConfig, LoginPage } from './components/AppShell';
import { DocumentsPage, HomePage } from './components/HomeAndDocuments';
import { CreateJobPage } from './components/CreateJobPage';
import { JobWorkspacePage } from './components/JobWorkspacePage';
import { AdminPage } from './components/AdminPage';

export const App: React.FC = () => {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [configWarnings, setConfigWarnings] = useState<string[] | undefined>(undefined);
  const [sysInfo, setSysInfo] = useState<PublicSystemInfo>({
    app_name: 'Chuyển đề sang Word',
    announcement: '',
    max_file_mb: 50,
    max_pages_per_job: 200,
  });
  const [bootLoading, setBootLoading] = useState<boolean>(true);
  const [totalDocsCount, setTotalDocsCount] = useState<number | null>(null);
  const [jobContext, setJobContext] = useState<{
    mode: 'processing' | 'editor';
    title: string;
  }>({ mode: 'editor', title: 'Chi tiết tài liệu' });

  const navigate = useCallback((nextPath: string) => {
    window.history.pushState({}, '', nextPath);
    setPath(nextPath);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const pub = await apiFetch<PublicSystemInfo>('/api/system/public');
      setSysInfo(pub);
      document.title = pub.app_name || 'Chuyển đề sang Word';
    } catch {
      // ignore public endpoint error
    }
    try {
      const me = await apiFetch<{
        user: UserProfile;
        announcement?: string;
        config_warnings?: string[];
      }>('/api/me');
      setUser(me.user);
      setAnnouncement(me.announcement || '');
      setConfigWarnings(me.config_warnings);
      // Load document count for sidebar pill
      apiFetch<{ items: any[]; total?: number }>('/api/jobs?scope=mine&page=1&page_size=50')
        .then((res) => {
          setTotalDocsCount(
            typeof res.total === 'number' ? res.total : res.items?.length ?? null
          );
        })
        .catch(() => {});
    } catch {
      setUser(null);
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setUser(null);
    navigate('/');
  };

  const handleJobBreadcrumb = useCallback(
    (mode: 'processing' | 'editor', title: string) => {
      setJobContext((prev) =>
        prev.mode === mode && prev.title === title ? prev : { mode, title }
      );
    },
    []
  );

  const jobPageMatch = path.match(/^\/jobs\/([^/]+)\/pages\/(\d+)$/);
  const jobMatch = path.match(/^\/jobs\/([^/]+)$/);
  const isJobRoute = Boolean(jobPageMatch || jobMatch);

  const breadcrumb: BreadcrumbConfig = useMemo(() => {
    if (isJobRoute) {
      if (jobContext.mode === 'processing') {
        return {
          parentLabel: 'Tạo mới',
          parentHref: '/new',
          showBackArrow: false,
          currentLabel: 'Đang xử lý tài liệu',
        };
      }
      return {
        parentLabel: 'Tài liệu của tôi',
        parentHref: '/documents',
        showBackArrow: true,
        currentLabel: jobContext.title || 'Chi tiết tài liệu',
      };
    }
    if (path === '/new') {
      return {
        parentLabel: 'Tạo mới',
        parentHref: '/new',
        currentLabel: 'Tạo tài liệu mới',
      };
    }
    if (path === '/documents') {
      return {
        parentLabel: 'Tài liệu của tôi',
        parentHref: '/documents',
        currentLabel: 'Danh sách tài liệu',
      };
    }
    if (path === '/admin') {
      return {
        parentLabel: 'Quản trị',
        parentHref: '/admin',
        currentLabel: 'Quản trị hệ thống',
      };
    }
    return {
      parentLabel: 'Trang chủ',
      parentHref: '/',
      currentLabel: 'Tổng quan',
    };
  }, [path, isJobRoute, jobContext]);

  if (bootLoading) {
    return (
      <div className="login-screen">
        <div style={{ color: 'var(--text-muted)', fontSize: 14.5 }}>
          Đang tải hệ thống...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        appName={sysInfo.app_name}
        allowRegistration={Boolean(sysInfo.allow_registration)}
        googleSsoEnabled={Boolean(sysInfo.google_sso_enabled)}
        turnstileSiteKey={sysInfo.turnstile_site_key || ''}
        onLogin={async (loggedInUser) => {
          setUser(loggedInUser);
          await loadBootstrap();
          navigate('/');
        }}
      />
    );
  }

  const wide = isJobRoute && jobContext.mode === 'editor';

  return (
    <AppShell
      appName={sysInfo.app_name}
      currentPath={path}
      user={user}
      totalDocsCount={totalDocsCount}
      announcement={announcement}
      configWarnings={configWarnings}
      breadcrumb={breadcrumb}
      onNavigate={navigate}
      onLogout={handleLogout}
      wide={wide}
    >
      {jobPageMatch ? (
        <JobWorkspacePage
          jobId={jobPageMatch[1]}
          initialPageIndex={Math.max(0, Number(jobPageMatch[2]) - 1)}
          onBreadcrumbChange={handleJobBreadcrumb}
        />
      ) : jobMatch ? (
        <JobWorkspacePage
          jobId={jobMatch[1]}
          onBreadcrumbChange={handleJobBreadcrumb}
        />
      ) : path === '/new' ? (
        <CreateJobPage
          maxFileMb={sysInfo.max_file_mb}
          maxPages={sysInfo.max_pages_per_job}
          onCreated={(id) => {
            setTotalDocsCount((c) => (typeof c === 'number' ? c + 1 : c));
            navigate(`/jobs/${id}`);
          }}
        />
      ) : path === '/documents' ? (
        <DocumentsPage
          user={user}
          onNavigate={navigate}
          onTotalCountLoaded={setTotalDocsCount}
        />
      ) : path === '/admin' && user.role === 'admin' ? (
        <AdminPage onNavigate={navigate} />
      ) : (
        <HomePage
          announcement={announcement}
          configWarnings={configWarnings}
          onNavigate={navigate}
          onTotalCountLoaded={setTotalDocsCount}
        />
      )}
    </AppShell>
  );
};
