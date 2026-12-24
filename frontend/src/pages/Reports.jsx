import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { BarChart3, ChevronLeft, ChevronRight, FileDown, TrendingUp, Wallet, CreditCard, Package } from 'lucide-react';
import { LoadingSpinner, ErrorState, Toast, PaymentMethodsBarChart, FinancialComparisonChart } from '../components/shared';
import { useToast } from '../hooks/useToast';
import { API_URL } from '../config';
import { getLocalDateString } from '../utils/appHelpers';
import { getApiErrorMessage } from '../utils/apiError';
import { formatCurrencyForExcel } from '../utils/formatters';
import { exportSectionedExcelWithToast, addSummarySection } from '../utils/excelTemplates';

const PERIODS = [
  { value: 'daily', label: 'Günlük' },
  { value: 'weekly', label: 'Haftalık' },
  { value: 'monthly', label: 'Aylık' }
];

const STAT_STYLES = {
  sky: 'bg-sky-900/20 border-sky-500/30 text-sky-100',
  blue: 'bg-blue-900/20 border-blue-500/30 text-blue-100',
  red: 'bg-red-900/20 border-red-500/30 text-red-100',
  emerald: 'bg-emerald-900/20 border-emerald-500/30 text-emerald-100',
  cyan: 'bg-cyan-900/20 border-cyan-500/30 text-cyan-100',
  green: 'bg-green-900/20 border-green-500/30 text-green-100',
  purple: 'bg-purple-900/20 border-purple-500/30 text-purple-100',
  orange: 'bg-orange-900/20 border-orange-500/30 text-orange-100'
};

const StatCard = ({ title, value, hint, icon, color = 'blue' }) => (
  <div className={`p-5 rounded-xl border ${STAT_STYLES[color] || STAT_STYLES.blue}`}>
    <div className="flex justify-between items-start mb-2">
      <span className="text-sm font-extrabold uppercase tracking-wide">{title}</span>
      <div className="p-1.5 bg-gray-900/40 rounded-lg">{icon}</div>
    </div>
    <div className="text-2xl font-bold text-white">{formatCurrencyForExcel(value || 0)}</div>
    {hint && <div className="text-xs opacity-75 mt-1">{hint}</div>}
  </div>
);

