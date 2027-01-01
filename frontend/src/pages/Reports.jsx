import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { BarChart3, ChevronLeft, ChevronRight, FileDown, TrendingUp, Wallet, CreditCard, Package, ShoppingCart, DollarSign, Tag } from 'lucide-react';
import { LoadingSpinner, ErrorState, Toast, PaymentMethodsBarChart, FinancialComparisonChart } from '../components/shared';
import { useToast } from '../hooks/useToast';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { useServerClock } from '../hooks/useServerClock';
import { API_URL } from '../config';
import { getDateStringForOffset } from '../utils/appHelpers';
import { getApiErrorMessage } from '../utils/apiError';
import { formatCurrencyForExcel, formatDateForExcel } from '../utils/formatters';
import { exportSectionedExcelWithToast, addSummarySection, addFilterInfo } from '../utils/excelTemplates';

const PERIODS = [
  { value: 'daily', label: 'Günlük' },
  { value: 'weekly', label: 'Haftalık' },
  { value: 'monthly', label: 'Aylık' },
  { value: 'yearly', label: 'Yıllık' }
];

const MONTHS = [
  { value: 1, label: 'Ocak' },
  { value: 2, label: 'Şubat' },
  { value: 3, label: 'Mart' },
  { value: 4, label: 'Nisan' },
  { value: 5, label: 'Mayıs' },
  { value: 6, label: 'Haziran' },
  { value: 7, label: 'Temmuz' },
  { value: 8, label: 'Ağustos' },
  { value: 9, label: 'Eylül' },
  { value: 10, label: 'Ekim' },
  { value: 11, label: 'Kasım' },
  { value: 12, label: 'Aralık' }
];

