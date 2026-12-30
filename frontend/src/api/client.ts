export interface User {
  id: string;
  username: string;
  full_name: string;
  role: "teacher" | "department_head" | "admin";
  department_id: string | null;
  department_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string | null;
}

export interface Job {
  id: string;
  owner_id: string;
  owner_name: string | null;
  department_id: string | null;
  title: string;
  mode: "clean_exam" | "restore_clean" | "handwriting" | "auto";
  status: "queued" | "processing" | "needs_review" | "completed" | "failed" | "cancelled";
  total_pages: number;
  done_pages: number;
  progress_pct: number;
  review_count: number;
  shared_with_department: boolean;
  error_message: string | null;
  original_expires_at: string | null;
  output_expires_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface PageSummary {
  id: string;
  page_index: number;
  width: number;
  height: number;
  status: string;
  review_count: number;
  error_message: string | null;
}

export interface TextRun {
  t: "text";
  s: string;
}

export interface MathRun {
  t: "math";
  latex: string;
  display: boolean;
}

export type Run = TextRun | MathRun;

export interface Choice {
  label: string;
  runs: Run[];
}

export interface FigureInfo {
  asset_id: string;
  redraw_asset_id: string | null;
  redraw_status: "none" | "pending" | "approved" | "rejected";
  caption_runs: Run[];
}

export interface Block {
  id: string;
  type: string;
  bbox: [number, number, number, number];
  confidence: number;
  needs_review: boolean;
  review_reason: string | null;
  runs: Run[];
  choices: Choice[];
  choice_layout: "1col" | "2col" | "2x2" | null;
  table_html: string | null;
  figure: FigureInfo | null;
  provenance?: { engine: string; prompt_version: string; task_id?: string | null } | null;
}

export interface PageIR {
  schema_version: number;
  page_index: number;
  size_pt: [number, number];
  mode: string;
  blocks: Block[];
}

export interface AssetInfo {
  id: string;
  kind: string;
  approved: boolean;
  url: string;
  meta: Record<string, unknown>;
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const code = data?.error?.code || `HTTP_${res.status}`;
    const msg = data?.error?.message || "Yêu cầu không thành công. Vui lòng thử lại.";
    throw new ApiError(code, msg, res.status);
  }
  return data as T;
}

export function statusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "Đang chờ";
    case "pending":
      return "Đang chờ";
    case "processing":
      return "Đang xử lý";
    case "needs_review":
      return "Cần xem lại";
    case "completed":
      return "Hoàn thành";
    case "failed":
      return "Lỗi";
    case "cancelled":
      return "Đã huỷ";
    default:
      return status;
  }
}

export function modeLabel(mode: string): string {
  switch (mode) {
    case "clean_exam":
      return "Đề in/scan sạch";
    case "restore_clean":
      return "Đề có vết khoanh học sinh";
    case "handwriting":
      return "Chữ viết tay";
    case "auto":
      return "Tự nhận diện";
    default:
      return mode;
  }
}

export function formatDateTimeVN(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
