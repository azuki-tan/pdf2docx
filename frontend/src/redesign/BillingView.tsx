import React, { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  apiFetch,
  formatDateVi,
  formatVnd,
  PaymentOrderItem,
  WalletTxItem,
} from '../api';

interface BillingOverviewData {
  balance_vnd: number;
  prices: Record<string, number>;
  price_labels: Record<string, { label: string; unit: string }>;
  sepay: {
    enabled: boolean;
    configured: boolean;
    bank_code: string;
    account_number: string;
    account_name: string;
    transfer_prefix: string;
  };
  orders: PaymentOrderItem[];
  transactions: WalletTxItem[];
}

const PRESET_AMOUNTS = [20000, 50000, 100000, 200000, 500000, 1000000];

const ORDER_STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  pending: { label: 'Chờ thanh toán', bg: '#fef3c7', color: '#92400e' },
  paid: { label: 'Thành công', bg: '#dcfce7', color: '#166534' },
  cancelled: { label: 'Đã huỷ', bg: '#f1f5f9', color: '#475569' },
  expired: { label: 'Hết hạn', bg: '#fee2e2', color: '#991b1b' },
};

const TX_KIND_LABELS: Record<string, string> = {
  topup: 'Nạp tiền QR',
  usage: 'Sử dụng dịch vụ',
  refund: 'Hoàn tiền',
  admin_adjust: 'Điều chỉnh quản trị',
  signup_bonus: 'Quà tặng đăng ký',
};

