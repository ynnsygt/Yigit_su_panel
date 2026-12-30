const { getLocalDayRange, isValidDateString } = require('./dateHelpers');
const { createHttpError } = require('./validation');
const { roundMoney } = require('./money');
const {
    buildProductCostMap,
    resolveUnitCost
} = require('./financeHelpers');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const buildDateFilter = (start, end) => ({
    date: { $gte: start, $lte: end }
});

const getQueryDateRange = (startDate, endDate) => {
    const hasStart = startDate !== undefined && startDate !== null && startDate !== '';
    const hasEnd = endDate !== undefined && endDate !== null && endDate !== '';
    if (!hasStart && !hasEnd) return null;
    if (!hasStart || !hasEnd) {
        throw createHttpError(400, 'Başlangıç ve bitiş tarihi birlikte gönderilmelidir');
    }
    if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
        throw createHttpError(400, 'Geçersiz tarih aralığı');
    }
    const { start, end } = getLocalDayRange(startDate, endDate);
    if (start > end) {
        throw createHttpError(400, 'Başlangıç tarihi bitiş tarihinden sonra olamaz');
    }
    return {
        start,
        end,
        dateFilter: buildDateFilter(start, end)
    };
};

const getPeriodRange = (period, now = new Date()) => {
    if (!['daily', 'weekly', 'monthly'].includes(period)) return null;

    const startDate = new Date(now);
    const endDate = new Date(now);
    endDate.setHours(23, 59, 59, 999);

    if (period === 'daily') {
        startDate.setHours(0, 0, 0, 0);
    } else if (period === 'weekly') {
        startDate.setDate(startDate.getDate() - 6);
        startDate.setHours(0, 0, 0, 0);
    } else {
        startDate.setDate(1);
        startDate.setHours(0, 0, 0, 0);
    }

    return {
        startDate,
        endDate,
        dateFilter: buildDateFilter(startDate, endDate)
    };
};

const summarizeProductSales = ({
    orders = [],
    products = []
} = {}) => {
    const productCostMap = buildProductCostMap(products);
    const salesMap = new Map();

    const addSale = ({ productId, productName, quantity, unitPrice, unitCost, revenue }) => {
        const key = `${productId || ''}::${productName || ''}`;
        let entry = salesMap.get(key);
        if (!entry) {
            entry = {
                productId: productId || null,
                productName: productName || 'Ürün',
                totalQuantity: 0,
                totalRevenue: 0,
                totalCost: 0,
                orderCount: 0,
                weightedPrice: 0
            };
            salesMap.set(key, entry);
        }
        entry.totalQuantity += quantity;
        entry.totalRevenue += revenue;
        entry.totalCost += quantity * unitCost;
        entry.orderCount += 1;
        entry.weightedPrice += quantity * unitPrice;
    };

    orders.forEach((order) => {
        (order.items || []).forEach((item) => {
            const quantity = toNumber(item.quantity);
            if (quantity <= 0) return;
            const price = toNumber(item.price);
            addSale({
                productId: item.productId ? String(item.productId) : null,
                productName: item.productName || 'Ürün',
                quantity,
                unitPrice: price,
                unitCost: resolveUnitCost(item, productCostMap),
                revenue: quantity * price
            });
        });
    });

    return Array.from(salesMap.values()).map((sale) => {
        const totalRevenue = roundMoney(sale.totalRevenue);
        const totalCost = roundMoney(sale.totalCost);
        const unitCost = sale.totalQuantity > 0 ? roundMoney(sale.totalCost / sale.totalQuantity) : 0;
        const profit = roundMoney(totalRevenue - totalCost);
        const avgPrice = sale.totalQuantity > 0 ? roundMoney(sale.weightedPrice / sale.totalQuantity) : 0;

        return {
            productId: sale.productId,
            productName: sale.productName,
            totalQuantity: sale.totalQuantity,
            totalRevenue,
            orderCount: sale.orderCount,
            avgPrice,
            unitCost,
            totalCost,
            profit,
            profitMargin: totalRevenue > 0 ? parseFloat(((profit / totalRevenue) * 100).toFixed(2)) : 0
        };
    }).sort((a, b) => b.totalRevenue - a.totalRevenue);
};

module.exports = {
    buildDateFilter,
    getQueryDateRange,
    getPeriodRange,
    summarizeProductSales
};
