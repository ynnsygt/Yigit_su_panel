const {
    getBulkSaleDeliveryEvents,
    filterBulkSaleEventsByRange
} = require('./bulkSaleHelpers');
const { createHttpError } = require('./validation');

const PAYMENT_METHODS = ['Nakit', 'K.Kartı', 'IBAN', 'Borç'];

const normalizePaymentMethod = (method) => {
    const value = (method || '').toString().trim();
    if (/kart|kredi/i.test(value)) return 'K.Kartı';
    if (/iban|havale/i.test(value)) return 'IBAN';
    if (/borç/i.test(value)) return 'Borç';
    if (/nakit/i.test(value)) return 'Nakit';
    return 'Diğer';
};

const requirePaymentMethod = (value, label = 'Ödeme yöntemi', fallback) => {
    const raw = value === undefined ? fallback : value;
    if (typeof raw !== 'string' || raw.trim() === '') {
        throw createHttpError(400, `${label} zorunludur`);
    }
    const method = normalizePaymentMethod(raw);
    if (!PAYMENT_METHODS.includes(method)) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    return method;
};

const createPaymentTotals = () => Object.fromEntries(
    PAYMENT_METHODS.map((method) => [method, 0])
);

const calculatePaymentTotals = ({
    orders = [],
    payments = [],
    bulkSales = [],
    bulkRange = null
} = {}) => {
    const totals = createPaymentTotals();

    orders.forEach((order) => {
        const method = normalizePaymentMethod(order?.paymentMethod);
        if (!PAYMENT_METHODS.includes(method)) return;
        totals[method] += Number(order?.totalAmount) || 0;
    });

    payments.forEach((payment) => {
        const method = normalizePaymentMethod(payment?.method);
        if (method === 'Borç' || !PAYMENT_METHODS.includes(method)) return;
        totals[method] += Number(payment?.amount) || 0;
    });

    bulkSales.forEach((bulkSale) => {
        const method = normalizePaymentMethod(bulkSale?.paymentMethod);
        if (!PAYMENT_METHODS.includes(method)) return;
        const events = filterBulkSaleEventsByRange(
            getBulkSaleDeliveryEvents(bulkSale),
            bulkRange
        );
        const amount = events.reduce(
            (sum, event) => sum + event.quantity * event.unitPrice,
            0
        );
        totals[method] += amount;
    });

    return totals;
};

module.exports = {
    PAYMENT_METHODS,
    normalizePaymentMethod,
    requirePaymentMethod,
    createPaymentTotals,
    calculatePaymentTotals
};