export const BillingView: React.FC<{
  onBalanceChange: (newBalance: number) => void;
  onToast: (msg: string) => void;
}> = ({ onBalanceChange, onToast }) => {
  const [data, setData] = useState<BillingOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [amountInput, setAmountInput] = useState('100000');
  const [creating, setCreating] = useState(false);
  const [activeOrder, setActiveOrder] = useState<PaymentOrderItem | null>(null);
  const [historyTab, setHistoryTab] = useState<'usage' | 'topup'>('usage');

  const loadBilling = useCallback(async () => {
    try {
      const res = await apiFetch<BillingOverviewData>('/api/billing/overview');
      setData(res);
      onBalanceChange(res.balance_vnd);
      setError('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu thanh toán.');
    } finally {
      setLoading(false);
    }
  }, [onBalanceChange]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  // Auto-poll pending QR order every 3 seconds
  useEffect(() => {
    if (!activeOrder || activeOrder.status !== 'pending') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{ order: PaymentOrderItem; balance_vnd: number }>(
          `/api/billing/orders/${activeOrder.id}`
        );
        if (res.order.status === 'paid') {
          setActiveOrder(res.order);
          onBalanceChange(res.balance_vnd);
          onToast(`Nạp tiền thành công +${formatVnd(res.order.paid_amount_vnd || res.order.amount_vnd)}!`);
          loadBilling();
        } else if (res.order.status !== 'pending') {
          setActiveOrder(res.order);
          loadBilling();
        }
      } catch {
        // ignore transient polling error
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeOrder, loadBilling, onBalanceChange, onToast]);

  const handleCreateOrder = async () => {
    const amt = parseInt(amountInput.replace(/[^\d]/g, ''), 10);
    const minTopup = data?.prices?.min_topup_vnd || 10000;
    if (!amt || Number.isNaN(amt) || amt < minTopup) {
      setError(`Vui lòng nhập số tiền nạp tối thiểu ${formatVnd(minTopup)}.`);
      return;
    }
    setError('');
    setCreating(true);
    try {
      const res = await apiFetch<{ order: PaymentOrderItem }>('/api/billing/topup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_vnd: amt }),
      });
      setActiveOrder(res.order);
      onToast(`Đã tạo mã QR thanh toán ${res.order.order_code}.`);
      loadBilling();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tạo được mã thanh toán.');
    } finally {
      setCreating(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      await apiFetch(`/api/billing/orders/${orderId}/cancel`, { method: 'POST' });
      if (activeOrder?.id === orderId) {
        setActiveOrder(null);
      }
      onToast('Đã huỷ đơn nạp tiền.');
      loadBilling();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Không huỷ được đơn.');
    }
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val).then(
      () => onToast(`Đã sao chép ${label}.`),
      () => onToast(`Nội dung: ${val}`)
    );
  };

  if (loading && !data) {
    return (
      <div className="ui-moi-card ui-moi-panel" style={{ color: '#647471' }}>
        Đang tải thông tin thanh toán...
      </div>
    );
  }

  const minTopup = data?.prices?.min_topup_vnd || 10000;
  const usageTxs = (data?.transactions || []).filter((t) => t.kind !== 'topup');
  const topupOrders = data?.orders || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h2 style={{ margin: '0 0 4px', fontSize: 22, fontWeight: 700, color: '#0f172a' }}>
          Hóa đơn - Nạp tiền
        </h2>
        <p style={{ margin: 0, fontSize: 13.5, color: '#647471' }}>
          Quản lý số dư ví, nạp tiền nhanh qua mã QR ngân hàng (tự động cộng sau 5–15 giây) và theo dõi lịch sử giao dịch.
        </p>
      </div>

      {error && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: 13.5,
          }}
        >
          {error}
        </div>
      )}

      {/* Hàng 1: Số dư hiện tại + Form Nạp tiền QR */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(280px, 1fr) minmax(360px, 1.7fr)',
          gap: 18,
          alignItems: 'start',
        }}
      >
        {/* Card trái: Số dư & Bảng giá */}
        <div className="ui-moi-card ui-moi-panel" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>Số dư hiện tại</div>
            <div style={{ fontSize: 12.5, color: '#647471', marginTop: 2 }}>
              Số tiền khả dụng để sử dụng các dịch vụ chuyển đề sang Word
            </div>
            <div
              style={{
                marginTop: 14,
                fontSize: 32,
                fontWeight: 800,
                color: '#0f766e',
                letterSpacing: '-0.02em',
              }}
            >
              {formatVnd(data?.balance_vnd || 0)}
            </div>
          </div>

          <div style={{ borderTop: '1px solid #e2eae7', paddingTop: 14 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#334155', marginBottom: 8 }}>
              BẢNG GIÁ DỊCH VỤ HIỆN HÀNH
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              {(
                [
                  'convert_clean_exam',
                  'convert_restore_clean',
                  'convert_handwriting',
                  'convert_auto',
                  'redraw_figure',
                  'reread_block',
                ] as const
              ).map((k) => {
                const info = data?.price_labels?.[k];
                const price = data?.prices?.[k] ?? 0;
                return (
                  <div
                    key={k}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      color: '#334155',
                    }}
                  >
                    <span>{info?.label || k}</span>
                    <strong style={{ color: '#0f172a', whiteSpace: 'nowrap' }}>
                      {price > 0 ? `${price.toLocaleString('vi-VN')}đ` : 'Miễn phí'}
                      <span style={{ fontWeight: 400, color: '#647471', fontSize: 11.5 }}>
                        {' '}
                        {info?.unit?.replace('VNĐ', '') || ''}
                      </span>
                    </strong>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Card phải: Nạp tiền QR */}
        <div className="ui-moi-card ui-moi-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>Nạp tiền</div>
            <div style={{ fontSize: 12.5, color: '#647471', marginTop: 2 }}>
              Chọn mệnh giá hoặc nhập số tiền mong muốn, sau đó quét mã QR để thanh toán
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 8 }}>
              Chọn mệnh giá
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {PRESET_AMOUNTS.map((amt) => {
                const active = Number(amountInput) === amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmountInput(String(amt))}
                    style={{
                      padding: '11px 10px',
                      borderRadius: 10,
                      border: active ? '2px solid #0f766e' : '1px solid #cbd5e1',
                      background: active ? '#f0fdfa' : '#ffffff',
                      color: active ? '#0f766e' : '#0f172a',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: 'pointer',
                    }}
                  >
                    {formatVnd(amt)}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
              Phương thức thanh toán
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 10, border: '2px solid #0f766e', background: '#f0fdfa', color: '#0f766e', fontWeight: 700, fontSize: 13.5 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7" />
                <rect x="14" y="3" width="7" height="7" />
                <rect x="3" y="14" width="7" height="7" />
                <path d="M14 14h3v3h-3zM20 14v3h-3M14 20h6" />
              </svg>
              <span>QR Code (Chuyển khoản ngân hàng 24/7)</span>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
              Số tiền nạp (tối thiểu {formatVnd(minTopup)})
            </label>
            <input
              type="number"
              className="ui-moi-input"
              min={minTopup}
              step={1000}
              placeholder={`Nhập số tiền (tối thiểu ${formatVnd(minTopup)})`}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />
          </div>

          {!data?.sepay?.configured && (
            <div style={{ padding: '10px 12px', borderRadius: 9, background: '#fef3c7', color: '#92400e', fontSize: 12.5 }}>
              Quản trị viên chưa cấu hình tài khoản ngân hàng SePay. Vui lòng thiết lập ở mục Quản trị → SePay.
            </div>
          )}

          <button
            type="button"
            className="ui-moi-btn ui-moi-btn-primary"
            style={{ height: 42, fontSize: 14.5, fontWeight: 700 }}
            disabled={creating || !data?.sepay?.configured}
            onClick={handleCreateOrder}
          >
            {creating ? 'Đang tạo mã thanh toán...' : 'Tạo mã thanh toán QR'}
          </button>
        </div>
      </div>

      {/* Khung QR thanh toán khi vừa tạo đơn hoặc bấm Xem QR */}
      {activeOrder && (
        <div
          className="ui-moi-card ui-moi-panel"
          style={{
            border: activeOrder.status === 'paid' ? '2px solid #16a34a' : '2px solid #0f766e',
            background: activeOrder.status === 'paid' ? '#f0fdf4' : '#ffffff',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontSize: 15.5, fontWeight: 700, color: '#0f172a' }}>
              {activeOrder.status === 'paid'
                ? `Đã thanh toán thành công đơn ${activeOrder.order_code}`
                : `Quét mã QR để nạp ${formatVnd(activeOrder.amount_vnd)}`}
            </div>
            <button
              type="button"
              className="ui-moi-btn ui-moi-btn-outline"
              style={{ height: 30 }}
              onClick={() => setActiveOrder(null)}
            >
              Đóng
            </button>
          </div>

          {activeOrder.status === 'paid' ? (
            <div style={{ fontSize: 14, color: '#166534', fontWeight: 600 }}>
              Số tiền +{formatVnd(activeOrder.paid_amount_vnd || activeOrder.amount_vnd)} đã được cộng vào số dư của bạn.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: 20, alignItems: 'center' }}>
              <div style={{ textAlign: 'center', padding: 10, borderRadius: 12, border: '1px solid #e2eae7', background: '#fff' }}>
                <img
                  src={activeOrder.qr_url}
                  alt={`QR ${activeOrder.order_code}`}
                  style={{ width: '100%', maxWidth: 220, borderRadius: 8, display: 'block', margin: '0 auto' }}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px dashed #e2e8f0', paddingBottom: 6 }}>
                  <span style={{ color: '#647471' }}>Ngân hàng:</span>
                  <strong>{activeOrder.bank_code}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px dashed #e2e8f0', paddingBottom: 6 }}>
                  <span style={{ color: '#647471' }}>Số tài khoản:</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <strong>{activeOrder.account_number}</strong>
                    <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 24, fontSize: 11.5 }} onClick={() => copyText(activeOrder.account_number, 'số tài khoản')}>
                      Sao chép
                    </button>
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px dashed #e2e8f0', paddingBottom: 6 }}>
                  <span style={{ color: '#647471' }}>Chủ tài khoản:</span>
                  <strong>{activeOrder.account_name || '—'}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px dashed #e2e8f0', paddingBottom: 6 }}>
                  <span style={{ color: '#647471' }}>Số tiền:</span>
                  <strong style={{ color: '#0f766e', fontSize: 15 }}>{formatVnd(activeOrder.amount_vnd)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px dashed #e2e8f0', paddingBottom: 6 }}>
                  <span style={{ color: '#647471' }}>Nội dung chuyển khoản (Bắt buộc):</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ color: '#b91c1c', fontSize: 15 }}>{activeOrder.order_code}</strong>
                    <button type="button" className="ui-moi-btn ui-moi-btn-outline" style={{ height: 24, fontSize: 11.5 }} onClick={() => copyText(activeOrder.order_code, 'nội dung chuyển khoản')}>
                      Sao chép
                    </button>
                  </span>
                </div>
                <div style={{ fontSize: 12.5, color: '#0f766e', background: '#f0fdfa', padding: '8px 12px', borderRadius: 8 }}>
                  Hệ thống đang tự động lắng nghe giao dịch từ ngân hàng (SePay). Vui lòng giữ nguyên <strong>nội dung chuyển khoản</strong> để được cộng tiền tự động sau 5–15 giây.
                </div>
                <div>
                  <button
                    type="button"
                    className="ui-moi-btn ui-moi-btn-outline"
                    style={{ height: 32, color: '#b91c1c', borderColor: '#fecaca' }}
                    onClick={() => handleCancelOrder(activeOrder.id)}
                  >
                    Huỷ đơn nạp này
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Hàng 2: Lịch sử giao dịch */}
      <div className="ui-moi-card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '16px 18px 12px', borderBottom: '1px solid #e2eae7' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>Lịch sử giao dịch</div>
          <div style={{ fontSize: 12.5, color: '#647471', marginTop: 2 }}>
            Xem chi tiết các giao dịch sử dụng dịch vụ chuyển đề và lịch sử nạp tiền
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12, background: '#f1f5f9', padding: 4, borderRadius: 10 }}>
            <button
              type="button"
              onClick={() => setHistoryTab('usage')}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: 13.5,
                background: historyTab === 'usage' ? '#ffffff' : 'transparent',
                color: historyTab === 'usage' ? '#0f172a' : '#647471',
                boxShadow: historyTab === 'usage' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
              }}
            >
              Lịch sử sử dụng ({usageTxs.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('topup')}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: 13.5,
                background: historyTab === 'topup' ? '#ffffff' : 'transparent',
                color: historyTab === 'topup' ? '#0f172a' : '#647471',
                boxShadow: historyTab === 'topup' ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
              }}
            >
              Lịch sử nạp ({topupOrders.length})
            </button>
          </div>
        </div>

        {historyTab === 'usage' ? (
          usageTxs.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#647471', fontSize: 13.5 }}>
              Chưa có giao dịch sử dụng dịch vụ nào.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="ui-moi-table">
                <thead>
                  <tr>
                    <th>Ngày giờ</th>
                    <th>Loại</th>
                    <th>Nội dung</th>
                    <th style={{ textAlign: 'right' }}>Số tiền</th>
                    <th style={{ textAlign: 'right' }}>Số dư sau GD</th>
                  </tr>
                </thead>
                <tbody>
                  {usageTxs.map((tx) => (
                    <tr key={tx.id}>
                      <td style={{ whiteSpace: 'nowrap', color: '#647471' }}>{formatDateVi(tx.created_at)}</td>
                      <td>{TX_KIND_LABELS[tx.kind] || tx.kind}</td>
                      <td>{tx.description}</td>
                      <td
                        style={{
                          textAlign: 'right',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          color: tx.amount_vnd >= 0 ? '#16a34a' : '#dc2626',
                        }}
                      >
                        {tx.amount_vnd >= 0 ? `+${formatVnd(tx.amount_vnd)}` : formatVnd(tx.amount_vnd)}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {formatVnd(tx.balance_after)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : topupOrders.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#647471', fontSize: 13.5 }}>
            Chưa có đơn nạp tiền nào.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-moi-table">
              <thead>
                <tr>
                  <th>Ngày giờ</th>
                  <th>Mã đơn / Nội dung CK</th>
                  <th style={{ textAlign: 'right' }}>Số tiền</th>
                  <th>Trạng thái</th>
                  <th style={{ textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {topupOrders.map((o) => {
                  const st = ORDER_STATUS_META[o.status] || { label: o.status, bg: '#f1f5f9', color: '#334155' };
                  return (
                    <tr key={o.id}>
                      <td style={{ whiteSpace: 'nowrap', color: '#647471' }}>{formatDateVi(o.created_at)}</td>
                      <td style={{ fontWeight: 700 }}>{o.order_code}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: '#16a34a', whiteSpace: 'nowrap' }}>
                        +{formatVnd(o.paid_amount_vnd || o.amount_vnd)}
                      </td>
                      <td>
                        <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: st.bg, color: st.color }}>
                          {st.label}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {o.status === 'pending' ? (
                          <span style={{ display: 'inline-flex', gap: 6 }}>
                            <button
                              type="button"
                              className="ui-moi-btn ui-moi-btn-primary"
                              style={{ height: 28, fontSize: 12 }}
                              onClick={() => setActiveOrder(o)}
                            >
                              Xem QR
                            </button>
                            <button
                              type="button"
                              className="ui-moi-btn ui-moi-btn-outline"
                              style={{ height: 28, fontSize: 12, color: '#b91c1c' }}
                              onClick={() => handleCancelOrder(o.id)}
                            >
                              Huỷ
                            </button>
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
