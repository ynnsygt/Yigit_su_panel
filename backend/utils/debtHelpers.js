const { getBulkSaleDeliveryEvents } = require('./bulkSaleHelpers');
const { normalizePaymentMethod } = require('./paymentMethods');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const isDeliveredOrder = (order) => Boolean(order) && (
    order.status === undefined || order.status === 'Teslim Edildi'
);

const isDebtOrder = (order) => isDeliveredOrder(order)
    && normalizePaymentMethod(order?.paymentMethod) === 'Borç';

const filterDebtOrders = (orders = []) => (orders || []).filter(isDebtOrder);

const getBulkSaleDebtValue = (bulkSale) => {
    if (!bulkSale || bulkSale.debtWrittenOff) return 0;
    if (normalizePaymentMethod(bulkSale.paymentMethod) !== 'Borç') return 0;

    return getBulkSaleDeliveryEvents(bulkSale).reduce(
        (sum, event) => sum + toNumber(event.quantity) * toNumber(event.unitPrice),
        0
    );
};

const calculateCustomerDebts = (orders = [], payments = [], bulkSales = []) => {
    const debts = {};
    const ensure = (customerId) => {
        const key = String(customerId);
        if (!debts[key]) {
            debts[key] = { customerId: key, debt: 0, paid: 0, remaining: 0 };
        }
        return debts[key];
    };

    (orders || []).forEach((order) => {
        if (!isDebtOrder(order)) return;
        if (order.customerId === undefined || order.customerId === null) return;
        ensure(order.customerId).debt += toNumber(order.totalAmount);
    });

    (bulkSales || []).forEach((bulkSale) => {
        const debtValue = getBulkSaleDebtValue(bulkSale);
        if (debtValue <= 0) return;
        const customerId = bulkSale.customer?._id;
        if (customerId === undefined || customerId === null) return;
        ensure(customerId).debt += debtValue;
    });

    (payments || []).forEach((payment) => {
        if (!payment || payment.writtenOff) return;
        if (payment.customerId === undefined || payment.customerId === null) return;
        ensure(payment.customerId).paid += toNumber(payment.amount);
    });

    Object.values(debts).forEach((entry) => {
        entry.remaining = Math.max(0, entry.debt - entry.paid);
    });

    return debts;
};

module.exports = {
    isDeliveredOrder,
    isDebtOrder,
    filterDebtOrders,
    getBulkSaleDebtValue,
    calculateCustomerDebts
};
