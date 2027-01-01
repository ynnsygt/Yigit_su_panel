import { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { Search, FileDown, Banknote, FileText, Trash2, X, History, CreditCard, ChevronLeft, ChevronRight } from 'lucide-react';
import { LoadingSpinner, ConfirmationModal, Toast, PrintHeader, ErrorState } from '../components/shared';
import { getApiErrorMessage } from '../utils/apiError';
import { API_URL } from '../config';
import { formatCurrencyForExcel, formatDateTimeForExcel, formatDisplayDate, formatDisplayDateTime } from '../utils/formatters';
import { exportSectionedExcelWithToast, addSummarySection, addFilterInfo } from '../utils/excelTemplates';
import { getLocalDateString, roundMoney } from '../utils/appHelpers';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useServerClock } from '../hooks/useServerClock';
import { useToast } from '../hooks/useToast';
import { useConfirmation } from '../hooks/useConfirmation';
import { useLatestRequest } from '../hooks/useLatestRequest';

const getEmptyManualDebtData = (date = getLocalDateString()) => ({
    customerId: '',
    customerName: '',
    phone: '',
    amount: '',
    date,
    description: ''
});

const Debts = () => {
    const { serverDate } = useServerClock();
    const { toast, show: showToastMessage, close: closeToast } = useToast();
    const {
        confirmation: deleteConfirmation,
        request: requestDeletePayment,
        confirm: confirmDeletePaymentAction,
        cancel: cancelDeleteConfirmation
    } = useConfirmation();
    const {
        confirmation: deleteDebtConfirmation,
        request: requestDeleteDebt,
        confirm: confirmDeleteDebtAction,
        cancel: cancelDeleteDebtConfirmation
    } = useConfirmation();
    const [debtors, setDebtors] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState(null);
    const [totalReceivable, setTotalReceivable] = useState(0);
    const [search, setSearch] = useState("");
    const [showPayModal, setShowPayModal] = useState(false);
    const [selectedDebtor, setSelectedDebtor] = useState(null);
    const [payAmount, setPayAmount] = useState('');
    const [payMethod, setPayMethod] = useState('Nakit');
    const [payDate, setPayDate] = useState(getLocalDateString());
    const [showDetailModal, setShowDetailModal] = useState(false);
    const [debtDetails, setDebtDetails] = useState([]);
    const [showManualDebtModal, setShowManualDebtModal] = useState(false);
    const [manualDebtData, setManualDebtData] = useState({ customerId: '', customerName: '', phone: '', amount: '', date: getLocalDateString(), description: '' });
    const [customerSearch, setCustomerSearch] = useState('');
    const [showCustomerResults, setShowCustomerResults] = useState(false);
    const [filteredCustomerSearch, setFilteredCustomerSearch] = useState([]);
    const debouncedCustomerSearch = useDebouncedValue(customerSearch, 300);
    const debouncedSearch = useDebouncedValue(search, 300);
    const nextDebtsRequest = useLatestRequest();
    const nextCustomerSearchRequest = useLatestRequest();
    const nextDetailRequest = useLatestRequest();
    const hasLoadedRef = useRef(false);

    const handleExportDebtorsToExcel = async () => {
      try {
        const res = await axios.get(`${API_URL}/api/debts`);
        const allDebtors = Array.isArray(res.data) ? res.data : (res.data.data || []);
        const allTotalReceivable = Array.isArray(res.data)
          ? allDebtors.reduce((sum, item) => sum + (item.totalDebt || 0), 0)
          : (res.data.totalReceivable ?? allDebtors.reduce((sum, item) => sum + (item.totalDebt || 0), 0));
        const searchTerm = (debouncedSearch || '').trim();
        const term = searchTerm.toLocaleLowerCase('tr-TR');
        const exportDebtors = term
          ? allDebtors.filter((item) => `${item.name || ''} ${item.phone || ''}`.toLocaleLowerCase('tr-TR').includes(term))
          : allDebtors;
        const filteredReceivable = exportDebtors.reduce((sum, item) => sum + (item.totalDebt || 0), 0);
        const debtRows = exportDebtors.map((d, index) => ([
          index + 1,
          d.name || '-',
          d.phone || '-',
          formatCurrencyForExcel(d.totalDebt || 0)
        ]));

        const summaryRows = [
          ['Listelenen Borçlu Müşteri', exportDebtors.length],
          ['Toplam Borçlu Müşteri', allDebtors.length],
          ['Piyasadaki Toplam Alacak', formatCurrencyForExcel(allTotalReceivable)],
          ['Listelenen Toplam Alacak', formatCurrencyForExcel(filteredReceivable)],
          ['Arama Filtresi', searchTerm || 'Yok'],
          ['Tarih Aralığı', 'Tüm Zamanlar']
        ];

        const sections = [
            addFilterInfo(
              { 'Arama': searchTerm || 'Yok' },
              { title: 'FİLTRE BİLGİSİ', headers: ['Filtre', 'Değer'] }
            ),
            addSummarySection(summaryRows, { title: 'ALACAK ÖZETİ' }),
            {
                title: 'BORÇLU MÜŞTERİLER',
                headers: ['Sıra', 'Müşteri Adı', 'Telefon', 'Kalan Borç'],
                rows: debtRows
            }
        ];

        exportSectionedExcelWithToast(sections, 'Borçlular', 'borcular', showToastMessage);
      } catch (err) {
        showToastMessage(getApiErrorMessage(err, 'Borçlular dışa aktarılamadı'), 'error');
      }
    };

    const fetchDebts = useCallback(async (selectedPage, searchTerm) => { 
        const isLatest = nextDebtsRequest();
        if (!hasLoadedRef.current) setIsLoading(true);
        else setIsRefreshing(true);
        setLoadError('');
        try { 
            const params = { page: selectedPage, limit: 20 };
            if (searchTerm && searchTerm.trim()) params.search = searchTerm.trim();
            const res = await axios.get(`${API_URL}/api/debts`, { params });
            if (!isLatest()) return;
            const payload = res.data;
            const list = Array.isArray(payload) ? payload : (payload.data || []);
            const nextPagination = Array.isArray(payload) ? null : payload.pagination || null;
            setDebtors(list);
            setPagination(nextPagination);
            setTotalReceivable(
                Array.isArray(payload)
                    ? list.reduce((sum, item) => sum + (item.totalDebt || 0), 0)
                    : (payload.totalReceivable ?? list.reduce((sum, item) => sum + (item.totalDebt || 0), 0))
            );
            hasLoadedRef.current = true;
        } catch(err) { 
            if (!isLatest()) return;
            console.error(err); 
            setLoadError(getApiErrorMessage(err, 'Borçlar yüklenemedi'));
        } finally { 
            if (isLatest()) {
                setIsLoading(false);
                setIsRefreshing(false);
            }
        } 
    }, [nextDebtsRequest]);
    useEffect(() => { fetchDebts(page, debouncedSearch); }, [page, debouncedSearch, fetchDebts]);

    useEffect(() => {
        setManualDebtData((prev) => ({ ...prev, date: serverDate }));
    }, [serverDate]);

    const openPayModal = (debtor) => { setSelectedDebtor(debtor); setPayAmount(debtor?.totalDebt ?? ''); setPayMethod('Nakit'); setPayDate(serverDate || getLocalDateString()); setShowPayModal(true); };
    
    const handlePayment = async () => {
        if (isSubmitting) return;
        if (!payAmount || !selectedDebtor) { showToastMessage("Lütfen tutar giriniz.", "error"); return; }
        const amount = roundMoney(parseFloat(payAmount));
        if (!Number.isFinite(amount) || amount <= 0) { showToastMessage("Lütfen geçerli bir tutar giriniz.", "error"); return; }
        if (payDate && serverDate && payDate > serverDate) { showToastMessage("Gelecek bir tarih seçilemez.", "error"); return; }
        setIsSubmitting(true);
        try { 
            const payload = { customerId: selectedDebtor._id, amount, method: payMethod };
            if (payDate) payload.date = payDate;
            await axios.post(`${API_URL}/api/payments`, payload); 
            setShowPayModal(false); 
            fetchDebts(page, debouncedSearch); 
            showToastMessage("Tahsilat girişi başarılı", 'success'); 
        } catch (err) { 
            showToastMessage(getApiErrorMessage(err, "Tahsilat girişi başarısız"), 'error'); 
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleExportDebtDetailsToExcel = () => {
      if (!selectedDebtor || !debtDetails.length) return;

      const detailRows = debtDetails.map((item, index) => ([
        index + 1,
        formatDateTimeForExcel(item.date),
        item.type,
        item.description,
        formatCurrencyForExcel(item.amount || 0),
        item.isDebt ? 'Borç' : 'Ödeme'
      ]));
      const totalDebtRecords = debtDetails
        .filter((item) => item.isDebt)
        .reduce((sum, item) => sum + (item.amount || 0), 0);
      const totalPayments = debtDetails
        .filter((item) => !item.isDebt)
        .reduce((sum, item) => sum + (item.amount || 0), 0);

      const summaryRows = [
        ['Müşteri Adı', selectedDebtor.name],
        ['Telefon', selectedDebtor.phone || '-'],
        ['Toplam İşlem Sayısı', debtDetails.length],
        ['Toplam Borç Kaydı', formatCurrencyForExcel(totalDebtRecords)],
        ['Toplam Tahsilat', formatCurrencyForExcel(totalPayments)],
        ['Toplam Kalan Borç', formatCurrencyForExcel(selectedDebtor.totalDebt || 0)],
        ['Rapor Tarihi', formatDisplayDate(new Date())]
      ];

            const sections = [
                {
                    title: 'MÜŞTERİ BİLGİSİ',
                    headers: ['Bilgi', 'Değer'],
                    rows: [
                      ['Müşteri', selectedDebtor.name],
                      ['Telefon', selectedDebtor.phone || '-'],
                      ['Kalan Borç', formatCurrencyForExcel(selectedDebtor.totalDebt || 0)]
                    ]
                },
                {
                    title: 'HESAP EKSTRESİ',
                    headers: ['Sıra', 'Tarih', 'İşlem', 'Açıklama', 'Tutar', 'Tip'],
                    rows: detailRows
                },
                addSummarySection(summaryRows)
            ];

            exportSectionedExcelWithToast(sections, 'Hesap Ekstresi', `hesap_ekstresi_${selectedDebtor.name.replace(/\s+/g, '_')}`, showToastMessage);
    };

    const openDetailModal = async (debtor) => {
        const isLatest = nextDetailRequest();
        setSelectedDebtor(debtor);
        setDebtDetails([]);
        try { 
            const res = await axios.get(`${API_URL}/api/debts/detail/${debtor._id}`); 
            if (!isLatest()) return;
            setDebtDetails(res.data); 
            setShowDetailModal(true); 
        } catch (err) { 
            if (!isLatest()) return;
            console.error(err);
            showToastMessage(getApiErrorMessage(err, 'Borç detayı yüklenemedi'), 'error');
        }
    };

    const handleDeletePayment = (paymentId) => {
        requestDeletePayment(paymentId);
    };

    const confirmDelete = async (paymentId) => {
        if (!paymentId || isSubmitting) return;
        setIsSubmitting(true);
        try {
            const deletedPayment = debtDetails.find(d => d._id === paymentId);
            await axios.delete(`${API_URL}/api/payments/${paymentId}`);
            setDebtDetails(prev => prev.filter(d => d._id !== paymentId));
            if (deletedPayment) {
                setSelectedDebtor(prev => prev ? {
                    ...prev,
                    totalDebt: Number(((Number(prev.totalDebt) || 0) + (Number(deletedPayment.amount) || 0)).toFixed(2))
                } : prev);
            }
            fetchDebts(page, debouncedSearch);
            showToastMessage("Tahsilat kaydı başarıyla silindi", "success");
        } catch (err) {
            showToastMessage(getApiErrorMessage(err, "Tahsilat silme başarısız"), "error");
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDeleteDebt = (debtor) => {
        requestDeleteDebt(debtor._id, debtor);
    };

    const confirmDeleteDebt = async (_id, debtor) => {
        if (!debtor || isSubmitting) return;
        setIsSubmitting(true);
        try {
            const response = await axios.delete(`${API_URL}/api/debts/${debtor._id}`);
            const refundedAmount = response.data?.refundedAmount ?? 0;
            const refundedText = refundedAmount > 0
                ? ` ${formatCurrencyForExcel(refundedAmount)} iade gideri oluşturuldu.`
                : '';
            fetchDebts(page, debouncedSearch);
            showToastMessage(`${debtor.name} müşterisinin borcu kapatıldı.${refundedText}`, "success");
        } catch (err) {
            showToastMessage(getApiErrorMessage(err, "Borç silme başarısız"), "error");
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSaveManualDebt = async () => {
        if (isSubmitting) return;
        if(!manualDebtData.customerId || !manualDebtData.amount) { showToastMessage("Lütfen müşteri seçin ve tutar girin", "error"); return; }
        const amount = roundMoney(parseFloat(manualDebtData.amount));
        if (!Number.isFinite(amount) || amount <= 0) { showToastMessage("Lütfen geçerli bir tutar girin", "error"); return; }
        if (manualDebtData.date && serverDate && manualDebtData.date > serverDate) { showToastMessage("Gelecek bir tarih seçilemez.", "error"); return; }
        setIsSubmitting(true);
        try {
            const payload = {
                customerId: manualDebtData.customerId,
                customerName: manualDebtData.customerName,
                amount,
                description: manualDebtData.description
            };
            if (manualDebtData.date) payload.date = manualDebtData.date;
            await axios.post(`${API_URL}/api/debts/manual`, payload);
            closeManualDebtModal();
            fetchDebts(1, debouncedSearch); 
            setPage(1);
            showToastMessage("Geçmiş borç kaydı eklendi", "success");
        } catch (err) { 
            showToastMessage(getApiErrorMessage(err, "İşlem başarısız"), "error"); 
        } finally {
            setIsSubmitting(false);
        }
    };

    const openManualDebtModal = () => {
        setManualDebtData(getEmptyManualDebtData(serverDate));
        setCustomerSearch('');
        setShowCustomerResults(false);
        setShowManualDebtModal(true);
    };

    const closeManualDebtModal = useCallback(() => {
        setShowManualDebtModal(false);
        setManualDebtData(getEmptyManualDebtData());
        setCustomerSearch('');
        setShowCustomerResults(false);
    }, []);

    useEffect(() => {
        if (!showManualDebtModal && !showPayModal && !showDetailModal) return undefined;
        const handleEsc = (e) => {
            if (e.key !== 'Escape') return;
            if (showManualDebtModal) closeManualDebtModal();
            else if (showPayModal) setShowPayModal(false);
            else if (showDetailModal) setShowDetailModal(false);
        };
        window.addEventListener('keydown', handleEsc);
        return () => window.removeEventListener('keydown', handleEsc);
    }, [showManualDebtModal, showPayModal, showDetailModal, closeManualDebtModal]);

    const handleCustomerSearchChange = (value) => {
        setCustomerSearch(value);
        setShowCustomerResults(true);
        setManualDebtData((prev) => ({ ...prev, customerId: '', customerName: '', phone: '' }));
    };

    const selectCustomerForDebt = (customer) => {
        setManualDebtData((prev) => ({ ...prev, customerId: customer._id, customerName: customer.name, phone: customer.phone }));
        setCustomerSearch(customer.name); 
        setShowCustomerResults(false);
    };

    const filteredDebtors = debtors;
    
    useEffect(() => {
        const isLatest = nextCustomerSearchRequest();
        const searchCustomers = async () => {
            if (!debouncedCustomerSearch) {
                setFilteredCustomerSearch([]);
                return;
            }
            try {
                const res = await axios.get(`${API_URL}/api/customers`, { params: { search: debouncedCustomerSearch } });
                if (!isLatest()) return;
                const term = debouncedCustomerSearch.toLocaleLowerCase('tr-TR');
                setFilteredCustomerSearch(
                    res.data.filter(c => (c.name || '').toLocaleLowerCase('tr-TR').includes(term) || (c.phone || '').toLocaleLowerCase('tr-TR').includes(term))
                );
            } catch (err) {
                if (!isLatest()) return;
                console.error(err);
            }
        };
        searchCustomers();
    }, [debouncedCustomerSearch, nextCustomerSearchRequest]);
    
    if (isLoading && !hasLoadedRef.current) return <div className="bg-gray-900 min-h-screen"><LoadingSpinner /></div>;

    return (
        <div className="p-4 md:p-8 min-h-screen bg-gray-900 text-white print:p-0 print:bg-white print:text-black">
            {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
            <PrintHeader title="ALACAK (BORÇLULAR) LİSTESİ" />
            <div className="flex justify-between items-center mb-6 no-print">
                <h1 className="text-3xl font-bold flex items-center gap-3"><CreditCard className="text-red-400"/> Borç Takip Listesi</h1>
                <div className="flex items-center gap-4">
                     <button onClick={openManualDebtModal} disabled={isSubmitting} className="bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-bold shadow-lg transition-colors"><History size={20}/> Geçmişe Yönelik Borç Ekle</button>
                 <button onClick={handleExportDebtorsToExcel} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium"><FileDown size={20}/> Excel İndir</button>
                    <div className="bg-red-900/30 border border-red-500/50 px-6 py-3 rounded-xl flex flex-col items-end">
                        <span className="text-red-300 text-xs font-bold uppercase tracking-wider">Piyasadaki Toplam Alacak</span>
                        <span className="text-2xl font-bold text-white">{formatCurrencyForExcel(totalReceivable)}</span>
                    </div>
                </div>
            </div>
            {loadError && (
                <div className="mb-6 no-print">
                    <ErrorState message={loadError} onRetry={() => fetchDebts(page, debouncedSearch)} />
                </div>
            )}
            <div className="mb-6 relative no-print">
                <Search className="absolute left-3 top-3 text-gray-500" size={20}/>
                <input type="text" className="w-full md:w-1/3 bg-gray-800 border border-gray-700 text-white p-3 pl-10 rounded-lg outline-none" placeholder="Borçlu müşteri ara..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }}/>
                {isRefreshing && <span className="ml-3 text-xs text-gray-400">Yükleniyor...</span>}
            </div>
            <div className="bg-gray-800 rounded-xl border border-gray-700 shadow-lg overflow-hidden print:bg-white print:border-none print:shadow-none">
                <div className="max-h-[520px] overflow-auto print:max-h-none print:overflow-visible">
                    <table className="w-full text-left border-collapse print:border print:border-black">
                        <thead className="sticky top-0 z-10 bg-gray-900 text-gray-400 text-sm uppercase print:static print:bg-gray-200 print:text-black">
                            <tr className="border-b border-gray-700 print:border-b print:border-black">
                                <th className="px-4 py-3 print:p-2 print:border-r print:border-black">Müşteri Adı</th>
                                <th className="px-4 py-3 print:p-2 print:border-r print:border-black">Telefon</th>
                                <th className="px-4 py-3 text-right print:p-2 print:border-r print:border-black">Kalan Borç</th>
                                <th className="px-4 py-3 text-right print:p-2">İşlem</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-700 print:divide-black">
                            {filteredDebtors.length === 0 ? (
                                <tr><td colSpan="4" className="p-6 text-center text-gray-500 print:text-black">Borçlu müşteri bulunamadı.</td></tr>
                            ) : filteredDebtors.map(debtor => (
                                <tr key={debtor._id} className="hover:bg-gray-750 print:hover:bg-transparent">
                                    <td className="px-4 py-4 font-bold text-white print:text-black print:p-2 print:border-r print:border-black">{debtor.name}</td>
                                    <td className="px-4 py-4 text-gray-400 print:text-black print:p-2 print:border-r print:border-black">{debtor.phone}</td>
                                    <td className="px-4 py-4 text-right text-red-400 font-bold text-lg whitespace-nowrap print:text-black print:p-2 print:border-r print:border-black">{formatCurrencyForExcel(debtor.totalDebt)}</td>
                                    <td className="px-4 py-4 print:p-2">
                                        <div className="flex justify-end gap-2 no-print">
                                            <button onClick={() => openDetailModal(debtor)} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2"><FileText size={14}/> Detay</button>
                                            <button onClick={() => openPayModal(debtor)} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2"><Banknote size={14}/> Tahsilat</button>
                                            <button onClick={() => handleDeleteDebt(debtor)} className="bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2" title="Borcu kapat (satış iptal, stok iadesi, tahsilatlar iade)"><Trash2 size={14}/> Kapat</button>
                                        </div>
                                        <span className="hidden print:inline">-</span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            {pagination && pagination.totalPages > 1 && (
                <div className="flex justify-end items-center gap-3 mt-4 no-print">
                    <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="p-2 bg-gray-700 rounded-lg disabled:opacity-40"><ChevronLeft size={18} /></button>
                    <span className="text-sm text-gray-300">Sayfa {pagination.page} / {pagination.totalPages}</span>
                    <button onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))} disabled={page >= pagination.totalPages} className="p-2 bg-gray-700 rounded-lg disabled:opacity-40"><ChevronRight size={18} /></button>
                </div>
            )}

            {showManualDebtModal && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4" onClick={closeManualDebtModal}>
                    <div role="dialog" aria-modal="true" aria-label="Manuel borç ekle" className="bg-gray-800 p-6 md:p-8 rounded-xl border border-gray-600 w-full max-w-[500px] max-h-[90vh] overflow-y-auto shadow-2xl animate-fade-in-down" onClick={e => e.stopPropagation()}>
                        <div className="flex justify-between items-center mb-6 border-b border-gray-700 pb-4">
                            <h3 className="text-xl font-bold text-white flex items-center gap-2"><History className="text-orange-400"/> Geçmişe Yönelik Borç Ekle</h3>
                            <button onClick={closeManualDebtModal} aria-label="Manuel borç penceresini kapat" className="text-gray-400 hover:text-white"><X size={24}/></button>
                        </div>
                        <div className="space-y-4">
                            <div className="relative">
                                <label className="block text-xs text-gray-400 mb-1 font-bold uppercase">Müşteri Seçimi</label>
                                <div className="relative">
                                    <Search className="absolute left-3 top-3 text-gray-500" size={18}/>
                                    <input type="text" placeholder="Müşteri adı yazın..." className="w-full bg-gray-700 border border-gray-600 text-white p-2.5 pl-10 rounded-lg focus:border-blue-500 outline-none" value={customerSearch} onChange={(e) => handleCustomerSearchChange(e.target.value)} onFocus={() => setShowCustomerResults(true)}/>
                                </div>
                                {showCustomerResults && customerSearch && (
                                    <div className="absolute top-full left-0 w-full bg-gray-700 border border-gray-600 rounded-b-lg max-h-48 overflow-y-auto z-50 shadow-xl mt-1">
                                        {filteredCustomerSearch.map(c => (<div key={c._id} className="p-3 cursor-pointer hover:bg-blue-600 border-b border-gray-600 last:border-0 transition-colors" onClick={() => selectCustomerForDebt(c)}><div className="font-bold text-white">{c.name}</div><div className="text-xs text-gray-400">{c.phone}</div></div>))}
                                        {filteredCustomerSearch.length === 0 && <div className="p-3 text-gray-400 text-sm">Müşteri bulunamadı.</div>}
                                    </div>
                                )}
                            </div>
                            <div><label className="block text-xs text-gray-400 mb-1 font-bold uppercase">Telefon (Otomatik)</label><input type="text" disabled className="w-full bg-gray-900/50 border border-gray-700 text-gray-400 p-2.5 rounded-lg cursor-not-allowed" value={manualDebtData.phone || '-'} /></div>
                            <div className="grid grid-cols-2 gap-4">
                                <div><label className="block text-xs text-gray-400 mb-1 font-bold uppercase">Tarih</label><input type="date" max={serverDate || undefined} className="w-full bg-gray-700 border border-gray-600 text-white p-2.5 rounded-lg outline-none focus:border-blue-500" value={manualDebtData.date} onChange={e => setManualDebtData({...manualDebtData, date: e.target.value})} /></div>
                                <div><label className="block text-xs text-gray-400 mb-1 font-bold uppercase">Tutar (TL)</label><input type="number" min="0" step="0.01" placeholder="0.00" className="w-full bg-gray-700 border border-gray-600 text-white p-2.5 rounded-lg outline-none focus:border-blue-500 font-bold text-lg" value={manualDebtData.amount} onChange={e => setManualDebtData({...manualDebtData, amount: e.target.value})} /></div>
                            </div>
                            <div><label className="block text-xs text-gray-400 mb-1 font-bold uppercase">Açıklama (Opsiyonel)</label><input type="text" placeholder="Örn: 2025 Devir Bakiyesi, Elden Borç vb." className="w-full bg-gray-700 border border-gray-600 text-white p-2.5 rounded-lg outline-none focus:border-blue-500" value={manualDebtData.description} onChange={e => setManualDebtData({...manualDebtData, description: e.target.value})} /></div>
                        </div>
                        <div className="flex gap-3 mt-8">
                            <button onClick={handleSaveManualDebt} disabled={isSubmitting} className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-3 rounded-lg font-bold shadow-lg transition-transform active:scale-95">{isSubmitting ? 'Kaydediliyor...' : 'TAMAM (KAYDET)'}</button>
                            <button onClick={closeManualDebtModal} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-3 rounded-lg font-medium transition-colors">İptal</button>
                        </div>
                    </div>
                </div>
            )}

            {showPayModal && selectedDebtor && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4" onClick={() => setShowPayModal(false)}>
                    <div role="dialog" aria-modal="true" aria-label="Borç tahsilatı" className="bg-gray-800 p-6 md:p-8 rounded-xl border border-gray-600 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
                        <h3 className="text-xl font-bold mb-2 text-white">Tahsilat Girişi</h3>
                        <p className="text-gray-400 mb-6 text-sm">Müşteri: <span className="text-blue-400 font-bold">{selectedDebtor.name}</span></p>
                        <div className="mb-4"><label className="block text-xs text-gray-500 mb-1">Ödenen Tutar (TL)</label><input type="number" autoFocus min="0" step="0.01" className="w-full bg-gray-700 border border-gray-500 text-white p-3 rounded text-xl font-bold focus:border-green-500 outline-none" placeholder="0.00" value={payAmount} onChange={e => setPayAmount(e.target.value)} onFocus={e => e.target.select()}/></div>
                        <div className="mb-4"><label className="block text-xs text-gray-500 mb-1">Ödeme Tarihi</label><input type="date" max={serverDate || undefined} className="w-full bg-gray-700 border border-gray-500 text-white p-3 rounded outline-none focus:border-green-500" value={payDate} onChange={e => setPayDate(e.target.value)}/></div>
                        <div className="mb-6"><label className="block text-xs text-gray-500 mb-1">Ödeme Yöntemi</label><select className="w-full bg-gray-700 border border-gray-500 text-white p-3 rounded outline-none" value={payMethod} onChange={e => setPayMethod(e.target.value)}><option value="Nakit">💵 Nakit</option><option value="IBAN">🏦 IBAN / Havale</option><option value="K.Kartı">💳 Kredi Kartı</option></select></div>
                        <div className="flex gap-3"><button onClick={handlePayment} disabled={isSubmitting} className="flex-1 bg-green-600 hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-3 rounded-lg font-bold">{isSubmitting ? 'Kaydediliyor...' : 'ONAYLA'}</button><button onClick={() => setShowPayModal(false)} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-3 rounded-lg">İptal</button></div>
                    </div>
                </div>
            )}

            {showDetailModal && selectedDebtor && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4" onClick={() => setShowDetailModal(false)}>
                    <div role="dialog" aria-modal="true" aria-label="Hesap ekstresi" className="bg-gray-800 w-full max-w-[800px] max-h-[85vh] rounded-xl border border-gray-600 shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
                        <div className="p-6 border-b border-gray-700 flex justify-between items-center">
                            <div><h3 className="text-2xl font-bold text-white">Hesap Ekstresi</h3><p className="text-blue-400 text-sm mt-1">{selectedDebtor.name}</p></div>
                            <div className="flex gap-2">
                                <button onClick={handleExportDebtDetailsToExcel} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium"><FileDown size={18}/> Excel İndir</button>
                                <button onClick={() => setShowDetailModal(false)} aria-label="Hesap ekstresi penceresini kapat" className="bg-gray-700 hover:bg-gray-600 p-2 rounded-full"><X size={20}/></button>
                            </div>
                        </div>
                        <div className="p-6 overflow-y-auto">
                            <table className="w-full text-left text-sm">
                                <thead><tr className="text-gray-500 uppercase border-b border-gray-700"><th className="pb-3">Tarih</th><th className="pb-3">İşlem</th><th className="pb-3">Açıklama</th><th className="pb-3 text-right">Tutar</th><th className="pb-3 w-12"></th></tr></thead>
                                <tbody className="divide-y divide-gray-700">
                                    {debtDetails.map((item, idx) => (
                                        <tr key={idx} className="hover:bg-gray-750 group">
                                            <td className="py-3 align-top text-gray-300">{formatDisplayDateTime(item.date)}</td>
                                            <td className="py-3 align-top"><span className={`px-2 py-1 rounded text-xs font-bold ${item.isDebt ? 'bg-red-900/50 text-red-300' : 'bg-green-900/50 text-green-300'}`}>{item.type}</span></td>
                                            <td className="py-3 align-top text-gray-300">{item.description}</td>
                                            <td className={`py-3 align-top text-right font-bold ${item.isDebt ? 'text-red-400' : 'text-green-400'}`}>{item.isDebt ? '+' : '-'}{formatCurrencyForExcel(item.amount)}</td>
                                            <td className="py-3 text-center">
                                                {!item.isDebt && item._id && (
                                                    <button onClick={() => handleDeletePayment(item._id)} aria-label="Tahsilat kaydını sil" className="bg-red-600 hover:bg-red-700 text-white p-2 rounded text-xs font-bold transition-colors" title="Tahsilat kaydını sil">
                                                        <Trash2 size={16} aria-hidden="true"/>
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="p-6 border-t border-gray-700 bg-gray-850 flex justify-end">
                            <div className="text-xl font-bold text-white">Toplam Kalan Borç: <span className="text-red-400 ml-2">{formatCurrencyForExcel(selectedDebtor.totalDebt)}</span></div>
                        </div>
                    </div>
                </div>
            )}
            <ConfirmationModal
                isOpen={deleteConfirmation.show}
                message="⚠️ Bu tahsilat kaydını silmek istediğinize emin misiniz? Bu işlem geri alınamaz."
                onConfirm={() => confirmDeletePaymentAction(confirmDelete)}
                onCancel={cancelDeleteConfirmation}
            />
            <ConfirmationModal
                isOpen={deleteDebtConfirmation.show}
                message={`⚠️ ${deleteDebtConfirmation.data?.name} müşterisinin ${formatCurrencyForExcel(deleteDebtConfirmation.data?.totalDebt)} borcunu kapatmak istediğinize emin misiniz?\n\n• Borç siparişleri iptal edilecek\n• Ürünler stoğa iade edilecek\n• Yapılan tahsilatlar iade olarak işaretlenecek\n• Yalnızca iade edilen tahsilat tutarı için "İade" gideri oluşturulacak\n\nBu işlem geri alınamaz!`}
                onConfirm={() => confirmDeleteDebtAction(confirmDeleteDebt)}
                onCancel={cancelDeleteDebtConfirmation}
                confirmLabel="Evet, Kapat"
            />
        </div>
    );
};

export default Debts;
