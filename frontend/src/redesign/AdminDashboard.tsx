import React, { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  apiFetch,
  AUDIT_LABELS,
  formatDateVi,
  formatVnd,
  PaymentOrderItem,
  ROLE_LABELS,
  UserProfile,
  WalletTxItem,
} from '../api';

type AdminTabId = 'users' | 'transactions' | 'pricing' | 'models' | 'sepay' | 'settings' | 'audit';

interface AdminTransactionsData {
  summary: {
    total_topup_vnd: number;
    total_usage_vnd: number;
    total_user_balance_vnd: number;
    pending_orders_count: number;
  };
  orders: PaymentOrderItem[];
  transactions: WalletTxItem[];
}

interface AdminAIModelsData {
  ai_base_url: string;
  has_api_key: boolean;
  ai_api_key_masked: string;
  models: Record<string, string>;
}

interface AdminSepayData {
  config: {
    enabled: boolean;
    bank_code: string;
    account_number: string;
    account_name: string;
    transfer_prefix: string;
    has_api_key: boolean;
    api_key_masked: string;
  };
  webhook_url: string;
  ipn_url: string;
  logs: Array<{
    id: string;
    created_at: string | null;
    sepay_tx_id: string | null;
    gateway: string | null;
    account_number: string | null;
    transfer_type: string | null;
    transfer_amount: number;
    content: string | null;
    reference_code: string | null;
    matched_order_id: string | null;
    status: string;
    message: string | null;
  }>;
}

const AI_ROLE_LABELS: Record<string, string> = {
  planner: 'Planner (Phân vùng trang)',
  extractor: 'Extractor (Đọc đề chính)',
  specialist: 'Specialist (Vùng khó / viết tay)',
  verifier: 'Verifier (Đối chiếu mắt người)',
  adjudicator: 'Adjudicator (Phân xử xung đột)',
  figure: 'Figure (Vẽ lại hình học SVG)',
  fallback: 'Fallback (Dự phòng khi lỗi)',
};

const BANK_SUGGESTIONS = ['MB', 'VCB', 'TCB', 'ACB', 'BIDV', 'VPB', 'TPB', 'VIB', 'ICB', 'STB', 'MSB', 'OCB'];

