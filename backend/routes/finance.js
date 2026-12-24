const express = require('express');
const {
    calculateFinanceStats
} = require('../utils/financeHelpers');
const {
    getBulkSaleDeliveryEvents,
    filterBulkSaleEventsByRange
} = require('../utils/bulkSaleHelpers');
const { normalizePaymentMethod } = require('../utils/paymentMethods');
const { filterDebtOrders } = require('../utils/debtHelpers');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');

module.exports = ({ Order, Payment, Expense, Product, BulkSale }) => {
    const router = express.Router();

    router.get('/stats', async (req, res, next) => {
        try {
            const { startDate, endDate, category } = req.query;
            const range = getQueryDateRange(startDate, endDate);
            const dateFilter = range ? range.dateFilter : {};
            const bulkRange = range ? { start: range.start, end: range.end } : null;

            const [orders, payments, expenses, products, bulkSales] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', ...dateFilter }).lean(),
                Payment.find({ ...dateFilter, writtenOff: { $ne: true } }).lean(),
                Expense.find(dateFilter).lean(),
                Product.find().lean(),
                BulkSale.find().lean()
            ]);

            const [debtOrders, debtPayments, debtBulkSales] = range
                ? await Promise.all([
                    Order.find({ status: 'Teslim Edildi' }).lean().then(filterDebtOrders),
                    Payment.find({ writtenOff: { $ne: true } }).lean(),
                    BulkSale.find().lean()
                ])
                : [filterDebtOrders(orders), payments, bulkSales];

            const stats = calculateFinanceStats({
                orders,
                payments,
                expenses,
                bulkSales,
                products,
                bulkRange,
                debtOrders,
                debtPayments,
                debtBulkSales
            });

            const {
                totalSales,
                grossSales,
                cashInflow,
                debtSales,
                bulkCashSales,
                bulkDebtSales,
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
                bulkSalesIncome,
                cancelledBulkSales
            } = stats;

            let transactions = [
                ...orders.map(o => {
                    const items = Array.isArray(o.items) ? o.items : [];
                    const method = normalizePaymentMethod(o.paymentMethod);
                    const isDebt = method === 'Borç';
                    const isManual = items.length === 0;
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
                })),
                ...(bulkSales || []).flatMap(bs => {
                    const events = filterBulkSaleEventsByRange(
                        getBulkSaleDeliveryEvents(bs),
                        bulkRange
                    );
                    const isDebtSale = normalizePaymentMethod(bs.paymentMethod) === 'Borç';
                    return events.map(event => ({
                        type: isDebtSale ? 'Borç Kaydı' : 'Gelir',
                        category: isDebtSale ? 'Toplu Satış Borçları' : 'Toplu Satış Geliri',
                        date: event.date,
                        amount: event.quantity * event.unitPrice,
                        desc: `Toplu Satış - ${event.productName} (${bs.customer?.name || 'Müşteri'})`,
                        method: bs.paymentMethod || '-',
                        sourceType: 'bulk-sale',
                        sourceId: bs._id
                    }));
                }).filter(t => t.amount !== 0)
            ];

            let filteredTotal = 0;
            if (category && category !== 'all') {
                transactions = transactions.filter(t => t.category === category);
                filteredTotal = transactions.reduce((acc, t) => {
                    if (t.type === 'Gider') return acc - t.amount;
                    return acc + t.amount;
                }, 0);
            }
            transactions.sort((a, b) => new Date(b.date) - new Date(a.date));

            const response = {
                totalSales,
                grossSales,
                dashboardTotalSales: grossSales,
                cashInflow,
                directSales,
                debtSales,
                collections,
                bulkSalesIncome,
                bulkCashSales,
                bulkDebtSales,
                totalExpense,
                totalOutstandingDebt,
                netProfit,
                grossProfit,
                currentCash,
                transactions,
                filteredTotal,
                totalCost,
                unitCost,
                totalQuantity,
                cancelledBulkSales
            };
            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
