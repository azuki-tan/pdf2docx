import React from 'react';

/**
 * Bộ biểu tượng & đồ họa SVG chỉnh chu cho hệ thống Chuyển Đề Sang Word.
 * Tông màu chủ đạo: Xanh lục bảo tươi (#0B8765) + Vàng hổ phách (#D99B16).
 */

/** Logo thương hiệu đặt trên thanh bên trái */
export const BrandLogoMark: React.FC<{ size?: number }> = ({ size = 40 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 42 42"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect width="42" height="42" rx="12" fill="rgba(255,255,255,0.16)" />
    <rect x="0.75" y="0.75" width="40.5" height="40.5" rx="11.25" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />
    <path
      d="M12 10.5C12 9.39543 12.8954 8.5 14 8.5H24.2L30 14.3V31.5C30 32.6046 29.1046 33.5 28 33.5H14C12.8954 33.5 12 32.6046 12 31.5V10.5Z"
      fill="#FFFFFF"
    />
    <path d="M24.2 8.5V13.2C24.2 13.8075 24.6925 14.3 25.3 14.3H30L24.2 8.5Z" fill="#A7F3D0" />
    <path d="M15.5 15.2H21.8" stroke="#6EE7B7" strokeWidth="1.9" strokeLinecap="round" />
    <path
      d="M15.5 20.8L17.6 27.6L21 22.4L24.4 27.6L26.5 20.8"
      stroke="#0F7D62"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Icon thanh điều hướng bên trái (18px, nét mảnh sắc nét) */
export const RailIcon: React.FC<{
  kind: 'home' | 'upload' | 'docs' | 'review' | 'admin' | 'login';
}> = ({ kind }) => {
  const props = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  switch (kind) {
    case 'home':
      return (
        <svg {...props}>
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
          <path d="M9.5 21v-6.5h5V21" />
        </svg>
      );
    case 'upload':
      return (
        <svg {...props}>
          <path d="M12 3v12" />
          <path d="m7 8 5-5 5 5" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      );
    case 'docs':
      return (
        <svg {...props}>
          <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        </svg>
      );
    case 'review':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M12 4v16" />
          <path d="M15.5 9.5h2.5" />
          <path d="M15.5 14h2.5" />
        </svg>
      );
    case 'admin':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      );
    case 'login':
      return (
        <svg {...props}>
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
          <polyline points="10 17 15 12 10 7" />
          <line x1="15" y1="12" x2="3" y2="12" />
        </svg>
      );
  }
};

/** Icon nhỏ trong 4 thẻ KPI đầu trang */
export const KpiBadgeIcon: React.FC<{ kind: 'docs' | 'alert' | 'check' | 'quota' }> = ({
  kind,
}) => {
  const props = {
    width: 19,
    height: 19,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  if (kind === 'docs') {
    return (
      <span className="ui-moi-kpi-ico ui-moi-ico-mint">
        <svg {...props}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </svg>
      </span>
    );
  }
  if (kind === 'alert') {
    return (
      <span className="ui-moi-kpi-ico ui-moi-ico-peach">
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4" />
          <path d="M12 16h.01" />
        </svg>
      </span>
    );
  }
  if (kind === 'check') {
    return (
      <span className="ui-moi-kpi-ico ui-moi-ico-sky">
        <svg {...props}>
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M17 7h4v4" />
        </svg>
      </span>
    );
  }
  return (
    <span className="ui-moi-kpi-ico ui-moi-ico-lavender">
      <svg {...props}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    </span>
  );
};

/** Biểu đồ Donut sắc nét thể hiện độ chính xác AI đọc đề từ dữ liệu thật (luôn đủ 100% khi có dữ liệu) */
export const FormulaDonutChart: React.FC<{
  matchedPct: number | null;
  reviewPct: number | null;
}> = ({ matchedPct, reviewPct }) => {
  const r = 52;
  const c = 2 * Math.PI * r;
  const hasData = matchedPct !== null && reviewPct !== null;
  const safeMatched = hasData ? Math.max(0, Math.min(100, matchedPct)) : 0;
  const safeReview = hasData ? Math.max(0, 100 - safeMatched) : 0;
  const matchLen = (safeMatched / 100) * c;
  const reviewLen = (safeReview / 100) * c;

  return (
    <div className="ui-moi-donut-wrap">
      <svg
        width="146"
        height="146"
        viewBox="0 0 146 146"
        aria-label={hasData ? `AI đọc rõ nét ${safeMatched}%` : 'Chưa có dữ liệu đọc đề'}
      >
        <circle cx="73" cy="73" r={r} fill="none" stroke="#E8ECEA" strokeWidth="18" />
        {hasData && safeMatched > 0 && (
          <circle
            cx="73"
            cy="73"
            r={r}
            fill="none"
            stroke="#138E70"
            strokeWidth="18"
            strokeDasharray={`${matchLen} ${c - matchLen}`}
            transform="rotate(-90 73 73)"
          />
        )}
        {hasData && safeReview > 0 && (
          <circle
            cx="73"
            cy="73"
            r={r}
            fill="none"
            stroke="#D99B1E"
            strokeWidth="18"
            strokeDasharray={`${reviewLen} ${c - reviewLen}`}
            strokeDashoffset={-matchLen}
            transform="rotate(-90 73 73)"
          />
        )}
        <text x="73" y="69" textAnchor="middle" fill="#111B19" fontSize="22" fontWeight="800">
          {hasData ? `${safeMatched}%` : '—'}
        </text>
        <text x="73" y="88" textAnchor="middle" fill="#647471" fontSize="11" fontWeight="600">
          {hasData ? 'AI đọc rõ nét' : 'Chưa có đề'}
        </text>
      </svg>
    </div>
  );
};

/** Biểu tượng tải tệp trung tâm */
export const UploadEmblem: React.FC = () => (
  <svg width="48" height="48" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="44" height="44" rx="12" fill="#D9F3EB" stroke="#8CD6C0" strokeWidth="1.5" />
    <path
      d="M16 14C16 12.8954 16.8954 12 18 12H26.5L32 17.5V34C32 35.1046 31.1046 36 30 36H18C16.8954 36 16 35.1046 16 34V14Z"
      fill="#FFFFFF"
      stroke="#0F7D62"
      strokeWidth="1.8"
    />
    <path d="M26.2 12V16.8C26.2 17.3523 26.6477 17.8 27.2 17.8H32" stroke="#0F7D62" strokeWidth="1.8" />
    <path
      d="M24 29V21M24 21L20.8 24.2M24 21L27.2 24.2"
      stroke="#0F7D62"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Nhãn loại tệp gọn gàng */
export const FileTypeTag: React.FC<{ type: 'pdf' | 'scan' | 'photo' }> = ({ type }) => {
  if (type === 'pdf') return <span className="ui-moi-ftag ui-moi-ftag-pdf">PDF</span>;
  if (type === 'photo') return <span className="ui-moi-ftag ui-moi-ftag-photo">ẢNH</span>;
  return <span className="ui-moi-ftag ui-moi-ftag-scan">SCAN</span>;
};

/** Logo Google cho nút đăng nhập SSO */
export const GoogleMark: React.FC = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.3 7.3 24 12 24z" />
    <path fill="#FBBC05" d="M5.2 14.2c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2V6.7H1.2C.4 8.3 0 10.1 0 12s.4 3.7 1.2 5.3l4-3.1z" />
    <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.3 0 3.2 2.7 1.2 6.7l4 3.1c1-2.9 3.6-5 6.8-5z" />
  </svg>
);
