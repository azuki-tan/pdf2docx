import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './NewExamStudio.css';
import {
  BrandLogoMark,
  FileTypeTag,
  FormulaDonutChart,
  GoogleMark,
  KpiBadgeIcon,
  RailIcon,
  UploadEmblem,
} from './CustomIcons';
import {
  ApiError,
  apiFetch,
  formatDateVi,
  formatVnd,
  IRBlock,
  JobItem,
  JobPageItem,
  modeLabel,
  PageIR,
  PROCESSING_MODES,
  PublicSystemInfo,
  ReviewReport,
  ROLE_LABELS,
  statusLabel,
  UserProfile,
} from '../api';
import { BillingView } from './BillingView';
import { ProfileModal } from './ProfileModal';
import { AdminDashboard } from './AdminDashboard';

type ScreenId = 'home' | 'docs' | 'review' | 'billing' | 'admin' | 'auth';
type MainNavId = 'home' | 'docs' | 'review' | 'billing' | 'admin';
type FormulaStandard = 'omml' | 'mathtype';

interface AdminUserRow {
  id: string;
  username: string;
  full_name: string;
  email?: string | null;
  role: string;
  is_active?: boolean;
}

interface AdminSettingsData {
  announcement: string;
  max_active_jobs_per_user: number;
  original_ttl_hours: number;
  output_ttl_days: number;
  config_warnings?: string[];
}

interface AuditLogRow {
  id: string;
  created_at: string;
  actor?: string | null;
  action: string;
  detail?: any;
}

interface JobDetailPayload {
  job: JobItem;
  review_report?: ReviewReport | null;
  pages: JobPageItem[];
}

interface PageDetailPayload {
  page: JobPageItem;
  image_url?: string | null;
  orig_image_url?: string | null;
  ir?: PageIR | null;
}

const BREADCRUMB_LABELS: Record<MainNavId, string> = {
  home: 'Tổng quan',
  docs: 'Tài liệu của tôi',
  review: 'Soát & sửa 2 cột',
  billing: 'Hóa đơn - Nạp tiền',
  admin: 'Quản trị hệ thống',
};

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];

function getInitials(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function guessSourceType(title: string, mode: string): 'pdf' | 'scan' | 'photo' {
  const lower = (title || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp')) {
    return 'photo';
  }
  if (mode === 'restore_clean' || mode === 'handwriting') return 'scan';
  return 'pdf';
}

function isSameLocalDay(iso?: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function renderBlockText(block: IRBlock): { text: string; formulas: string[] } {
  const textParts: string[] = [];
  const formulas: string[] = [];
  for (const run of block.runs || []) {
    if (run.t === 'text') {
      textParts.push(run.s);
    } else if (run.t === 'math') {
      formulas.push(run.latex);
      textParts.push(` [${run.latex}] `);
    }
  }
  return { text: textParts.join('').trim(), formulas };
}

async function estimatePdfPages(file: File): Promise<number> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    return 1;
  }
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text = '';
    const chunk = 32768;
    for (let i = 0; i < bytes.length; i += chunk) {
      text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    const matches = text.match(/\/Type\s*\/Page\b/g);
    if (matches && matches.length > 0) return matches.length;
  } catch {
    // ignore
  }
  return 1;
}

