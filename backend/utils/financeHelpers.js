const { normalizePaymentMethod, PAYMENT_METHODS } = require('./paymentMethods');
const { roundMoney } = require('./money');
const {
    isDeliveredOrder,
    isDebtOrder,
    filterDebtOrders,
    isManualDebtOrder,
    calculateCustomerDebts,
    loadDebtSummary
} = require('./debtHelpers');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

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

const calculateFinanceStats = ({
    orders = [],
    payments = [],
    expenses = [],
    products = [],
    debtOrders,
    debtPayments,
    debtSummary
} = {}) => {
    const deliveredOrders = (orders || []).filter(isDeliveredOrder);
    const activePayments = (payments || []).filter((payment) => (
        payment && !payment.writtenOff && payment.isDeleted !== true
    ));
    const activeExpenses = (expenses || []).filter((expense) => expense && expense.isDeleted !== true);
    const productCostMap = buildProductCostMap(products);

    let directSales = 0;
    let debtSales = 0;
    let orderRevenue = 0;
    let orderCost = 0;
    let orderQuantity = 0;
    const paymentMethodTotals = Object.fromEntries(
        PAYMENT_METHODS.map((method) => [method, 0])
    );

    const allDebtOrders = Array.isArray(debtOrders) ? debtOrders : filterDebtOrders(orders);
    const manualDebtTotals = debtSummary?.manualDebtTotals ? { ...debtSummary.manualDebtTotals } : {};
    const totalDebtTotals = debtSummary?.totalDebtTotals ? { ...debtSummary.totalDebtTotals } : {};
    const manualDebtOrderIds = new Set(
        Array.isArray(debtSummary?.manualDebtOrderIds)
            ? debtSummary.manualDebtOrderIds.map(String)
            : []
    );

    if (!debtSummary) {
        (allDebtOrders || []).forEach((order) => {
            if (!isDebtOrder(order)) return;
            if (isManualDebtOrder(order) && order._id) {
                manualDebtOrderIds.add(String(order._id));
            }
            if (order.customerId === undefined || order.customerId === null) return;
            const id = String(order.customerId);
            const amount = toNumber(order.totalAmount);
            totalDebtTotals[id] = (totalDebtTotals[id] || 0) + amount;
            if (isManualDebtOrder(order)) {
                manualDebtTotals[id] = (manualDebtTotals[id] || 0) + amount;
            }
        });
    }

    deliveredOrders.forEach((order) => {
        if (isManualDebtOrder(order)) return;
        const items = Array.isArray(order.items) ? order.items : [];
        const orderAmount = toNumber(order.totalAmount);
        const method = normalizePaymentMethod(order.paymentMethod);
        orderRevenue += orderAmount;
        if (PAYMENT_METHODS.includes(method)) {
            paymentMethodTotals[method] += orderAmount;
        }

        items.forEach((item) => {
            const quantity = toNumber(item.quantity);
            const unitCost = resolveUnitCost(item, productCostMap);
            orderCost += quantity * unitCost;
            orderQuantity += quantity;
        });

        if (method === 'Borç') {
            debtSales += orderAmount;
        } else {
            directSales += orderAmount;
        }
    });

    let manualDebtCollections = 0;
    activePayments.forEach((payment) => {
        const method = normalizePaymentMethod(payment.method);
        const amount = toNumber(payment.amount);
        if (method !== 'Borç' && PAYMENT_METHODS.includes(method)) {
            paymentMethodTotals[method] += amount;
        }
        if (method !== 'Borç') {
            if (Array.isArray(payment.allocations) && payment.allocations.length > 0) {
                const manualAllocated = payment.allocations.reduce((sum, allocation) => {
                    const orderId = allocation?.orderId;
                    if (orderId === undefined || orderId === null) return sum;
                    return manualDebtOrderIds.has(String(orderId))
                        ? sum + toNumber(allocation.amount)
                        : sum;
                }, 0);
                manualDebtCollections += manualAllocated;
            } else if (payment.orderId) {
                if (manualDebtOrderIds.has(String(payment.orderId))) {
                    manualDebtCollections += amount;
                }
            } else {
                const id = payment.customerId === undefined || payment.customerId === null
                    ? null
                    : String(payment.customerId);
                if (id && totalDebtTotals[id] > 0) {
                    const manualShare = (manualDebtTotals[id] || 0) / totalDebtTotals[id];
                    manualDebtCollections += amount * manualShare;
                }
            }
        }
    });

    const collections = activePayments.reduce((acc, payment) => acc + toNumber(payment.amount), 0);
    const grossSales = orderRevenue;
    const totalSales = grossSales;
    const cashInflow = directSales + collections;
    const totalExpense = activeExpenses.reduce((acc, expense) => acc + toNumber(expense.amount), 0);
    const totalCost = orderCost;
    const totalQuantity = orderQuantity;
    const unitCost = totalQuantity > 0 ? totalCost / totalQuantity : 0;
    const grossProfit = grossSales - totalCost;
    const netProfit = grossProfit - totalExpense;
    const currentCash = cashInflow - totalExpense;

    const debtSourceOrders = debtOrders !== undefined ? debtOrders : orders;
    const debtSourcePayments = debtPayments !== undefined ? debtPayments : payments;
    const debtsByCustomer = debtSummary?.debtsByCustomer
        || calculateCustomerDebts(debtSourceOrders, debtSourcePayments);
    const totalOutstandingDebt = Object.values(debtsByCustomer).reduce((sum, entry) => sum + entry.remaining, 0);
    const roundedPaymentMethodTotals = Object.fromEntries(
        Object.entries(paymentMethodTotals).map(([method, amount]) => [method, roundMoney(amount)])
    );

    return {
        totalSales: roundMoney(totalSales),
        grossSales: roundMoney(grossSales),
        directSales: roundMoney(directSales),
        debtSales: roundMoney(debtSales),
        paymentMethodTotals: roundedPaymentMethodTotals,
        collections: roundMoney(collections),
        cashInflow: roundMoney(cashInflow),
        totalExpense: roundMoney(totalExpense),
        totalOutstandingDebt: roundMoney(totalOutstandingDebt),
        debtsByCustomer,
        netProfit: roundMoney(netProfit),
        grossProfit: roundMoney(grossProfit),
        manualDebtCollections: roundMoney(manualDebtCollections),
        currentCash: roundMoney(currentCash),
        totalCost: roundMoney(totalCost),
        unitCost: roundMoney(unitCost),
        totalQuantity
    };
};

module.exports = {
    isDeliveredOrder,
    buildProductCostMap,
    resolveUnitCost,
    calculateCustomerDebts,
    loadDebtSummary,
    calculateFinanceStats
};
