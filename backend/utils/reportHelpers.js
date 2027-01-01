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

const parseSelectionInteger = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    const num = Number(value);
    return Number.isInteger(num) ? num : NaN;
};

const getPeriodRange = (period, now = new Date(), options = {}) => {
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(period)) return null;

    const selectedYear = parseSelectionInteger(options.year, now.getFullYear());
    if (!Number.isInteger(selectedYear) || selectedYear < 1900 || selectedYear > 2200) {
        throw createHttpError(400, 'Geçersiz yıl seçimi');
    }
    const currentMonth = options.year !== undefined && options.year !== null && options.year !== ''
        ? 1
        : now.getMonth() + 1;
    const selectedMonth = parseSelectionInteger(options.month, currentMonth);
    if (period === 'monthly' && (!Number.isInteger(selectedMonth) || selectedMonth < 1 || selectedMonth > 12)) {
        throw createHttpError(400, 'Geçersiz ay seçimi. Ay 1-12 arasında olmalıdır');
    }

    let startDate;
    let endDate;

    if (period === 'daily') {
        startDate = new Date(now);
        startDate.setHours(0, 0, 0, 0);
        endDate = new Date(now);
        endDate.setHours(23, 59, 59, 999);
    } else if (period === 'weekly') {
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 6);
        startDate.setHours(0, 0, 0, 0);
        endDate = new Date(now);
        endDate.setHours(23, 59, 59, 999);
    } else if (period === 'monthly') {
        startDate = new Date(selectedYear, selectedMonth - 1, 1, 0, 0, 0, 0);
        endDate = new Date(selectedYear, selectedMonth, 0, 23, 59, 59, 999);
    } else {
        startDate = new Date(selectedYear, 0, 1, 0, 0, 0, 0);
        endDate = new Date(selectedYear, 11, 31, 23, 59, 59, 999);
    }

    return {
        startDate,
        endDate,
        month: period === 'monthly' ? selectedMonth : null,
        year: period === 'monthly' || period === 'yearly' ? selectedYear : null,
        dateFilter: buildDateFilter(startDate, endDate)
    };
};

const summarizeProductSales = ({
    orders = [],
    products = []
} = {}) => {
    const productCostMap = buildProductCostMap(products);
    const productNameMap = new Map(
        (products || [])
            .filter((product) => product?._id && product?.name)
            .map((product) => [String(product._id), product.name])
    );
    const salesMap = new Map();

    const addSale = ({ productId, productName, quantity, unitPrice, unitCost, revenue, orderKey }) => {
        const key = productId ? `id:${productId}` : `name:${productName || ''}`;
        let entry = salesMap.get(key);
        if (!entry) {
            entry = {
                productId: productId || null,
                productName: productName || 'Ürün',
                totalQuantity: 0,
                totalRevenue: 0,
                totalCost: 0,
                orderKeys: new Set(),
                weightedPrice: 0
            };
            salesMap.set(key, entry);
        }
        if (productName && productName !== 'Ürün') {
            entry.productName = productName;
        }
        entry.totalQuantity += quantity;
        entry.totalRevenue += revenue;
        entry.totalCost += quantity * unitCost;
        if (orderKey !== undefined && orderKey !== null) {
            entry.orderKeys.add(String(orderKey));
        }
        entry.weightedPrice += quantity * unitPrice;
    };

    orders.forEach((order, orderIndex) => {
        if (!order || order.isDeleted === true) return;
        const orderKey = order?._id !== undefined && order?._id !== null
            ? String(order._id)
            : `index:${orderIndex}`;
        (order.items || []).forEach((item) => {
            const quantity = toNumber(item.quantity);
            if (quantity <= 0) return;
            const price = toNumber(item.price);
            const productId = item.productId ? String(item.productId) : null;
            const productName = (productId && productNameMap.get(productId))
                || item.productName
                || 'Ürün';
            addSale({
                productId,
                productName,
                quantity,
                unitPrice: price,
                unitCost: resolveUnitCost(item, productCostMap),
                revenue: quantity * price,
                orderKey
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
            orderCount: sale.orderKeys.size,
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
