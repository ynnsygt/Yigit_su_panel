const { createHttpError } = require('./validation');
const { roundMoney } = require('./money');

const PAYMENT_METHODS = ['Nakit', 'K.Kartı', 'IBAN', 'Borç'];
const COLLECTION_PAYMENT_METHODS = ['Nakit', 'K.Kartı', 'IBAN'];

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

const requireCollectionPaymentMethod = (value, label = 'Ödeme yöntemi', fallback) => {
    const method = requirePaymentMethod(value, label, fallback);
    if (!COLLECTION_PAYMENT_METHODS.includes(method)) {
        throw createHttpError(400, `Tahsilat için geçersiz ${label}`);
    }
    return method;
};

const createPaymentTotals = () => Object.fromEntries(
    PAYMENT_METHODS.map((method) => [method, 0])
);

const calculatePaymentTotals = ({
    orders = [],
    payments = []
} = {}) => {
    const totals = createPaymentTotals();

    orders.forEach((order) => {
        const method = normalizePaymentMethod(order?.paymentMethod);
        if (!PAYMENT_METHODS.includes(method)) return;
        const isManualDebtOrder = method === 'Borç'
            && (
                order?.isManualDebt === true
                || (order?.isManualDebt === undefined
                    && Array.isArray(order?.items)
                    && order.items.length === 0)
            );
        if (isManualDebtOrder) return;
        totals[method] += Number(order?.totalAmount) || 0;
    });

    payments.forEach((payment) => {
        const method = normalizePaymentMethod(payment?.method);
        if (method === 'Borç' || !PAYMENT_METHODS.includes(method)) return;
        totals[method] += Number(payment?.amount) || 0;
    });

    return Object.fromEntries(
        Object.entries(totals).map(([method, amount]) => [method, roundMoney(amount)])
    );
};

module.exports = {
    PAYMENT_METHODS,
    COLLECTION_PAYMENT_METHODS,
    normalizePaymentMethod,
    requirePaymentMethod,
    requireCollectionPaymentMethod,
    createPaymentTotals,
    calculatePaymentTotals
};
