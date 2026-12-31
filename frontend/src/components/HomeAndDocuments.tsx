import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import {
  ApiError,
  apiFetch,
  formatDateVi,
  JobItem,
  modeLabel,
  statusLabel,
  UserProfile,
} from '../api';

export const StatusBadge: React.FC<{ status: string; amberProcessing?: boolean }> = ({
  status,
  amberProcessing = false,
}) => {
  const cls =
    status === 'processing' && amberProcessing
      ? 'status-badge status-processing-amber'
      : `status-badge status-${status}`;
  return <span className={cls}>{statusLabel(status)}</span>;
};

export const HomePage: React.FC<{
  announcement: string;
  configWarnings?: string[];
  onNavigate: (path: string) => void;
  onTotalCountLoaded?: (count: number) => void;
}> = ({ announcement, configWarnings, onNavigate, onTotalCountLoaded }) => {
  const [recentItems, setRecentItems] = useState<JobItem[]>([]);
  const [allItems, setAllItems] = useState<JobItem[]>([]);
  const [totalJobs, setTotalJobs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<{ items: JobItem[]; total?: number }>('/api/jobs?scope=mine&page=1&page_size=10'),
      apiFetch<{ items: JobItem[]; total?: number }>('/api/jobs?scope=mine&page=1&page_size=100').catch(
        () => null
      ),
    ])
      .then(([recentRes, fullRes]) => {
        if (!active) return;
        const rec = recentRes?.items || [];
        const full = fullRes?.items || rec;
        const total =
          typeof fullRes?.total === 'number'
            ? fullRes.total
            : typeof recentRes?.total === 'number'
            ? recentRes.total
            : full.length;
        setRecentItems(rec);
        setAllItems(full);
        setTotalJobs(total);
        onTotalCountLoaded?.(total);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Không tải được danh sách tài liệu.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const stats = useMemo(() => {
    const source = allItems.length > 0 ? allItems : recentItems;
    const convertedDocs = source.filter(
      (j) => j.status === 'completed' || j.status === 'needs_review'
    ).length;
    const processedPages = source.reduce((acc, j) => acc + (Number(j.done_pages) || 0), 0);
    const needReviewJobs = source.filter(
      (j) => j.status === 'needs_review' || (Number(j.review_count) || 0) > 0
    ).length;
    return {
      convertedDocs,
      processedPages,
      needReviewJobs,
      total: totalJobs ?? source.length,
    };
  }, [allItems, recentItems, totalJobs]);

  const filteredRecent = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = q ? (allItems.length > 0 ? allItems : recentItems) : recentItems;
    if (!q) return base;
    return base.filter((item) => (item.title || '').toLowerCase().includes(q)).slice(0, 15);
  }, [recentItems, allItems, searchQuery]);

  return (
    <div>
      {configWarnings && configWarnings.length > 0 && (
        <div className="alert-banner alert-warn">
          <strong>Cảnh báo cấu hình (chỉ quản trị viên thấy):</strong>
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            {configWarnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {announcement && (
        <div className="alert-banner alert-ok" style={{ background: '#FFFFFF', borderColor: 'var(--forest-tint-border)' }}>
          <strong style={{ display: 'block', marginBottom: 2 }}>Thông báo hệ thống</strong>
          <span style={{ whiteSpace: 'pre-wrap', color: 'var(--text-body)' }}>{announcement}</span>
        </div>
      )}

      <div className="page-header-row">
        <div>
          <h1 className="page-title">Chuyển đề sang Word</h1>
          <p className="page-subtitle">
            Tải tệp PDF hoặc ảnh đề thi lên, kiểm tra từng trang cạnh ảnh gốc rồi tải về tệp Word sửa được
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={() => onNavigate('/new')}
        >
          <Plus size={17} strokeWidth={2.2} />
          <span>Tạo tài liệu mới</span>
        </button>
      </div>

      {/* 3 Stat Cards from 100% real API data */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Tài liệu đã chuyển</div>
          <div className="stat-value">{loading ? '—' : stats.convertedDocs}</div>
          <div className="stat-caption">Đã chuyển đổi thành công</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Trang đã xử lý</div>
          <div className="stat-value">{loading ? '—' : stats.processedPages}</div>
          <div className="stat-caption">Tổng số trang PDF &amp; ảnh</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Cần xem lại</div>
          <div className="stat-value">{loading ? '—' : stats.needReviewJobs}</div>
          <div className="stat-caption">Chờ kiểm tra thủ công</div>
        </div>
      </div>

      {/* Recent Documents Card */}
      <div className="ui-card-flush">
        <div className="card-toolbar">
          <h2 className="card-toolbar-title">Tài liệu gần đây</h2>
          <div className="card-toolbar-actions">
            <div className="search-box">
              <Search size={15} className="search-box-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Tìm kiếm tài liệu..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Tìm kiếm tài liệu gần đây"
              />
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => onNavigate('/documents')}
            >
              Xem tất cả
            </button>
          </div>
        </div>

        {error && (
          <div style={{ padding: '14px 20px 0' }}>
            <div className="alert-banner alert-error">{error}</div>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '28px 22px', color: 'var(--text-muted)', fontSize: 13.5 }}>
            Đang tải danh sách tài liệu...
          </div>
        ) : filteredRecent.length === 0 ? (
          <div style={{ padding: '32px 22px', color: 'var(--text-muted)', fontSize: 14 }}>
            {searchQuery.trim()
              ? 'Không tìm thấy tài liệu nào khớp từ khoá.'
              : 'Chưa có tài liệu nào. Thầy/cô bấm "+ Tạo tài liệu mới" để bắt đầu.'}
          </div>
        ) : (
          <>
            <div className="table-scroll desktop-table-only">
              <table className="clean-table">
                <thead>
                  <tr>
                    <th>Tên tài liệu</th>
                    <th>Ngày tạo</th>
                    <th>Số trang</th>
                    <th>Trạng thái</th>
                    <th style={{ textAlign: 'right' }}>Hành động</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecent.map((job) => (
                    <tr key={job.id}>
                      <td className="doc-title-cell">
                        <span className="doc-title-ellipsis" title={job.title}>
                          {job.title}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                        {formatDateVi(job.created_at)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {job.status === 'processing' || job.status === 'queued'
                          ? `${job.done_pages}/${job.total_pages} trang`
                          : `${job.total_pages || job.done_pages} trang`}
                      </td>
                      <td>
                        <StatusBadge status={job.status} />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onNavigate(`/jobs/${job.id}`)}
                        >
                          Mở
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="mobile-doc-cards">
              {filteredRecent.map((job) => (
                <div key={job.id} className="mobile-doc-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                    <div
                      style={{
                        fontWeight: 600,
                        color: 'var(--text-strong)',
                        minWidth: 0,
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={job.title}
                    >
                      {job.title}
                    </div>
                    <StatusBadge status={job.status} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
                    <span>
                      {formatDateVi(job.created_at)} · {job.total_pages || job.done_pages} trang
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onNavigate(`/jobs/${job.id}`)}
                    >
                      Mở
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export const DocumentsPage: React.FC<{
  user: UserProfile;
  onNavigate: (path: string) => void;
  onTotalCountLoaded?: (count: number) => void;
}> = ({ user, onNavigate, onTotalCountLoaded }) => {
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<JobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadJobs = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        scope: 'mine',
        status: statusFilter,
        page: '1',
        page_size: '50',
      });
      if (query.trim()) {
        params.set('q', query.trim());
      }
      const res = await apiFetch<{ items: JobItem[]; total?: number }>(
        `/api/jobs?${params.toString()}`
      );
      setItems(res.items || []);
      if (statusFilter === 'all' && !query.trim()) {
        onTotalCountLoaded?.(typeof res.total === 'number' ? res.total : res.items.length);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được danh sách tài liệu.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadJobs();
  }, [statusFilter]);

  const handleDelete = async (job: JobItem) => {
    if (
      !window.confirm(
        `Thầy/cô chắc chắn muốn xoá tài liệu "${job.title}" và toàn bộ tệp liên quan?`
      )
    ) {
      return;
    }
    setDeletingId(job.id);
    try {
      await apiFetch(`/api/jobs/${job.id}`, { method: 'DELETE' });
      await loadJobs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể xoá tài liệu.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Tài liệu của tôi</h1>
          <p className="page-subtitle">
            Quản lý, lọc trạng thái và mở lại toàn bộ các đề thi đã tải lên hệ thống
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={() => onNavigate('/new')}
        >
          <Plus size={17} strokeWidth={2.2} />
          <span>Tạo tài liệu mới</span>
        </button>
      </div>

      <div className="ui-card-flush">
        <div className="card-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: 1 }}>
            <select
              className="ui-select"
              style={{ width: 'auto', minWidth: 168, padding: '7px 12px' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Lọc theo trạng thái"
            >
              <option value="all">Mọi trạng thái</option>
              <option value="processing">Đang xử lý</option>
              <option value="needs_review">Cần xem lại</option>
              <option value="completed">Hoàn thành</option>
              <option value="failed">Lỗi</option>
            </select>

            <div className="search-box" style={{ flex: '1 1 220px', maxWidth: 320 }}>
              <Search size={15} className="search-box-icon" />
              <input
                type="text"
                className="search-input"
                style={{ width: '100%' }}
                placeholder="Tìm theo tên tài liệu..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadJobs();
                }}
              />
            </div>

            <button type="button" className="btn" onClick={loadJobs}>
              Tìm
            </button>
          </div>
        </div>

        {error && (
          <div style={{ padding: '14px 20px 0' }}>
            <div className="alert-banner alert-error">{error}</div>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '28px 22px', color: 'var(--text-muted)' }}>
            Đang tải danh sách...
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: '30px 22px', color: 'var(--text-muted)' }}>
            Không có tài liệu nào khớp bộ lọc.
          </div>
        ) : (
          <>
            <div className="table-scroll desktop-table-only">
              <table className="clean-table">
                <thead>
                  <tr>
                    <th>Tên tài liệu</th>
                    <th>Chế độ</th>
                    <th>Ngày tạo</th>
                    <th>Số trang</th>
                    <th>Trạng thái</th>
                    <th style={{ textAlign: 'right' }}>Hành động</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((job) => {
                    const canDelete = job.owner_id === user.id || user.role === 'admin';
                    return (
                      <tr key={job.id}>
                        <td className="doc-title-cell">
                          <span className="doc-title-ellipsis" title={job.title}>
                            {job.title}
                          </span>
                          {job.review_count > 0 && (
                            <div className="doc-sub-hint">
                              Cần xem lại: {job.review_count} chỗ
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                          {modeLabel(job.mode)}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                          {formatDateVi(job.created_at)}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {job.done_pages}/{job.total_pages} trang
                        </td>
                        <td>
                          <StatusBadge status={job.status} />
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => onNavigate(`/jobs/${job.id}`)}
                            >
                              Mở
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={deletingId === job.id}
                                onClick={() => handleDelete(job)}
                                title="Xoá tài liệu"
                              >
                                <Trash2 size={14} />
                                <span>Xoá</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mobile-doc-cards">
              {items.map((job) => {
                const canDelete = job.owner_id === user.id || user.role === 'admin';
                return (
                  <div key={job.id} className="mobile-doc-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                      <div
                        style={{
                          fontWeight: 600,
                          color: 'var(--text-strong)',
                          minWidth: 0,
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={job.title}
                      >
                        {job.title}
                      </div>
                      <StatusBadge status={job.status} />
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      {modeLabel(job.mode)} · {formatDateVi(job.created_at)} · {job.done_pages}/{job.total_pages} trang
                      {job.review_count > 0 ? ` · Cần soát ${job.review_count} chỗ` : ''}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onNavigate(`/jobs/${job.id}`)}
                      >
                        Mở
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={deletingId === job.id}
                          onClick={() => handleDelete(job)}
                        >
                          Xoá
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
