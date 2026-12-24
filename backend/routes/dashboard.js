const express = require('express');
const mongoose = require('mongoose');
const {
    calculateFinanceStats,
    isActiveBulkSale,
    getBulkSaleDeliveredValue
} = require('../utils/financeHelpers');
const { getLatestBulkSaleDeliveryDate } = require('../utils/bulkSaleHelpers');
const { calculatePaymentTotals, normalizePaymentMethod } = require('../utils/paymentMethods');
const { filterDebtOrders } = require('../utils/debtHelpers');
const {
    getQueryDateRange,
    summarizeDashboardProducts,
    summarizeDashboardCustomers
} = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');

module.exports = ({ Order, Payment, Expense, Product, BulkSale }) => {
    const router = express.Router();

    const formatBulkSalesHistory = (bulkSales) => bulkSales.map(bs => {
        const totalQty = (bs.items || []).reduce((sum, item) => sum + (item.quantity || 0), 0);
        const deliveredQty = (bs.items || []).reduce((sum, item) => sum + (item.delivered || 0), 0);
        const remainingQty = Math.max(totalQty - deliveredQty, 0);
        const itemsText = (bs.items || []).map(i => `${i.quantity || 0}x ${i.product?.name || i.productName || i.name || 'Ürün'}`).join(', ');
        return {
            type: 'Toplu Satış',
            date: getLatestBulkSaleDeliveryDate(bs) || bs.createdAt || bs.updatedAt,
            description: itemsText || 'Toplu Satış',
            amount: getBulkSaleDeliveredValue(bs),
            method: bs.paymentMethod || '-',
            paymentMethod: bs.paymentMethod || '-',
            isIncome: false,
            bulkTotalQty: totalQty,
            bulkDeliveredQty: deliveredQty,
            bulkRemainingQty: remainingQty
        };
    });

    router.get('/dashboard/analysis', async (req, res, next) => {
        try {
            const { startDate, endDate } = req.query;
            if (!startDate || !endDate) return res.status(400).json({ error: 'Tarih aralığı gerekli' });

            const range = getQueryDateRange(startDate, endDate);
            const bulkRange = { start: range.start, end: range.end };

            const [orders, payments, expenses, bulkSales, products, rawDebtOrders, debtPayments, debtBulkSales] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', ...range.dateFilter }).lean(),
                Payment.find({ ...range.dateFilter, writtenOff: { $ne: true } }).lean(),
                Expense.find(range.dateFilter).lean(),
                BulkSale.find().lean(),
                Product ? Product.find().lean() : Promise.resolve([]),
                Order.find({ status: 'Teslim Edildi' }).lean(),
                Payment.find({ writtenOff: { $ne: true } }).lean(),
                BulkSale.find().lean()
            ]);
            const debtOrders = filterDebtOrders(rawDebtOrders);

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

            const activeBulkSales = bulkSales.filter(isActiveBulkSale);
            const mergedProductStats = summarizeDashboardProducts({
                orders,
                bulkSales,
                bulkRange
            });
            const mergedCustomerStats = summarizeDashboardCustomers({
                orders,
                bulkSales,
                payments,
                bulkRange
            });
            const paymentTotals = calculatePaymentTotals({
                orders,
                payments,
                bulkSales,
                bulkRange
            });

            const paymentTotalsByMethod = {};
            payments.forEach((payment) => {
                const method = normalizePaymentMethod(payment.method);
                const key = method === 'Diğer' ? (payment.method || 'Bilinmiyor') : method;
                paymentTotalsByMethod[key] = (paymentTotalsByMethod[key] || 0) + (Number(payment.amount) || 0);
            });
            const paymentStats = Object.entries(paymentTotalsByMethod)
                .map(([_id, totalAmount]) => ({ _id, totalAmount }))
                .sort((a, b) => b.totalAmount - a.totalAmount);

            const summary = {
                totalSales: stats.grossSales,
                totalRevenue: stats.grossSales,
                cashInflow: stats.cashInflow,
                totalItems: stats.totalQuantity,
                totalExpense: stats.totalExpense,
                totalCost: stats.totalCost,
                grossProfit: stats.grossProfit,
                netProfit: stats.netProfit,
                totalOutstandingDebt: stats.totalOutstandingDebt
            };

            const response = {
                summary,
                products: mergedProductStats,
                customers: mergedCustomerStats,
                paymentTotals,
                payments: paymentStats,
                allOrders: orders,
                bulkSales: activeBulkSales,
                cancelledBulkSales: stats.cancelledBulkSales,
                totalExpense: stats.totalExpense
            };

            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/customer/history/:id', async (req, res, next) => {
        try {
            const customerId = req.params.id;

            if (customerId.startsWith('bulk-')) {
                const bulkId = customerId.slice(5);
                if (!mongoose.isValidObjectId(bulkId)) return res.json([]);
                const bulkSale = await BulkSale.findById(bulkId).lean();
                return res.json(bulkSale ? formatBulkSalesHistory([bulkSale]) : []);
            }

            if (!mongoose.isValidObjectId(customerId)) return res.json([]);

            const orders = await Order.find({ customerId, status: 'Teslim Edildi' }).lean();
            const formattedOrders = orders.map(o => {
                const items = Array.isArray(o.items) ? o.items : [];
                return {
                    type: items.length === 0 ? 'Manuel Borç' : 'Sipariş',
                    date: o.date,
                    description: items.length === 0 ? (o.note || 'Borç Girişi') : items.map(i => `${i.quantity}x ${i.productName}`).join(', '),
                    amount: o.totalAmount,
                    method: o.paymentMethod,
                    paymentMethod: o.paymentMethod,
                    isIncome: false
                };
            });
            const bulkSales = await BulkSale.find({ 'customer._id': customerId }).lean();
            const formattedBulkSales = formatBulkSalesHistory(
                bulkSales.filter((bulkSale) => getBulkSaleDeliveredValue(bulkSale) > 0)
            );
            const payments = await Payment.find({ customerId, writtenOff: { $ne: true } }).lean();
            const formattedPayments = payments.map(p => ({
                type: 'Tahsilat',
                date: p.date,
                description: `Ödeme Alındı (${p.method})`,
                amount: p.amount,
                method: p.method,
                paymentMethod: 'Tahsilat',
                isIncome: true
            }));
            const fullHistory = [...formattedOrders, ...formattedBulkSales, ...formattedPayments].sort((a, b) => new Date(b.date) - new Date(a.date));
            res.json(fullHistory);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
