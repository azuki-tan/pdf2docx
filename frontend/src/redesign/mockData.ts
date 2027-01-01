// Dữ liệu mẫu (mockData) cho trọn bộ 5 màn hình giao diện mới.
// TODO: gắn API ở đây khi tích hợp vào dự án gốc (ví dụ: /api/me, /api/jobs, /api/admin/users).

export type FormulaStandard = 'omml' | 'mathtype';
export type ExamDocStatus = 'done' | 'review' | 'processing';

export interface MockUser {
  id: string;
  fullName: string;
  username: string;
  email: string;
  roleLabel: string;
  initials: string;
  pagesUsedToday: number;
  pagesQuotaDaily: number;
}

export interface MockExamDoc {
  id: string;
  title: string;
  subject: string;
  grade: string;
  sourceType: 'pdf' | 'scan' | 'photo';
  pageCount: number;
  formulaStandard: FormulaStandard;
  status: ExamDocStatus;
  flaggedCount: number;
  progressPct: number;
  updatedAt: string;
  fileSize: string;
}

export interface MockNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  unread: boolean;
}

export interface MockReviewBlock {
  id: string;
  label: string;
  questionNo: string;
  content: string;
  formulaPreview: string;
  needsReview: boolean;
  reviewReason?: string;
  hasFigure?: boolean;
}

export interface MockAdminUser {
  id: string;
  fullName: string;
  email: string;
  role: 'admin' | 'teacher';
  docsCount: number;
  pagesThisMonth: number;
  active: boolean;
  lastActive: string;
}

export interface MockAuditEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  time: string;
}

// TODO: gắn API ở đây -> GET /api/me
export const MOCK_USER: MockUser = {
  id: 'u-admin-01',
  fullName: 'Nguyễn Minh Quân',
  username: 'admin',
  email: 'quan.gvtoan@thpt-chuyen.edu.vn',
  roleLabel: 'Giáo viên · Quản trị',
  initials: 'MQ',
  pagesUsedToday: 38,
  pagesQuotaDaily: 200,
};

// TODO: gắn API ở đây -> GET /api/jobs?scope=mine
export const MOCK_EXAM_DOCS: MockExamDoc[] = [
  {
    id: 'job-101',
    title: 'Đề thi thử THPT Quốc Gia 2026 — Toán 12 (Mã 101)',
    subject: 'Toán học',
    grade: 'Lớp 12',
    sourceType: 'pdf',
    pageCount: 6,
    formulaStandard: 'omml',
    status: 'done',
    flaggedCount: 0,
    progressPct: 100,
    updatedAt: '5 phút trước',
    fileSize: '2.4 MB',
  },
  {
    id: 'job-102',
    title: 'Đề kiểm tra giữa kì 1 Vật Lý 11 — Bản chụp điện thoại',
    subject: 'Vật lý',
    grade: 'Lớp 11',
    sourceType: 'photo',
    pageCount: 4,
    formulaStandard: 'mathtype',
    status: 'review',
    flaggedCount: 3,
    progressPct: 100,
    updatedAt: '28 phút trước',
    fileSize: '5.1 MB',
  },
  {
    id: 'job-103',
    title: 'Chuyên đề Tích phân & Số phức (Đề có vết khoanh mực)',
    subject: 'Toán học',
    grade: 'Lớp 12',
    sourceType: 'scan',
    pageCount: 12,
    formulaStandard: 'omml',
    status: 'processing',
    flaggedCount: 0,
    progressPct: 62,
    updatedAt: 'Đang chạy · 7/12 trang',
    fileSize: '8.7 MB',
  },
  {
    id: 'job-104',
    title: 'Đề HSG Hóa học 10 cấp Tỉnh — Bảng tuần hoàn & Phản ứng',
    subject: 'Hóa học',
    grade: 'Lớp 10',
    sourceType: 'pdf',
    pageCount: 5,
    formulaStandard: 'mathtype',
    status: 'done',
    flaggedCount: 0,
    progressPct: 100,
    updatedAt: 'Hôm qua, 16:40',
    fileSize: '1.9 MB',
  },
  {
    id: 'job-105',
    title: 'Đề ôn tập Tiếng Anh 9 học kì 2 — Đọc hiểu & Ngữ pháp',
    subject: 'Tiếng Anh',
    grade: 'Lớp 9',
    sourceType: 'scan',
    pageCount: 8,
    formulaStandard: 'omml',
    status: 'done',
    flaggedCount: 0,
    progressPct: 100,
    updatedAt: '2 ngày trước',
    fileSize: '3.2 MB',
  },
];

