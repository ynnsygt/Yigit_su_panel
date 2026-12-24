const express = require('express');
const { calculateFinanceStats } = require('../utils/financeHelpers');
const { calculatePaymentTotals } = require('../utils/paymentMethods');
const { getLocalDateString } = require('../utils/dateHelpers');
const {
    getQueryDateRange,
    getPeriodRange,
    summarizeProductSales
} = require('../utils/reportHelpers');
const { getPagination } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');

module.exports = ({ Order, Product, Payment, Expense, BulkSale }) => {
    const router = express.Router();

    const getTopExpenseCategories = (expenses) => {
        const categories = {};
        expenses.forEach(e => {
            if (!categories[e.category]) {
                categories[e.category] = 0;
            }
            categories[e.category] += e.amount;
        });
        return Object.entries(categories)
            .map(([category, total]) => ({ category, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 5);
    };

    const getPaymentMethodBreakdown = ({
        orders = [],
        payments = [],
        bulkSales = [],
        bulkRange = null
    } = {}) => calculatePaymentTotals({
        orders,
        payments,
        bulkSales,
        bulkRange
    });

    router.get('/product-sales', async (req, res, next) => {
        try {
            const { startDate, endDate } = req.query;
            if (!startDate || !endDate) {
                return res.status(400).json({ error: 'Başlangıç ve bitiş tarihleri gerekli' });
            }

            const range = getQueryDateRange(startDate, endDate);
            const bulkRange = { start: range.start, end: range.end };

            const [orders, bulkSales, products] = await Promise.all([
                Order.find({
                    status: 'Teslim Edildi',
                    ...range.dateFilter,
                    'items.0': { $exists: true }
                }).lean(),
                BulkSale.find().lean(),
                Product.find().lean()
            ]);

            const enrichedSales = summarizeProductSales({
                orders,
                bulkSales,
                products,
                bulkRange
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
            if (!period || !['daily', 'weekly', 'monthly'].includes(period)) {
                return res.status(400).json({ error: 'Geçersiz periyot. Kullanım: daily, weekly, monthly' });
            }

            const { startDate, endDate, dateFilter } = getPeriodRange(period);
            const bulkRange = { start: startDate, end: endDate };

            const [orders, payments, expenses, bulkSales, products] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', ...dateFilter }).lean(),
                Payment.find({ ...dateFilter, writtenOff: { $ne: true } }).lean(),
                Expense.find(dateFilter).lean(),
                BulkSale.find().lean(),
                Product.find().lean()
            ]);

            const stats = calculateFinanceStats({
                orders,
                payments,
                expenses,
                bulkSales,
                products,
                bulkRange
            });

            const orderCount = orders.filter(o => (o.items || []).length > 0).length;
            const debtOrderCount = orders.filter(o => o.paymentMethod === 'Borç' && (o.items || []).length > 0).length;

            const response = {
                period,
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
                    bulkSalesIncome: stats.bulkSalesIncome,
                    bulkCashSales: stats.bulkCashSales,
                    bulkDebtSales: stats.bulkDebtSales,
                    totalExpenses: stats.totalExpense,
                    totalCost: stats.totalCost,
                    grossProfit: stats.grossProfit,
                    netProfit: stats.netProfit,
                    orderCount,
                    debtOrderCount,
                    totalProductsSold: stats.totalQuantity,
                    paymentCount: payments.length,
                    expenseCount: expenses.length,
                    cancelledBulkSales: stats.cancelledBulkSales
                },
                breakdown: {
                    topExpenseCategories: getTopExpenseCategories(expenses),
                    paymentMethods: getPaymentMethodBreakdown({
                        orders,
                        payments,
                        bulkSales,
                        bulkRange
                    })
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
            const bulkRange = { start: range.start, end: range.end };

            const [orders, payments, bulkSales, products, expenses] = await Promise.all([
                Order.find({ status: 'Teslim Edildi', ...range.dateFilter }).lean(),
                Payment.find({ ...range.dateFilter, writtenOff: { $ne: true } }).lean(),
                BulkSale.find().lean(),
                Product.find().lean(),
                Expense.find(range.dateFilter).lean()
            ]);

            const stats = calculateFinanceStats({
                orders,
                payments,
                expenses,
                bulkSales,
                products,
                bulkRange
            });
            const productSales = summarizeProductSales({
                orders,
                bulkSales,
                products,
                bulkRange
            });
            const productCosts = {};

            productSales.forEach((sale) => {
                if (!productCosts[sale.productName]) {
                    productCosts[sale.productName] = {
                        productName: sale.productName,
                        quantity: 0,
                        cost: 0,
                        revenue: 0
                    };
                }
                productCosts[sale.productName].quantity += sale.totalQuantity;
                productCosts[sale.productName].cost += sale.totalCost;
                productCosts[sale.productName].revenue += sale.totalRevenue;
            });

            const costByProduct = Object.values(productCosts).map(p => ({
                ...p,
                profit: p.revenue - p.cost,
                margin: p.revenue > 0 ? parseFloat(((p.revenue - p.cost) / p.revenue * 100).toFixed(2)) : 0
            })).sort((a, b) => b.cost - a.cost);

            const expensesByCategory = {};
            expenses.forEach(e => {
                if (!expensesByCategory[e.category]) {
                    expensesByCategory[e.category] = { category: e.category, total: 0, count: 0 };
                }
                expensesByCategory[e.category].total += e.amount;
                expensesByCategory[e.category].count += 1;
            });
            const expenseBreakdown = Object.values(expensesByCategory).sort((a, b) => b.total - a.total);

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
                    bulkSalesIncome: stats.bulkSalesIncome,
                    bulkCashSales: stats.bulkCashSales,
                    bulkDebtSales: stats.bulkDebtSales,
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
                },
                cancelledBulkSales: stats.cancelledBulkSales
            };

            res.json(response);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
