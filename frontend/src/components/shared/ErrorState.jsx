import { AlertTriangle, RefreshCw } from 'lucide-react';

const ErrorState = ({ message = 'Veriler yüklenemedi', onRetry }) => (
  <div role="alert" className="flex flex-col items-center justify-center gap-4 p-10 text-center bg-red-900/10 border border-red-500/30 rounded-xl">
    <AlertTriangle className="text-red-400" size={32} aria-hidden="true" />
    <div>
      <p className="text-red-200 font-medium">{message}</p>
      <p className="text-red-300/60 text-sm mt-1">Bağlantınızı kontrol edip tekrar deneyin.</p>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-sm font-bold"
      >
        <RefreshCw size={16} aria-hidden="true" /> Tekrar Dene
      </button>
    )}
  </div>
);

export default ErrorState;
