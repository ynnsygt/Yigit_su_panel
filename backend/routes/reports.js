const express = require('express');
const { calculateFinanceStats } = require('../utils/financeHelpers');
const { filterDebtOrders, loadDebtSummary } = require('../utils/debtHelpers');
const { normalizePaymentMethod } = require('../utils/paymentMethods');
const { getLocalDateString } = require('../utils/dateHelpers');
const {
    getQueryDateRange,
    getPeriodRange,
    summarizeProductSales
} = require('../utils/reportHelpers');
const { getPagination } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');

module.exports = ({ Order, Product, Payment, Expense }) => {
    const router = express.Router();

    const getTopExpenseCategories = (expenses) => {
        const categories = {};
        expenses.forEach(e => {
            if (!e || e.isDeleted === true) return;
            if (!categories[e.category]) {
                categories[e.category] = 0;
            }
            categories[e.category] += e.amount;
        });
        return Object.entries(categories)
            .map(([category, total]) => ({ category, total: roundMoney(total) }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 5);
    };

    router.get('/product-sales', async (req, res, next) => {
        try {
            const { startDate, endDate } = req.query;
            if (!startDate || !endDate) {
                return res.status(400).json({ error: 'Başlangıç ve bitiş tarihleri gerekli' });
            }

            const range = getQueryDateRange(startDate, endDate);

            const [orders, products] = await Promise.all([
                Order.find({
                    status: 'Teslim Edildi',
                    isDeleted: { $ne: true },
                    ...range.dateFilter,
                    'items.0': { $exists: true }
                }).lean(),
                Product.find().lean()
            ]);

            const enrichedSales = summarizeProductSales({
                orders,
                products
            });

            const pagination = getPagination(req.query);
            const totalProducts = enrichedSales.length;
            const sales = pagination
                ? enrichedSales.slice(pagination.skip, pagination.skip + pagination.limit)
                : enrichedSales;

            const response = {
                startDate: range.start,
                endDate: range.end,
                dateRange: {
                    startDate: getLocalDateString(range.start),
                    endDate: getLocalDateString(range.end)
                },
                totalProducts,
                sales,
                pagination: pagination ? {
                    page: pagination.page,
                    limit: pagination.limit,
                    total: totalProducts,
                    totalPages: Math.ceil(totalProducts / pagination.limit)
                } : null
            };

            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/summary', async (req, res, next) => {
        try {
            const { period } = req.query;
            if (!period || !['daily', 'weekly', 'monthly', 'yearly'].includes(period)) {
                return res.status(400).json({ error: 'Geçersiz periyot. Kullanım: daily, weekly, monthly, yearly' });
            }

            const { startDate, endDate, dateFilter, month, year } = getPeriodRange(period, new Date(), {
                month: req.query.month,
                year: req.query.year
            });

            const [orders, payments, expenses, products, debtSummaryRaw] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true }, ...dateFilter }).lean(),
                Payment.find({ ...dateFilter, writtenOff: { $ne: true }, isDeleted: { $ne: true } }).lean(),
                Expense.find({ ...dateFilter, isDeleted: { $ne: true } }).lean(),
                Product.find().lean(),
                loadDebtSummary({ Order, Payment })
            ]);

            let debtSummary = debtSummaryRaw;
            let debtOrders;
            let debtPayments;
            if (!debtSummary) {
                [debtOrders, debtPayments] = await Promise.all([
                    Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true } }).lean().then(filterDebtOrders),
                    Payment.find({ writtenOff: { $ne: true }, refunded: { $ne: true }, isDeleted: { $ne: true } }).lean()
                ]);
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

            const orderCount = orders.filter(o => (o.items || []).length > 0).length;
            const debtOrderCount = orders.filter(o => (
                normalizePaymentMethod(o.paymentMethod) === 'Borç' && (o.items || []).length > 0
            )).length;

            const response = {
                period,
                month,
                year,
                startDate,
                endDate,
                dateRange: {
                    startDate: getLocalDateString(startDate),
                    endDate: getLocalDateString(endDate)
                },
                summary: {
                    totalRevenue: stats.totalSales,
                    grossSales: stats.grossSales,
                    directSales: stats.directSales,
                    debtSales: stats.debtSales,
                    totalCollections: stats.collections,
                    cashInflow: stats.cashInflow,
                    currentCash: stats.currentCash,
                    totalExpenses: stats.totalExpense,
                    totalCost: stats.totalCost,
                    grossProfit: stats.grossProfit,
                    netProfit: stats.netProfit,
                    manualDebtCollections: stats.manualDebtCollections,
                    paymentMethodTotals: stats.paymentMethodTotals,
                    orderCount,
                    debtOrderCount,
                    totalProductsSold: stats.totalQuantity,
                    paymentCount: payments.length,
                    expenseCount: expenses.length
                },
                breakdown: {
                    topExpenseCategories: getTopExpenseCategories(expenses),
                    paymentMethods: stats.paymentMethodTotals
                }
            };

            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/profit-loss', async (req, res, next) => {
        try {
            const { startDate, endDate } = req.query;
            if (!startDate || !endDate) {
                return res.status(400).json({ error: 'Başlangıç ve bitiş tarihleri gerekli' });
            }

            const range = getQueryDateRange(startDate, endDate);

            const [orders, payments, products, expenses, debtSummaryRaw] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true }, ...range.dateFilter }).lean(),
                Payment.find({ ...range.dateFilter, writtenOff: { $ne: true }, isDeleted: { $ne: true } }).lean(),
                Product.find().lean(),
                Expense.find({ ...range.dateFilter, isDeleted: { $ne: true } }).lean(),
                loadDebtSummary({ Order, Payment })
            ]);

            let debtSummary = debtSummaryRaw;
            let debtOrders;
            let debtPayments;
            if (!debtSummary) {
                [debtOrders, debtPayments] = await Promise.all([
                    Order.find({ status: 'Teslim Edildi', isDeleted: { $ne: true } }).lean().then(filterDebtOrders),
                    Payment.find({ writtenOff: { $ne: true }, refunded: { $ne: true }, isDeleted: { $ne: true } }).lean()
                ]);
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
            const productSales = summarizeProductSales({
                orders,
                products
            });
            const productCosts = new Map();

            productSales.forEach((sale) => {
                const key = sale.productId
                    ? `id:${sale.productId}`
                    : `name:${sale.productName || 'Ürün'}`;
                let entry = productCosts.get(key);
                if (!entry) {
                    entry = {
                        productId: sale.productId || null,
                        productName: sale.productName,
                        quantity: 0,
                        cost: 0,
                        revenue: 0
                    };
                    productCosts.set(key, entry);
                }
                entry.quantity += sale.totalQuantity;
                entry.cost += sale.totalCost;
                entry.revenue += sale.totalRevenue;
            });

            const costByProduct = Array.from(productCosts.values()).map(p => {
                const cost = roundMoney(p.cost);
                const revenue = roundMoney(p.revenue);
                const profit = roundMoney(revenue - cost);
                return {
                    ...p,
                    cost,
                    revenue,
                    profit,
                    margin: revenue > 0 ? parseFloat(((profit / revenue) * 100).toFixed(2)) : 0
                };
            }).sort((a, b) => b.cost - a.cost);

            const expensesByCategory = {};
            expenses.forEach(e => {
                if (!expensesByCategory[e.category]) {
                    expensesByCategory[e.category] = { category: e.category, total: 0, count: 0 };
                }
                expensesByCategory[e.category].total += e.amount;
                expensesByCategory[e.category].count += 1;
            });
            const expenseBreakdown = Object.values(expensesByCategory)
                .map((entry) => ({ ...entry, total: roundMoney(entry.total) }))
                .sort((a, b) => b.total - a.total);

            const totalIncome = stats.totalSales;
            const totalCost = stats.totalCost;
            const totalExpenses = stats.totalExpense;
            const grossProfit = stats.grossProfit;
            const netProfit = stats.netProfit;
            const profitMargin = totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(2) : 0;
            const grossMargin = totalIncome > 0 ? ((grossProfit / totalIncome) * 100).toFixed(2) : 0;

            const response = {
                period: {
                    startDate: range.start,
                    endDate: range.end,
                    dateRange: {
                        startDate: getLocalDateString(range.start),
                        endDate: getLocalDateString(range.end)
                    }
                },
                dateRange: {
                    startDate: getLocalDateString(range.start),
                    endDate: getLocalDateString(range.end)
                },
                income: {
                    directSales: stats.directSales,
                    collections: stats.collections,
                    cashInflow: stats.cashInflow,
                    total: totalIncome
                },
                costs: {
                    totalCost,
                    byProduct: costByProduct
                },
                expenses: {
                    total: totalExpenses,
                    byCategory: expenseBreakdown
                },
                profitLoss: {
                    grossProfit,
                    netProfit,
                    profitMargin: parseFloat(profitMargin),
                    grossMargin: parseFloat(grossMargin)
                },
                summary: {
                    totalIncome,
                    totalCost,
                    totalExpenses,
                    netProfit
                }
            };

            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
