const express = require('express');
const {
    calculateFinanceStats
} = require('../utils/financeHelpers');
const { normalizePaymentMethod } = require('../utils/paymentMethods');
const { filterDebtOrders, loadDebtSummary } = require('../utils/debtHelpers');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');

module.exports = ({ Order, Payment, Expense, Product }) => {
    const router = express.Router();

    router.get('/stats', async (req, res, next) => {
        try {
            const { startDate, endDate, category } = req.query;
            const range = getQueryDateRange(startDate, endDate);
            const dateFilter = range ? range.dateFilter : {};

            const [orders, payments, expenses, products] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true }, ...dateFilter }).lean(),
                Payment.find({ ...dateFilter, writtenOff: { $ne: true }, isDeleted: { $ne: true } }).lean(),
                Expense.find({ ...dateFilter, isDeleted: { $ne: true } }).lean(),
                Product.find().lean()
            ]);

            let debtSummary = null;
            let debtOrders;
            let debtPayments;
            if (range) {
                debtSummary = await loadDebtSummary({ Order, Payment });
                if (!debtSummary) {
                    [debtOrders, debtPayments] = await Promise.all([
                        Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true } }).lean().then(filterDebtOrders),
                        Payment.find({ writtenOff: { $ne: true }, refunded: { $ne: true }, isDeleted: { $ne: true } }).lean()
                    ]);
                }
            } else {
                debtOrders = filterDebtOrders(orders);
                debtPayments = payments;
            }

            const stats = calculateFinanceStats({
                orders,
                payments,
                expenses,
                products,
                debtOrders,
                debtPayments,
                debtSummary
            });

            const {
                totalSales,
                grossSales,
                cashInflow,
                debtSales,
                paymentMethodTotals,
                totalExpense,
                totalOutstandingDebt,
                netProfit,
                grossProfit,
                currentCash,
                totalCost,
                unitCost,
                totalQuantity,
                directSales,
                collections,
                manualDebtCollections
            } = stats;

            let transactions = [
                ...orders.map(o => {
                    const items = Array.isArray(o.items) ? o.items : [];
                    const method = normalizePaymentMethod(o.paymentMethod);
                    const isDebt = method === 'Borç';
                    const isManual = o.isManualDebt === true
                        || (o.isManualDebt === undefined && items.length === 0);
                    return {
                        type: isDebt ? 'Borç Kaydı' : 'Gelir',
                        category: isManual ? 'Manuel Borç Ekleme' : (isDebt ? 'Borçlar' : 'Sipariş Gelirleri'),
                        date: o.date,
                        amount: o.totalAmount,
                        desc: isManual ? `Manuel Borç (${o.customerName})` : (isDebt ? `Borç Kaydı - Sipariş (${o.customerName})` : `Sipariş (${o.customerName})`),
                        method: o.paymentMethod,
                        sourceType: isManual ? 'manual-debt' : 'order',
                        sourceId: o._id,
                        note: o.note || ''
                    };
                }),
                ...expenses.map(e => ({
                    type: 'Gider',
                    category: e.category,
                    date: e.date,
                    amount: e.amount,
                    desc: e.title,
                    method: '-',
                    sourceType: 'expense',
                    sourceId: e._id
                })),
                ...payments.map(p => ({
                    type: 'Tahsilat',
                    category: 'Borç Tahsilatları',
                    date: p.date,
                    amount: p.amount,
                    desc: `Borç Tahsilatı (${p.method})`,
                    method: p.method,
                    sourceType: 'payment',
                    sourceId: p._id
                }))
            ];

            let filteredTotal = 0;
            if (category && category !== 'all') {
                transactions = transactions.filter(t => t.category === category);
                filteredTotal = roundMoney(transactions.reduce((acc, t) => {
                    if (t.type === 'Gider') return acc - t.amount;
                    return acc + t.amount;
                }, 0));
            }
            transactions.sort((a, b) => new Date(b.date) - new Date(a.date));

            const response = {
                totalSales,
                grossSales,
                cashInflow,
                directSales,
                debtSales,
                paymentMethodTotals,
                collections,
                totalExpense,
                totalOutstandingDebt,
                netProfit,
                grossProfit,
                manualDebtCollections,
                currentCash,
                transactions,
                filteredTotal,
                totalCost,
                unitCost,
                totalQuantity
            };
            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
