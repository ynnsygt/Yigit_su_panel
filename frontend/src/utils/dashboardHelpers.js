import { getBulkSaleDeliveredValue } from './bulkSaleHelpers.js';

export const PAYMENT_METHODS = ['Nakit', 'K.Kartı', 'IBAN', 'Borç'];

export const normalizePaymentMethod = (method) => {
  const value = (method ?? '').toString().trim();
  if (/kart|kredi/i.test(value)) return 'K.Kartı';
  if (/iban|havale/i.test(value)) return 'IBAN';
  if (/borç/i.test(value)) return 'Borç';
  if (/nakit/i.test(value)) return 'Nakit';
  return 'Diğer';
};

export const createPaymentTotals = () => Object.fromEntries(
  PAYMENT_METHODS.map((method) => [method, 0])
);

export const calculateDashboardPaymentTotals = ({
  allOrders = [],
  payments = [],
  bulkSales = [],
  paymentTotals = null
} = {}) => {
  if (paymentTotals && typeof paymentTotals === 'object') {
    const totals = createPaymentTotals();
    PAYMENT_METHODS.forEach((method) => {
      totals[method] = Number(paymentTotals[method]) || 0;
    });
    return totals;
  }

  const totals = createPaymentTotals();

  allOrders.forEach((order) => {
    const method = normalizePaymentMethod(order?.paymentMethod);
    if (!PAYMENT_METHODS.includes(method)) return;
    totals[method] += Number(order?.totalAmount) || 0;
  });

  payments.forEach((payment) => {
    const isAggregated = payment?.method === undefined && payment?._id !== undefined;
    const method = normalizePaymentMethod(isAggregated ? payment._id : payment?.method);
    if (method === 'Borç' || !PAYMENT_METHODS.includes(method)) return;
    const amount = isAggregated ? payment.totalAmount : payment?.amount;
    totals[method] += Number(amount) || 0;
  });

  bulkSales.forEach((sale) => {
    const method = normalizePaymentMethod(sale?.paymentMethod);
    if (!PAYMENT_METHODS.includes(method)) return;
    totals[method] += getBulkSaleDeliveredValue(sale);
  });

  return totals;
};