// TODO: gắn API ở đây -> GET /api/notifications (hoặc tổng hợp trạng thái job)
export const MOCK_NOTIFICATIONS: MockNotification[] = [
  {
    id: 'n-1',
    title: 'Hoàn tất chuyển đổi Đề thi thử Toán 12 (Mã 101)',
    detail: '6 trang · 42 công thức Word Equation sẵn sàng tải xuống.',
    time: '5 phút trước',
    unread: true,
  },
  {
    id: 'n-2',
    title: 'Phát hiện 3 vị trí ảnh mờ ở Đề Vật Lý 11',
    detail: 'Đề nghị thầy/cô kiểm tra lại Câu 4 và Câu 9 trước khi xuất Word.',
    time: '28 phút trước',
    unread: true,
  },
  {
    id: 'n-3',
    title: 'Đề HSG Hóa học 10 đã xuất thành công',
    detail: 'Chuẩn MathType (OLE/MTEF), giữ nguyên 4 bảng dữ liệu.',
    time: 'Hôm qua',
    unread: false,
  },
];

// TODO: gắn API ở đây -> GET /api/jobs/:id/pages/:pageIndex/ir
export const MOCK_REVIEW_BLOCKS: MockReviewBlock[] = [
  {
    id: 'blk-1',
    label: 'Rõ nét',
    questionNo: 'Câu 1.',
    content:
      'Cho hàm số bậc ba có đồ thị như hình vẽ bên. Giá trị cực đại của hàm số đã cho bằng bao nhiêu?',
    formulaPreview: 'y = x³ − 3x² + 2',
    needsReview: false,
    hasFigure: true,
  },
  {
    id: 'blk-2',
    label: 'Cần soát lại',
    questionNo: 'Câu 4.',
    content:
      'Tính thể tích khối tròn xoay tạo thành khi quay hình phẳng giới hạn bởi các đường sau quanh trục Ox:',
    formulaPreview: 'V = π ∫₀² (√(x + 1))² dx',
    needsReview: true,
    reviewReason:
      'Góc ảnh chụp bị bóng nhẹ ở cận trên của dấu tích phân (số 2). Thầy/cô đối chiếu lại với ảnh gốc.',
  },
  {
    id: 'blk-3',
    label: 'Rõ nét',
    questionNo: 'Câu 5.',
    content:
      'Trong không gian Oxyz, phương trình mặt cầu tâm I(1; −2; 3) và bán kính R = 5 là:',
    formulaPreview: '(x − 1)² + (y + 2)² + (z − 3)² = 25',
    needsReview: false,
  },
];

// TODO: gắn API ở đây -> GET /api/admin/users
export const MOCK_ADMIN_USERS: MockAdminUser[] = [
  {
    id: 'u-1',
    fullName: 'Nguyễn Minh Quân',
    email: 'quan.gvtoan@thpt-chuyen.edu.vn',
    role: 'admin',
    docsCount: 42,
    pagesThisMonth: 284,
    active: true,
    lastActive: 'Đang hoạt động',
  },
  {
    id: 'u-2',
    fullName: 'Trần Thị Thu Hà',
    email: 'ha.vatly@thpt-chuyen.edu.vn',
    role: 'teacher',
    docsCount: 29,
    pagesThisMonth: 196,
    active: true,
    lastActive: '14 phút trước',
  },
  {
    id: 'u-3',
    fullName: 'Lê Hoàng Nam',
    email: 'nam.hoahoc@thpt-chuyen.edu.vn',
    role: 'teacher',
    docsCount: 18,
    pagesThisMonth: 112,
    active: true,
    lastActive: 'Hôm qua',
  },
  {
    id: 'u-4',
    fullName: 'Phạm Ngọc Lan',
    email: 'lan.tienganh@thpt-chuyen.edu.vn',
    role: 'teacher',
    docsCount: 7,
    pagesThisMonth: 48,
    active: false,
    lastActive: '5 ngày trước',
  },
];

// TODO: gắn API ở đây -> GET /api/admin/audit-logs
export const MOCK_AUDIT_LOGS: MockAuditEntry[] = [
  {
    id: 'log-1',
    actor: 'Trần Thị Thu Hà',
    action: 'Xuất tệp Word (MathType)',
    target: 'Đề kiểm tra giữa kì 1 Vật Lý 11',
    time: '14 phút trước',
  },
  {
    id: 'log-2',
    actor: 'Nguyễn Minh Quân',
    action: 'Tạo bản chuyển mới (OMML)',
    target: 'Đề thi thử THPT Quốc Gia 2026 — Toán 12',
    time: '32 phút trước',
  },
  {
    id: 'log-3',
    actor: 'Lê Hoàng Nam',
    action: 'Cập nhật cấu hình thông báo',
    target: 'Thông báo bảo trì cuối tuần',
    time: 'Hôm qua, 17:15',
  },
];