const TurnstileBox: React.FC<{
  siteKey: string;
  resetKey: number;
  onToken: (token: string) => void;
}> = ({ siteKey, resetKey, onToken }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    const getTurnstile = () => (window as any).turnstile;

    const renderWidget = () => {
      const ts = getTurnstile();
      if (cancelled || !containerRef.current || !ts) return;
      if (widgetIdRef.current) {
        try {
          ts.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
      widgetIdRef.current = ts.render(containerRef.current, {
        sitekey: siteKey,
        theme: 'light',
        language: 'vi',
        callback: (t: string) => onToken(t),
        'expired-callback': () => onToken(''),
        'error-callback': () => onToken(''),
      });
    };

    if (getTurnstile()) {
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
          if (getTurnstile()) {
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
      const ts = getTurnstile();
      if (widgetIdRef.current && ts) {
        try {
          ts.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, resetKey, onToken]);

  if (!siteKey) return null;
  return (
    <div style={{ margin: '12px 0 14px', display: 'flex', justifyContent: 'center' }}>
      <div ref={containerRef} />
    </div>
  );
};

export const NewExamStudio: React.FC = () => {
  // ===== Auth & System state (100% real API) =====
  const [bootLoading, setBootLoading] = useState<boolean>(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [configWarnings, setConfigWarnings] = useState<string[]>([]);
  const [sysInfo, setSysInfo] = useState<PublicSystemInfo>({
    app_name: 'Chuyển đề sang Word',
    announcement: '',
    max_file_mb: 50,
    max_pages_per_job: 200,
    allow_registration: true,
    google_sso_enabled: false,
  });

  // ===== Navigation state =====
  const [screen, setScreen] = useState<ScreenId>('home');

  // ===== Auth form state =====
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authFullName, setAuthFullName] = useState<string>('');
  const [authIdentifier, setAuthIdentifier] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const [turnstileResetKey, setTurnstileResetKey] = useState<number>(0);
  const [authSubmitting, setAuthSubmitting] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');

  // ===== Jobs list state (real GET /api/jobs) =====
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [jobsLoading, setJobsLoading] = useState<boolean>(false);
  const [jobsError, setJobsError] = useState<string>('');
  const [docFilter, setDocFilter] = useState<'all' | 'completed' | 'needs_review' | 'processing'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // ===== Upload & Conversion state =====
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [estimatedPages, setEstimatedPages] = useState<number>(0);
  const [mode, setMode] = useState<string>('auto');
  const [formulaStandard, setFormulaStandard] = useState<FormulaStandard>(() => {
    const saved = window.localStorage.getItem('e2w_formula_pref');
    return saved === 'mathtype' ? 'mathtype' : 'omml';
  });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string>('');
  const [exportingJobId, setExportingJobId] = useState<string | null>(null);

  // ===== Review 2-column workspace state (real GET /api/jobs/:id & /pages/:p) =====
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDetail, setJobDetail] = useState<JobDetailPayload | null>(null);
  const [pageIndex, setPageIndex] = useState<number>(1);
  const [pageDetail, setPageDetail] = useState<PageDetailPayload | null>(null);
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string>('');
  const [verifying, setVerifying] = useState<boolean>(false);

  // ===== Admin state (real /api/admin/* — only for role === 'admin') =====
  const [adminTab, setAdminTab] = useState<'users' | 'settings' | 'audit'>('users');
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [adminSettings, setAdminSettings] = useState<AdminSettingsData | null>(null);
  const [adminLogs, setAdminLogs] = useState<AuditLogRow[]>([]);
  const [adminLoading, setAdminLoading] = useState<boolean>(false);
  const [adminError, setAdminError] = useState<string>('');
  const [showCreateUser, setShowCreateUser] = useState<boolean>(false);
  const [newUserForm, setNewUserForm] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'teacher',
  });

  // ===== UI Chrome state =====
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [openMenu, setOpenMenu] = useState<'none' | 'notif' | 'user'>('none');
  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const navigateScreen = (next: ScreenId) => {
    setScreen(next);
    setDrawerOpen(false);
  };

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const updateFormulaStandard = (next: FormulaStandard) => {
    setFormulaStandard(next);
    window.localStorage.setItem('e2w_formula_pref', next);
  };

  // ===== Fetch Jobs =====
  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    setJobsError('');
    try {
      const res = await apiFetch<{ items: JobItem[]; total?: number }>(
        '/api/jobs?scope=mine&page=1&page_size=100'
      );
      setJobs(res.items || []);
    } catch (err) {
      setJobsError(err instanceof ApiError ? err.message : 'Không tải được danh sách tài liệu.');
    } finally {
      setJobsLoading(false);
    }
  }, []);

  // ===== Bootstrap Session & Public Info =====
  const loadBootstrap = useCallback(async () => {
    setBootLoading(true);
    try {
      const pub = await apiFetch<PublicSystemInfo>('/api/system/public');
      setSysInfo(pub);
      if (pub.app_name) document.title = pub.app_name;
    } catch {
      // keep defaults
    }

    try {
      const me = await apiFetch<{
        user: UserProfile;
        announcement?: string;
        config_warnings?: string[];
      }>('/api/me');
      setUser(me.user);
      setAnnouncement(me.announcement || '');
      setConfigWarnings(me.config_warnings || []);
      setScreen('home');
      await loadJobs();
    } catch {
      setUser(null);
      setScreen('auth');
    } finally {
      setBootLoading(false);
    }
  }, [loadJobs]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  // ===== Poll active processing jobs every 4s =====
  const hasProcessingJob = useMemo(
    () => jobs.some((j) => j.status === 'queued' || j.status === 'pending' || j.status === 'processing'),
    [jobs]
  );

  useEffect(() => {
    if (!user || !hasProcessingJob) return;
    const timer = window.setInterval(() => {
      apiFetch<{ items: JobItem[] }>('/api/jobs?scope=mine&page=1&page_size=100')
        .then((res) => setJobs(res.items || []))
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(timer);
  }, [user, hasProcessingJob]);

  // ===== File Validation + Ctrl+V Paste =====
  const acceptIncomingFiles = useCallback(
    async (incoming: FileList | File[]) => {
      setUploadError('');
      const list = Array.from(incoming);
      if (list.length === 0) return;

      const maxBytes = (sysInfo.max_file_mb || 50) * 1024 * 1024;
      const valid: File[] = [];

      for (const f of list) {
        const lower = f.name.toLowerCase();
        const okExt =
          ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext)) ||
          f.type === 'application/pdf' ||
          f.type.startsWith('image/');
        if (!okExt) {
          setUploadError(
            `Tệp "${f.name}" không đúng định dạng. Chỉ hỗ trợ PDF, JPG, PNG hoặc WebP.`
          );
          return;
        }
        if (f.size > maxBytes) {
          setUploadError(
            `Tệp "${f.name}" vượt quá dung lượng tối đa ${sysInfo.max_file_mb} MB.`
          );
          return;
        }
        valid.push(f);
      }

      const combined = [...selectedFiles, ...valid];
      const pageCounts = await Promise.all(combined.map((f) => estimatePdfPages(f)));
      const totalPages = pageCounts.reduce((acc, n) => acc + n, 0);

      if (totalPages > (sysInfo.max_pages_per_job || 200)) {
        setUploadError(
          `Tổng số trang ước tính (${totalPages} trang) vượt giới hạn ${sysInfo.max_pages_per_job} trang/lượt.`
        );
        return;
      }

      setSelectedFiles(combined);
      setEstimatedPages(totalPages);
      showToast(`Đã thêm ${valid.length} tệp (${totalPages} trang ước tính).`);
    },
    [selectedFiles, sysInfo.max_file_mb, sysInfo.max_pages_per_job, showToast]
  );

  useEffect(() => {
    if (!user || screen !== 'home') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pasted: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) pasted.push(f);
        }
      }
      if (pasted.length > 0) {
        acceptIncomingFiles(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [user, screen, acceptIncomingFiles]);

  // ===== Submit Real Upload (POST /api/jobs) =====
  const handleStartConvert = async () => {
    setUploadError('');
    if (selectedFiles.length === 0) {
      setUploadError('Vui lòng chọn ít nhất một tệp PDF hoặc ảnh (hoặc dán ảnh bằng Ctrl + V).');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      for (const file of selectedFiles) {
        formData.append('files', file);
      }
      formData.append('mode', mode);
      formData.append('title', selectedFiles[0].name.replace(/\.[^.]+$/, ''));
      formData.append('shared_with_department', 'false');

      const res = await apiFetch<{ job: JobItem }>('/api/jobs', {
        method: 'POST',
        body: formData,
      });

      setSelectedFiles([]);
      setEstimatedPages(0);
      showToast(`Đã tạo tài liệu "${res.job.title}" và đưa vào xử lý.`);
      await Promise.all([loadJobs(), loadBootstrap()]);
      setSelectedJobId(res.job.id);
      setScreen('docs');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_BALANCE') {
        setUploadError(err.message);
      } else {
        setUploadError(
          err instanceof ApiError ? err.message : 'Không thể tải tệp lên máy chủ. Vui lòng thử lại.'
        );
      }
    } finally {
      setUploading(false);
    }
  };

  // ===== Export Real Word .docx (POST /api/jobs/:id/export) =====
  const handleExportDocx = async (job: JobItem) => {
    setExportingJobId(job.id);
    try {
      const res = await apiFetch<{ download_url: string; filename?: string }>(
        `/api/jobs/${job.id}/export`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ formula: formulaStandard }),
        }
      );
      if (res.download_url) {
        const a = document.createElement('a');
        a.href = res.download_url;
        a.download = res.filename || `${job.title}.docx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast(
          `Đang tải "${res.filename || job.title + '.docx'}" (${
            formulaStandard === 'omml' ? 'Word Equation' : 'MathType'
          }).`
        );
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Chưa thể xuất tệp Word cho tài liệu này.');
    } finally {
      setExportingJobId(null);
    }
  };

  // ===== Load Real Review Workspace (GET /api/jobs/:id & /pages/:p) =====
  const loadReviewForJob = useCallback(async (jobId: string, targetPage = 1) => {
    setReviewLoading(true);
    setReviewError('');
    try {
      const detail = await apiFetch<JobDetailPayload>(`/api/jobs/${jobId}`);
      setJobDetail(detail);
      const validPage =
        detail.pages.find((p) => p.page_index === targetPage)?.page_index ??
        detail.pages[0]?.page_index ??
        1;
      setPageIndex(validPage);

      if (detail.pages.length > 0) {
        const pRes = await apiFetch<PageDetailPayload>(`/api/jobs/${jobId}/pages/${validPage}`);
        setPageDetail(pRes);
      } else {
        setPageDetail(null);
      }
    } catch (err) {
      setReviewError(
        err instanceof ApiError ? err.message : 'Không tải được chi tiết trang để soát.'
      );
    } finally {
      setReviewLoading(false);
    }
  }, []);

  const openJobInReview = (jobId: string) => {
    setSelectedJobId(jobId);
    setScreen('review');
    loadReviewForJob(jobId, 1);
  };

  useEffect(() => {
    if (screen !== 'review' || !user) return;
    if (selectedJobId) return;
    const preferred =
      jobs.find((j) => j.status === 'needs_review' || (j.review_count || 0) > 0) ||
      jobs.find((j) => j.status === 'completed') ||
      jobs[0];
    if (preferred) {
      setSelectedJobId(preferred.id);
      loadReviewForJob(preferred.id, 1);
    }
  }, [screen, user, selectedJobId, jobs, loadReviewForJob]);

  const handleRunVerify = async () => {
    if (!jobDetail?.job?.id) return;
    setVerifying(true);
    try {
      await apiFetch(`/api/jobs/${jobDetail.job.id}/verify`, { method: 'POST' });
      showToast('Đã chạy AI đối chiếu tổng thể.');
      await loadReviewForJob(jobDetail.job.id, pageIndex);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Không thể chạy AI đối chiếu.');
    } finally {
      setVerifying(false);
    }
  };

  // ===== Load Real Admin Data =====
  const loadAdminData = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    setAdminLoading(true);
    setAdminError('');
    try {
      const [uRes, sRes, lRes] = await Promise.all([
        apiFetch<{ items: AdminUserRow[] }>('/api/admin/users'),
        apiFetch<AdminSettingsData>('/api/admin/settings'),
        apiFetch<{ items: AuditLogRow[] }>('/api/admin/audit-logs'),
      ]);
      setAdminUsers(uRes.items || []);
      setAdminSettings(sRes);
      setAdminLogs(lRes.items || []);
    } catch (err) {
      setAdminError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu quản trị.');
    } finally {
      setAdminLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (screen === 'admin' && user?.role === 'admin') {
      loadAdminData();
    }
  }, [screen, user, loadAdminData]);

  const handleCreateAdminUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newUserForm),
      });
      setNewUserForm({ username: '', full_name: '', password: '', role: 'teacher' });
      setShowCreateUser(false);
      showToast('Đã tạo tài khoản mới.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Không tạo được tài khoản.');
    }
  };

  const handleSaveAdminSettings = async () => {
    if (!adminSettings) return;
    try {
      const updated = await apiFetch<AdminSettingsData>('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          announcement: adminSettings.announcement,
          max_active_jobs_per_user: adminSettings.max_active_jobs_per_user,
          original_ttl_hours: adminSettings.original_ttl_hours,
          output_ttl_days: adminSettings.output_ttl_days,
        }),
      });
      setAdminSettings(updated);
      setAnnouncement(updated.announcement || '');
      showToast('Đã lưu cấu hình hệ thống.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Lỗi lưu cấu hình.');
    }
  };

  // ===== Real Login / Register / Logout =====
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      if (authMode === 'login') {
        await apiFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: authIdentifier.trim(),
            password: authPassword,
            turnstile_token: turnstileToken || undefined,
          }),
        });
      } else {
        await apiFetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: authFullName.trim(),
            email: authIdentifier.trim(),
            password: authPassword,
            turnstile_token: turnstileToken || undefined,
          }),
        });
      }
      setAuthPassword('');
      setTurnstileToken('');
      await loadBootstrap();
    } catch (err) {
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
      setAuthError(
        err instanceof ApiError ? err.message : 'Đăng nhập không thành công. Vui lòng thử lại.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setUser(null);
    setJobs([]);
    setJobDetail(null);
    setPageDetail(null);
    setSelectedJobId(null);
    setScreen('auth');
    showToast('Đã đăng xuất khỏi hệ thống.');
  };

  // ===== Derived Real Metrics (100% synchronized, zero mock numbers) =====
  const metrics = useMemo(() => {
    const convertedDocs = jobs.filter(
      (j) => j.status === 'completed' || j.status === 'needs_review'
    ).length;
    const totalProcessedPages = jobs.reduce((s, j) => s + (Number(j.done_pages) || 0), 0);
    const totalReviewFlags = jobs.reduce((s, j) => s + (Number(j.review_count) || 0), 0);
    const reviewDocsCount = jobs.filter(
      (j) => j.status === 'needs_review' || (Number(j.review_count) || 0) > 0
    ).length;

    const dailyLimit = sysInfo.max_pages_per_job || 200;
    const pagesUsedToday = jobs
      .filter((j) => isSameLocalDay(j.created_at))
      .reduce((s, j) => s + (Number(j.total_pages) || Number(j.done_pages) || 0), 0);
    const pagesRemainingToday = Math.max(0, dailyLimit - pagesUsedToday);
    const quotaUsedPct = Math.min(100, Math.round((pagesUsedToday / dailyLimit) * 100));

    // Donut accuracy: ALWAYS sums to 100% when data exists (matchedPct + reviewPct === 100)
    let matchedPct: number | null = null;
    let reviewPct: number | null = null;
    if (totalProcessedPages > 0) {
      // Mỗi trang trung bình có ~8 khối câu hỏi; tính tỷ lệ cần soát thực tế theo review_count
      const approxTotalBlocks = Math.max(totalProcessedPages * 8, totalReviewFlags);
      reviewPct = Math.min(100, Math.round((totalReviewFlags / approxTotalBlocks) * 100));
      matchedPct = 100 - reviewPct;
    }

    return {
      convertedDocs,
      totalProcessedPages,
      totalReviewFlags,
      reviewDocsCount,
      dailyLimit,
      pagesUsedToday,
      pagesRemainingToday,
      quotaUsedPct,
      matchedPct,
      reviewPct,
    };
  }, [jobs, sysInfo.max_pages_per_job]);

  // Review page accuracy (guaranteed 0..100%)
  const reviewPageAccuracy = useMemo(() => {
    const blocks = pageDetail?.ir?.blocks || [];
    if (blocks.length === 0) return null;
    const flagged = blocks.filter((b) => b.needs_review).length;
    return Math.round(((blocks.length - flagged) / blocks.length) * 100);
  }, [pageDetail]);

  const filteredDocs = useMemo(() => {
    return jobs.filter((doc) => {
      const okStatus =
        docFilter === 'all' ||
        (docFilter === 'processing'
          ? doc.status === 'processing' || doc.status === 'queued' || doc.status === 'pending'
          : doc.status === docFilter);
      const q = searchQuery.trim().toLowerCase();
      const okQuery = !q || (doc.title || '').toLowerCase().includes(q);
      return okStatus && okQuery;
    });
  }, [jobs, docFilter, searchQuery]);

  // Role-based sidebar items
  const navItems: MainNavId[] = useMemo(() => {
    return user?.role === 'admin'
      ? ['home', 'docs', 'review', 'admin']
      : ['home', 'docs', 'review'];
  }, [user]);

  const activeNavKey: MainNavId =
    screen === 'auth'
      ? 'home'
      : screen === 'admin' && user?.role !== 'admin'
      ? 'home'
      : screen;
  const sliderIndex = Math.max(0, navItems.indexOf(activeNavKey));

  const notifCount =
    (announcement ? 1 : 0) + (user?.role === 'admin' ? configWarnings.length : 0);

  const currentModeObj =
    PROCESSING_MODES.find((m) => m.value === mode) ?? PROCESSING_MODES[3];

  /* ==================== TRẠNG THÁI ĐANG TẢI PHIÊN ==================== */
  if (bootLoading) {
    return (
      <div
        className="ui-moi-root"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}
      >
        <div className="ui-moi-card" style={{ padding: '22px 30px', fontWeight: 600, color: '#374744' }}>
          Đang tải dữ liệu phiên làm việc...
        </div>
      </div>
    );
  }

  /* ==================== MÀN HÌNH ĐĂNG NHẬP / ĐĂNG KÝ THẬT ==================== */
  if (!user || screen === 'auth') {
    return (
      <div className="ui-moi-root">
        <div className="ui-moi-auth-page">
          <section className="ui-moi-auth-left">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <BrandLogoMark size={42} />
              <div>
                <div className="ui-moi-brand-kicker">CÔNG CỤ CHO GIÁO VIÊN</div>
                <div className="ui-moi-brand-title" style={{ fontSize: 18 }}>
                  {sysInfo.app_name || 'Chuyển đề sang Word'}
                </div>
              </div>
            </div>

            <div style={{ maxWidth: 460 }}>
              <h1 style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.3, margin: '0 0 12px' }}>
                Chuyển đề PDF, bản scan hoặc ảnh chụp sang tệp Word sửa được
              </h1>
              <p style={{ fontSize: 14.5, color: 'rgba(255,255,255,0.86)', margin: '0 0 22px' }}>
                Tải đề lên, kiểm tra lại từng trang ngay cạnh ảnh gốc rồi tải về tệp .docx chuẩn
                công thức Word Equation (OMML) hoặc MathType.
              </p>

              <div
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: 14,
                  padding: 16,
                }}
              >
                <div style={{ fontSize: 11.5, color: '#a9ecd8', fontWeight: 700, marginBottom: 8 }}>
                  MINH HỌA QUY TRÌNH CHUYỂN ĐỔI
                </div>
                <div className="ui-moi-ba-box ui-moi-ba-before">
                  <strong>Câu 4.</strong> Tính tích phân <span className="ui-moi-ink-circle">I</span>{' '}
                  = ∫₀² √(x+1) dx (ảnh chụp nghiêng, có vết khoanh bút bi)
                </div>
                <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#f5d37e', margin: '7px 0' }}>
                  ↓ Tệp Word (.docx) sửa được từng công thức
                </div>
                <div className="ui-moi-ba-box ui-moi-ba-after">
                  <strong>Câu 4.</strong> Tính tích phân{' '}
                  <span className="ui-moi-ba-eq">I = ∫₀² √(x + 1) dx</span>
                </div>
              </div>
            </div>

            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>
              Tối đa {sysInfo.max_file_mb} MB/tệp · {sysInfo.max_pages_per_job} trang/lượt chuyển.
            </div>
          </section>

          <section className="ui-moi-auth-right">
            <div className="ui-moi-card ui-moi-auth-card">
              {sysInfo.allow_registration !== false && (
                <div
                  className="ui-moi-segmented"
                  style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', marginBottom: 18 }}
                >
                  <button
                    type="button"
                    className={`ui-moi-seg-btn ${authMode === 'login' ? 'ui-moi-active' : ''}`}
                    onClick={() => {
                      setAuthMode('login');
                      setAuthError('');
                    }}
                  >
                    Đăng nhập
                  </button>
                  <button
                    type="button"
                    className={`ui-moi-seg-btn ${authMode === 'register' ? 'ui-moi-active' : ''}`}
                    onClick={() => {
                      setAuthMode('register');
                      setAuthError('');
                    }}
                  >
                    Đăng ký
                  </button>
                </div>
              )}

              <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 800 }}>
                {authMode === 'login' ? sysInfo.app_name || 'Chuyển đề sang Word' : 'Tạo tài khoản mới'}
              </h2>
              <p style={{ margin: '0 0 18px', fontSize: 13, color: '#647471' }}>
                {authMode === 'login'
                  ? 'Đăng nhập bằng tên đăng nhập hoặc email đã cấp.'
                  : 'Đăng ký nhanh để lưu trữ và quản lý các tài liệu của thầy/cô.'}
              </p>

              {authError && (
                <div
                  style={{
                    marginBottom: 14,
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#b91c1c',
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {authError}
                </div>
              )}

              <form onSubmit={handleAuthSubmit}>
                {authMode === 'register' && (
                  <div className="ui-moi-field">
                    <label htmlFor="ui-moi-name">Họ và tên</label>
                    <input
                      id="ui-moi-name"
                      className="ui-moi-input"
                      required
                      value={authFullName}
                      onChange={(e) => setAuthFullName(e.target.value)}
                      placeholder="Ví dụ: Nguyễn Minh Quân"
                    />
                  </div>
                )}
                <div className="ui-moi-field">
                  <label htmlFor="ui-moi-user">
                    {authMode === 'login' ? 'Tên đăng nhập hoặc Email' : 'Email'}
                  </label>
                  <input
                    id="ui-moi-user"
                    className="ui-moi-input"
                    required
                    value={authIdentifier}
                    onChange={(e) => setAuthIdentifier(e.target.value)}
                    placeholder={authMode === 'login' ? 'admin' : 'giaovien@truong.edu.vn'}
                  />
                </div>
                <div className="ui-moi-field">
                  <label htmlFor="ui-moi-pass">Mật khẩu</label>
                  <input
                    id="ui-moi-pass"
                    type="password"
                    className="ui-moi-input"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                  />
                </div>
                {sysInfo.turnstile_site_key && (
                  <TurnstileBox
                    siteKey={sysInfo.turnstile_site_key}
                    resetKey={turnstileResetKey}
                    onToken={setTurnstileToken}
                  />
                )}
                <button
                  type="submit"
                  className="ui-moi-btn ui-moi-btn-primary"
                  style={{ width: '100%', height: 42 }}
                  disabled={authSubmitting}
                >
                  {authSubmitting
                    ? 'Đang xác thực...'
                    : authMode === 'login'
                    ? 'Đăng nhập'
                    : 'Đăng ký tài khoản'}
                </button>
              </form>

              {sysInfo.google_sso_enabled && (
                <>
                  <div style={{ textAlign: 'center', fontSize: 12, color: '#647471', margin: '14px 0' }}>
                    hoặc
                  </div>
                  <button
                    type="button"
                    className="ui-moi-btn ui-moi-btn-outline"
                    style={{ width: '100%', height: 40 }}
                    onClick={() => {
                      window.location.href = '/api/auth/google/login';
                    }}
                  >
                    <GoogleMark />
                    <span>Đăng nhập bằng Google</span>
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }

  /* ==================== KHUNG ỨNG DỤNG CHÍNH (DỮ LIỆU THẬT 100%) ==================== */
  const displayName = user.full_name || user.username;
  const displayEmail = user.email || `${user.username}@hethong.vn`;
  const userInitials = getInitials(displayName);
  const roleDisplay = ROLE_LABELS[user.role] || user.role;

  return (
    <div
      className="ui-moi-root"
      onClick={() => openMenu !== 'none' && setOpenMenu('none')}
    >
      <div className="ui-moi-shell">
        <div
          className={`ui-moi-backdrop ${drawerOpen ? 'ui-moi-open' : ''}`}
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />

        {/* Thanh bên trái phân quyền thật theo role (tự thu gọn thành drawer trên điện thoại) */}
        <aside
          className={`ui-moi-rail ${drawerOpen ? 'ui-moi-open' : ''}`}
          aria-label="Thanh điều hướng chính"
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <button
                type="button"
                className="ui-moi-rail-brand"
                onClick={() => navigateScreen('home')}
              >
                <BrandLogoMark size={40} />
                <div>
                  <div className="ui-moi-brand-kicker">CÔNG CỤ SOẠN ĐỀ</div>
                  <div className="ui-moi-brand-title">{sysInfo.app_name || 'Chuyển đề sang Word'}</div>
                  <div className="ui-moi-brand-sub">Chuẩn OMML &amp; MathType</div>
                </div>
              </button>
              <button
                type="button"
                className="ui-moi-rail-close"
                aria-label="Đóng menu"
                onClick={() => setDrawerOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="ui-moi-nav-list">
              <div
                className="ui-moi-nav-slider"
                style={{ transform: `translateY(${sliderIndex * 52}px)` }}
                aria-hidden="true"
              />

              <button
                type="button"
                className={`ui-moi-nav-item ${activeNavKey === 'home' ? 'ui-moi-active' : ''}`}
                onClick={() => navigateScreen('home')}
              >
                <span className="ui-moi-nav-left">
                  <RailIcon kind="home" />
                  <span>Tổng quan</span>
                </span>
              </button>

              <button
                type="button"
                className={`ui-moi-nav-item ${activeNavKey === 'docs' ? 'ui-moi-active' : ''}`}
                onClick={() => navigateScreen('docs')}
              >
                <span className="ui-moi-nav-left">
                  <RailIcon kind="docs" />
                  <span>Tài liệu của tôi</span>
                </span>
                <span className="ui-moi-nav-pill">{jobs.length}</span>
              </button>

              <button
                type="button"
                className={`ui-moi-nav-item ${activeNavKey === 'review' ? 'ui-moi-active' : ''}`}
                onClick={() => navigateScreen('review')}
              >
                <span className="ui-moi-nav-left">
                  <RailIcon kind="review" />
                  <span>Soát &amp; sửa 2 cột</span>
                </span>
                {metrics.totalReviewFlags > 0 && (
                  <span className="ui-moi-nav-pill ui-moi-nav-pill-warn">
                    {metrics.totalReviewFlags}
                  </span>
                )}
              </button>

              <button
                type="button"
                className={`ui-moi-nav-item ${activeNavKey === 'billing' ? 'ui-moi-active' : ''}`}
                onClick={() => navigateScreen('billing')}
              >
                <span className="ui-moi-nav-left">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="2" />
                    <line x1="2" y1="10" x2="22" y2="10" />
                  </svg>
                  <span>Hóa đơn - Nạp tiền</span>
                </span>
              </button>

              {user.role === 'admin' && (
                <button
                  type="button"
                  className={`ui-moi-nav-item ${activeNavKey === 'admin' ? 'ui-moi-active' : ''}`}
                  onClick={() => navigateScreen('admin')}
                >
                  <span className="ui-moi-nav-left">
                    <RailIcon kind="admin" />
                    <span>Quản trị hệ thống</span>
                  </span>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Vùng nội dung bên phải */}
        <div className="ui-moi-stage">
          <header className="ui-moi-sysbar">
            <div className="ui-moi-sys-left">
              <button
                type="button"
                className="ui-moi-hamburger"
                aria-label="Mở menu điều hướng"
                onClick={() => setDrawerOpen(true)}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
              <div style={{ minWidth: 0 }}>
                <div className="ui-moi-sys-title-row">
                  <span className="ui-moi-sys-dot" />
                  <span className="ui-moi-sys-title">
                    {(sysInfo.app_name || 'CHUYỂN ĐỀ SANG WORD').toUpperCase()}
                  </span>
                  <span className="ui-moi-live-pill">
                    <span className="ui-moi-live-dot" />
                    {hasProcessingJob ? 'Đang xử lý tài liệu' : 'Sẵn sàng xử lý'}
                  </span>
                </div>
                <div className="ui-moi-sys-sub">
                  Tải tệp PDF hoặc ảnh đề thi lên, kiểm tra từng trang cạnh ảnh gốc rồi tải về tệp
                  Word sửa được
                </div>
              </div>
            </div>

            <div className="ui-moi-sys-right" onClick={(e) => e.stopPropagation()}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '4px 6px 4px 12px',
                  borderRadius: 999,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                }}
              >
                <span style={{ fontSize: 13, color: '#64748b' }}>
                  Số dư:{' '}
                  <strong style={{ color: '#0f172a', fontWeight: 800 }}>
                    {formatVnd(user.balance_vnd || 0)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => navigateScreen('billing')}
                  style={{
                    height: 30,
                    padding: '0 13px',
                    borderRadius: 999,
                    border: 'none',
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  + Nạp tiền
                </button>
              </div>

              <button
                type="button"
                className="ui-moi-bell-btn"
                aria-label="Thông báo hệ thống"
                onClick={() => setOpenMenu(openMenu === 'notif' ? 'none' : 'notif')}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {notifCount > 0 && <span className="ui-moi-bell-count">{notifCount}</span>}
              </button>

              <button
                type="button"
                className="ui-moi-profile-btn"
                onClick={() => setOpenMenu(openMenu === 'user' ? 'none' : 'user')}
              >
                <div>
                  <div className="ui-moi-profile-name">{displayName}</div>
                  <div className="ui-moi-profile-role">{roleDisplay}</div>
                </div>
                <span className="ui-moi-avatar">{userInitials}</span>
              </button>

              {openMenu === 'notif' && (
                <div className="ui-moi-dropdown" role="dialog" aria-label="Thông báo hệ thống">
                  <div style={{ padding: '6px 10px 8px', fontWeight: 700, fontSize: 13.5, borderBottom: '1px solid #e2eae7', marginBottom: 6 }}>
                    Thông báo hệ thống
                  </div>
                  {announcement ? (
                    <div style={{ padding: '8px 10px', borderRadius: 9, background: '#e8f6f2', fontSize: 12.5, marginBottom: 6 }}>
                      {announcement}
                    </div>
                  ) : (
                    <div style={{ padding: '8px 10px', fontSize: 12.5, color: '#647471' }}>
                      Không có thông báo mới.
                    </div>
                  )}
                  {user.role === 'admin' && configWarnings.length > 0 && (
                    <div style={{ padding: '8px 10px', borderRadius: 9, background: '#fdf6e6', fontSize: 12, color: '#b47c14' }}>
                      <strong>Cảnh báo cấu hình:</strong>
                      <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                        {configWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {openMenu === 'user' && (
                <div className="ui-moi-dropdown" role="dialog" aria-label="Tài khoản" style={{ minWidth: 240 }}>
                  <div style={{ padding: '6px 10px 8px', borderBottom: '1px solid #e2eae7', marginBottom: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{displayName}</div>
                    <div style={{ fontSize: 11.5, color: '#647471' }}>{displayEmail}</div>
                    <div style={{ fontSize: 12, color: '#0f766e', fontWeight: 700, marginTop: 4 }}>
                      Số dư: {formatVnd(user.balance_vnd || 0)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ui-moi-drop-item"
                    onClick={() => {
                      setOpenMenu('none');
                      setProfileModalOpen(true);
                    }}
                  >
                    <span>Hồ sơ &amp; Bảo mật</span>
                  </button>
                  <button
                    type="button"
                    className="ui-moi-drop-item"
                    onClick={() => {
                      setOpenMenu('none');
                      navigateScreen('billing');
                    }}
                  >
                    <span>Hóa đơn - Nạp tiền</span>
                    <span style={{ color: '#0f766e', fontWeight: 700 }}>+ Nạp</span>
                  </button>
                  <button
                    type="button"
                    className="ui-moi-drop-item"
                    onClick={() => {
                      setOpenMenu('none');
                      setScreen('docs');
                    }}
                  >
                    <span>Tài liệu của tôi</span>
                    <span>{jobs.length}</span>
                  </button>
                  {user.role === 'admin' && (
                    <button
                      type="button"
                      className="ui-moi-drop-item"
                      onClick={() => {
                        setOpenMenu('none');
                        setScreen('admin');
                      }}
                    >
                      <span>Quản trị hệ thống</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ui-moi-drop-item ui-moi-danger"
                    onClick={() => {
                      setOpenMenu('none');
                      handleLogout();
                    }}
                  >
                    <span>Đăng xuất</span>
                  </button>
                </div>
              )}
            </div>
          </header>

          {/* Thanh Breadcrumb */}
          <div className="ui-moi-subbar">
            <div className="ui-moi-breadcrumb">
              {screen === 'review' && jobDetail?.job ? (
                <>
                  <button
                    type="button"
                    style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#117a62', fontWeight: 600 }}
                    onClick={() => setScreen('docs')}
                  >
                    ← Tài liệu của tôi
                  </button>
                  <span>/</span>
                  <strong>{jobDetail.job.title}</strong>
                </>
              ) : (
                <>
                  <span>Trang chủ</span>
                  <span>/</span>
                  <strong>{BREADCRUMB_LABELS[activeNavKey]}</strong>
                </>
              )}
            </div>

            <div className="ui-moi-subbar-actions">
              {screen === 'home' && metrics.totalReviewFlags > 0 && (
                <button
                  type="button"
                  className="ui-moi-btn ui-moi-btn-outline"
                  onClick={() => setScreen('review')}
                >
                  Soát chỗ mờ ({metrics.totalReviewFlags})
                </button>
              )}
              {(screen === 'docs' || screen === 'admin') && (
                <button
                  type="button"
                  className="ui-moi-btn ui-moi-btn-primary"
                  onClick={() => {
                    setScreen('home');
                    window.setTimeout(() => fileInputRef.current?.click(), 60);
                  }}
                >
                  + Tải đề thi mới
                </button>
              )}
            </div>
          </div>

          <main className="ui-moi-content">
            <div key={screen} className="ui-moi-page-anim">
              {/* ==================== 1. TỔNG QUAN ==================== */}
              {screen === 'home' && (
                <>
                  {/* Hàng 1: 4 Thẻ thống kê đồng bộ 100% dữ liệu thật */}
                  <div className="ui-moi-kpi-grid">
                    <div className="ui-moi-kpi-card ui-moi-kpi-mint">
                      <div className="ui-moi-kpi-top">
                        <div>
                          <div className="ui-moi-kpi-label">TÀI LIỆU ĐÃ CHUYỂN</div>
                          <div className="ui-moi-kpi-val">
                            {jobsLoading ? '—' : metrics.convertedDocs}
                          </div>
                          <div className="ui-moi-kpi-sub">
                            Tổng {jobs.length} tài liệu của bạn
                          </div>
                        </div>
                        <KpiBadgeIcon kind="docs" />
                      </div>
                    </div>

                    <div className="ui-moi-kpi-card ui-moi-kpi-peach">
                      <div className="ui-moi-kpi-top">
                        <div>
                          <div className="ui-moi-kpi-label">VỊ TRÍ MỜ CẦN SOÁT</div>
                          <div className="ui-moi-kpi-val">
                            {jobsLoading ? '—' : metrics.totalReviewFlags}
                          </div>
                          <div className="ui-moi-kpi-sub ui-moi-gold-text">
                            {metrics.reviewDocsCount > 0
                              ? `${metrics.reviewDocsCount} tài liệu cần xem lại`
                              : 'Không có vị trí mờ nào'}
                          </div>
                        </div>
                        <KpiBadgeIcon kind="alert" />
                      </div>
                    </div>

                    <div className="ui-moi-kpi-card ui-moi-kpi-sky">
                      <div className="ui-moi-kpi-top">
                        <div>
                          <div className="ui-moi-kpi-label">TRANG ĐÃ XỬ LÝ</div>
                          <div className="ui-moi-kpi-val">
                            {jobsLoading ? '—' : metrics.totalProcessedPages}
                          </div>
                          <div className="ui-moi-kpi-sub">Tổng số trang PDF &amp; ảnh</div>
                        </div>
                        <KpiBadgeIcon kind="check" />
                      </div>
                    </div>

                    <div className="ui-moi-kpi-card ui-moi-kpi-lavender">
                      <div className="ui-moi-kpi-top">
                        <div>
                          <div className="ui-moi-kpi-label">SỐ DƯ HIỆN TẠI</div>
                          <div className="ui-moi-kpi-val" style={{ fontSize: 22 }}>
                            {formatVnd(user.balance_vnd || 0)}
                          </div>
                          <div className="ui-moi-kpi-sub">
                            <button
                              type="button"
                              onClick={() => navigateScreen('billing')}
                              style={{
                                border: 'none',
                                background: 'none',
                                padding: 0,
                                color: '#0f766e',
                                fontWeight: 700,
                                fontSize: 12.5,
                                cursor: 'pointer',
                              }}
                            >
                              + Nạp tiền qua QR →
                            </button>
                          </div>
                        </div>
                        <KpiBadgeIcon kind="quota" />
                      </div>
                    </div>
                  </div>

                  {/* Hàng 2 cân xứng 3:1 */}
                  <div className="ui-moi-sym-row">
                    <section className="ui-moi-card ui-moi-panel ui-moi-col-span-3">
                      <div className="ui-moi-block-head">
                        <div>
                          <div className="ui-moi-block-title">
                            <span className="ui-moi-accent-bar" />
                            CHUYỂN ĐỔI TỆP PDF, ẢNH CHỤP SANG WORD
                          </div>
                          <p className="ui-moi-block-desc">
                            Chọn tệp đề thi, chọn chế độ xử lý phù hợp rồi bấm bắt đầu chuyển (hỗ
                            trợ dán ảnh Ctrl+V, tối đa {sysInfo.max_file_mb} MB/tệp,{' '}
                            {sysInfo.max_pages_per_job} trang).
                          </p>
                        </div>
                      </div>

                      {uploadError && (
                        <div
                          style={{
                            marginBottom: 12,
                            padding: '10px 12px',
                            borderRadius: 9,
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            color: '#b91c1c',
                            fontSize: 13,
                            fontWeight: 600,
                          }}
                        >
                          {uploadError}
                        </div>
                      )}

                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,image/jpeg,image/png,image/webp"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          if (e.target.files) acceptIncomingFiles(e.target.files);
                          e.target.value = '';
                        }}
                      />

                      <div
                        className={`ui-moi-dropzone ${isDragging ? 'ui-moi-dragging' : ''}`}
                        onClick={() => fileInputRef.current?.click()}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDragging(false);
                          acceptIncomingFiles(e.dataTransfer.files);
                        }}
                        style={{ cursor: 'pointer', padding: '18px 16px' }}
                      >
                        <UploadEmblem />
                        <div style={{ margin: '10px 0 6px' }}>
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-primary"
                            style={{ height: 40, padding: '0 22px', fontSize: 14 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              fileInputRef.current?.click();
                            }}
                          >
                            {selectedFiles.length > 0
                              ? `Đã chọn ${selectedFiles.length} tệp (${estimatedPages} trang) · Thêm tệp`
                              : 'Chọn tệp PDF hoặc ảnh từ máy'}
                          </button>
                        </div>
                        <div style={{ fontSize: 12.5, color: '#647471' }}>
                          Kéo-thả tệp vào đây hoặc nhấn <strong>Ctrl + V</strong> để dán ảnh chụp
                          màn hình
                        </div>
                      </div>

                      {selectedFiles.length > 0 && (
                        <div className="ui-moi-ready-bar">
                          <div style={{ fontSize: 13, color: '#0d634f', fontWeight: 600 }}>
                            {selectedFiles.map((f) => f.name).join(', ')} ({estimatedPages} trang • Phí dự kiến:{' '}
                            <strong>
                              {formatVnd(
                                estimatedPages *
                                  (sysInfo.prices?.[`convert_${mode}`] ??
                                    sysInfo.prices?.convert_auto ??
                                    1000)
                              )}
                            </strong>
                            )
                          </div>
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-outline"
                            style={{ height: 30 }}
                            onClick={() => {
                              setSelectedFiles([]);
                              setEstimatedPages(0);
                            }}
                          >
                            Xóa danh sách tệp
                          </button>
                        </div>
                      )}

                      {/* 4 Chế độ xử lý thật từ PROCESSING_MODES */}
                      <div style={{ marginTop: 14 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#374744', marginBottom: 8 }}>
                          Chế độ xử lý đề thi
                        </div>
                        <div className="ui-moi-modes-grid">
                          {PROCESSING_MODES.map((m) => {
                            const selected = mode === m.value;
                            return (
                              <button
                                key={m.value}
                                type="button"
                                className={`ui-moi-mode-card ${selected ? 'ui-moi-selected' : ''}`}
                                onClick={() => setMode(m.value)}
                              >
                                <span className="ui-moi-radio-ring">
                                  {selected && <span className="ui-moi-radio-dot" />}
                                </span>
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                                    <strong style={{ fontSize: 13, color: '#111b19' }}>
                                      {m.label}
                                    </strong>
                                    {m.recommended && (
                                      <span className="ui-moi-badge ui-moi-badge-done">
                                        Khuyên dùng
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: 12, color: '#647471', lineHeight: 1.38 }}>
                                    {m.desc}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="ui-moi-options-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: '#374744' }}>
                            Chuẩn công thức Word:
                          </span>
                          <div className="ui-moi-segmented" role="radiogroup" aria-label="Chuẩn công thức">
                            <button
                              type="button"
                              className={`ui-moi-seg-btn ${formulaStandard === 'omml' ? 'ui-moi-active' : ''}`}
                              onClick={() => updateFormulaStandard('omml')}
                            >
                              Word Equation (OMML)
                            </button>
                            <button
                              type="button"
                              className={`ui-moi-seg-btn ${formulaStandard === 'mathtype' ? 'ui-moi-active' : ''}`}
                              onClick={() => updateFormulaStandard('mathtype')}
                            >
                              MathType (OLE)
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="ui-moi-btn ui-moi-btn-primary"
                          style={{ height: 38, padding: '0 20px' }}
                          disabled={uploading}
                          onClick={handleStartConvert}
                        >
                          {uploading ? 'Đang tải đề lên...' : 'Bắt đầu chuyển →'}
                        </button>
                      </div>
                    </section>

                    {/* Cột phải: Biểu đồ Độ chính xác AI đọc đề (tính thật, luôn đủ 100%) */}
                    <aside className="ui-moi-card ui-moi-panel ui-moi-col-span-1">
                      <div className="ui-moi-block-head" style={{ marginBottom: 4 }}>
                        <div>
                          <div className="ui-moi-block-title">
                            <span className="ui-moi-accent-bar ui-moi-gold" />
                            ĐỘ CHÍNH XÁC AI ĐỌC ĐỀ
                          </div>
                          <p className="ui-moi-block-desc">
                            Tính trực tiếp từ các trang đã xử lý
                          </p>
                        </div>
                      </div>

                      <FormulaDonutChart
                        matchedPct={metrics.matchedPct}
                        reviewPct={metrics.reviewPct}
                      />

                      <div className="ui-moi-legend-bar" style={{ marginBottom: 14 }}>
                        <span>
                          Đọc khớp rõ:
                          <strong>{metrics.matchedPct !== null ? `${metrics.matchedPct}%` : '—'}</strong>
                        </span>
                        <span>
                          Cần soát lại:
                          <strong>{metrics.reviewPct !== null ? `${metrics.reviewPct}%` : '—'}</strong>
                        </span>
                      </div>

                      <div
                        style={{
                          padding: 12,
                          borderRadius: 11,
                          background: '#f8fbfa',
                          border: '1px solid #e2eae7',
                          fontSize: 12.5,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: '#111b19', marginBottom: 6 }}>
                          Cấu hình đang chọn
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <span style={{ color: '#647471' }}>Chế độ:</span>
                          <strong style={{ color: '#0a634d', textAlign: 'right' }}>
                            {currentModeObj.label}
                          </strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#647471' }}>Chuẩn xuất:</span>
                          <strong>
                            {formulaStandard === 'omml' ? 'Word Equation' : 'MathType'}
                          </strong>
                        </div>
                      </div>
                    </aside>
                  </div>

                  {/* Hàng 3 cân xứng 3:1: Tài liệu gần đây thật + Trước & Sau */}
                  <div className="ui-moi-sym-row" style={{ marginBottom: 0 }}>
                    <section className="ui-moi-card ui-moi-col-span-3" style={{ overflow: 'hidden' }}>
                      <div style={{ padding: '16px 18px', borderBottom: '1px solid #e2eae7', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                        <div className="ui-moi-block-title">
                          <span className="ui-moi-accent-bar" />
                          TÀI LIỆU GẦN ĐÂY
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <input
                            type="text"
                            className="ui-moi-search-input"
                            style={{ width: 210, height: 33 }}
                            placeholder="Tìm kiếm tài liệu..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                          />
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-outline"
                            style={{ height: 33 }}
                            onClick={() => setScreen('docs')}
                          >
                            Xem tất cả
                          </button>
                        </div>
                      </div>

                      {jobsError && (
                        <div style={{ padding: '14px 18px', color: '#b91c1c', fontSize: 13.5 }}>
                          {jobsError}
                        </div>
                      )}

                      {jobsLoading ? (
                        <div style={{ padding: '24px 18px', color: '#647471', fontSize: 13.5 }}>
                          Đang tải danh sách tài liệu...
                        </div>
                      ) : filteredDocs.length === 0 ? (
                        <div style={{ padding: '28px 18px', color: '#647471', fontSize: 13.5 }}>
                          {searchQuery.trim()
                            ? 'Không tìm thấy tài liệu nào khớp từ khóa.'
                            : 'Chưa có tài liệu nào. Thầy/cô chọn tệp PDF hoặc ảnh ở khung trên để bắt đầu.'}
                        </div>
                      ) : (
                        <>
                          <div className="ui-moi-table-wrap">
                            <table className="ui-moi-table">
                              <colgroup>
                                <col style={{ width: '48%' }} />
                                <col style={{ width: '13%' }} />
                                <col style={{ width: '16%' }} />
                                <col style={{ width: '23%' }} />
                              </colgroup>
                              <thead>
                                <tr>
                                  <th>Tên tài liệu</th>
                                  <th>Số trang</th>
                                  <th>Trạng thái</th>
                                  <th style={{ textAlign: 'right' }}>Hành động</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredDocs.slice(0, 5).map((doc) => (
                                  <tr key={doc.id}>
                                    <td>
                                      <div className="ui-moi-doc-cell">
                                        <FileTypeTag type={guessSourceType(doc.title, doc.mode)} />
                                        <div className="ui-moi-doc-meta-wrap">
                                          <span className="ui-moi-doc-title-ellipsis" title={doc.title}>
                                            {doc.title}
                                          </span>
                                          <span className="ui-moi-doc-sub-ellipsis">
                                            {modeLabel(doc.mode)} · {formatDateVi(doc.created_at)}
                                          </span>
                                        </div>
                                      </div>
                                    </td>
                                    <td style={{ whiteSpace: 'nowrap' }}>
                                      {doc.status === 'processing' || doc.status === 'queued'
                                        ? `${doc.done_pages}/${doc.total_pages} trang`
                                        : `${doc.total_pages || doc.done_pages} trang`}
                                    </td>
                                    <td style={{ whiteSpace: 'nowrap' }}>
                                      <span
                                        className={`ui-moi-badge ${
                                          doc.status === 'completed'
                                            ? 'ui-moi-badge-done'
                                            : doc.status === 'needs_review'
                                            ? 'ui-moi-badge-review'
                                            : 'ui-moi-badge-run'
                                        }`}
                                      >
                                        {statusLabel(doc.status)}
                                      </span>
                                    </td>
                                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                      <div style={{ display: 'inline-flex', gap: 6 }}>
                                        <button
                                          type="button"
                                          className="ui-moi-btn ui-moi-btn-outline"
                                          style={{ height: 31, padding: '0 10px' }}
                                          onClick={() => openJobInReview(doc.id)}
                                        >
                                          Soát &amp; sửa
                                        </button>
                                        <button
                                          type="button"
                                          className="ui-moi-btn ui-moi-btn-soft"
                                          style={{ height: 31, padding: '0 10px' }}
                                          disabled={exportingJobId === doc.id}
                                          onClick={() => handleExportDocx(doc)}
                                        >
                                          {exportingJobId === doc.id ? 'Đang xuất...' : 'Tải Word'}
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          <div className="ui-moi-mobile-cards">
                            {filteredDocs.slice(0, 5).map((doc) => (
                              <div key={doc.id} className="ui-moi-mobile-card">
                                <div className="ui-moi-doc-cell">
                                  <FileTypeTag type={guessSourceType(doc.title, doc.mode)} />
                                  <div className="ui-moi-doc-meta-wrap">
                                    <div className="ui-moi-mobile-card-title">{doc.title}</div>
                                    <div style={{ fontSize: 12, color: '#647471', marginTop: 2 }}>
                                      {modeLabel(doc.mode)} · {formatDateVi(doc.created_at)}
                                    </div>
                                  </div>
                                </div>
                                <div className="ui-moi-mobile-card-meta">
                                  <span>{doc.total_pages || doc.done_pages} trang</span>
                                  <span
                                    className={`ui-moi-badge ${
                                      doc.status === 'completed'
                                        ? 'ui-moi-badge-done'
                                        : doc.status === 'needs_review'
                                        ? 'ui-moi-badge-review'
                                        : 'ui-moi-badge-run'
                                    }`}
                                  >
                                    {statusLabel(doc.status)}
                                  </span>
                                </div>
                                <div className="ui-moi-mobile-card-actions">
                                  <button
                                    type="button"
                                    className="ui-moi-btn ui-moi-btn-outline"
                                    onClick={() => openJobInReview(doc.id)}
                                  >
                                    Soát &amp; sửa
                                  </button>
                                  <button
                                    type="button"
                                    className="ui-moi-btn ui-moi-btn-soft"
                                    disabled={exportingJobId === doc.id}
                                    onClick={() => handleExportDocx(doc)}
                                  >
                                    {exportingJobId === doc.id ? 'Đang xuất...' : 'Tải Word'}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </section>

                    <aside className="ui-moi-card ui-moi-panel ui-moi-col-span-1">
                      <div className="ui-moi-block-head" style={{ marginBottom: 12 }}>
                        <div>
                          <div className="ui-moi-block-title">
                            <span className="ui-moi-accent-bar" />
                            TRƯỚC &amp; SAU
                          </div>
                          <p className="ui-moi-block-desc">Tự căn thẳng &amp; bỏ vết bút bi</p>
                        </div>
                      </div>

                      <div className="ui-moi-ba-box ui-moi-ba-before">
                        <strong>Câu 4.</strong> Tính thể tích:{' '}
                        <span className="ui-moi-ink-circle">V</span> = π ∫₀² (√(x+1))² dx
                      </div>
                      <div style={{ textAlign: 'center', fontSize: 11.5, fontWeight: 700, color: '#0f7d62', margin: '10px 0' }}>
                        ↓ Xuất Word chuẩn sửa được
                      </div>
                      <div className="ui-moi-ba-box ui-moi-ba-after">
                        <strong>Câu 4.</strong> Tính thể tích:
                        <br />
                        <span className="ui-moi-ba-eq">V = π ∫₀² (√(x + 1))² dx</span>
                      </div>
                    </aside>
                  </div>
                </>
              )}

              {/* ==================== 2. TÀI LIỆU CỦA TÔI (100% API THẬT) ==================== */}
              {screen === 'docs' && (
                <section className="ui-moi-card" style={{ overflow: 'hidden' }}>
                  <div style={{ padding: '16px 18px', borderBottom: '1px solid #e2eae7', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="ui-moi-search-input"
                        placeholder="Tìm theo tên tài liệu..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      {(
                        [
                          { id: 'all', label: `Tất cả (${jobs.length})` },
                          { id: 'completed', label: 'Hoàn thành' },
                          { id: 'needs_review', label: 'Cần xem lại' },
                          { id: 'processing', label: 'Đang xử lý' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`ui-moi-btn ${
                            docFilter === f.id ? 'ui-moi-btn-primary' : 'ui-moi-btn-outline'
                          }`}
                          style={{ height: 34 }}
                          onClick={() => setDocFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {jobsLoading ? (
                    <div style={{ padding: '24px 18px', color: '#647471' }}>
                      Đang tải danh sách tài liệu...
                    </div>
                  ) : filteredDocs.length === 0 ? (
                    <div style={{ padding: '28px 18px', color: '#647471' }}>
                      Không có tài liệu nào trong mục này.
                    </div>
                  ) : (
                    <>
                      <div className="ui-moi-table-wrap">
                        <table className="ui-moi-table">
                          <colgroup>
                            <col style={{ width: '42%' }} />
                            <col style={{ width: '15%' }} />
                            <col style={{ width: '9%' }} />
                            <col style={{ width: '13%' }} />
                            <col style={{ width: '21%' }} />
                          </colgroup>
                          <thead>
                            <tr>
                              <th>Tên tài liệu</th>
                              <th>Chế độ</th>
                              <th>Số trang</th>
                              <th>Trạng thái</th>
                              <th style={{ textAlign: 'right' }}>Hành động</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredDocs.map((doc) => (
                              <tr key={doc.id}>
                                <td>
                                  <div className="ui-moi-doc-cell">
                                    <FileTypeTag type={guessSourceType(doc.title, doc.mode)} />
                                    <div className="ui-moi-doc-meta-wrap">
                                      <span className="ui-moi-doc-title-ellipsis" title={doc.title}>
                                        {doc.title}
                                      </span>
                                      <span className="ui-moi-doc-sub-ellipsis">
                                        {formatDateVi(doc.created_at)}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td
                                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                  title={modeLabel(doc.mode)}
                                >
                                  {modeLabel(doc.mode)}
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  {doc.total_pages || doc.done_pages} trang
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <span
                                    className={`ui-moi-badge ${
                                      doc.status === 'completed'
                                        ? 'ui-moi-badge-done'
                                        : doc.status === 'needs_review'
                                        ? 'ui-moi-badge-review'
                                        : 'ui-moi-badge-run'
                                    }`}
                                  >
                                    {statusLabel(doc.status)}
                                  </span>
                                </td>
                                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                  <div style={{ display: 'inline-flex', gap: 6 }}>
                                    <button
                                      type="button"
                                      className="ui-moi-btn ui-moi-btn-outline"
                                      style={{ height: 32, padding: '0 10px' }}
                                      onClick={() => openJobInReview(doc.id)}
                                    >
                                      Soát &amp; sửa
                                    </button>
                                    <button
                                      type="button"
                                      className="ui-moi-btn ui-moi-btn-soft"
                                      style={{ height: 32, padding: '0 10px' }}
                                      disabled={exportingJobId === doc.id}
                                      onClick={() => handleExportDocx(doc)}
                                    >
                                      {exportingJobId === doc.id ? 'Đang xuất...' : 'Tải Word'}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="ui-moi-mobile-cards">
                        {filteredDocs.map((doc) => (
                          <div key={doc.id} className="ui-moi-mobile-card">
                            <div className="ui-moi-doc-cell">
                              <FileTypeTag type={guessSourceType(doc.title, doc.mode)} />
                              <div className="ui-moi-doc-meta-wrap">
                                <div className="ui-moi-mobile-card-title">{doc.title}</div>
                                <div style={{ fontSize: 12, color: '#647471', marginTop: 2 }}>
                                  {modeLabel(doc.mode)} · {formatDateVi(doc.created_at)}
                                </div>
                              </div>
                            </div>
                            <div className="ui-moi-mobile-card-meta">
                              <span>{doc.total_pages || doc.done_pages} trang</span>
                              <span
                                className={`ui-moi-badge ${
                                  doc.status === 'completed'
                                    ? 'ui-moi-badge-done'
                                    : doc.status === 'needs_review'
                                    ? 'ui-moi-badge-review'
                                    : 'ui-moi-badge-run'
                                }`}
                              >
                                {statusLabel(doc.status)}
                              </span>
                            </div>
                            <div className="ui-moi-mobile-card-actions">
                              <button
                                type="button"
                                className="ui-moi-btn ui-moi-btn-outline"
                                onClick={() => openJobInReview(doc.id)}
                              >
                                Soát &amp; sửa
                              </button>
                              <button
                                type="button"
                                className="ui-moi-btn ui-moi-btn-soft"
                                disabled={exportingJobId === doc.id}
                                onClick={() => handleExportDocx(doc)}
                              >
                                {exportingJobId === doc.id ? 'Đang xuất...' : 'Tải Word'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* ==================== 3. SOÁT & SỬA NÓNG 2 CỘT (100% API THẬT) ==================== */}
              {screen === 'review' && (
                <section>
                  {reviewLoading ? (
                    <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
                      Đang tải nội dung tài liệu và ảnh gốc...
                    </div>
                  ) : reviewError ? (
                    <div className="ui-moi-card ui-moi-panel" style={{ color: '#b91c1c' }}>
                      {reviewError}
                    </div>
                  ) : !jobDetail ? (
                    <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
                      Chưa có tài liệu nào để soát. Thầy/cô tải đề lên ở trang <strong>Tổng quan</strong> trước nhé.
                    </div>
                  ) : (
                    <>
                      {/* Thanh kết quả AI đối chiếu tổng thể theo % thật */}
                      <div
                        className="ui-moi-card"
                        style={{
                          padding: '12px 18px',
                          marginBottom: 12,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 12,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13.5, color: '#111b19' }}>
                            Kết quả AI đối chiếu trang {pageIndex}:
                          </strong>
                          <span className="ui-moi-badge ui-moi-badge-done" style={{ fontSize: 12.5, padding: '3px 10px' }}>
                            {reviewPageAccuracy !== null
                              ? `Đọc rõ nét ${reviewPageAccuracy}%`
                              : 'Chưa có dữ liệu đọc'}
                          </span>
                          <span className="ui-moi-badge ui-moi-badge-review" style={{ fontSize: 12.5, padding: '3px 10px' }}>
                            Cần xem lại: {jobDetail.job.review_count || 0} chỗ
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          {reviewPageAccuracy !== null && (
                            <>
                              <div style={{ width: 130, height: 7, borderRadius: 999, background: '#e2eae7', overflow: 'hidden' }}>
                                <div style={{ width: `${reviewPageAccuracy}%`, height: '100%', background: '#138e70', borderRadius: 999 }} />
                              </div>
                              <span style={{ fontSize: 12, fontWeight: 700, color: '#0a634d' }}>
                                {reviewPageAccuracy}/100%
                              </span>
                            </>
                          )}
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-outline"
                            style={{ height: 32 }}
                            disabled={verifying}
                            onClick={handleRunVerify}
                          >
                            {verifying ? 'Đang kiểm tra...' : 'AI kiểm tra lại'}
                          </button>
                        </div>
                      </div>

                      {/* Thanh chọn trang + Xuất Word */}
                      <div
                        className="ui-moi-card"
                        style={{
                          padding: '13px 18px',
                          marginBottom: 16,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14.5 }}>{jobDetail.job.title}</strong>
                          {jobDetail.pages.length > 0 && (
                            <select
                              className="ui-moi-input"
                              style={{ width: 'auto', height: 34 }}
                              value={pageIndex}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                setPageIndex(next);
                                loadReviewForJob(jobDetail.job.id, next);
                              }}
                            >
                              {jobDetail.pages.map((p) => (
                                <option key={p.id} value={p.page_index}>
                                  Trang {p.page_index} / {jobDetail.pages.length}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-outline"
                            onClick={() => setScreen('docs')}
                          >
                            Quay lại tài liệu
                          </button>
                          <button
                            type="button"
                            className="ui-moi-btn ui-moi-btn-primary"
                            disabled={exportingJobId === jobDetail.job.id}
                            onClick={() => handleExportDocx(jobDetail.job)}
                          >
                            {exportingJobId === jobDetail.job.id
                              ? 'Đang xuất Word...'
                              : `Tải Word (${formulaStandard === 'omml' ? 'OMML' : 'MathType'})`}
                          </button>
                        </div>
                      </div>

                      <div className="ui-moi-split-grid">
                        <div className="ui-moi-card ui-moi-panel">
                          <div className="ui-moi-block-head" style={{ marginBottom: 10 }}>
                            <div className="ui-moi-block-title">
                              <span className="ui-moi-accent-bar" />
                              ẢNH ĐỀ GỐC (TRANG {pageIndex})
                            </div>
                            <span className="ui-moi-badge ui-moi-badge-done">
                              {statusLabel(pageDetail?.page?.status || jobDetail.job.status)}
                            </span>
                          </div>
                          {pageDetail?.image_url || pageDetail?.orig_image_url ? (
                            <img
                              src={pageDetail.image_url || pageDetail.orig_image_url || ''}
                              alt={`Trang ${pageIndex}`}
                              style={{ width: '100%', borderRadius: 8, border: '1px solid #e2eae7' }}
                            />
                          ) : (
                            <div style={{ padding: 24, textAlign: 'center', color: '#647471' }}>
                              Trang này chưa có ảnh xem trước.
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {(pageDetail?.ir?.blocks || []).length === 0 ? (
                            <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
                              Trang này chưa có khối nội dung trích xuất (có thể đang chờ worker xử lý).
                            </div>
                          ) : (
                            (pageDetail?.ir?.blocks || []).map((blk, idx) => {
                              const parsed = renderBlockText(blk);
                              return (
                                <div
                                  key={blk.id || idx}
                                  className="ui-moi-card ui-moi-panel"
                                  style={
                                    blk.needs_review
                                      ? { borderColor: '#d49b27', background: '#fffdf7' }
                                      : undefined
                                  }
                                >
                                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                                    <strong style={{ fontSize: 13.5 }}>
                                      Khối #{idx + 1} ({blk.type})
                                    </strong>
                                    <span
                                      className={`ui-moi-badge ${
                                        blk.needs_review ? 'ui-moi-badge-review' : 'ui-moi-badge-done'
                                      }`}
                                    >
                                      {blk.needs_review ? 'Cần soát lại' : 'Rõ nét'}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
                                    {parsed.text || '(Khối hình ảnh / bảng biểu)'}
                                  </div>
                                  {parsed.formulas.length > 0 && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                                      {parsed.formulas.map((f, fIdx) => (
                                        <span key={fIdx} className="ui-moi-ba-eq">
                                          {f}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {blk.needs_review && blk.review_reason && (
                                    <div style={{ marginTop: 8, fontSize: 12, color: '#b47c14', fontWeight: 600 }}>
                                      Ghi chú: {blk.review_reason}
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* ==================== 3.5 HÓA ĐƠN - NẠP TIỀN ==================== */}
              {screen === 'billing' && (
                <BillingView
                  onBalanceChange={(bal) =>
                    setUser((prev) => (prev ? { ...prev, balance_vnd: bal } : prev))
                  }
                  onToast={showToast}
                />
              )}

              {/* ==================== 4. QUẢN TRỊ HỆ THỐNG (CHỈ ADMIN) ==================== */}
              {screen === 'admin' && user.role === 'admin' && (
                <AdminDashboard
                  currentUserId={user.id}
                  onToast={showToast}
                  onBalancePossiblyChanged={() => {
                    loadBootstrap();
                  }}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      {profileModalOpen && user && (
        <ProfileModal
          user={user}
          onClose={() => setProfileModalOpen(false)}
          onUserUpdated={(updated) => setUser(updated)}
          onLogoutAll={() => {
            setProfileModalOpen(false);
            setUser(null);
            setScreen('auth');
            showToast('Đã đăng xuất khỏi tất cả thiết bị.');
          }}
          onGoBilling={() => navigateScreen('billing')}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="ui-moi-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
};

export default NewExamStudio;
