export class ApiError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function apiFetch<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const code = parsed?.error?.code || `HTTP_${res.status}`;
    const msg = parsed?.error?.message || 'Yêu cầu không thành công. Vui lòng thử lại.';
    throw new ApiError(code, msg, res.status);
  }
  return parsed as T;
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'queued':
    case 'pending':
      return 'Đang chờ';
    case 'processing':
      return 'Đang xử lý';
    case 'needs_review':
      return 'Cần xem lại';
    case 'completed':
      return 'Hoàn thành';
    case 'failed':
      return 'Lỗi';
    case 'cancelled':
      return 'Đã huỷ';
    default:
      return status;
  }
}

export function modeLabel(mode: string): string {
  switch (mode) {
    case 'clean_exam':
      return 'Đề in/scan sạch';
    case 'restore_clean':
      return 'Đề có vết khoanh của học sinh';
    case 'handwriting':
      return 'Chữ viết tay';
    case 'auto':
      return 'Tự nhận diện';
    default:
      return mode;
  }
}

export function formatDateVi(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const hh = get('hour');
    const mm = get('minute');
    const dd = get('day');
    const mo = get('month');
    const yy = get('year');
    if (hh && mm && dd && mo && yy) {
      return `${hh}:${mm} ${dd}/${mo}/${yy}`;
    }
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso;
  }
}

export const ROLE_LABELS: Record<string, string> = {
  teacher: 'Giáo viên',
  admin: 'Quản trị viên',
};

export function formatVnd(amount?: number | null): string {
  const n = Math.round(Number(amount || 0));
  return `${n.toLocaleString('vi-VN')}đ`;
}

export const AUDIT_LABELS: Record<string, string> = {
  login: 'Đăng nhập',
  login_google: 'Đăng nhập Google SSO',
  register: 'Đăng ký tài khoản',
  register_google: 'Đăng ký qua Google SSO',
  logout: 'Đăng xuất',
  logout_all: 'Đăng xuất tất cả thiết bị',
  change_password: 'Đổi mật khẩu',
  update_profile: 'Cập nhật hồ sơ',
  create_topup_order: 'Tạo đơn nạp tiền QR',
  admin_adjust_balance: 'Admin điều chỉnh số dư',
  admin_confirm_order: 'Admin xác nhận đơn nạp',
  admin_cancel_order: 'Admin huỷ đơn nạp',
  update_pricing: 'Cập nhật bảng giá dịch vụ',
  update_ai_models: 'Cập nhật model AI',
  update_sepay_config: 'Cập nhật cấu hình SePay',
  test_sepay_webhook: 'Kiểm thử SePay Webhook',
  delete_user: 'Xoá tài khoản',
  create_job: 'Tạo tài liệu mới',
  export_docx: 'Xuất tệp Word',
  verify_job: 'AI kiểm tra tổng thể',
  cancel_job: 'Huỷ xử lý tài liệu',
  delete_job: 'Xoá tài liệu',
  retry_page: 'Đọc lại trang',
  recrop_figure: 'Chọn lại vùng cắt hình',
  redraw_figure: 'Vẽ lại hình',
  create_user: 'Tạo tài khoản',
  update_user: 'Cập nhật tài khoản',
  update_settings: 'Cập nhật cấu hình',
  admin_view_job: 'Quản trị xem tài liệu',
  admin_view_page: 'Quản trị xem trang',
  admin_export_job: 'Quản trị xuất Word',
  admin_delete_job: 'Quản trị xoá tài liệu',
};

export const PROCESSING_MODES = [
  {
    value: 'clean_exam',
    label: 'Đề in/scan sạch',
    desc: 'Chép toàn bộ nội dung in trên trang, tối ưu cho đề rõ nét',
    recommended: false,
  },
  {
    value: 'restore_clean',
    label: 'Đề có vết khoanh của học sinh',
    desc: 'Bỏ vết khoanh, gạch mực, khôi phục nội dung đề gốc',
    recommended: false,
  },
  {
    value: 'handwriting',
    label: 'Chữ viết tay',
    desc: 'Chép chữ viết tay thành văn bản và công thức toán sửa được',
    recommended: false,
  },
  {
    value: 'auto',
    label: 'Tự nhận diện',
    desc: 'Hệ thống tự gợi ý chế độ phù hợp theo từng trang',
    recommended: true,
  },
] as const;

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  role: 'teacher' | 'admin' | string;
  balance_vnd?: number;
  email?: string | null;
  avatar_url?: string | null;
  has_google?: boolean;
  is_active?: boolean;
  must_change_password?: boolean;
  last_login_at?: string | null;
  created_at?: string | null;
}

export interface PublicSystemInfo {
  app_name: string;
  announcement: string;
  max_file_mb: number;
  max_pages_per_job: number;
  allow_registration?: boolean;
  google_sso_enabled?: boolean;
  turnstile_site_key?: string;
  prices?: Record<string, number>;
  price_labels?: Record<string, { label: string; unit: string }>;
  sepay_enabled?: boolean;
}

export interface PaymentOrderItem {
  id: string;
  user_id: string;
  user_name?: string | null;
  user_email?: string | null;
  order_code: string;
  amount_vnd: number;
  paid_amount_vnd?: number | null;
  method: string;
  status: string;
  bank_code: string;
  account_number: string;
  account_name: string;
  qr_url: string;
  sepay_tx_id?: string | null;
  note?: string | null;
  paid_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
}

export interface WalletTxItem {
  id: string;
  user_id: string;
  user_name?: string | null;
  user_email?: string | null;
  kind: string;
  service_code?: string | null;
  amount_vnd: number;
  balance_after: number;
  ref_type?: string | null;
  ref_id?: string | null;
  description: string;
  created_at?: string | null;
}

export interface JobItem {
  id: string;
  owner_id?: string;
  title: string;
  mode: string;
  status: string;
  total_pages: number;
  done_pages: number;
  progress_pct: number;
  review_count: number;
  error_message?: string | null;
  created_at: string;
  output_expires_at?: string | null;
}

export interface JobPageItem {
  id: string;
  page_index: number;
  status: string;
  review_count: number;
  error_message?: string | null;
  image_url?: string | null;
}

export interface IRRunText {
  t: 'text';
  s: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface IRRunMath {
  t: 'math';
  latex: string;
  display?: boolean;
}

export type IRRun = IRRunText | IRRunMath;

export interface IRChoice {
  label: string;
  runs: IRRun[];
}

export interface IRFigure {
  asset_id?: string | null;
  redraw_asset_id?: string | null;
  redraw_status?: string | null;
}

export interface IRBlock {
  id: string;
  type: string;
  bbox: [number, number, number, number];
  align?: 'left' | 'center' | 'right' | 'justify' | null;
  needs_review?: boolean;
  review_reason?: string | null;
  runs: IRRun[];
  choices: IRChoice[];
  table_html?: string | null;
  figure?: IRFigure | null;
}

export interface PageIR {
  blocks: IRBlock[];
  [key: string]: any;
}

export interface AssetInfo {
  id: string;
  url: string;
  [key: string]: any;
}

export interface ReviewReport {
  status: string;
  summary_vi: string;
  page_issues: Array<{ page_index: number; reason: string }>;
  checked_at?: string | null;
}