const Reports = () => {
  const { toast, show: showToast, close: closeToast } = useToast();
  const [period, setPeriod] = useState('monthly');
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [summaryData, setSummaryData] = useState(null);
  const [profitData, setProfitData] = useState(null);
  const [salesData, setSalesData] = useState({ sales: [], pagination: null });
  const [reportRange, setReportRange] = useState(null);

  const fetchSales = useCallback(async (selectedPage, range) => {
    setLoadError('');
    try {
      const salesRes = await axios.get(`${API_URL}/api/reports/product-sales`, {
        params: { startDate: range.startDate, endDate: range.endDate, page: selectedPage, limit: 10 }
      });
      setSalesData(salesRes.data);
    } catch (err) {
      setLoadError(getApiErrorMessage(err, 'Ürün satışları yüklenemedi'));
    }
  }, []);

  const fetchPeriodData = useCallback(async (selectedPeriod) => {
    setIsLoading(true);
    setLoadError('');
    setReportRange(null);
    setSalesData({ sales: [], pagination: null });
    try {
      const summaryRes = await axios.get(`${API_URL}/api/reports/summary`, {
        params: { period: selectedPeriod }
      });
      const summary = summaryRes.data;
      setSummaryData(summary);
      const startDate = summary.dateRange?.startDate || getLocalDateString(new Date(summary.startDate));
      const endDate = summary.dateRange?.endDate || getLocalDateString(new Date(summary.endDate));

      const profitRes = await axios.get(`${API_URL}/api/reports/profit-loss`, {
        params: { startDate, endDate }
      });
      setProfitData(profitRes.data);
      setReportRange({ startDate, endDate });
    } catch (err) {
      setLoadError(getApiErrorMessage(err, 'Rapor verileri yüklenemedi'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPeriodData(period);
  }, [period, fetchPeriodData]);

  useEffect(() => {
    if (!reportRange) return;
    fetchSales(page, reportRange);
  }, [page, reportRange, fetchSales]);

  const handlePeriodChange = (value) => {
    setPeriod(value);
    setPage(1);
  };

  const handleExport = () => {
    if (!summaryData) return;
    const s = summaryData.summary || {};
    const summaryRows = [
      ['Toplam Satış (Tahakkuk)', formatCurrencyForExcel(s.totalRevenue || 0)],
      ['Nakit Girişi', formatCurrencyForExcel(s.cashInflow || 0)],
      ['Tahsilatlar', formatCurrencyForExcel(s.totalCollections || 0)],
      ['Toplu Satış Nakit', formatCurrencyForExcel(s.bulkCashSales || 0)],
      ['Toplu Satış Borç', formatCurrencyForExcel(s.bulkDebtSales || 0)],
      ['Toplam Gider', formatCurrencyForExcel(s.totalExpenses || 0)],
      ['Toplam Maliyet', formatCurrencyForExcel(s.totalCost || 0)],
      ['Net Kâr', formatCurrencyForExcel(s.netProfit || 0)],
      ['Kasa Durumu', formatCurrencyForExcel(s.currentCash || 0)]
    ];
    const productRows = (profitData?.costs?.byProduct || []).map((p, i) => [
      i + 1, p.productName, p.quantity, formatCurrencyForExcel(p.revenue), formatCurrencyForExcel(p.cost), formatCurrencyForExcel(p.profit), `${p.margin}%`
    ]);
    const salesRows = (salesData.sales || []).map((p, i) => [
      i + 1, p.productName, p.totalQuantity, formatCurrencyForExcel(p.totalRevenue), formatCurrencyForExcel(p.totalCost), formatCurrencyForExcel(p.profit)
    ]);
    exportSectionedExcelWithToast([
      addSummarySection(summaryRows, { title: 'RAPOR ÖZETİ' }),
      { title: 'ÜRÜN KÂRLILIĞI', headers: ['#', 'Ürün', 'Adet', 'Gelir', 'Maliyet', 'Kâr', 'Marj'], rows: productRows },
      { title: 'ÜRÜN SATIŞLARI', headers: ['#', 'Ürün', 'Adet', 'Gelir', 'Maliyet', 'Kâr'], rows: salesRows }
    ], 'Raporlar', `rapor_${period}`, showToast);
  };

  const s = summaryData?.summary || {};
  const pagination = salesData.pagination;

  return (
    <div className="p-8 ml-64 min-h-screen bg-gray-900 text-white">
      {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
      <div className="flex flex-wrap justify-between items-center gap-4 mb-8">
        <h1 className="text-3xl font-bold flex items-center gap-3"><BarChart3 className="text-blue-400" /> Raporlar</h1>
        <div className="flex items-center gap-3">
          <div className="flex bg-gray-800 rounded-lg border border-gray-700 p-1">
            {PERIODS.map((item) => (
              <button
                key={item.value}
                onClick={() => handlePeriodChange(item.value)}
                className={`px-4 py-2 rounded-md text-sm font-bold ${period === item.value ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button onClick={handleExport} disabled={!summaryData} className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium">
            <FileDown size={18} /> Excel İndir
          </button>
        </div>
      </div>

      {isLoading ? (
        <LoadingSpinner />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => fetchPeriodData(period)} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard title="Toplam Satış" value={s.totalRevenue} hint="Tahakkuk" icon={<TrendingUp size={18} />} color="sky" />
            <StatCard title="Nakit Girişi" value={s.cashInflow} hint="Nakit satış + tahsilat" icon={<Wallet size={18} />} color="blue" />
            <StatCard title="Toplam Gider" value={s.totalExpenses} icon={<CreditCard size={18} />} color="red" />
            <StatCard title="Net Kâr" value={s.netProfit} icon={<Package size={18} />} color="emerald" />
            <StatCard title="Toplam Maliyet" value={s.totalCost} icon={<Package size={18} />} color="cyan" />
            <StatCard title="Tahsilatlar" value={s.totalCollections} icon={<Wallet size={18} />} color="green" />
            <StatCard title="Toplu Satış Nakit" value={s.bulkCashSales} icon={<Wallet size={18} />} color="purple" />
            <StatCard title="Toplu Satış Borç" value={s.bulkDebtSales} hint="Açık alacak" icon={<CreditCard size={18} />} color="orange" />
          </div>

          {/* Gelişmiş Görsel Grafik Analitikleri */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
            <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 shadow-lg">
              <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
                <BarChart3 size={20} className="text-blue-400" /> Ödeme Yöntemleri Dağılım Grafiği
              </h2>
              <PaymentMethodsBarChart data={summaryData?.breakdown?.paymentMethods || {}} />
            </div>
            <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 shadow-lg">
              <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
                <TrendingUp size={20} className="text-emerald-400" /> Finansal Karşılaştırma Grafiği
              </h2>
              <FinancialComparisonChart
                revenue={s.totalRevenue || 0}
                cost={s.totalCost || 0}
                profit={s.netProfit || 0}
                expenses={s.totalExpenses || 0}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
            <div className="bg-gray-800 rounded-xl border border-gray-700 p-5">
              <h2 className="text-lg font-bold mb-4">Ödeme Yöntemleri</h2>
              <div className="space-y-2">
                {Object.entries(summaryData?.breakdown?.paymentMethods || {}).map(([method, amount]) => (
                  <div key={method} className="flex justify-between p-2 bg-gray-700/30 rounded-lg">
                    <span className="text-gray-300">{method}</span>
                    <span className="font-bold">{formatCurrencyForExcel(amount)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-gray-800 rounded-xl border border-gray-700 p-5">
              <h2 className="text-lg font-bold mb-4">En Yüksek Gider Kategorileri</h2>
              {(summaryData?.breakdown?.topExpenseCategories || []).length === 0 ? (
                <p className="text-gray-500 text-center py-6">Gider kaydı yok</p>
              ) : (
                <div className="space-y-2">
                  {summaryData.breakdown.topExpenseCategories.map((item) => (
                    <div key={item.category} className="flex justify-between p-2 bg-red-900/10 rounded-lg border border-red-500/20">
                      <span className="text-gray-300">{item.category}</span>
                      <span className="font-bold text-red-300">{formatCurrencyForExcel(item.total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 mb-8 overflow-x-auto">
            <h2 className="text-lg font-bold mb-4">Ürün Kârlılığı</h2>
            <table className="w-full text-left text-sm">
              <thead className="text-gray-400 uppercase border-b border-gray-700">
                <tr><th className="p-3">Ürün</th><th className="p-3 text-right">Adet</th><th className="p-3 text-right">Gelir</th><th className="p-3 text-right">Maliyet</th><th className="p-3 text-right">Kâr</th><th className="p-3 text-right">Marj</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {(profitData?.costs?.byProduct || []).map((p) => (
                  <tr key={p.productName}>
                    <td className="p-3 font-medium">{p.productName}</td>
                    <td className="p-3 text-right">{p.quantity}</td>
                    <td className="p-3 text-right">{formatCurrencyForExcel(p.revenue)}</td>
                    <td className="p-3 text-right">{formatCurrencyForExcel(p.cost)}</td>
                    <td className={`p-3 text-right font-bold ${p.profit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCurrencyForExcel(p.profit)}</td>
                    <td className="p-3 text-right">{p.margin}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-gray-800 rounded-xl border border-gray-700 p-5">
            <h2 className="text-lg font-bold mb-4">Ürün Satışları</h2>
            <table className="w-full text-left text-sm">
              <thead className="text-gray-400 uppercase border-b border-gray-700">
                <tr><th className="p-3">Ürün</th><th className="p-3 text-right">Adet</th><th className="p-3 text-right">Gelir</th><th className="p-3 text-right">Maliyet</th><th className="p-3 text-right">Kâr</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {(salesData.sales || []).map((p) => (
                  <tr key={p.productName}>
                    <td className="p-3 font-medium">{p.productName}</td>
                    <td className="p-3 text-right">{p.totalQuantity}</td>
                    <td className="p-3 text-right">{formatCurrencyForExcel(p.totalRevenue)}</td>
                    <td className="p-3 text-right">{formatCurrencyForExcel(p.totalCost)}</td>
                    <td className={`p-3 text-right font-bold ${p.profit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCurrencyForExcel(p.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pagination && pagination.totalPages > 1 && (
              <div className="flex justify-end items-center gap-3 mt-4">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="p-2 bg-gray-700 rounded-lg disabled:opacity-40"><ChevronLeft size={18} /></button>
                <span className="text-sm text-gray-300">{pagination.page} / {pagination.totalPages}</span>
                <button onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))} disabled={page >= pagination.totalPages} className="p-2 bg-gray-700 rounded-lg disabled:opacity-40"><ChevronRight size={18} /></button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default Reports;
