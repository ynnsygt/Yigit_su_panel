const { getLocalDayRange, isValidDateString } = require('./dateHelpers');
const { createHttpError } = require('./validation');
const {
    buildProductCostMap,
    resolveUnitCost
} = require('./financeHelpers');
const {
    getBulkSaleDeliveryEvents,
    filterBulkSaleEventsByRange
} = require('./bulkSaleHelpers');
const { normalizePaymentMethod } = require('./paymentMethods');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const buildDateFilter = (start, end) => ({
    date: { $gte: start, $lte: end }
});

const buildBulkSaleDateFilter = (start, end) => ({
    $or: [
        { 'deliveries.date': { $gte: start, $lte: end } },
        {
            'deliveries.0': { $exists: false },
            $or: [
                { updatedAt: { $gte: start, $lte: end } },
                { createdAt: { $gte: start, $lte: end } }
            ]
        }
    ]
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
        dateFilter: buildDateFilter(start, end),
        bulkDateFilter: buildBulkSaleDateFilter(start, end)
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
        dateFilter: buildDateFilter(startDate, endDate),
        bulkDateFilter: buildBulkSaleDateFilter(startDate, endDate)
    };
};

const summarizeProductSales = ({
    orders = [],
    bulkSales = [],
    products = [],
    bulkRange = null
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

    (bulkSales || []).forEach((bulkSale) => {
        const events = filterBulkSaleEventsByRange(
            getBulkSaleDeliveryEvents(bulkSale),
            bulkRange
        );

        events.forEach((event) => {
            if (event.quantity === 0) return;
            addSale({
                productId: event.productId,
                productName: event.productName || 'Ürün',
                quantity: event.quantity,
                unitPrice: event.unitPrice,
                unitCost: resolveUnitCost(event, productCostMap),
                revenue: event.quantity * event.unitPrice
            });
        });
    });

    return Array.from(salesMap.values()).map((sale) => {
        const unitCost = sale.totalQuantity > 0 ? sale.totalCost / sale.totalQuantity : 0;
        const profit = sale.totalRevenue - sale.totalCost;
        const avgPrice = sale.totalQuantity > 0 ? sale.weightedPrice / sale.totalQuantity : 0;

        return {
            productId: sale.productId,
            productName: sale.productName,
            totalQuantity: sale.totalQuantity,
            totalRevenue: sale.totalRevenue,
            orderCount: sale.orderCount,
            avgPrice: Math.round(avgPrice * 100) / 100,
            unitCost,
            totalCost: sale.totalCost,
            profit,
            profitMargin: sale.totalRevenue > 0 ? parseFloat(((profit / sale.totalRevenue) * 100).toFixed(2)) : 0
        };
    }).sort((a, b) => b.totalRevenue - a.totalRevenue);
};

const summarizeDashboardProducts = ({
    orders = [],
    bulkSales = [],
    bulkRange = null
} = {}) => {
    const productTotals = {};
    orders.forEach((order) => {
        (order.items || []).forEach((item) => {
            const name = item.productName || item.name || 'Ürün';
            productTotals[name] = (productTotals[name] || 0) + toNumber(item.quantity);
        });
    });

    (bulkSales || []).forEach((bulkSale) => {
        const events = filterBulkSaleEventsByRange(
            getBulkSaleDeliveryEvents(bulkSale),
            bulkRange
        );

        events.forEach((event) => {
            if (event.quantity === 0) return;
            const name = event.productName || 'Ürün';
            productTotals[name] = (productTotals[name] || 0) + event.quantity;
        });
    });

    return Object.entries(productTotals)
        .map(([name, totalQty]) => ({ _id: name, totalQty }))
        .sort((a, b) => b.totalQty - a.totalQty);
};

const summarizeDashboardCustomers = ({
    orders = [],
    bulkSales = [],
    payments = [],
    bulkRange = null
} = {}) => {
    const customerTotals = {};
    const ensureCustomer = (rawId, name, isBulkSaleOnly = false) => {
        const id = rawId ? String(rawId) : (name || 'Müşteri');
        if (!customerTotals[id]) {
            customerTotals[id] = {
                _id: id,
                name: name || 'Müşteri',
                totalAmount: 0,
                paidAmount: 0,
                debtAmount: 0,
                isBulkSaleOnly
            };
        }
        return customerTotals[id];
    };

    orders.forEach((order) => {
        const customer = ensureCustomer(
            order.customerId,
            order.customerName || 'Müşteri',
            false
        );
        const amount = toNumber(order.totalAmount);
        customer.totalAmount += amount;
        if (normalizePaymentMethod(order.paymentMethod) === 'Borç') {
            if ((order.items || []).length > 0) {
                customer.debtAmount += amount;
            }
        } else {
            customer.paidAmount += amount;
        }
    });

    (bulkSales || []).forEach((bulkSale) => {
        const events = filterBulkSaleEventsByRange(
            getBulkSaleDeliveryEvents(bulkSale),
            bulkRange
        );
        const deliveredAmount = events.reduce(
            (sum, event) => sum + event.quantity * event.unitPrice,
            0
        );
        if (deliveredAmount <= 0) return;

        const customerId = bulkSale.customer?._id
            ? String(bulkSale.customer._id)
            : `bulk-${bulkSale._id}`;
        const customer = ensureCustomer(
            customerId,
            bulkSale.customer?.name || 'Müşteri',
            true
        );
        customer.totalAmount += deliveredAmount;
        if (normalizePaymentMethod(bulkSale.paymentMethod) === 'Borç') {
            customer.debtAmount += deliveredAmount;
        } else {
            customer.paidAmount += deliveredAmount;
        }
    });

    payments.forEach((payment) => {
        if (!payment || payment.writtenOff) return;
        if (payment.customerId === undefined || payment.customerId === null) return;
        const method = normalizePaymentMethod(payment.method);
        if (method === 'Borç') return;

        const customer = ensureCustomer(
            payment.customerId,
            payment.customerName || 'Müşteri',
            false
        );
        customer.paidAmount += toNumber(payment.amount);
        customer.debtAmount = Math.max(0, customer.debtAmount - toNumber(payment.amount));
    });

    return Object.values(customerTotals).sort((a, b) => b.totalAmount - a.totalAmount);
};

module.exports = {
    buildDateFilter,
    buildBulkSaleDateFilter,
    getQueryDateRange,
    getPeriodRange,
    summarizeProductSales,
    summarizeDashboardProducts,
    summarizeDashboardCustomers
};