export const AdminDashboard: React.FC<{
  currentUserId: string;
  onToast: (msg: string) => void;
  onBalancePossiblyChanged: () => void;
}> = ({ currentUserId, onToast, onBalancePossiblyChanged }) => {
  const [tab, setTab] = useState<AdminTabId>('users');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Tab 1: Users
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [createForm, setCreateForm] = useState({
    username: '',
    email: '',
    full_name: '',
    password: '',
    role: 'teacher',
    initial_balance_vnd: '0',
  });
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editForm, setEditForm] = useState({ full_name: '', email: '', role: 'teacher', is_active: true, new_password: '' });
  const [balanceTarget, setBalanceTarget] = useState<UserProfile | null>(null);
  const [balanceForm, setBalanceForm] = useState({ amount_vnd: '50000', note: '' });

  // Tab 2: Transactions
  const [txData, setTxData] = useState<AdminTransactionsData | null>(null);
  const [txSubTab, setTxSubTab] = useState<'orders' | 'wallet'>('orders');
  const [txKindFilter, setTxKindFilter] = useState<string>('all');

  // Tab 3: Pricing
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [priceLabels, setPriceLabels] = useState<Record<string, { label: string; unit: string }>>({});
  const [savingPricing, setSavingPricing] = useState(false);

  // Tab 4: AI Models
  const [aiData, setAiData] = useState<AdminAIModelsData | null>(null);
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiModelsForm, setAiModelsForm] = useState<Record<string, string>>({});
  const [savingModels, setSavingModels] = useState(false);
  const [testingRole, setTestingRole] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  // Tab 5: SePay
  const [sepayData, setSepayData] = useState<AdminSepayData | null>(null);
  const [sepayForm, setSepayForm] = useState({
    enabled: true,
    bank_code: 'MB',
    account_number: '',
    account_name: '',
    transfer_prefix: 'NAP',
    api_key: '',
  });
  const [savingSepay, setSavingSepay] = useState(false);
  const [testOrderCode, setTestOrderCode] = useState('');
  const [testingWebhook, setTestingWebhook] = useState(false);

  // Tab 6 & 7: Settings & Audit
  const [settingsForm, setSettingsForm] = useState({
    announcement: '',
    max_active_jobs_per_user: 3,
    original_ttl_hours: 24,
    output_ttl_days: 30,
  });
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actor: string; action: string; created_at: string }>>([]);

  const loadTab = useCallback(async (targetTab: AdminTabId) => {
    setLoading(true);
    setError('');
    try {
      if (targetTab === 'users') {
        const res = await apiFetch<{ items: UserProfile[] }>('/api/admin/users');
        setUsers(res.items || []);
      } else if (targetTab === 'transactions') {
        const res = await apiFetch<AdminTransactionsData>('/api/admin/transactions');
        setTxData(res);
      } else if (targetTab === 'pricing') {
        const res = await apiFetch<{ prices: Record<string, number>; labels: Record<string, { label: string; unit: string }> }>('/api/admin/pricing');
        setPrices(res.prices || {});
        setPriceLabels(res.labels || {});
      } else if (targetTab === 'models') {
        const res = await apiFetch<AdminAIModelsData>('/api/admin/ai-models');
        setAiData(res);
        setAiBaseUrl(res.ai_base_url || '');
        setAiApiKeyInput('');
        setAiModelsForm(res.models || {});
      } else if (targetTab === 'sepay') {
        const res = await apiFetch<AdminSepayData>('/api/admin/sepay');
        setSepayData(res);
        setSepayForm({
          enabled: res.config.enabled,
          bank_code: res.config.bank_code || 'MB',
          account_number: res.config.account_number || '',
          account_name: res.config.account_name || '',
          transfer_prefix: res.config.transfer_prefix || 'NAP',
          api_key: '',
        });
      } else if (targetTab === 'settings') {
        const res = await apiFetch<any>('/api/admin/settings');
        setSettingsForm({
          announcement: res.announcement || '',
          max_active_jobs_per_user: res.max_active_jobs_per_user || 3,
          original_ttl_hours: res.original_ttl_hours || 24,
          output_ttl_days: res.output_ttl_days || 30,
        });
      } else if (targetTab === 'audit') {
        const res = await apiFetch<{ items: any[] }>('/api/admin/audit-logs');
        setAuditLogs(res.items || []);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu quản trị.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTab(tab);
  }, [tab, loadTab]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: createForm.username.trim(),
          email: createForm.email.trim() || undefined,
          full_name: createForm.full_name.trim(),
          password: createForm.password,
          role: createForm.role,
          initial_balance_vnd: Math.max(0, parseInt(createForm.initial_balance_vnd || '0', 10) || 0),
        }),
      });
      setCreateForm({ username: '', email: '', full_name: '', password: '', role: 'teacher', initial_balance_vnd: '0' });
      setShowCreateUser(false);
      onToast('Đã tạo tài khoản mới.');
      loadTab('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tạo được tài khoản.');
    }
  };

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditForm({
      full_name: u.full_name || '',
      email: u.email || '',
      role: u.role || 'teacher',
      is_active: u.is_active !== false,
      new_password: '',
    });
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setError('');
    try {
      await apiFetch(`/api/admin/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: editForm.full_name.trim(),
          email: editForm.email.trim(),
          role: editForm.role,
          is_active: editForm.is_active,
          new_password: editForm.new_password.trim() || undefined,
        }),
      });
      setEditingUser(null);
      onToast('Đã cập nhật thông tin tài khoản.');
      loadTab('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không cập nhật được tài khoản.');
    }
  };

  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceTarget) return;
    const amt = parseInt(balanceForm.amount_vnd, 10);
    if (!amt || Number.isNaN(amt)) {
      setError('Vui lòng nhập số tiền khác 0 (nhập số âm để trừ tiền).');
      return;
    }
    setError('');
    try {
      await apiFetch(`/api/admin/users/${balanceTarget.id}/adjust-balance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_vnd: amt, note: balanceForm.note.trim() }),
      });
      setBalanceTarget(null);
      setBalanceForm({ amount_vnd: '50000', note: '' });
      onToast(`Đã ${amt > 0 ? 'cộng' : 'trừ'} ${formatVnd(Math.abs(amt))} cho ${balanceTarget.username}.`);
      loadTab('users');
      onBalancePossiblyChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không điều chỉnh được số dư.');
    }
  };

  const handleDeleteUser = async (u: UserProfile) => {
    if (!window.confirm(`Xoá vĩnh viễn tài khoản "${u.username}" (${u.email || u.full_name})?`)) return;
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      onToast(`Đã xoá tài khoản ${u.username}.`);
      loadTab('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không xoá được tài khoản.');
    }
  };

  const handleConfirmOrder = async (orderId: string) => {
    if (!window.confirm('Xác nhận đơn nạp này đã thanh toán và cộng tiền vào ví khách?')) return;
    try {
      await apiFetch(`/api/admin/orders/${orderId}/confirm`, { method: 'POST' });
      onToast('Đã xác nhận đơn và cộng tiền thành công.');
      loadTab('transactions');
      onBalancePossiblyChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không xác nhận được đơn.');
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      await apiFetch(`/api/admin/orders/${orderId}/cancel`, { method: 'POST' });
      onToast('Đã huỷ đơn nạp tiền.');
      loadTab('transactions');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không huỷ được đơn.');
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPricing(true);
    setError('');
    try {
      await apiFetch('/api/admin/pricing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prices }),
      });
      onToast('Đã lưu bảng giá dịch vụ.');
      onBalancePossiblyChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không lưu được bảng giá.');
    } finally {
      setSavingPricing(false);
    }
  };

  const handleSaveAiModels = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingModels(true);
    setError('');
    try {
      const res = await apiFetch<AdminAIModelsData>('/api/admin/ai-models', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ai_base_url: aiBaseUrl.trim(),
          ai_api_key: aiApiKeyInput.trim() || undefined,
          models: aiModelsForm,
        }),
      });
      setAiData(res);
      setAiApiKeyInput('');
      onToast('Đã cập nhật cấu hình Model AI (có hiệu lực ngay).');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không lưu được cấu hình Model AI.');
    } finally {
      setSavingModels(false);
    }
  };

  const handleTestModel = async (role: string) => {
    const model = (aiModelsForm[role] || '').trim();
    if (!model) return;
    setTestingRole(role);
    try {
      const res = await apiFetch<{ ok: boolean; latency_ms: number; reply: string }>('/api/admin/ai-models/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      });
      setTestResults((prev) => ({ ...prev, [role]: `OK (${res.latency_ms}ms)` }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [role]: `Lỗi: ${err instanceof ApiError ? err.message : 'Kết nối thất bại'}`,
      }));
    } finally {
      setTestingRole(null);
    }
  };

  const handleSaveSepay = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSepay(true);
    setError('');
    try {
      const res = await apiFetch<AdminSepayData>('/api/admin/sepay', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: sepayForm.enabled,
          bank_code: sepayForm.bank_code.trim(),
          account_number: sepayForm.account_number.trim(),
          account_name: sepayForm.account_name.trim(),
          transfer_prefix: sepayForm.transfer_prefix.trim(),
          api_key: sepayForm.api_key.trim() || undefined,
        }),
      });
      setSepayData(res);
      setSepayForm((prev) => ({ ...prev, api_key: '' }));
      onToast('Đã lưu cấu hình SePay & Webhook.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không lưu được cấu hình SePay.');
    } finally {
      setSavingSepay(false);
    }
  };

  const handleTestWebhook = async () => {
    if (!testOrderCode.trim()) return;
    setTestingWebhook(true);
    setError('');
    try {
      const res = await apiFetch<any>('/api/admin/sepay/test-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_code: testOrderCode.trim().toUpperCase() }),
      });
      onToast(`Kết quả test webhook: ${res.status} (${res.order_code || testOrderCode})`);
      setTestOrderCode('');
      loadTab('sepay');
      onBalancePossiblyChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Test webhook thất bại.');
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsForm),
      });
      onToast('Đã lưu cấu hình hệ thống.');
      onBalancePossiblyChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không lưu được cấu hình.');
    }
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val).then(
      () => onToast(`Đã sao chép ${label}.`),
      () => onToast(val)
    );
  };

  const tabs: Array<{ id: AdminTabId; label: string }> = [
    { id: 'users', label: `Tài khoản (${users.length})` },
    { id: 'transactions', label: 'Quản lý giao dịch' },
    { id: 'pricing', label: 'Giá dịch vụ' },
    { id: 'models', label: 'Model AI' },
    { id: 'sepay', label: 'SePay / Webhook' },
    { id: 'settings', label: 'Cấu hình chung' },
    { id: 'audit', label: 'Nhật ký' },
  ];

  const filteredWalletTxs = (txData?.transactions || []).filter(
    (t) => txKindFilter === 'all' || t.kind === txKindFilter
  );

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="ui-moi-admin-tabs" style={{ flexWrap: 'wrap' }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`ui-moi-btn ${tab === t.id ? 'ui-moi-btn-primary' : 'ui-moi-btn-outline'}`}
            style={{ height: 34, border: 'none' }}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 13.5 }}>
          {error}
        </div>
      )}

      {loading && (
        <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
          Đang tải dữ liệu quản trị...
        </div>
      )}

      {/* ==================== TAB 1: QUẢN LÝ TÀI KHOẢN ==================== */}
      {!loading && tab === 'users' && (
        <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '15px 18px', borderBottom: '1px solid #e2eae7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="ui-moi-block-title">
              <span className="ui-moi-accent-bar" />
              QUẢN LÝ TÀI KHOẢN NGƯỜI DÙNG
            </div>
            <button
              type="button"
              className="ui-moi-btn ui-moi-btn-primary"
              style={{ height: 33 }}
              onClick={() => setShowCreateUser((v) => !v)}
            >
              {showCreateUser ? 'Đóng biểu mẫu' : '+ Tạo tài khoản'}
            </button>
          </div>

          {showCreateUser && (
            <form
              onSubmit={handleCreateUser}
              style={{
                padding: 16,
                background: '#f8fbfa',
                borderBottom: '1px solid #e2eae7',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 10,
              }}
            >
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Tên đăng nhập *</label>
                <input className="ui-moi-input" required value={createForm.username} onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Email</label>
                <input type="email" className="ui-moi-input" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Họ và tên *</label>
                <input className="ui-moi-input" required value={createForm.full_name} onChange={(e) => setCreateForm({ ...createForm, full_name: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Mật khẩu *</label>
                <input type="password" className="ui-moi-input" required minLength={6} value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Vai trò</label>
                <select className="ui-moi-input" value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })}>
                  <option value="teacher">Giáo viên</option>
                  <option value="admin">Quản trị viên</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Số dư ban đầu (VNĐ)</label>
                <input type="number" className="ui-moi-input" min={0} step={1000} value={createForm.initial_balance_vnd} onChange={(e) => setCreateForm({ ...createForm, initial_balance_vnd: e.target.value })} />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="ui-moi-btn ui-moi-btn-primary">Tạo tài khoản</button>
              </div>
            </form>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table className="ui-moi-table">
              <thead>
                <tr>
                  <th>Họ và tên (Name)</th>
                  <th>Email / Tài khoản</th>
                  <th>Vai trò (Role)</th>
                  <th style={{ textAlign: 'right' }}>Tiền (Số dư)</th>
                  <th>Trạng thái</th>
                  <th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 700 }}>{u.full_name || u.username}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{u.email || '—'}</div>
                      <div style={{ fontSize: 11.5, color: '#647471' }}>@{u.username}</div>
                    </td>
                    <td>
                      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: u.role === 'admin' ? '#ede9fe' : '#e0f2fe', color: u.role === 'admin' ? '#5b21b6' : '#0369a1' }}>
                        {ROLE_LABELS[u.role] || u.role}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#0f766e', whiteSpace: 'nowrap' }}>
                      {formatVnd(u.balance_vnd || 0)}
                    </td>
                    <td>
                      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: u.is_active !== false ? '#dcfce7' : '#fee2e2', color: u.is_active !== false ? '#166534' : '#991b1b' }}>
                        {u.is_active !== false ? 'Hoạt động' : 'Đã khoá'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" className="ui-moi-btn ui-moi-btn-primary" style={{ height: 28, fontSize: 12 }} onClick={() => { setBalanceTarget(u); setBalanceForm({ amount_vnd: '50000', note: '' }); }}>
                          ± Tiền
                        </button>
                        <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 28, fontSize: 12 }} onClick={() => openEditUser(u)}>
                          Sửa
                        </button>
                        {u.id !== currentUserId && (
                          <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 28, fontSize: 12, color: '#b91c1c' }} onClick={() => handleDeleteUser(u)}>
                            Xoá
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal sửa user */}
      {editingUser && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 95, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setEditingUser(null)}>
          <form className="ui-moi-card" style={{ width: '100%', maxWidth: 440, padding: 20, background: '#fff', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()} onSubmit={handleSaveUserEdit}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Chỉnh sửa tài khoản: {editingUser.username}</h3>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Họ và tên</label>
              <input className="ui-moi-input" value={editForm.full_name} onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} required />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Email</label>
              <input type="email" className="ui-moi-input" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Vai trò</label>
                <select className="ui-moi-input" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}>
                  <option value="teacher">Giáo viên</option>
                  <option value="admin">Quản trị viên</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Trạng thái</label>
                <select className="ui-moi-input" value={editForm.is_active ? 'active' : 'disabled'} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.value === 'active' })} disabled={editingUser.id === currentUserId}>
                  <option value="active">Hoạt động</option>
                  <option value="disabled">Khoá tài khoản</option>
                </select>
              </div>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Đặt mật khẩu mới (để trống nếu không đổi)</label>
              <input type="password" className="ui-moi-input" minLength={6} value={editForm.new_password} onChange={(e) => setEditForm({ ...editForm, new_password: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="ui-moi-btn ui-moi-btn-outline" onClick={() => setEditingUser(null)}>Huỷ</button>
              <button type="submit" className="ui-moi-btn ui-moi-btn-primary">Lưu</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal cộng/trừ tiền */}
      {balanceTarget && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 95, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setBalanceTarget(null)}>
          <form className="ui-moi-card" style={{ width: '100%', maxWidth: 420, padding: 20, background: '#fff', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()} onSubmit={handleAdjustBalance}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Điều chỉnh số dư: {balanceTarget.full_name || balanceTarget.username}</h3>
            <div style={{ fontSize: 13, color: '#647471' }}>
              Số dư hiện tại: <strong style={{ color: '#0f766e' }}>{formatVnd(balanceTarget.balance_vnd || 0)}</strong>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Số tiền VNĐ (dương = cộng, âm = trừ)</label>
              <input type="number" className="ui-moi-input" required value={balanceForm.amount_vnd} onChange={(e) => setBalanceForm({ ...balanceForm, amount_vnd: e.target.value })} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Ghi chú lý do</label>
              <input className="ui-moi-input" placeholder="VD: Nạp thủ công chuyển khoản / Hoàn tiền..." value={balanceForm.note} onChange={(e) => setBalanceForm({ ...balanceForm, note: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="ui-moi-btn ui-moi-btn-outline" onClick={() => setBalanceTarget(null)}>Huỷ</button>
              <button type="submit" className="ui-moi-btn ui-moi-btn-primary">Xác nhận</button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== TAB 2: QUẢN LÝ GIAO DỊCH ==================== */}
      {!loading && tab === 'transactions' && txData && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="ui-moi-kpi-grid">
            <div className="ui-moi-kpi-card ui-moi-kpi-mint">
              <div className="ui-moi-kpi-label">TỔNG TIỀN ĐÃ NẠP</div>
              <div className="ui-moi-kpi-val" style={{ fontSize: 22 }}>{formatVnd(txData.summary.total_topup_vnd)}</div>
            </div>
            <div className="ui-moi-kpi-card ui-moi-kpi-sky">
              <div className="ui-moi-kpi-label">DOANH THU SỬ DỤNG</div>
              <div className="ui-moi-kpi-val" style={{ fontSize: 22 }}>{formatVnd(txData.summary.total_usage_vnd)}</div>
            </div>
            <div className="ui-moi-kpi-card ui-moi-kpi-lavender">
              <div className="ui-moi-kpi-label">TỔNG SỐ DƯ VÍ KHÁCH</div>
              <div className="ui-moi-kpi-val" style={{ fontSize: 22 }}>{formatVnd(txData.summary.total_user_balance_vnd)}</div>
            </div>
            <div className="ui-moi-kpi-card ui-moi-kpi-peach">
              <div className="ui-moi-kpi-label">ĐƠN CHỜ THANH TOÁN</div>
              <div className="ui-moi-kpi-val" style={{ fontSize: 22 }}>{txData.summary.pending_orders_count}</div>
            </div>
          </div>

          <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2eae7', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className={`ui-moi-btn ${txSubTab === 'orders' ? 'ui-moi-btn-primary' : 'ui-moi-btn-outline'}`} style={{ height: 32 }} onClick={() => setTxSubTab('orders')}>
                  Đơn nạp QR ({txData.orders.length})
                </button>
                <button type="button" className={`ui-moi-btn ${txSubTab === 'wallet' ? 'ui-moi-btn-primary' : 'ui-moi-btn-outline'}`} style={{ height: 32 }} onClick={() => setTxSubTab('wallet')}>
                  Biến động số dư ({txData.transactions.length})
                </button>
              </div>
              {txSubTab === 'wallet' && (
                <select className="ui-moi-input" style={{ width: 200, height: 34 }} value={txKindFilter} onChange={(e) => setTxKindFilter(e.target.value)}>
                  <option value="all">Tất cả loại GD</option>
                  <option value="topup">Nạp tiền QR</option>
                  <option value="usage">Sử dụng dịch vụ</option>
                  <option value="admin_adjust">Điều chỉnh Admin</option>
                  <option value="signup_bonus">Thưởng đăng ký</option>
                  <option value="refund">Hoàn tiền</option>
                </select>
              )}
            </div>

            {txSubTab === 'orders' ? (
              <div style={{ overflowX: 'auto' }}>
                <table className="ui-moi-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Người dùng</th>
                      <th>Mã đơn</th>
                      <th style={{ textAlign: 'right' }}>Số tiền</th>
                      <th>Trạng thái</th>
                      <th style={{ textAlign: 'right' }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txData.orders.map((o) => (
                      <tr key={o.id}>
                        <td style={{ whiteSpace: 'nowrap', color: '#647471' }}>{formatDateVi(o.created_at)}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{o.user_name || '—'}</div>
                          <div style={{ fontSize: 11.5, color: '#647471' }}>{o.user_email}</div>
                        </td>
                        <td style={{ fontWeight: 700 }}>{o.order_code}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: '#16a34a' }}>+{formatVnd(o.paid_amount_vnd || o.amount_vnd)}</td>
                        <td>{o.status}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {o.status === 'pending' && (
                            <span style={{ display: 'inline-flex', gap: 6 }}>
                              <button type="button" className="ui-moi-btn ui-moi-btn-primary" style={{ height: 28, fontSize: 12 }} onClick={() => handleConfirmOrder(o.id)}>Xác nhận</button>
                              <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 28, fontSize: 12, color: '#b91c1c' }} onClick={() => handleCancelOrder(o.id)}>Huỷ</button>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="ui-moi-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Người dùng</th>
                      <th>Loại</th>
                      <th>Mô tả</th>
                      <th style={{ textAlign: 'right' }}>Biến động</th>
                      <th style={{ textAlign: 'right' }}>Số dư sau</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredWalletTxs.map((t) => (
                      <tr key={t.id}>
                        <td style={{ whiteSpace: 'nowrap', color: '#647471' }}>{formatDateVi(t.created_at)}</td>
                        <td>{t.user_email || t.user_name}</td>
                        <td>{t.kind}</td>
                        <td>{t.description}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: t.amount_vnd >= 0 ? '#16a34a' : '#dc2626' }}>
                          {t.amount_vnd >= 0 ? `+${formatVnd(t.amount_vnd)}` : formatVnd(t.amount_vnd)}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatVnd(t.balance_after)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: GIÁ TIỀN TỪNG DỊCH VỤ ==================== */}
      {!loading && tab === 'pricing' && (
        <form className="ui-moi-card ui-moi-panel" style={{ maxWidth: 740 }} onSubmit={handleSavePricing}>
          <div className="ui-moi-block-title" style={{ marginBottom: 14 }}>
            <span className="ui-moi-accent-bar ui-moi-gold" />
            QUẢN LÝ GIÁ TIỀN TỪNG DỊCH VỤ (VNĐ)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {Object.keys(prices).map((k) => (
              <div key={k} style={{ display: 'grid', gridTemplateColumns: '1fr 180px 100px', gap: 12, alignItems: 'center' }}>
                <label style={{ fontSize: 13.5, fontWeight: 600, color: '#0f172a' }}>
                  {priceLabels[k]?.label || k}
                </label>
                <input
                  type="number"
                  className="ui-moi-input"
                  min={0}
                  step={100}
                  value={prices[k] ?? 0}
                  onChange={(e) => setPrices({ ...prices, [k]: Math.max(0, parseInt(e.target.value || '0', 10) || 0) })}
                />
                <span style={{ fontSize: 12.5, color: '#647471' }}>{priceLabels[k]?.unit || 'VNĐ'}</span>
              </div>
            ))}
          </div>
          <button type="submit" className="ui-moi-btn ui-moi-btn-primary" style={{ marginTop: 16 }} disabled={savingPricing}>
            {savingPricing ? 'Đang lưu...' : 'Lưu bảng giá dịch vụ'}
          </button>
        </form>
      )}

      {/* ==================== TAB 4: QUẢN LÝ CÁC MODEL AI ==================== */}
      {!loading && tab === 'models' && aiData && (
        <form className="ui-moi-card ui-moi-panel" style={{ maxWidth: 820 }} onSubmit={handleSaveAiModels}>
          <div className="ui-moi-block-title" style={{ marginBottom: 6 }}>
            <span className="ui-moi-accent-bar" />
            QUẢN LÝ GATEWAY &amp; CÁC MODEL AI (ÁP DỤNG NGAY KHÔNG CẦN RESTART)
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#647471' }}>
            Cấu hình lưu tại đây sẽ ghi đè trực tiếp lên biến môi trường <code>.env</code> cho cả Web và Worker.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>AI Base URL (OpenAI-compatible)</label>
              <input className="ui-moi-input" value={aiBaseUrl} onChange={(e) => setAiBaseUrl(e.target.value)} placeholder="https://platform.beeknoee.com/api/v1" />
            </div>
            <div>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>
                AI API Key {aiData.has_api_key ? `(hiện tại: ${aiData.ai_api_key_masked})` : '(chưa có)'}
              </label>
              <input type="password" className="ui-moi-input" value={aiApiKeyInput} onChange={(e) => setAiApiKeyInput(e.target.value)} placeholder="Để trống nếu giữ nguyên API key hiện tại" />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {Object.keys(AI_ROLE_LABELS).map((role) => (
              <div key={role} style={{ display: 'grid', gridTemplateColumns: '230px 1fr auto', gap: 10, alignItems: 'center' }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>{AI_ROLE_LABELS[role]}</label>
                <input
                  className="ui-moi-input"
                  value={aiModelsForm[role] || ''}
                  onChange={(e) => setAiModelsForm({ ...aiModelsForm, [role]: e.target.value })}
                  placeholder="VD: bee-tok/claude-sonnet-5-5"
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="ui-moi-btn ui-moi-btn-outline"
                    style={{ height: 36 }}
                    disabled={testingRole === role}
                    onClick={() => handleTestModel(role)}
                  >
                    {testingRole === role ? 'Đang thử...' : 'Test'}
                  </button>
                  {testResults[role] && (
                    <span style={{ fontSize: 12, fontWeight: 600, color: testResults[role].startsWith('OK') ? '#16a34a' : '#b91c1c', maxWidth: 160 }}>
                      {testResults[role]}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button type="submit" className="ui-moi-btn ui-moi-btn-primary" style={{ marginTop: 16 }} disabled={savingModels}>
            {savingModels ? 'Đang lưu...' : 'Lưu cấu hình Model AI'}
          </button>
        </form>
      )}

      {/* ==================== TAB 5: KÊNH ĐỐI CHIẾU SEPAY / WEBHOOKS / IPN ==================== */}
      {!loading && tab === 'sepay' && sepayData && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="ui-moi-card ui-moi-panel" style={{ background: '#f0fdfa', border: '1px solid #99f6e4' }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#0f766e', marginBottom: 8 }}>
              ĐƯỜNG DẪN ĐỐI CHIẾU SEPAY (WEBHOOK / IPN)
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, minWidth: 110 }}>Webhook URL:</span>
                <code style={{ padding: '4px 8px', background: '#fff', borderRadius: 6, border: '1px solid #cbd5e1' }}>{sepayData.webhook_url}</code>
                <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 28, fontSize: 12 }} onClick={() => copyText(sepayData.webhook_url, 'Webhook URL')}>Sao chép</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, minWidth: 110 }}>IPN URL (alias):</span>
                <code style={{ padding: '4px 8px', background: '#fff', borderRadius: 6, border: '1px solid #cbd5e1' }}>{sepayData.ipn_url}</code>
                <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 28, fontSize: 12 }} onClick={() => copyText(sepayData.ipn_url, 'IPN URL')}>Sao chép</button>
              </div>
              <div style={{ fontSize: 12.5, color: '#334155' }}>
                Trên trang quản trị <strong>my.sepay.vn → Webhooks</strong>: dán URL trên, chọn kiểu chứng thực <strong>API Key</strong> (SePay gửi header <code>Authorization: Apikey &lt;KEY&gt;</code>) và sự kiện <strong>Có tiền vào</strong>.
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 16, alignItems: 'start' }}>
            <form className="ui-moi-card ui-moi-panel" onSubmit={handleSaveSepay} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="ui-moi-block-title">
                <span className="ui-moi-accent-bar" />
                CẤU HÌNH TÀI KHOẢN NGÂN HÀNG &amp; SEPAY API KEY
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                <input type="checkbox" checked={sepayForm.enabled} onChange={(e) => setSepayForm({ ...sepayForm, enabled: e.target.checked })} />
                Bật cổng thanh toán QR SePay
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>Mã ngân hàng (VietQR)</label>
                  <input list="sepay-bank-list" className="ui-moi-input" value={sepayForm.bank_code} onChange={(e) => setSepayForm({ ...sepayForm, bank_code: e.target.value })} placeholder="MB, VCB, TCB, ACB..." required />
                  <datalist id="sepay-bank-list">
                    {BANK_SUGGESTIONS.map((b) => <option key={b} value={b} />)}
                  </datalist>
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>Tiền tố nội dung CK</label>
                  <input className="ui-moi-input" value={sepayForm.transfer_prefix} onChange={(e) => setSepayForm({ ...sepayForm, transfer_prefix: e.target.value })} placeholder="NAP" required />
                </div>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Số tài khoản ngân hàng</label>
                <input className="ui-moi-input" value={sepayForm.account_number} onChange={(e) => setSepayForm({ ...sepayForm, account_number: e.target.value })} placeholder="Nhập số tài khoản nhận tiền" required />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Tên chủ tài khoản (không dấu, in hoa)</label>
                <input className="ui-moi-input" value={sepayForm.account_name} onChange={(e) => setSepayForm({ ...sepayForm, account_name: e.target.value })} placeholder="NGUYEN VAN A" />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>
                  SePay Webhook API Key {sepayData.config.has_api_key ? `(đã lưu: ${sepayData.config.api_key_masked})` : '(chưa thiết lập)'}
                </label>
                <input type="password" className="ui-moi-input" value={sepayForm.api_key} onChange={(e) => setSepayForm({ ...sepayForm, api_key: e.target.value })} placeholder="Để trống nếu giữ nguyên API Key cũ" />
              </div>
              <button type="submit" className="ui-moi-btn ui-moi-btn-primary" disabled={savingSepay}>
                {savingSepay ? 'Đang lưu...' : 'Lưu cấu hình SePay'}
              </button>
            </form>

            <div className="ui-moi-card ui-moi-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="ui-moi-block-title">
                <span className="ui-moi-accent-bar ui-moi-gold" />
                KIỂM THỬ WEBHOOK ĐỐI CHIẾU
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: '#647471' }}>
                Nhập mã đơn nạp tiền đang chờ thanh toán (VD: <code>NAP1A2B3C4D</code>) để giả lập SePay bắn webhook xác nhận tiền vào và cộng số dư tự động.
              </p>
              <input className="ui-moi-input" placeholder="Nhập mã đơn (VD: NAP...)" value={testOrderCode} onChange={(e) => setTestOrderCode(e.target.value)} />
              <button type="button" className="ui-moi-btn ui-moi-btn-primary" disabled={testingWebhook || !testOrderCode.trim()} onClick={handleTestWebhook}>
                {testingWebhook ? 'Đang giả lập...' : 'Giả lập SePay Webhook'}
              </button>
            </div>
          </div>

          <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2eae7', fontWeight: 700, fontSize: 14 }}>
              NHẬT KÝ WEBHOOK / IPN SEPAY GẦN ĐÂY ({sepayData.logs.length})
            </div>
            {sepayData.logs.length === 0 ? (
              <div style={{ padding: 20, color: '#647471', fontSize: 13 }}>Chưa nhận được webhook nào từ SePay.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="ui-moi-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Ngân hàng / Mã GD</th>
                      <th style={{ textAlign: 'right' }}>Số tiền</th>
                      <th>Nội dung CK</th>
                      <th>Trạng thái</th>
                      <th>Kết quả</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sepayData.logs.map((l) => (
                      <tr key={l.id}>
                        <td style={{ whiteSpace: 'nowrap', color: '#647471' }}>{formatDateVi(l.created_at)}</td>
                        <td>{l.gateway || '—'} / {l.sepay_tx_id || '—'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatVnd(l.transfer_amount)}</td>
                        <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.content}</td>
                        <td style={{ fontWeight: 700, color: l.status === 'matched' ? '#16a34a' : l.status === 'unauthorized' ? '#b91c1c' : '#647471' }}>{l.status}</td>
                        <td style={{ fontSize: 12.5 }}>{l.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 6: CẤU HÌNH CHUNG ==================== */}
      {!loading && tab === 'settings' && (
        <form className="ui-moi-card ui-moi-panel" style={{ maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 12 }} onSubmit={handleSaveSettings}>
          <div className="ui-moi-block-title">
            <span className="ui-moi-accent-bar ui-moi-gold" />
            THÔNG BÁO &amp; CẤU HÌNH HỆ THỐNG
          </div>
          <div>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>Thông báo hệ thống</label>
            <textarea className="ui-moi-textarea" value={settingsForm.announcement} onChange={(e) => setSettingsForm({ ...settingsForm, announcement: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Số tác vụ song song / user</label>
              <input type="number" className="ui-moi-input" min={1} max={50} value={settingsForm.max_active_jobs_per_user} onChange={(e) => setSettingsForm({ ...settingsForm, max_active_jobs_per_user: parseInt(e.target.value || '3', 10) })} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Lưu ảnh gốc (giờ)</label>
              <input type="number" className="ui-moi-input" min={1} max={720} value={settingsForm.original_ttl_hours} onChange={(e) => setSettingsForm({ ...settingsForm, original_ttl_hours: parseInt(e.target.value || '24', 10) })} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Lưu tệp Word (ngày)</label>
              <input type="number" className="ui-moi-input" min={1} max={365} value={settingsForm.output_ttl_days} onChange={(e) => setSettingsForm({ ...settingsForm, output_ttl_days: parseInt(e.target.value || '30', 10) })} />
            </div>
          </div>
          <div>
            <button type="submit" className="ui-moi-btn ui-moi-btn-primary">Lưu cấu hình</button>
          </div>
        </form>
      )}

      {/* ==================== TAB 7: NHẬT KÝ HOẠT ĐỘNG ==================== */}
      {!loading && tab === 'audit' && (
        <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
          {auditLogs.length === 0 ? (
            <div style={{ padding: 20, color: '#647471' }}>Chưa có nhật ký hoạt động nào.</div>
          ) : (
            <table className="ui-moi-table">
              <thead>
                <tr>
                  <th>Người thực hiện</th>
                  <th>Hành động</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td style={{ fontWeight: 600 }}>{log.actor || 'Hệ thống'}</td>
                    <td>{AUDIT_LABELS[log.action] || log.action}</td>
                    <td style={{ color: '#647471' }}>{formatDateVi(log.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
};
