import React from 'react';

export const PaymentMethodsBarChart = ({ data = {} }) => {
  const entries = Object.entries(data);
  const total = entries.reduce((sum, [, val]) => sum + (Number(val) || 0), 0);

  if (total === 0 || entries.length === 0) {
    return <p className="text-gray-500 text-center py-4 text-sm">Veri bulunmuyor</p>;
  }

  const getMethodColor = (method) => {
    switch (method) {
      case 'Nakit': return 'bg-emerald-500';
      case 'Kart':
      case 'K.Kartı': return 'bg-purple-500';
      case 'IBAN': return 'bg-cyan-500';
      case 'Borç': return 'bg-orange-500';
      default: return 'bg-blue-500';
    }
  };

  return (
    <div className="space-y-3">
      {/* Visual Stacked Progress Bar */}
      <div className="h-4 w-full bg-gray-700 rounded-full overflow-hidden flex shadow-inner">
        {entries.map(([method, amount]) => {
          const val = Number(amount) || 0;
          const pct = total > 0 ? (val / total) * 100 : 0;
          if (pct === 0) return null;
          return (
            <div
              key={method}
              style={{ width: `${pct}%` }}
              className={`${getMethodColor(method)} transition-all duration-500 hover:opacity-80`}
              title={`${method}: ${val.toLocaleString('tr-TR')} ₺ (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      {/* Legend & Details */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
        {entries.map(([method, amount]) => {
          const val = Number(amount) || 0;
          const pct = total > 0 ? (val / total) * 100 : 0;
          return (
            <div key={method} className="bg-gray-700/30 p-2 rounded-lg border border-gray-700 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-gray-300">
                <span className={`w-2.5 h-2.5 rounded-full ${getMethodColor(method)}`} />
                {method}
              </div>
              <div className="font-bold text-white mt-1">{val.toLocaleString('tr-TR')} ₺</div>
              <div className="text-[10px] text-gray-400">%{pct.toFixed(1)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const FinancialComparisonChart = ({ revenue = 0, cost = 0, profit = 0, expenses = 0 }) => {
  const maxVal = Math.max(revenue, cost, profit, expenses, 1);

  const getWidth = (val) => `${Math.max(Math.min((val / maxVal) * 100, 100), 4)}%`;

  return (
    <div className="space-y-3 text-xs">
      <div>
        <div className="flex justify-between mb-1 text-gray-300 font-medium">
          <span>Toplam Gelir (Tahakkuk)</span>
          <span className="font-bold text-sky-300">{Number(revenue).toLocaleString('tr-TR')} ₺</span>
        </div>
        <div className="h-3 bg-gray-700 rounded-full overflow-hidden">
          <div className="h-full bg-sky-500 rounded-full transition-all duration-500" style={{ width: getWidth(revenue) }} />
        </div>
      </div>
      <div>
        <div className="flex justify-between mb-1 text-gray-300 font-medium">
          <span>Toplam Maliyet</span>
          <span className="font-bold text-cyan-300">{Number(cost).toLocaleString('tr-TR')} ₺</span>
        </div>
        <div className="h-3 bg-gray-700 rounded-full overflow-hidden">
          <div className="h-full bg-cyan-500 rounded-full transition-all duration-500" style={{ width: getWidth(cost) }} />
        </div>
      </div>
      <div>
        <div className="flex justify-between mb-1 text-gray-300 font-medium">
          <span>Toplam Gider</span>
          <span className="font-bold text-red-300">{Number(expenses).toLocaleString('tr-TR')} ₺</span>
        </div>
        <div className="h-3 bg-gray-700 rounded-full overflow-hidden">
          <div className="h-full bg-red-500 rounded-full transition-all duration-500" style={{ width: getWidth(expenses) }} />
        </div>
      </div>
      <div>
        <div className="flex justify-between mb-1 text-gray-300 font-medium">
          <span>Net Kâr</span>
          <span className={`font-bold ${profit >= 0 ? 'text-emerald-300' : 'text-red-400'}`}>{Number(profit).toLocaleString('tr-TR')} ₺</span>
        </div>
        <div className="h-3 bg-gray-700 rounded-full overflow-hidden">
          <div className={`h-full rounded-full transition-all duration-500 ${profit >= 0 ? 'bg-emerald-500' : 'bg-red-600'}`} style={{ width: getWidth(Math.abs(profit)) }} />
        </div>
      </div>
    </div>
  );
};
