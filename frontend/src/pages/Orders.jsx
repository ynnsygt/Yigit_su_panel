import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  Plus, Trash2, Edit, FileDown, Search, X, 
  ShoppingCart, Truck, CheckCircle, Clock, AlertCircle,
  Banknote, Filter
} from 'lucide-react';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { useServerClock } from '../hooks/useServerClock';
import { useToast } from '../hooks/useToast';
import { useConfirmation } from '../hooks/useConfirmation';
import { formatCurrencyForExcel, formatDateForExcel, formatDisplayDate, formatDisplayTime } from '../utils/formatters';
import { exportSectionedExcelWithToast, addSummarySection, addFilterInfo } from '../utils/excelTemplates';
import { getLocalDateString, getDateRangeError, getDateStringForOffset, roundMoney } from '../utils/appHelpers';
import { Toast, LoadingSpinner, ConfirmationModal, PrintHeader, ErrorState } from '../components/shared';
import { getApiErrorMessage } from '../utils/apiError';
import { API_URL } from '../config';

const getOrderTimeSource = (order) => order?.createdAt || order?.date;

const Orders = () => {
  const navigate = useNavigate();
  const {
    isReady,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    serverDate,
    serverTimezoneOffsetMinutes
  } = useServerClock();
  const { toast, show: showToastMessage, close: closeToast } = useToast();
  const {
    confirmation: deleteModal,
    request: requestDeleteConfirmation,
    confirm: confirmDeleteOrderAction,
    cancel: cancelDeleteOrder
  } = useConfirmation();
  const [orders, setOrders] = useState([]);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [editingOrderId, setEditingOrderId] = useState(null);
  const [editingOriginalQuantities, setEditingOriginalQuantities] = useState({});
  const [editingIsDelivered, setEditingIsDelivered] = useState(false);
  const [editingPaymentMethod, setEditingPaymentMethod] = useState('-');
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersLimit] = useState(50);
  const [ordersHasMore, setOrdersHasMore] = useState(true);

  const [cart, setCart] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState(''); 
  const [orderDate, setOrderDate] = useState('');
  const [customerSearch, setCustomerSearch] = useState(''); 
  const [showCustomerResults, setShowCustomerResults] = useState(false);
  const [filteredCustomerSearch, setFilteredCustomerSearch] = useState([]);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [quantity, setQuantity] = useState(''); 
  const [customPrice, setCustomPrice] = useState(''); 
  const debouncedCustomerSearch = useDebouncedValue(customerSearch, 300);
  const nextOrdersRequest = useLatestRequest();
  const nextCustomerSearchRequest = useLatestRequest();
  const hasLoadedRef = useRef(false);

  const dateRangeError = getDateRangeError(startDate, endDate);

  const fetchData = useCallback(async (page = 1, append = false) => {
    if (!isReady) return;
    const rangeError = getDateRangeError(startDate, endDate);
    if (rangeError) {
      setOrders([]);
      setOrdersHasMore(false);
      setLoadError('');
      setIsLoading(false);
      setIsFetching(false);
      return;
    }
    const isLatest = nextOrdersRequest();
    if (!hasLoadedRef.current) setIsLoading(true);
    setIsFetching(true);
    setLoadError('');
    try {
      const [ordRes, prodRes, custRes] = await Promise.all([
        axios.get(`${API_URL}/api/orders`, {
          params: { page, limit: ordersLimit, startDate, endDate }
        }),
        axios.get(`${API_URL}/api/products`),
        axios.get(`${API_URL}/api/customers`)
      ]);
      if (!isLatest()) return;
      const orderPayload = ordRes.data;
      const orderList = Array.isArray(orderPayload) ? orderPayload : (orderPayload.data || []);
      const pagination = Array.isArray(orderPayload) ? null : orderPayload.pagination;
      setOrders(prev => (append ? [...prev, ...orderList] : orderList));
      setProducts(prodRes.data);
      setCustomers(custRes.data);
      if (pagination) {
        setOrdersPage(pagination.page);
        setOrdersHasMore(pagination.page < pagination.totalPages);
      } else {
        setOrdersPage(page);
        setOrdersHasMore(orderList.length >= ordersLimit);
      }
      hasLoadedRef.current = true;
    } catch (err) {
      if (!isLatest()) return;
      console.error(err);
      setLoadError(getApiErrorMessage(err, 'Siparişler yüklenemedi'));
    } finally {
      if (isLatest()) {
        setIsLoading(false);
        setIsFetching(false);
      }
    }
  }, [isReady, startDate, endDate, ordersLimit, nextOrdersRequest]);

  useEffect(() => {
    if (!isReady) return;
    fetchData(1, false);
  }, [fetchData, isReady]);

  const activeOrders = orders.filter(o => o.status !== 'Teslim Edildi');
  const completedOrders = orders.filter(o => o.status === 'Teslim Edildi');

  const handleExportOrdersToExcel = async () => {
    if (dateRangeError) {
      showToastMessage(dateRangeError, 'error');
      return;
    }
    try {
      const ordersRes = await axios.get(`${API_URL}/api/orders`, {
        params: { startDate, endDate }
      });
      const allOrders = Array.isArray(ordersRes.data) ? ordersRes.data : (ordersRes.data.data || []);
      const exportActiveOrders = allOrders.filter(o => o.status !== 'Teslim Edildi');
      const exportCompletedOrders = allOrders
        .filter(o => o.status === 'Teslim Edildi')
        .sort((a, b) => (new Date(b.date) - new Date(a.date))
          || (new Date(getOrderTimeSource(b)) - new Date(getOrderTimeSource(a))));

      const orderItemsText = (items) => (items || [])
        .map(item => `${item.quantity}x ${item.productName}${item.price !== undefined ? ` (${formatCurrencyForExcel(item.price)})` : ''}`)
        .join(', ');

      const activeRows = exportActiveOrders.map((o, index) => ([
        index + 1,
        o.customerName,
        orderItemsText(o.items),
        formatCurrencyForExcel(o.totalAmount || 0),
        o.paymentMethod || '-',
        formatDateForExcel(o.date),
        formatDisplayTime(getOrderTimeSource(o))
      ]));

      const completedRows = exportCompletedOrders.map((o, index) => ([
        index + 1,
        o.customerName,
        (o.items || []).length > 0 ? (o.items || []).map(item => `${item.quantity}x ${item.productName}`).join(', ') : (o.note || 'Manuel Borç'),
        formatCurrencyForExcel(o.totalAmount || 0),
        o.paymentMethod || '-',
        formatDateForExcel(o.date),
        formatDisplayTime(getOrderTimeSource(o)),
        (o.items || []).length === 0 ? 'Manuel Borç' : 'Sipariş'
      ]));

      const activeTotal = exportActiveOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
      const completedTotal = exportCompletedOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
      const totalAmount = activeTotal + completedTotal;
      const paymentRows = ['Nakit', 'K.Kartı', 'IBAN', 'Borç'].map((method, index) => [
        index + 1,
        method,
        formatCurrencyForExcel(exportCompletedOrders
          .filter(o => o.paymentMethod === method)
          .reduce((sum, o) => sum + (o.totalAmount || 0), 0))
      ]);

      const summaryRows = [
        ['Tarih Aralığı', `${formatDateForExcel(startDate)} - ${formatDateForExcel(endDate)}`],
        ['Toplam Sipariş', exportActiveOrders.length + exportCompletedOrders.length],
        ['Aktif Sipariş', exportActiveOrders.length],
        ['Aktif Sipariş Tutarı', formatCurrencyForExcel(activeTotal)],
        ['Tamamlanan Sipariş', exportCompletedOrders.length],
        ['Tamamlanan Sipariş Tutarı', formatCurrencyForExcel(completedTotal)],
        ['Toplam Tutar', formatCurrencyForExcel(totalAmount)]
      ];

      const sections = [
        addFilterInfo(
          { 'Tarih Aralığı': `${formatDateForExcel(startDate)} - ${formatDateForExcel(endDate)}` },
          { title: 'TARİH ARALIĞI', headers: ['Bilgi', 'Değer'] }
        ),
        addSummarySection(summaryRows, { title: 'SİPARİŞ ÖZETİ' }),
        {
          title: 'AKTİF SİPARİŞLER (HAZIRLANAN)',
          headers: ['Sıra', 'Müşteri', 'İçerik', 'Tutar', 'Ödeme', 'Tarih', 'Saat'],
          rows: activeRows.length > 0 ? activeRows : [['Veri yok', '', '', '', '', '', '']]
        },
        {
          title: 'TESLİM EDİLEN SİPARİŞLER',
          headers: ['Sıra', 'Müşteri', 'İçerik', 'Tutar', 'Ödeme', 'Tarih', 'Saat', 'Kaynak'],
          rows: completedRows.length > 0 ? completedRows : [['Veri yok', '', '', '', '', '', '', '']]
        },
        {
          title: 'TESLİM EDİLEN ÖDEME YÖNTEMLERİ',
          headers: ['Sıra', 'Ödeme Yöntemi', 'Toplam Tutar'],
          rows: paymentRows
        }
      ];

      exportSectionedExcelWithToast(sections, 'Siparişler', 'siparisler', showToastMessage);
    } catch (err) {
      showToastMessage(getApiErrorMessage(err, 'Siparişler dışa aktarılamadı'), 'error');
    }
  };

  useEffect(() => {
    if (!showModal) return undefined;
    const handleEsc = (e) => { if (e.key === 'Escape') handleCloseModal(); };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [showModal]);

  useEffect(() => {
      if (selectedProduct) {
          const product = products.find(p => p._id === selectedProduct);
          setCustomPrice(product ? product.salePrice : '');
      } else { setCustomPrice(''); }
  }, [selectedProduct, products]);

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

  const handleCustomerSearchChange = (value) => {
    setCustomerSearch(value);
    setShowCustomerResults(true);
    setHighlightedIndex(-1);
    setSelectedCustomer('');
  };

  const handleSearchKeyDown = (e) => {
    if (!showCustomerResults) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIndex(prev => prev < filteredCustomerSearch.length - 1 ? prev + 1 : prev); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIndex(prev => (prev > 0 ? prev - 1 : 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (highlightedIndex >= 0 && highlightedIndex < filteredCustomerSearch.length) { selectCustomer(filteredCustomerSearch[highlightedIndex]); } }
    else if (e.key === 'Escape') { setShowCustomerResults(false); }
  };

  const selectCustomer = (customer) => {
    setSelectedCustomer(customer._id); setCustomerSearch(customer.name); setShowCustomerResults(false); setHighlightedIndex(-1);
  };

  const addToCart = () => {
    const productDetails = products.find(p => p._id === selectedProduct);
    const parsedQuantity = Number(quantity);
    const hasCustomPrice = String(customPrice).trim() !== '';
    const finalPrice = hasCustomPrice ? Number(customPrice) : Number(productDetails?.salePrice);
    if (!productDetails || !quantity || !Number.isInteger(parsedQuantity) || parsedQuantity <= 0) {
      showToastMessage("Lütfen ürün ve geçerli bir adet giriniz.", "error");
      return;
    }
    if (!Number.isFinite(finalPrice) || finalPrice < 0) {
      showToastMessage("Lütfen geçerli bir birim fiyat giriniz.", "error");
      return;
    }
    const existingQuantity = cart
      .filter((item) => item.productId === productDetails._id)
      .reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    const originalQuantity = editingOrderId && editingIsDelivered
      ? (Number(editingOriginalQuantities[productDetails._id]) || 0)
      : 0;
    const availableStock = (Number(productDetails.stock) || 0) + originalQuantity;
    if (existingQuantity + parsedQuantity > availableStock) {
      showToastMessage(`Stok yetersiz. Mevcut stok: ${availableStock}`, "error");
      return;
    }
    const roundedPrice = roundMoney(finalPrice);
    const newItem = {
      productName: productDetails.name,
      productId: productDetails._id,
      quantity: parsedQuantity,
      price: roundedPrice,
      total: roundMoney(roundedPrice * parsedQuantity)
    };
    setCart([...cart, newItem]); setSelectedProduct(''); setQuantity(''); setCustomPrice('');
  };

  const removeFromCart = (index) => { const newCart = [...cart]; newCart.splice(index, 1); setCart(newCart); };
  const calculateTotal = () => roundMoney(cart.reduce((acc, item) => acc + (Number(item.total) || 0), 0));

  const handleCloseModal = () => { setShowModal(false); setCart([]); setSelectedCustomer(''); setOrderDate(''); setCustomerSearch(''); setShowCustomerResults(false); setSelectedProduct(''); setQuantity(''); setCustomPrice(''); setEditingOrderId(null); setEditingOriginalQuantities({}); setEditingIsDelivered(false); setEditingPaymentMethod('-'); setHighlightedIndex(-1); };

  const handleSaveOrder = async () => {
    if (isSubmitting) return;
    if (!selectedCustomer) { showToastMessage("Lütfen bir müşteri seçiniz.", "error"); return; }
    if (cart.length === 0) { showToastMessage("Sepetiniz boş. Lütfen ürün ekleyiniz.", "error"); return; }
    if (orderDate && serverDate && orderDate > serverDate) { showToastMessage("Gelecek bir tarih seçilemez.", "error"); return; }
    const customerDetails = customers.find(c => c._id === selectedCustomer);
    if (!customerDetails) { showToastMessage("Müşteri bulunamadı.", "error"); return; }
    const orderPayload = { customerName: customerDetails.name, customerId: customerDetails._id, items: cart, totalAmount: calculateTotal() };
    if (orderDate) orderPayload.date = orderDate;
    if (editingOrderId && editingIsDelivered) orderPayload.paymentMethod = editingPaymentMethod;
    setIsSubmitting(true);
    try {
      if (editingOrderId) {
        await axios.put(`${API_URL}/api/orders/${editingOrderId}`, orderPayload);
        handleCloseModal();
        fetchData(1, false);
        showToastMessage('Sipariş güncelleme başarılı', 'success');
      } else {
        await axios.post(`${API_URL}/api/orders`, orderPayload);
        handleCloseModal();
        fetchData(1, false);
        showToastMessage('Sipariş girme başarılı', 'success');
      }
    } catch (err) {
      showToastMessage(getApiErrorMessage(err, editingOrderId ? "Sipariş güncelleme başarısız" : "Sipariş girme başarısız"), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditOrder = (order) => {
      setSelectedCustomer(order.customerId); setCustomerSearch(order.customerName);
      setOrderDate(order.date ? getDateStringForOffset(new Date(order.date).getTime(), serverTimezoneOffsetMinutes) : '');
      const loadedCart = (order.items || []).map(item => ({ ...item, total: roundMoney((Number(item.price) || 0) * (Number(item.quantity) || 0)) }));
      const originalQuantities = loadedCart.reduce((acc, item) => {
        if (item.productId) acc[item.productId] = (Number(acc[item.productId]) || 0) + (Number(item.quantity) || 0);
        return acc;
      }, {});
      setEditingOriginalQuantities(order.status === 'Teslim Edildi' ? originalQuantities : {});
      setCart(loadedCart);       setEditingOrderId(order._id);
      setEditingIsDelivered(order.status === 'Teslim Edildi');
      setEditingPaymentMethod(order.paymentMethod || '-');
      setShowModal(true);
  };

  const requestDeleteOrder = (id) => { 
    const order = orders.find(o => o._id === id);
    if (order?.status === 'Teslim Edildi' && order?.paymentMethod === 'Borç') {
      showToastMessage("⚠️ Borç siparişi silmeniz bu borcu sileceği anlamına gelir!", "error");
      return;
    }
    requestDeleteConfirmation(id);
  };

  const confirmDeleteOrder = async (id) => {
    if (!id || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await axios.delete(`${API_URL}/api/orders/${id}`);
      fetchData(1, false);
      showToastMessage('Sipariş silindi', 'success');
    } catch (error) {
      showToastMessage(getApiErrorMessage(error, "İşlem başarısız"), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };
  
  const openPaymentModal = (id) => { setSelectedOrderId(id); setShowPaymentModal(true); };
  
  const handleDeliver = async (method) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await axios.put(`${API_URL}/api/orders/${selectedOrderId}/status`, { status: 'Teslim Edildi', paymentMethod: method });
      setShowPaymentModal(false);
      fetchData(1, false);
      if (method === 'Borç') {
        showToastMessage('Borç kaydedildi. Cariler sekmesine yönlendiriliyor...', 'success');
        setTimeout(() => {
          navigate('/debts');
        }, 1000);
      } else {
        showToastMessage('Sipariş teslim edildi', 'success');
      }
    } catch (error) {
      showToastMessage(getApiErrorMessage(error, "İşlem başarısız"), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getPaymentColor = (method) => { switch(method) { case 'Borç': return 'text-red-500 font-bold'; case 'Nakit': return 'text-green-400'; case 'K.Kartı': return 'text-purple-400'; case 'IBAN': return 'text-blue-400'; default: return 'text-gray-400'; } };

  const handleLoadMore = () => {
    if (!ordersHasMore) return;
    fetchData(ordersPage + 1, true);
  };

  if (isLoading && !hasLoadedRef.current) return <div className="bg-gray-900 min-h-screen"><LoadingSpinner /></div>;

  return (
    <div className="p-4 md:p-8 min-h-screen bg-gray-900 text-white print:p-0 print:bg-white print:text-black">
      {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
      <PrintHeader title="SİPARİŞ DÖKÜMÜ & CİRO RAPORU" />
      <ConfirmationModal isOpen={deleteModal.show} message="Bu siparişi silmek istediğinize emin misiniz?" onConfirm={() => confirmDeleteOrderAction(confirmDeleteOrder)} onCancel={cancelDeleteOrder}/>
      
      <div className="flex justify-between items-center mb-8 no-print">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold">Sipariş Yönetimi</h1>
          {isFetching && <span className="text-xs text-gray-400">Yükleniyor...</span>}
          <button onClick={() => { setOrderDate(serverDate || getLocalDateString()); setShowModal(true); }} className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-lg flex items-center gap-2 shadow-lg font-bold"><Plus size={24} /> Sipariş Gir</button>
        </div>
        <div className="flex gap-2">
          <button onClick={handleExportOrdersToExcel} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium"><FileDown size={20}/> Excel İndir</button>
          <div className="flex items-center gap-2 bg-gray-800 p-1.5 rounded-lg border border-gray-700">
            <input type="date" className="bg-gray-700 text-white text-sm px-2 py-1.5 rounded outline-none border border-gray-600" value={startDate} onChange={(e)=>setStartDate(e.target.value)} />
            <span className="text-gray-400">-</span>
            <input type="date" className="bg-gray-700 text-white text-sm px-2 py-1.5 rounded outline-none border border-gray-600" value={endDate} onChange={(e)=>setEndDate(e.target.value)} />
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
          <ErrorState message={loadError} onRetry={() => fetchData(1, false)} />
        </div>
      )}

      <div className="mb-12">
        <h2 className="text-xl font-bold text-yellow-400 mb-4 flex items-center gap-2 print:text-black">
          <Clock className="no-print"/>
          Hazırlanan / Aktif Siparişler
          <span className="ml-2 text-base font-semibold text-yellow-300 print:text-black">
            ( {activeOrders.length} )
          </span>
        </h2>
        <div className="bg-gray-800 rounded-xl border border-gray-700 shadow-lg overflow-x-auto print:bg-white print:border-none print:shadow-none">
            <table className="w-full text-left border-collapse print:border print:border-black">
                <thead><tr className="bg-gray-900 text-gray-400 text-sm uppercase print:bg-gray-200 print:text-black print:border-b print:border-black"><th className="p-4 print:p-2 print:border-r print:border-black">Müşteri</th><th className="p-4 print:p-2 print:border-r print:border-black">İçerik</th><th className="p-4 print:p-2 print:border-r print:border-black">Tutar</th><th className="p-4 text-center print:p-2 print:border-r print:border-black">Saat</th><th className="p-4 text-right no-print">İşlemler</th></tr></thead>
                <tbody className="divide-y divide-gray-700 print:divide-black">
                    {activeOrders.length === 0 ? <tr><td colSpan="5" className="p-6 text-center text-gray-500 print:text-black">Bekleyen sipariş yok.</td></tr> : activeOrders.map((order) => (
                        <tr key={order._id} className="hover:bg-gray-750 print:hover:bg-transparent">
                            <td className="p-4 font-bold print:text-black print:p-2">{order.customerName}</td>
                            <td className="p-4 text-sm text-gray-300 print:text-black print:p-2">{(order.items || []).map((item, i) => <div key={i}>{item.quantity}x {item.productName} ({formatCurrencyForExcel(item.price)})</div>)}</td>
                            <td className="p-4 text-blue-400 font-bold print:text-black print:p-2">{formatCurrencyForExcel(order.totalAmount)}</td>
                            <td className="p-4 text-center print:text-black print:p-2"><span className="text-gray-300 font-mono text-base font-bold tracking-widest print:text-black">{formatDisplayTime(getOrderTimeSource(order))}</span></td>
                            <td className="p-4 text-right flex justify-end gap-2 no-print">
                                <button onClick={() => openPaymentModal(order._id)} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 rounded text-sm flex items-center gap-1"><Truck size={16}/> Teslim Et</button>
                                <button onClick={() => handleEditOrder(order)} aria-label={`${order.customerName} siparişini düzenle`} title="Siparişi Düzenle" className="bg-yellow-600 p-2 rounded"><Edit size={16} aria-hidden="true"/></button>
                                <button onClick={() => requestDeleteOrder(order._id)} aria-label={`${order.customerName} siparişini sil`} title="Siparişi Sil" className="bg-red-600/20 text-red-500 hover:text-white p-2 rounded"><Trash2 size={16} aria-hidden="true"/></button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
      </div>
      
      <div>
        <h2 className="text-xl font-bold text-green-400 mb-4 flex items-center gap-2 print:text-black">
          <CheckCircle className="no-print"/>
          Teslim Edilen Geçmiş Siparişler
          <span className="ml-2 text-base font-semibold text-green-300 print:text-black">
            ( {completedOrders.length} )
          </span>
        </h2>
        <div className="bg-gray-800 rounded-xl border border-gray-700 shadow-lg overflow-x-auto opacity-80 hover:opacity-100 transition-opacity print:bg-white print:opacity-100 print:border-none print:shadow-none">
            <table className="w-full text-left border-collapse print:border print:border-black">
                <thead><tr className="bg-gray-900 text-gray-400 text-sm uppercase print:bg-gray-200 print:text-black print:border-b print:border-black"><th className="p-4 print:p-2 print:border-r print:border-black">Müşteri</th><th className="p-4 print:p-2 print:border-r print:border-black">İçerik</th><th className="p-4 print:p-2 print:border-r print:border-black">Tutar</th><th className="p-4 print:p-2 print:border-r print:border-black">Ödeme</th><th className="p-4 print:p-2">Tarih</th><th className="p-4 text-right no-print">İşlemler</th></tr></thead>
                <tbody className="divide-y divide-gray-700 print:divide-black">
                    {completedOrders.length === 0 ? <tr><td colSpan="6" className="p-6 text-center text-gray-500 print:text-black">Bu aralıkta geçmiş sipariş yok.</td></tr> : completedOrders.map((order) => (
                      <tr key={order._id} className="hover:bg-gray-750 print:hover:bg-transparent">
                        <td className="p-4 font-bold print:text-black print:p-2">{order.customerName}</td>
                        <td className="p-4 text-sm text-gray-300 print:text-black print:p-2">{(order.items || []).length > 0 ? (order.items || []).map((item, i) => <div key={i}>{item.quantity}x {item.productName}</div>) : <span className="italic text-gray-500">{order.note || 'Manuel Borç'}</span>}</td>
                            <td className={`p-4 font-bold ${getPaymentColor(order.paymentMethod)} print:text-black print:p-2`}>
                              {formatCurrencyForExcel(order.totalAmount)}
                            </td>
                        <td className={`p-4 ${getPaymentColor(order.paymentMethod)} print:text-black print:p-2`}>{order.paymentMethod}</td>
                        <td className="p-4 text-gray-500 text-sm print:text-black print:p-2">{formatDisplayDate(order.date)} {formatDisplayTime(getOrderTimeSource(order))}</td>
                        <td className="p-4 text-right no-print">
                          {order.items?.length > 0 && (
                            <button onClick={() => handleEditOrder(order)} aria-label={`${order.customerName} siparişini düzenle`} title="Siparişi Düzenle" className="bg-yellow-600 hover:bg-yellow-700 p-2 rounded inline-flex items-center justify-center"><Edit size={16} aria-hidden="true"/></button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
            </table>
        </div>
        {ordersHasMore && (
          <div className="mt-4 flex justify-center no-print">
            <button onClick={handleLoadMore} className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm font-bold">
              Daha Fazla Yükle
            </button>
          </div>
        )}
      </div>
      
      {showModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 no-print" onClick={handleCloseModal}>
            <div role="dialog" aria-modal="true" aria-label={editingOrderId ? 'Sipariş düzenle' : 'Yeni sipariş'} className="bg-gray-800 w-full max-w-[1100px] h-[90vh] max-h-[750px] rounded-2xl shadow-2xl flex flex-col md:flex-row border border-gray-600 overflow-y-auto md:overflow-hidden relative" onClick={(e) => e.stopPropagation()}>
                <button onClick={handleCloseModal} className="absolute top-4 right-4 text-gray-400 hover:text-white bg-gray-700/50 hover:bg-red-600/80 p-2 rounded-full transition-all z-20"><X size={24} /></button>
                <div className="w-full md:w-1/2 p-4 md:p-8 border-b md:border-b-0 md:border-r border-gray-700 flex flex-col gap-4 md:gap-6 bg-gray-850 md:overflow-y-auto">
                    <div className="relative">
                        <label className="text-sm text-gray-400 mb-1 block">Müşteri Ara</label>
                        <div className="relative">
                            <Search className="absolute left-3 top-2.5 text-gray-500" size={18}/>
                            <input type="text" placeholder={editingOrderId && editingIsDelivered ? 'Teslim edilmiş siparişin müşterisi değiştirilemez' : 'Müşteri adı yazın...'} disabled={Boolean(editingOrderId && editingIsDelivered)} className="w-full bg-gray-700 border border-gray-600 text-white p-2 pl-10 rounded focus:border-blue-500 outline-none text-sm disabled:opacity-60 disabled:cursor-not-allowed" value={customerSearch} onChange={(e) => handleCustomerSearchChange(e.target.value)} onFocus={() => setShowCustomerResults(true)} onKeyDown={handleSearchKeyDown} />
                        </div>
                        {showCustomerResults && customerSearch && !(editingOrderId && editingIsDelivered) && (
                            <div className="absolute top-full left-0 w-full bg-gray-700 border border-gray-600 rounded-b max-h-40 overflow-y-auto z-50 shadow-xl">
                                {filteredCustomerSearch.map((c, index) => (<div key={c._id} className={`p-3 cursor-pointer border-b border-gray-600 last:border-0 ${index === highlightedIndex ? 'bg-blue-600' : 'hover:bg-blue-600'}`} onClick={() => selectCustomer(c)}>{c.name}</div>))}
                                {filteredCustomerSearch.length === 0 && <div className="p-3 text-gray-400 text-sm">Bulunamadı.</div>}
                            </div>
                        )}
                    </div>
                    <div>
                        <label className="text-sm text-gray-400 mb-1 block">Sipariş Tarihi</label>
                        <input type="date" max={serverDate || undefined} className="w-full bg-gray-700 border border-gray-600 text-white p-2 rounded focus:border-blue-500 outline-none text-sm" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
                        <p className="text-xs text-gray-500 mt-1">Geçmiş bir tarih seçebilirsiniz; gelecek bir tarih seçilemez.</p>
                    </div>
                    {editingOrderId && editingIsDelivered && (
                        <div>
                            <label className="text-sm text-gray-400 mb-1 block">Ödeme Yöntemi</label>
                            <select className="w-full bg-gray-700 border border-gray-600 text-white p-2 rounded focus:border-blue-500 outline-none text-sm" value={editingPaymentMethod} onChange={(e) => setEditingPaymentMethod(e.target.value)}>
                                <option value="-">Seçiniz...</option>
                                <option value="Nakit">Nakit</option>
                                <option value="K.Kartı">K.Kartı</option>
                                <option value="IBAN">IBAN</option>
                                <option value="Borç">Borç</option>
                            </select>
                        </div>
                    )}
                    <div>
                        <label className="text-sm text-gray-400 mb-1 block">Ürün Seçin</label>
                        <select className="w-full bg-gray-700 border border-gray-600 text-white p-2 rounded focus:border-blue-500 outline-none text-sm" value={selectedProduct} onChange={(e) => setSelectedProduct(e.target.value)}><option value="">Ürün Seç...</option>{products.map(p => (<option key={p._id} value={p._id}>{p.name}</option>))}</select>
                    </div>
                    <div className="flex gap-4">
                        <div className="flex-1"><label className="text-sm text-gray-400 mb-1 block">Adet</label><input type="number" min="1" placeholder="Adet" className="w-full bg-gray-700 border border-gray-600 text-white p-2 rounded focus:border-blue-500 outline-none text-sm" value={quantity} onChange={(e) => setQuantity(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addToCart()}/></div>
                        <div className="flex-1 relative"><label className="text-sm text-gray-400 mb-1 block">Birim Fiyat (TL)</label><input type="number" min="0" step="0.01" placeholder="Fiyat" className="w-full bg-gray-700 border border-gray-600 text-white p-2 rounded focus:border-blue-500 outline-none font-bold text-sm" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addToCart()}/></div>
                    </div>
                    <button onClick={addToCart} className="mt-auto bg-blue-600 hover:bg-blue-700 text-white py-4 rounded-lg font-bold text-xl shadow-lg transition-colors">SEPETE EKLE ➡️</button>
                </div>
                <div className="w-full md:w-1/2 p-4 md:p-8 bg-gray-800 flex flex-col relative min-h-[320px]">
                    <h2 className="text-2xl font-bold text-white mb-6 flex items-center gap-2"><ShoppingCart /> Sepetim</h2>
                    <div className="flex-1 overflow-y-auto space-y-3 mb-20">{cart.length === 0 ? (<div className="text-gray-500 text-center mt-20">Sepetiniz boş.</div>) : (cart.map((item, idx) => (<div key={idx} className="bg-gray-700 p-4 rounded flex justify-between items-center animate-fade-in-down"><div><div className="font-bold text-white">{item.productName}</div><div className="text-sm text-gray-400">{item.quantity} Adet x {formatCurrencyForExcel(item.price)}</div></div><div className="flex items-center gap-4"><span className="font-bold text-blue-300">{formatCurrencyForExcel(item.total)}</span><button onClick={() => removeFromCart(idx)} aria-label={`${item.productName} ürününü sepetten çıkar`} title="Sepetten Çıkar" className="text-red-400 hover:text-red-200"><Trash2 size={18} aria-hidden="true"/></button></div></div>)))}</div>
                    <div className="absolute bottom-0 left-0 w-full p-8 border-t border-gray-700 bg-gray-800"><div className="flex justify-between items-center mb-4 text-xl"><span className="text-gray-400">Genel Toplam:</span><span className="font-bold text-green-400">{formatCurrencyForExcel(calculateTotal())}</span></div><button onClick={handleSaveOrder} disabled={isSubmitting} className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-4 rounded-lg font-bold text-xl shadow-lg transition-transform active:scale-95">{isSubmitting ? 'Kaydediliyor...' : (editingOrderId ? 'GÜNCELLE' : '✅ SEPETİ ONAYLA')}</button></div>
                </div>
            </div>
        </div>
      )}
      
      {showPaymentModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 no-print p-4">
            <div className="bg-gray-800 p-6 md:p-8 rounded-xl border border-gray-600 text-center w-full max-w-sm">
                <h3 className="text-xl font-bold mb-6">Ödeme Yöntemi Seçiniz</h3>
                <div className="grid grid-cols-2 gap-4"><button onClick={() => handleDeliver('Nakit')} disabled={isSubmitting} className="bg-green-600 p-4 rounded hover:bg-green-700 disabled:opacity-50 font-bold">💵 Nakit</button><button onClick={() => handleDeliver('K.Kartı')} disabled={isSubmitting} className="bg-purple-600 p-4 rounded hover:bg-purple-700 disabled:opacity-50 font-bold">💳 K.Kartı</button><button onClick={() => handleDeliver('IBAN')} disabled={isSubmitting} className="bg-blue-600 p-4 rounded hover:bg-blue-700 disabled:opacity-50 font-bold">🏦 IBAN</button><button onClick={() => handleDeliver('Borç')} disabled={isSubmitting} className="bg-red-600 p-4 rounded hover:bg-red-700 disabled:opacity-50 font-bold">📒 Borç</button></div>
                <button onClick={() => setShowPaymentModal(false)} className="mt-6 w-full bg-gray-700 hover:bg-gray-600 text-white py-3 rounded-lg font-bold">❌ İptal Et</button>
            </div>
        </div>
      )}
    </div>
  );
};

export default Orders;
