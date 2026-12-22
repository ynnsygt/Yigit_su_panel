const {
    getBulkSaleDeliveryEvents,
    filterBulkSaleEventsByRange,
    getBulkSaleDeliveredValue,
    getBulkSaleDeliveredQuantity
} = require('./bulkSaleHelpers');
const { normalizePaymentMethod } = require('./paymentMethods');
const {
    isDeliveredOrder,
    calculateCustomerDebts
} = require('./debtHelpers');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const isCancelledBulkSale = (bulkSale) => Boolean(bulkSale) && (bulkSale.isCancelled === true || bulkSale.status === 'İptal');

const isActiveBulkSale = (bulkSale) => Boolean(bulkSale) && !isCancelledBulkSale(bulkSale);

const buildProductCostMap = (products = []) => {
    const map = {};
    (products || []).forEach((product) => {
        const id = product?._id ? String(product._id) : null;
        if (id) map[id] = toNumber(product.unitPrice);
    });
    return map;
};

const resolveUnitCost = (source, productCostMap = {}) => {
    const snapshot = source?.unitCost;
    if (snapshot !== undefined && snapshot !== null && snapshot !== '') {
        return toNumber(snapshot);
    }
    const productId = source?.productId
        ? String(source.productId)
        : (source?.product?._id ? String(source.product._id) : null);
    return productId ? toNumber(productCostMap[productId]) : 0;
};

const summarizeCancelledBulkSales = (bulkSales = [], bulkRange = null) => {
    const cancelledSales = (bulkSales || []).filter((bulkSale) => {
        if (!isCancelledBulkSale(bulkSale)) return false;
        if (!bulkRange?.start || !bulkRange?.end) return true;

        const date = new Date(bulkSale.cancelledAt || bulkSale.updatedAt || bulkSale.createdAt);
        if (Number.isNaN(date.getTime())) return false;
        return date >= new Date(bulkRange.start) && date <= new Date(bulkRange.end);
    });
    let totalAmount = 0;
    let deliveredValue = 0;
    let deliveredQuantity = 0;
    let remainingQuantity = 0;
    let remainingValue = 0;

    cancelledSales.forEach((bulkSale) => {
        totalAmount += toNumber(bulkSale.totalAmount);
        (bulkSale.items || []).forEach((item) => {
            const quantity = toNumber(item.quantity);
            const delivered = toNumber(item.delivered);
            const unitPrice = toNumber(item.unitPrice);
            const remaining = Math.max(quantity - delivered, 0);
            deliveredQuantity += delivered;
            deliveredValue += delivered * unitPrice;
            remainingQuantity += remaining;
            remainingValue += remaining * unitPrice;
        });
    });

    return {
        count: cancelledSales.length,
        totalAmount,
        deliveredValue,
        deliveredQuantity,
        remainingQuantity,
        remainingValue
    };
};

const calculateFinanceStats = ({
    orders = [],
    payments = [],
    expenses = [],
    bulkSales = [],
    products = [],
    bulkRange = null,
    debtOrders,
    debtPayments,
    debtBulkSales
} = {}) => {
    const deliveredOrders = (orders || []).filter(isDeliveredOrder);
    const activePayments = (payments || []).filter((payment) => payment && !payment.writtenOff);
    const productCostMap = buildProductCostMap(products);

    let directSales = 0;
    let debtSales = 0;
    let orderRevenue = 0;
    let orderCost = 0;
    let orderQuantity = 0;

    deliveredOrders.forEach((order) => {
        const items = Array.isArray(order.items) ? order.items : [];

        items.forEach((item) => {
            const quantity = toNumber(item.quantity);
            const price = toNumber(item.price);
            const unitCost = resolveUnitCost(item, productCostMap);
            orderRevenue += quantity * price;
            orderCost += quantity * unitCost;
            orderQuantity += quantity;
        });

        if (normalizePaymentMethod(order.paymentMethod) === 'Borç') {
            debtSales += toNumber(order.totalAmount);
        } else {
            directSales += toNumber(order.totalAmount);
        }
    });

    let bulkSalesIncome = 0;
    let bulkCashSales = 0;
    let bulkDebtSales = 0;
    let bulkCost = 0;
    let bulkQuantity = 0;

    (bulkSales || []).forEach((bulkSale) => {
        const events = filterBulkSaleEventsByRange(
            getBulkSaleDeliveryEvents(bulkSale),
            bulkRange
        );
        const isDebtSale = normalizePaymentMethod(bulkSale.paymentMethod) === 'Borç';

        events.forEach((event) => {
            if (event.quantity === 0) return;
            const unitPrice = event.unitPrice;
            const unitCost = resolveUnitCost(event, productCostMap);
            const value = event.quantity * unitPrice;
            bulkSalesIncome += value;
            bulkCost += event.quantity * unitCost;
            bulkQuantity += event.quantity;
            if (isDebtSale) {
                bulkDebtSales += value;
            } else {
                bulkCashSales += value;
            }
        });
    });

    const collections = activePayments.reduce((acc, payment) => acc + toNumber(payment.amount), 0);
    const grossSales = orderRevenue + bulkSalesIncome;
    const totalSales = grossSales;
    const cashInflow = directSales + bulkCashSales + collections;
    const totalExpense = (expenses || []).reduce((acc, expense) => acc + toNumber(expense.amount), 0);
    const totalCost = orderCost + bulkCost;
    const totalQuantity = orderQuantity + bulkQuantity;
    const unitCost = totalQuantity > 0 ? totalCost / totalQuantity : 0;
    const grossProfit = grossSales - totalCost;
    const netProfit = grossProfit - totalExpense;
    const currentCash = cashInflow - totalExpense;

    const debtSourceOrders = debtOrders !== undefined ? debtOrders : orders;
    const debtSourcePayments = debtPayments !== undefined ? debtPayments : payments;
    const debtSourceBulkSales = debtBulkSales !== undefined ? debtBulkSales : bulkSales;
    const debtsByCustomer = calculateCustomerDebts(
        debtSourceOrders,
        debtSourcePayments,
        debtSourceBulkSales
    );
    const totalOutstandingDebt = Object.values(debtsByCustomer).reduce((sum, entry) => sum + entry.remaining, 0);
    const cancelledBulkSales = summarizeCancelledBulkSales(bulkSales, bulkRange);

    return {
        totalSales,
        grossSales,
        directSales,
        debtSales,
        collections,
        cashInflow,
        bulkSalesIncome,
        bulkCashSales,
        bulkDebtSales,
        totalExpense,
        totalOutstandingDebt,
        debtsByCustomer,
        netProfit,
        grossProfit,
        currentCash,
        totalCost,
        unitCost,
        totalQuantity,
        cancelledBulkSales
    };
};

module.exports = {
    isDeliveredOrder,
    isCancelledBulkSale,
    isActiveBulkSale,
    buildProductCostMap,
    resolveUnitCost,
    getBulkSaleDeliveredValue,
    getBulkSaleDeliveredQuantity,
    calculateCustomerDebts,
    summarizeCancelledBulkSales,
    calculateFinanceStats
};
