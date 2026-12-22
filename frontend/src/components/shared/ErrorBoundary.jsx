import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('Uygulama hatası yakalandı:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="flex min-h-screen items-center justify-center bg-gray-900 p-6">
          <div className="max-w-md rounded-xl border border-red-500/30 bg-red-900/10 p-8 text-center">
            <AlertTriangle className="mx-auto mb-4 text-red-400" size={40} />
            <h1 className="mb-2 text-xl font-bold text-white">Beklenmeyen bir hata oluştu</h1>
            <p className="mb-6 text-sm text-gray-400">
              Sayfa görüntülenirken bir sorun oluştu. Lütfen sayfayı yenileyip tekrar deneyin.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 font-bold text-white hover:bg-red-700"
            >
              <RefreshCw size={16} /> Sayfayı Yenile
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
