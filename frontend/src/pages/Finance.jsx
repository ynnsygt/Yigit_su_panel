import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { Plus, FileDown, Wallet, Filter, TrendingUp, TrendingDown, CreditCard, Tag, DollarSign, Edit2, Trash2, ShoppingCart } from 'lucide-react';
import { LoadingSpinner, Toast, PrintHeader, ConfirmationModal, ErrorState } from '../components/shared';
import { getApiErrorMessage } from '../utils/apiError';
import { useServerClock } from '../hooks/useServerClock';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { useToast } from '../hooks/useToast';
import { useConfirmation } from '../hooks/useConfirmation';
import { API_URL } from '../config';
import { formatCurrencyForExcel, formatDateForExcel, formatDateTimeForExcel, formatDisplayDateTime } from '../utils/formatters';
import { getLocalDateString, getDateStringForOffset, getDateRangeError, roundMoney } from '../utils/appHelpers';
import { exportSectionedExcelWithToast, addSummarySection, addFilterInfo } from '../utils/excelTemplates';

const EXPENSE_CATEGORIES = [
  'Ürün Alımı',
  'Kira',
  'Nakliye',
  'Elektrik/Su/Doğalgaz',
  'Çalışan Maaşı',
  'Vergi/Harç',
  'Bakım/Onarım',
  'Sigortalar',
  'Zayi/Fire',
  'İade',
  'Benzin',
  'Muhasebe',
  'Diğer'
];

const createEmptyStats = () => ({
    totalSales: 0,
    grossSales: 0,
    cashInflow: 0,
    paymentMethodTotals: { Nakit: 0, 'K.Kartı': 0, IBAN: 0, Borç: 0 },
    totalExpense: 0,
    totalOutstandingDebt: 0,
    netProfit: 0,
    currentCash: 0,
    transactions: [],
    filteredTotal: 0,
    totalCost: 0,
    unitCost: 0,
    totalQuantity: 0
});

