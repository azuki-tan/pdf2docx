import React from 'react';
import { NewExamStudio } from './redesign/NewExamStudio';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: '#f8fafc',
            fontFamily: 'Inter, system-ui, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: 520,
              width: '100%',
              background: '#fff',
              border: '1px solid #fecaca',
              borderRadius: 12,
              padding: 24,
            }}
          >
            <h2 style={{ margin: '0 0 8px', color: '#b91c1c', fontSize: 18 }}>
              Đã xảy ra lỗi hiển thị giao diện
            </h2>
            <p style={{ margin: '0 0 14px', color: '#475569', fontSize: 13.5 }}>
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                window.location.href = '/dashboard';
              }}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#0f766e',
                color: '#fff',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Quay về Tổng quan
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => (
  <AppErrorBoundary>
    <NewExamStudio />
  </AppErrorBoundary>
);

export default App;
