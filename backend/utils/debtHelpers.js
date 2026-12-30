const { normalizePaymentMethod } = require('./paymentMethods');
const { roundMoney } = require('./money');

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

const calculateCustomerDebts = (orders = [], payments = []) => {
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

    (payments || []).forEach((payment) => {
        if (!payment || payment.writtenOff) return;
        if (payment.customerId === undefined || payment.customerId === null) return;
        ensure(payment.customerId).paid += toNumber(payment.amount);
    });

    Object.values(debts).forEach((entry) => {
        entry.debt = roundMoney(entry.debt);
        entry.paid = roundMoney(entry.paid);
        entry.remaining = roundMoney(Math.max(0, entry.debt - entry.paid));
    });

    return debts;
};

module.exports = {
    isDeliveredOrder,
    isDebtOrder,
    filterDebtOrders,
    calculateCustomerDebts
};