const selectClassName = 'bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm font-medium text-white focus:outline-none focus:border-blue-500';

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
  const { isReady, serverDate, serverTimezoneOffsetMinutes } = useServerClock();
  const currentYear = Number(serverDate?.slice(0, 4)) || new Date().getFullYear();
  const currentMonth = Number(serverDate?.slice(5, 7)) || (new Date().getMonth() + 1);
  const yearOptions = Array.from({ length: 11 }, (_, index) => currentYear - index);
  const [period, setPeriod] = useState('monthly');
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const initialPeriodSyncedRef = useRef(false);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [summaryData, setSummaryData] = useState(null);
  const [profitData, setProfitData] = useState(null);
  const [salesData, setSalesData] = useState({ sales: [], pagination: null });
  const [reportRange, setReportRange] = useState(null);
  const nextPeriodRequest = useLatestRequest();
  const nextSalesRequest = useLatestRequest();

  useEffect(() => {
    if (!isReady || initialPeriodSyncedRef.current) return;
    initialPeriodSyncedRef.current = true;
    const year = Number(serverDate?.slice(0, 4));
    const month = Number(serverDate?.slice(5, 7));
    if (Number.isInteger(year) && year > 0) setSelectedYear(year);
    if (Number.isInteger(month) && month >= 1 && month <= 12) setSelectedMonth(month);
    setPage(1);
  }, [isReady, serverDate]);

  const fetchSales = useCallback(async (selectedPage, range) => {
    const isLatest = nextSalesRequest();
    setLoadError('');
    try {
      const salesRes = await axios.get(`${API_URL}/api/reports/product-sales`, {
        params: { startDate: range.startDate, endDate: range.endDate, page: selectedPage, limit: 10 }
      });
      if (!isLatest()) return;
      setSalesData(salesRes.data);
    } catch (err) {
      if (!isLatest()) return;
      setLoadError(getApiErrorMessage(err, 'Ürün satışları yüklenemedi'));
    }
  }, [nextSalesRequest]);

  const fetchPeriodData = useCallback(async (selectedPeriod, month, year) => {
    const isLatest = nextPeriodRequest();
    setIsLoading(true);
    setLoadError('');
    setReportRange(null);
    setSummaryData(null);
    setProfitData(null);
    setSalesData({ sales: [], pagination: null });
    const params = { period: selectedPeriod };
    if (selectedPeriod === 'monthly') {
      params.month = month;
      params.year = year;
    } else if (selectedPeriod === 'yearly') {
      params.year = year;
    }
    try {
      const summaryRes = await axios.get(`${API_URL}/api/reports/summary`, {
        params
      });
      if (!isLatest()) return;
      const summary = summaryRes.data;
      setSummaryData(summary);
      const startDate = summary.dateRange?.startDate || getDateStringForOffset(new Date(summary.startDate).getTime(), serverTimezoneOffsetMinutes);
      const endDate = summary.dateRange?.endDate || getDateStringForOffset(new Date(summary.endDate).getTime(), serverTimezoneOffsetMinutes);

      const profitRes = await axios.get(`${API_URL}/api/reports/profit-loss`, {
        params: { startDate, endDate }
      });
      if (!isLatest()) return;
      setProfitData(profitRes.data);
      setReportRange({ startDate, endDate });
    } catch (err) {
      if (!isLatest()) return;
      setLoadError(getApiErrorMessage(err, 'Rapor verileri yüklenemedi'));
    } finally {
      if (isLatest()) setIsLoading(false);
    }
  }, [nextPeriodRequest, serverTimezoneOffsetMinutes]);

  useEffect(() => {
    fetchPeriodData(period, selectedMonth, selectedYear);
  }, [period, selectedMonth, selectedYear, fetchPeriodData]);

  const handleMonthChange = (value) => {
    setSelectedMonth(Number(value));
    setPage(1);
  };

  const handleYearChange = (value) => {
    setSelectedYear(Number(value));
    setPage(1);
  };

  useEffect(() => {
    if (!reportRange) return;
    fetchSales(page, reportRange);
  }, [page, reportRange, fetchSales]);

  const handlePeriodChange = (value) => {
    setPeriod(value);
    setPage(1);
  };

  const fetchAllProductSales = useCallback(async (range) => {
    const allSales = [];
    let currentPage = 1;
    let totalPages = 1;
    do {
      const res = await axios.get(`${API_URL}/api/reports/product-sales`, {
        params: { startDate: range.startDate, endDate: range.endDate, page: currentPage, limit: 200 }
      });
      const payload = res.data || {};
      allSales.push(...(payload.sales || []));
      totalPages = payload.pagination?.totalPages || 1;
      currentPage += 1;
    } while (currentPage <= totalPages);
    return allSales;
  }, []);

  const handleExport = async () => {
    if (!summaryData || isLoading) return;
    try {
      const s = summaryData.summary || {};
      const paymentTotals = s.paymentMethodTotals || summaryData.breakdown?.paymentMethods || {};
      const allSales = reportRange ? await fetchAllProductSales(reportRange) : (salesData.sales || []);
      const exportPeriod = summaryData.period || period;
      const exportMonth = summaryData.month || selectedMonth;
      const exportYear = summaryData.year || selectedYear;
      const basePeriodLabel = PERIODS.find((item) => item.value === exportPeriod)?.label || exportPeriod;
      const monthLabel = MONTHS.find((item) => item.value === exportMonth)?.label || '';
      const periodLabel = exportPeriod === 'monthly'
        ? `${basePeriodLabel} - ${monthLabel} ${exportYear}`
        : exportPeriod === 'yearly'
          ? `${basePeriodLabel} - ${exportYear}`
          : basePeriodLabel;
      const fileSuffix = exportPeriod === 'monthly'
        ? `aylik_${exportYear}_${String(exportMonth).padStart(2, '0')}`
        : exportPeriod === 'yearly'
          ? `yillik_${exportYear}`
          : exportPeriod;
      const dateRangeText = summaryData.dateRange
        ? `${formatDateForExcel(summaryData.dateRange.startDate)} - ${formatDateForExcel(summaryData.dateRange.endDate)}`
        : '-';
      const summaryRows = [
        ['Ciro', formatCurrencyForExcel(s.totalRevenue || 0)],
        ['Maliyet', formatCurrencyForExcel(s.totalCost || 0)],
        ['Gider', formatCurrencyForExcel(s.totalExpenses || 0)],
        ['Net Kar', formatCurrencyForExcel(s.netProfit || 0)],
        ['Nakit', formatCurrencyForExcel(paymentTotals.Nakit || 0)],
        ['Kredi Kartı', formatCurrencyForExcel(paymentTotals['K.Kartı'] || 0)],
        ['IBAN', formatCurrencyForExcel(paymentTotals.IBAN || 0)],
        ['Borç', formatCurrencyForExcel(paymentTotals['Borç'] || 0)],
        ['Kasa Durumu', formatCurrencyForExcel(s.currentCash || 0)],
        ['Toplam Tahsilat', formatCurrencyForExcel(s.totalCollections || 0)],
        ['Brüt Kâr', formatCurrencyForExcel(s.grossProfit || 0)],
        ['Devir Borç Tahsilatı (Net Kar Hariç)', formatCurrencyForExcel(s.manualDebtCollections || 0)],
        ['Satılan Adet', s.totalProductsSold || 0],
        ['Sipariş Sayısı', s.orderCount || 0],
        ['Borç Sipariş Sayısı', s.debtOrderCount || 0]
      ];
      const paymentRows = Object.entries(paymentTotals).map(([method, amount]) => [
        method,
        formatCurrencyForExcel(amount || 0)
      ]);
      const expenseCategoryRows = (summaryData.breakdown?.topExpenseCategories || []).map((item) => [
        item.category,
        formatCurrencyForExcel(item.total || 0)
      ]);
      const productRows = (profitData?.costs?.byProduct || []).map((p, i) => [
        i + 1, p.productName, p.quantity, formatCurrencyForExcel(p.revenue), formatCurrencyForExcel(p.cost), formatCurrencyForExcel(p.profit), `${p.margin}%`
      ]);
      const salesRows = allSales.map((p, i) => [
        i + 1, p.productName, p.totalQuantity, formatCurrencyForExcel(p.totalRevenue), formatCurrencyForExcel(p.totalCost), formatCurrencyForExcel(p.profit)
      ]);
      exportSectionedExcelWithToast([
        addFilterInfo(
          { 'Rapor Periyodu': periodLabel, 'Tarih Aralığı': dateRangeText },
          { title: 'FİLTRE BİLGİSİ', headers: ['Filtre', 'Değer'] }
        ),
        addSummarySection(summaryRows, { title: 'RAPOR ÖZETİ' }),
        {
          title: 'ÖDEME YÖNTEMLERİ',
          headers: ['Ödeme Yöntemi', 'Toplam Tutar'],
          rows: paymentRows
        },
        {
          title: 'EN YÜKSEK GİDER KATEGORİLERİ',
          headers: ['Kategori', 'Toplam Tutar'],
          rows: expenseCategoryRows
        },
        { title: 'ÜRÜN KÂRLILIĞI', headers: ['#', 'Ürün', 'Adet', 'Gelir', 'Maliyet', 'Kâr', 'Marj'], rows: productRows },
        { title: 'ÜRÜN SATIŞLARI', headers: ['#', 'Ürün', 'Adet', 'Gelir', 'Maliyet', 'Kâr'], rows: salesRows }
      ], 'Raporlar', `rapor_${fileSuffix}`, showToast);
    } catch (err) {
      showToast(getApiErrorMessage(err, 'Raporlar dışa aktarılamadı'), 'error');
    }
  };

  const s = summaryData?.summary || {};
  const paymentTotals = s.paymentMethodTotals || summaryData?.breakdown?.paymentMethods || {};
  const pagination = salesData.pagination;

  return (
    <div className="p-4 md:p-8 min-h-screen bg-gray-900 text-white">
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
          <button onClick={handleExport} disabled={!summaryData || isLoading || Boolean(loadError)} className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium">
            <FileDown size={18} /> Excel İndir
          </button>
        </div>
      </div>

      {(period === 'monthly' || period === 'yearly') && (
        <div className="flex flex-wrap items-center gap-4 mb-6 bg-gray-800/60 border border-gray-700 rounded-xl px-4 py-3">
          <span className="text-sm font-bold text-gray-300 uppercase tracking-wide">Dönem Seçimi</span>
          {period === 'monthly' && (
            <label className="flex items-center gap-2 text-sm text-gray-300">
              Ay
              <select value={selectedMonth} onChange={(e) => handleMonthChange(e.target.value)} className={selectClassName}>
                {MONTHS.map((month) => (
                  <option key={month.value} value={month.value}>{month.label}</option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-2 text-sm text-gray-300">
            Yıl
            <select value={selectedYear} onChange={(e) => handleYearChange(e.target.value)} className={selectClassName}>
              {yearOptions.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </label>
          <span className="text-sm text-gray-400">
            {period === 'monthly'
              ? `${MONTHS.find((month) => month.value === selectedMonth)?.label} ${selectedYear} verileri gösteriliyor`
              : `${selectedYear} yılına ait tüm veriler gösteriliyor`}
          </span>
        </div>
      )}

      {isLoading ? (
        <LoadingSpinner />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => fetchPeriodData(period, selectedMonth, selectedYear)} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard title="Ciro" value={s.totalRevenue} hint="(Teslim edilen siparişler)" icon={<ShoppingCart size={18} />} color="sky" />
            <StatCard title="Maliyet" value={s.totalCost} hint={`(Teslim edilen siparişler • ${s.totalProductsSold || 0} adet)`} icon={<DollarSign size={18} />} color="cyan" />
            <StatCard title="Gider" value={s.totalExpenses} hint="(Dönem içinde eklenen giderler)" icon={<CreditCard size={18} />} color="red" />
            <StatCard title="Net Kar" value={s.netProfit} hint="(Teslim edilen ciro - maliyet - gider)" icon={<Tag size={18} />} color="emerald" />
            <StatCard title="Nakit" value={paymentTotals.Nakit} hint="(Nakit siparişler + nakit tahsilatlar)" icon={<Wallet size={18} />} color="green" />
            <StatCard title="Kredi Kartı" value={paymentTotals['K.Kartı']} hint="(Kredi kartı siparişler + tahsilatlar)" icon={<CreditCard size={18} />} color="purple" />
            <StatCard title="IBAN" value={paymentTotals.IBAN} hint="(IBAN siparişler + tahsilatlar)" icon={<TrendingUp size={18} />} color="blue" />
            <StatCard title="Borç" value={paymentTotals['Borç']} hint="(Teslim edilen borç siparişler)" icon={<Package size={18} />} color="orange" />
          </div>

          <div className="mb-8 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <span>Devir borç tahsilatı <span className="opacity-75">(net kâra dahil değildir; nakit girişine dahildir)</span></span>
            <span className="font-bold">{formatCurrencyForExcel(s.manualDebtCollections || 0)}</span>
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
                {Object.entries(paymentTotals).map(([method, amount]) => (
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
                  <tr key={p.productId || p.productName}>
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
                  <tr key={p.productId || p.productName}>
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