const Finance = () => {
    const { isReady: isTimeReady, startDate, setStartDate, endDate, setEndDate, serverDate, serverTimezoneOffsetMinutes } = useServerClock();
    const { toast, show: showToastMessage, close: closeToast } = useToast();
    const {
        confirmation: deleteModal,
        request: requestDeleteTransaction,
        confirm: confirmDeleteTransactionAction,
        cancel: cancelDeleteTransaction
    } = useConfirmation();
    const [isLoading, setIsLoading] = useState(true);
    const [hasLoaded, setHasLoaded] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [stats, setStats] = useState(createEmptyStats);
    const [categoryFilter, setCategoryFilter] = useState('all'); 
    const [showExpenseModal, setShowExpenseModal] = useState(false);
    const [newExpense, setNewExpense] = useState({ title: '', amount: '', category: 'Genel', date: '' });
    const [editModal, setEditModal] = useState({ show: false, transaction: null });
    const [editData, setEditData] = useState({ title: '', amount: '', category: 'Genel', method: 'Nakit', description: '', date: '' });
    const nextStatsRequest = useLatestRequest();

    const fetchStats = useCallback(async ({ startDate: rangeStart, endDate: rangeEnd, category } = {}) => {
        const isLatest = nextStatsRequest();
        setLoadError('');
        try { 
            const params = { category };
            if (rangeStart && rangeEnd) { params.startDate = rangeStart; params.endDate = rangeEnd; }
            const res = await axios.get(`${API_URL}/api/finance/stats`, { params }); 
            if (!isLatest()) return;
            setStats(res.data);
            setHasLoaded(true);
        } catch(err) { 
            if (!isLatest()) return;
            console.error(err);
            setLoadError(getApiErrorMessage(err, 'Finans verileri yüklenemedi'));
        } finally { 
            if (isLatest()) setIsLoading(false); 
        }
    }, [nextStatsRequest]);
    
    const dateRangeError = getDateRangeError(startDate, endDate);

    useEffect(() => {
        if (!isTimeReady) return;
        if (dateRangeError) {
            setStats(createEmptyStats());
            setLoadError('');
            setIsLoading(false);
            return;
        }
        fetchStats({ startDate, endDate, category: categoryFilter });
    }, [isTimeReady, startDate, endDate, categoryFilter, dateRangeError, fetchStats]);

    const handleFilter = () => { 
        const rangeError = getDateRangeError(startDate, endDate);
        if (rangeError) { showToastMessage(rangeError, "error"); return; }
        fetchStats({ startDate, endDate, category: categoryFilter }); 
    };
    
    const handleAddExpense = async () => {
        if (isSubmitting) return;
        const note = newExpense.title.trim();
        const amount = roundMoney(parseFloat(newExpense.amount));
        if(!newExpense.amount || !Number.isFinite(amount) || amount <= 0) { showToastMessage("Lütfen geçerli gider bilgileri giriniz", "error"); return; }
        if (newExpense.date && serverDate && newExpense.date > serverDate) { showToastMessage("Gelecek bir tarih seçilemez.", "error"); return; }
        setIsSubmitting(true);
        try { 
            const payload = { title: note || newExpense.category, amount, category: newExpense.category };
            if (newExpense.date) payload.date = newExpense.date;
            await axios.post(`${API_URL}/api/expenses`, payload); 
            setShowExpenseModal(false); 
            setNewExpense({ title: '', amount: '', category: 'Genel', date: serverDate || getLocalDateString() }); 
            fetchStats({ startDate, endDate, category: categoryFilter }); 
            showToastMessage("Gider ekleme başarılı", 'success'); 
        } catch(err) { 
            showToastMessage(getApiErrorMessage(err, "Gider ekleme başarısız"), 'error'); 
        } finally {
            setIsSubmitting(false);
        }
    };

    const isEditableTransaction = (t) => ['expense', 'payment', 'manual-debt'].includes(t?.sourceType);

    const openEditModal = (t) => {
        const dateValue = t?.date ? getDateStringForOffset(new Date(t.date).getTime(), serverTimezoneOffsetMinutes) : '';
        setEditData({
            title: t?.sourceType === 'expense' ? t.desc : '',
            amount: t?.amount || '',
            category: t?.sourceType === 'expense' ? (t.category || 'Genel') : 'Genel',
            method: t?.sourceType === 'payment' ? (t.method || 'Nakit') : 'Nakit',
            description: t?.sourceType === 'manual-debt' ? (t.note || '') : '',
            date: dateValue
        });
        setEditModal({ show: true, transaction: t });
    };

    const closeEditModal = () => {
        setEditModal({ show: false, transaction: null });
        setEditData({ title: '', amount: '', category: 'Genel', method: 'Nakit', description: '', date: '' });
    };

    useEffect(() => {
        if (!showExpenseModal && !editModal.show) return undefined;
        const handleEsc = (e) => {
            if (e.key !== 'Escape') return;
            if (showExpenseModal) setShowExpenseModal(false);
            else closeEditModal();
        };
        window.addEventListener('keydown', handleEsc);
        return () => window.removeEventListener('keydown', handleEsc);
    }, [showExpenseModal, editModal.show]);

    const handleEditSave = async () => {
        if (isSubmitting) return;
        const t = editModal.transaction;
        if (!t) return;
        const amount = roundMoney(parseFloat(editData.amount));
        if (!Number.isFinite(amount) || amount <= 0) { showToastMessage('Lütfen geçerli bir tutar giriniz', 'error'); return; }
        if (editData.date && serverDate && editData.date > serverDate) { showToastMessage('Gelecek bir tarih seçilemez.', 'error'); return; }

        setIsSubmitting(true);
        try {
            if (t.sourceType === 'expense') {
                const title = editData.title.trim();
                if (!title) { showToastMessage('Gider açıklaması zorunludur', 'error'); return; }
                const payload = {
                    title,
                    amount,
                    category: editData.category
                };
                if (editData.date) payload.date = editData.date;
                await axios.put(`${API_URL}/api/expenses/${t.sourceId}`, payload);
            } else if (t.sourceType === 'payment') {
                const payload = {
                    amount,
                    method: editData.method
                };
                if (editData.date) payload.date = editData.date;
                await axios.put(`${API_URL}/api/payments/${t.sourceId}`, payload);
            } else if (t.sourceType === 'manual-debt') {
                const payload = {
                    amount,
                    description: editData.description
                };
                if (editData.date) payload.date = editData.date;
                await axios.put(`${API_URL}/api/debts/manual/${t.sourceId}`, payload);
            }
            closeEditModal();
            fetchStats({ startDate, endDate, category: categoryFilter });
            showToastMessage('İşlem güncellendi', 'success');
        } catch (err) {
            showToastMessage(getApiErrorMessage(err, 'İşlem güncellenemedi'), 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const confirmDeleteTransaction = async (_id, transaction) => {
        if (isSubmitting) return;
        const t = transaction;
        if (!t) return;
        setIsSubmitting(true);
        try {
            if (t.sourceType === 'expense') {
                await axios.delete(`${API_URL}/api/expenses/${t.sourceId}`);
            } else if (t.sourceType === 'payment') {
                await axios.delete(`${API_URL}/api/payments/${t.sourceId}`);
            } else if (t.sourceType === 'manual-debt') {
                await axios.delete(`${API_URL}/api/debts/manual/${t.sourceId}`);
            }
            fetchStats({ startDate, endDate, category: categoryFilter });
            showToastMessage('İşlem silindi', 'success');
        } catch (err) {
            if (err.response?.status === 404) {
                fetchStats({ startDate, endDate, category: categoryFilter });
                showToastMessage('Kayıt zaten silinmiş olabilir', 'warning');
                return;
            }
            showToastMessage(getApiErrorMessage(err, 'İşlem silinemedi'), 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleExportFinanceToExcel = () => {
      if (dateRangeError) {
        showToastMessage(dateRangeError, 'error');
        return;
      }
      const transactionRows = stats.transactions.map((t, index) => ([
        index + 1,
        t.type,
        t.desc,
        t.category,
        t.method,
        formatCurrencyForExcel(t.amount || 0),
        formatDateTimeForExcel(t.date)
      ]));

      const grossSales = stats.grossSales ?? stats.totalSales ?? 0;
      const totalCost = stats.totalCost || 0;
      const totalExpense = stats.totalExpense || 0;
      const netKar = stats.netProfit ?? (grossSales - totalCost - totalExpense);
      const paymentTotals = stats.paymentMethodTotals || {};
      const cashInflow = stats.cashInflow ?? stats.totalSales ?? 0;
      const karMarji = netKar > 0 && grossSales > 0 ? Math.round((netKar/grossSales)*100) + '%' : (netKar > 0 ? 'Kâr Var ✓' : 'Zarar ⚠️');
      const gelirYuzdesi = Math.min((grossSales / (grossSales + totalExpense || 1)) * 100, 100).toFixed(1);
      const giderYuzdesi = Math.min((totalExpense / (grossSales + totalExpense || 1)) * 100, 100).toFixed(1);
      
      const dateRange = (startDate && endDate) 
        ? `${formatDateForExcel(startDate)} - ${formatDateForExcel(endDate)}`
        : 'Tüm Zamanlar';

            const summaryRows = [
                ['Tarih Aralığı', dateRange],
                ['Kategori Filtresi', categoryFilter === 'all' ? 'Tüm Kategoriler' : categoryFilter],
                ['Ciro', formatCurrencyForExcel(grossSales)],
                ['Maliyet', formatCurrencyForExcel(totalCost)],
                ['Gider', formatCurrencyForExcel(totalExpense)],
                ['Nakit', formatCurrencyForExcel(paymentTotals.Nakit || 0)],
                ['Kredi Kartı', formatCurrencyForExcel(paymentTotals['K.Kartı'] || 0)],
                ['IBAN', formatCurrencyForExcel(paymentTotals.IBAN || 0)],
                ['Borç', formatCurrencyForExcel(paymentTotals['Borç'] || 0)],
                ['Net Kar', formatCurrencyForExcel(netKar)],
                ['Devir Borç Tahsilatı (Net Kar Hariç)', formatCurrencyForExcel(stats.manualDebtCollections || 0)],
                ['Nakit Girişi', formatCurrencyForExcel(cashInflow)],
                ['Açık Alacak', formatCurrencyForExcel(stats.totalOutstandingDebt || 0)],
                ['Kasa Durumu', formatCurrencyForExcel(stats.currentCash || 0)],
                ['Gelir Oranı', gelirYuzdesi + '%'],
                ['Gider Oranı', giderYuzdesi + '%'],
                ['Finansal Sağlık (Kâr Marjı)', karMarji],
                ['İşlem Sayısı', stats.transactions.length],
                ['Filtrelenen Toplam', formatCurrencyForExcel(stats.filteredTotal || 0)]
            ];

            const sections = [
                addFilterInfo(
                  {
                    'Tarih Aralığı': dateRange,
                    'Kategori': categoryFilter === 'all' ? 'Tüm Kategoriler' : categoryFilter
                  },
                  { title: 'FİLTRE BİLGİSİ', headers: ['Filtre', 'Değer'] }
                ),
                addSummarySection(summaryRows, { title: 'FİNANSAL ÖZET' }),
                {
                    title: 'FİNANS İŞLEMLERİ',
                    headers: ['Sıra', 'Tip', 'Açıklama', 'Kategori', 'Ödeme', 'Tutar', 'Tarih'],
                    rows: transactionRows
                }
            ];

            exportSectionedExcelWithToast(sections, 'Finans', 'finans', showToastMessage);
    };

    const ciro = stats.totalSales ?? stats.grossSales ?? 0;
    const maliyet = stats.totalCost || 0;
    const gider = stats.totalExpense || 0;
    const netKar = stats.netProfit ?? (ciro - maliyet - gider);
    const paymentTotals = stats.paymentMethodTotals || {};

    if (isLoading && !hasLoaded) return <div className="bg-gray-900 min-h-screen"><LoadingSpinner /></div>;

    return (
        <div className="p-4 md:p-8 min-h-screen bg-gray-900 text-white print:p-0 print:bg-white print:text-black">
            {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
            <ConfirmationModal
                isOpen={deleteModal.show}
                message="Bu işlemi silmek istediğinize emin misiniz?"
                onConfirm={() => confirmDeleteTransactionAction(confirmDeleteTransaction)}
                onCancel={cancelDeleteTransaction}
            />
            <PrintHeader title="FİNANSAL DURUM & GELİR/GİDER RAPORU" />
            <div className="flex justify-between items-end mb-8 no-print">
                <h1 className="text-3xl font-bold flex items-center gap-3"><Wallet className="text-blue-400"/> Finansal Durum</h1>
                <div className="flex items-center gap-2">
                <button onClick={handleExportFinanceToExcel} disabled={Boolean(dateRangeError)} className="bg-green-600 hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg flex items-center gap-2 h-[42px] font-medium"><FileDown size={20}/> Excel İndir</button>
                    <div className="flex items-center gap-4 bg-gray-800 p-2 rounded-lg border border-gray-700">
                        <div className="flex items-center gap-2"><input type="date" className="bg-gray-700 text-white text-sm px-2 py-1.5 rounded outline-none border border-gray-600 focus:border-blue-500" value={startDate} onChange={(e)=>setStartDate(e.target.value)} /><span className="text-gray-400">-</span><input type="date" className="bg-gray-700 text-white text-sm px-2 py-1.5 rounded outline-none border border-gray-600 focus:border-blue-500" value={endDate} onChange={(e)=>setEndDate(e.target.value)} /><div className="w-px h-8 bg-gray-600 mx-2"></div><select className="bg-gray-700 text-white text-sm px-2 py-1.5 rounded outline-none border border-gray-600 focus:border-blue-500" value={categoryFilter} onChange={(e)=>setCategoryFilter(e.target.value)}><option value="all">Tüm Kategoriler</option><option value="Genel">Genel (-)</option><option value="Sipariş Gelirleri">Sipariş Gelirleri (+)</option><option value="Borç Tahsilatları">Borç Tahsilatları (+)</option><option value="Borçlar">Borçlar (+)</option><option value="Manuel Borç Ekleme">Manuel Borç Ekleme (+)</option>{EXPENSE_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat} (-)</option>)}</select><button onClick={handleFilter} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded-lg text-sm font-bold ml-2">Filtrele</button></div>
                    </div>
                </div>
            </div>
            
            {dateRangeError && (
                <div className="mb-4 rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-4 py-2 text-sm text-yellow-200 no-print">
                    {dateRangeError}
                </div>
            )}
            {loadError && (
                <div className="mb-6 no-print">
                    <ErrorState message={loadError} onRetry={() => fetchStats({ startDate, endDate, category: categoryFilter })} />
                </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
                <div className="bg-sky-900/20 p-5 rounded-xl border border-sky-500/30 shadow-[0_0_15px_rgba(56,189,248,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-sky-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Ciro</span><div className="p-1.5 bg-sky-500/20 rounded-lg text-sky-300 no-print"><ShoppingCart size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{ciro.toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-sky-200 mt-1">(Teslim edilen siparişler)</div>
                </div>
                <div className="bg-cyan-900/20 p-5 rounded-xl border border-cyan-500/30 shadow-[0_0_15px_rgba(6,182,212,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-cyan-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Maliyet</span><div className="p-1.5 bg-cyan-500/20 rounded-lg text-cyan-400 no-print"><DollarSign size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{maliyet.toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-cyan-200 mt-1">(Teslim edilen siparişler • {stats.totalQuantity || 0} adet)</div>
                </div>
                <div className="bg-red-900/20 p-5 rounded-xl border border-red-500/30 shadow-[0_0_15px_rgba(239,68,68,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-red-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Gider</span><div className="p-1.5 bg-red-500/20 rounded-lg text-red-400 no-print"><TrendingDown size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{gider.toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-red-200 mt-1">(Dönem içinde eklenen giderler)</div>
                </div>
                <div className="bg-emerald-900/20 p-5 rounded-xl border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-emerald-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Net Kar</span><div className="p-1.5 bg-emerald-500/20 rounded-lg text-emerald-400 no-print"><Tag size={18}/></div></div>
                    <div className={`text-2xl font-bold ${netKar >= 0 ? 'text-emerald-400' : 'text-red-400'} print:text-black`}>{netKar.toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-emerald-200 mt-1">(Ciro - Maliyet - Gider)</div>
                </div>
                <div className="bg-green-900/20 p-5 rounded-xl border border-green-500/30 shadow-[0_0_15px_rgba(34,197,94,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-green-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Nakit</span><div className="p-1.5 bg-green-500/20 rounded-lg text-green-400 no-print"><Wallet size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{(paymentTotals.Nakit || 0).toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-green-200 mt-1">(Nakit siparişler + nakit tahsilatlar)</div>
                </div>
                <div className="bg-purple-900/20 p-5 rounded-xl border border-purple-500/30 shadow-[0_0_15px_rgba(168,85,247,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-purple-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Kredi Kartı</span><div className="p-1.5 bg-purple-500/20 rounded-lg text-purple-300 no-print"><CreditCard size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{(paymentTotals['K.Kartı'] || 0).toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-purple-200 mt-1">(Kredi kartı siparişler + tahsilatlar)</div>
                </div>
                <div className="bg-blue-900/20 p-5 rounded-xl border border-blue-500/30 shadow-[0_0_15px_rgba(59,130,246,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-blue-100 text-sm font-extrabold uppercase tracking-wide print:text-black">IBAN</span><div className="p-1.5 bg-blue-500/20 rounded-lg text-blue-400 no-print"><TrendingUp size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{(paymentTotals.IBAN || 0).toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-blue-200 mt-1">(IBAN siparişler + tahsilatlar)</div>
                </div>
                <div className="bg-orange-900/20 p-5 rounded-xl border border-orange-500/30 shadow-[0_0_15px_rgba(249,115,22,0.15)] print:bg-white print:border-black print:shadow-none print:text-black">
                    <div className="flex justify-between items-start mb-2"><span className="text-orange-100 text-sm font-extrabold uppercase tracking-wide print:text-black">Borç</span><div className="p-1.5 bg-orange-500/20 rounded-lg text-orange-400 no-print"><CreditCard size={18}/></div></div>
                    <div className="text-2xl font-bold text-white print:text-black">{(paymentTotals['Borç'] || 0).toLocaleString('tr-TR')} ₺</div>
                    <div className="text-xs text-orange-200 mt-1">(Teslim edilen borç siparişler)</div>
                </div>
            </div>

            <div className="mb-8 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100 print:bg-white print:text-black print:border-black">
                <span>Devir borç tahsilatı <span className="opacity-75 print:opacity-100">(net kâra dahil değildir; nakit girişine dahildir)</span></span>
                <span className="font-bold">{(stats.manualDebtCollections || 0).toLocaleString('tr-TR')} ₺</span>
            </div>

            <div className="flex flex-col lg:flex-row gap-6 items-start">
                <div className="flex-1 bg-gray-800 rounded-xl border border-gray-700 shadow-lg flex flex-col h-[calc(100vh-350px)] min-h-[500px] print:h-auto print:bg-white print:border-none print:shadow-none">
                    <div className="p-6 border-b border-gray-700 flex justify-between items-center print:border-black"><h2 className="text-xl font-bold text-white print:text-black">İşlem Hareketleri</h2><button onClick={()=>{ setNewExpense({ title: '', amount: '', category: 'Genel', date: serverDate || getLocalDateString() }); setShowExpenseModal(true); }} disabled={isSubmitting} className="bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 no-print"><Plus size={16}/> Gider Ekle</button></div>
                    {categoryFilter !== 'all' && (<div className="bg-blue-900/40 border-b border-blue-500/30 p-3 flex justify-between items-center px-6 print:bg-gray-100 print:text-black print:border-black"><span className="text-blue-200 text-sm font-medium flex items-center gap-2 print:text-black"><Filter size={14}/> Şu an filtreleniyor: <span className="font-bold text-white print:text-black">{categoryFilter}</span></span><span className="text-white font-bold text-lg print:text-black">Toplam: {stats.filteredTotal} ₺</span></div>)}
                    <div className="flex-1 overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent print:overflow-visible">
                        {stats.transactions.length === 0 ? (<div className="text-center text-gray-500 py-10 print:text-black">Bu kriterlere uygun işlem bulunamadı.</div>) : (stats.transactions.map((t, idx) => {
                            let textColor = 'text-green-400';
                            let icon = '📦';
                            
                            if (t.type === 'Tahsilat') {
                                textColor = 'text-green-400';
                                icon = '💵';
                            } else if (t.type === 'Gider') {
                                textColor = 'text-red-400';
                                icon = '📉';
                            } else if (t.type === 'Borç Kaydı') {
                                textColor = 'text-orange-400';
                                icon = '💳';
                            } else if (t.type === 'Gelir') {
                                textColor = 'text-green-400';
                                icon = '📦';
                            }
                            
                            const canEdit = isEditableTransaction(t);
                            return (
                                <div key={idx} className="flex justify-between items-center gap-3 px-4 py-2 border-b border-gray-700/50 hover:bg-gray-750 transition-colors print:bg-white print:border-gray-300 print:rounded-none">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="no-print text-sm leading-none">{icon}</span>
                                        <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                                            <span className="text-sm text-white font-medium print:text-black">{t.desc}</span>
                                            <span className="text-xs text-gray-500 print:text-black">{formatDisplayDateTime(t.date)} • {t.category} • {t.method}</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <span className={`text-sm font-bold ${textColor} print:text-black`}>{t.type==='Gider'?'-':'+'}{t.amount} ₺</span>
                                        {canEdit && (
                                            <div className="flex items-center gap-1 no-print">
                                                <button onClick={() => openEditModal(t)} aria-label="İşlemi düzenle" className="p-1 rounded bg-gray-700/60 hover:bg-gray-600 text-white" title="Düzenle">
                                                    <Edit2 size={13} />
                                                </button>
                                                <button onClick={() => requestDeleteTransaction(t.sourceId, t)} aria-label="İşlemi sil" className="p-1 rounded bg-red-600/70 hover:bg-red-600 text-white" title="Sil">
                                                    <Trash2 size={13} />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        }))}
                    </div>
                </div>
                <div className="w-full lg:w-1/4 bg-gray-800 rounded-xl border border-gray-700 shadow-lg p-4 flex flex-col h-fit no-print">
                    <h2 className="text-lg font-bold text-white mb-3">Gelir / Gider Dengesi</h2>
                    <div className="flex flex-col gap-3"><div className="space-y-1"><div className="flex justify-between text-sm text-gray-400"><span>Gelir</span><span>{stats.totalSales} ₺</span></div><div className="w-full bg-gray-700 h-2 rounded-full overflow-hidden"><div className="bg-green-500 h-full rounded-full" style={{width: `${Math.min((stats.totalSales / (stats.totalSales+stats.totalExpense || 1))*100, 100)}%`}}></div></div></div><div className="space-y-1"><div className="flex justify-between text-sm text-gray-400"><span>Gider</span><span>{stats.totalExpense} ₺</span></div><div className="w-full bg-gray-700 h-2 rounded-full overflow-hidden"><div className="bg-red-500 h-full rounded-full" style={{width: `${Math.min((stats.totalExpense / (stats.totalSales+stats.totalExpense || 1))*100, 100)}%`}}></div></div></div></div>
                    <div className="mt-3 pt-3 border-t border-gray-700"><div className="text-center text-gray-400 text-xs">Finansal Sağlık</div><div className={`text-center text-lg font-bold mt-1 ${stats.netProfit>0?'text-green-400':'text-red-400'}`}>{stats.netProfit > 0 && stats.totalSales > 0 ? '%'+Math.round((stats.netProfit/stats.totalSales)*100)+' Kâr Marjı' : stats.netProfit > 0 ? 'Kâr Var ✓' : 'Zarar ⚠️'}</div></div>
                </div>
            </div>
            {editModal.show && editModal.transaction && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4" onClick={closeEditModal}>
                    <div role="dialog" aria-modal="true" aria-label="İşlem düzenle" className="bg-gray-800 p-6 md:p-8 rounded-xl border border-gray-600 w-full max-w-[520px] max-h-[90vh] overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
                        <h3 className="text-xl font-bold text-white mb-4">İşlemi Düzenle</h3>
                        {editModal.transaction.sourceType === 'expense' && (
                            <div className="space-y-3">
                                <input type="text" className="w-full bg-gray-700 text-white p-3 rounded outline-none" placeholder="Gider açıklaması" value={editData.title} onChange={e => setEditData({ ...editData, title: e.target.value })} />
                                <input type="number" min="0" step="0.01" className="w-full bg-gray-700 text-white p-3 rounded outline-none" placeholder="Tutar (TL)" value={editData.amount} onChange={e => setEditData({ ...editData, amount: e.target.value })} />
                                <select className="w-full bg-gray-700 text-white p-3 rounded outline-none" value={editData.category} onChange={e => setEditData({ ...editData, category: e.target.value })}>
                                    <option value="Genel">Genel</option>
                                    {EXPENSE_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                                </select>
                                <label className="block text-xs text-gray-400">Gider Tarihi<input type="date" max={serverDate || undefined} className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={editData.date} onChange={e => setEditData({ ...editData, date: e.target.value })} /></label>
                            </div>
                        )}
                        {editModal.transaction.sourceType === 'payment' && (
                            <div className="space-y-3">
                                <input type="number" min="0" step="0.01" className="w-full bg-gray-700 text-white p-3 rounded outline-none" placeholder="Tutar (TL)" value={editData.amount} onChange={e => setEditData({ ...editData, amount: e.target.value })} />
                                <select className="w-full bg-gray-700 text-white p-3 rounded outline-none" value={editData.method} onChange={e => setEditData({ ...editData, method: e.target.value })}>
                                    <option value="Nakit">Nakit</option>
                                    <option value="IBAN">IBAN</option>
                                    <option value="K.Kartı">K.Kartı</option>
                                </select>
                                <label className="block text-xs text-gray-400">Ödeme Tarihi<input type="date" max={serverDate || undefined} className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={editData.date} onChange={e => setEditData({ ...editData, date: e.target.value })} /></label>
                            </div>
                        )}
                        {editModal.transaction.sourceType === 'manual-debt' && (
                            <div className="space-y-3">
                                <input type="number" min="0" step="0.01" className="w-full bg-gray-700 text-white p-3 rounded outline-none" placeholder="Tutar (TL)" value={editData.amount} onChange={e => setEditData({ ...editData, amount: e.target.value })} />
                                <input type="date" max={serverDate || undefined} className="w-full bg-gray-700 text-white p-3 rounded outline-none" value={editData.date} onChange={e => setEditData({ ...editData, date: e.target.value })} />
                                <input type="text" className="w-full bg-gray-700 text-white p-3 rounded outline-none" placeholder="Açıklama" value={editData.description} onChange={e => setEditData({ ...editData, description: e.target.value })} />
                            </div>
                        )}
                        <div className="flex gap-3 mt-6">
                            <button onClick={handleEditSave} disabled={isSubmitting} className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-3 rounded font-bold">{isSubmitting ? 'Kaydediliyor...' : 'Kaydet'}</button>
                            <button onClick={closeEditModal} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-3 rounded">İptal</button>
                        </div>
                    </div>
                </div>
            )}
            {showExpenseModal && (<div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4" onClick={() => setShowExpenseModal(false)}><div role="dialog" aria-modal="true" aria-label="Yeni gider ekle" className="bg-gray-800 p-6 md:p-8 rounded-xl border border-gray-600 w-full max-w-sm" onClick={e => e.stopPropagation()}><h3 className="text-xl font-bold text-white mb-4">Yeni Gider Ekle</h3><label className="block text-xs text-gray-400 mb-3">Kategori<select autoFocus className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={newExpense.category} onChange={e=>setNewExpense({...newExpense, category:e.target.value})}><option value="Genel">Genel</option>{EXPENSE_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}</select></label><label className="block text-xs text-gray-400 mb-3">Tutar (TL)<input type="number" min="0" step="0.01" placeholder="0.00" className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={newExpense.amount} onChange={e=>setNewExpense({...newExpense, amount:e.target.value})}/></label><label className="block text-xs text-gray-400 mb-2">Not (opsiyonel)<input type="text" placeholder="Örn: Benzin fişi" className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={newExpense.title} onChange={e=>setNewExpense({...newExpense, title:e.target.value})}/></label><label className="block text-xs text-gray-400 mb-2">Gider Tarihi<input type="date" max={serverDate || undefined} className="mt-1 w-full bg-gray-700 text-white p-3 rounded outline-none" value={newExpense.date} onChange={e=>setNewExpense({...newExpense, date:e.target.value})}/></label><p className="text-xs text-gray-500 mb-3">Geçmiş bir tarih seçebilirsiniz; gelecek bir tarih seçilemez.</p><div className="flex gap-2"><button onClick={handleAddExpense} disabled={isSubmitting} className="flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-2 rounded font-bold">{isSubmitting ? 'Kaydediliyor...' : 'Kaydet'}</button><button onClick={()=>setShowExpenseModal(false)} className="flex-1 bg-gray-600 hover:bg-gray-500 text-white py-2 rounded">İptal</button></div></div></div>)}
        </div>
    );
};

export default Finance;
