const { normalizePaymentMethod } = require('./paymentMethods');
const { roundMoney } = require('./money');

const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const isActiveRecord = (record) => Boolean(record) && record.isDeleted !== true;

const isDeliveredOrder = (order) => isActiveRecord(order) && (
    order.status === undefined || order.status === null || order.status === 'Teslim Edildi'
);

const isDebtOrder = (order) => isDeliveredOrder(order)
    && normalizePaymentMethod(order?.paymentMethod) === 'Borç';

const filterDebtOrders = (orders = []) => (orders || []).filter(isDebtOrder);

const isManualDebtOrder = (order) => Boolean(order)
    && normalizePaymentMethod(order.paymentMethod) === 'Borç'
    && (
        order.isManualDebt === true
        || (order.isManualDebt === undefined
            && Array.isArray(order.items)
            && order.items.length === 0)
    );

const isActivePayment = (payment) => isActiveRecord(payment)
    && payment.writtenOff !== true
    && payment.refunded !== true;

const toOrderKey = (order, fallbackIndex = 0) => (
    order?._id !== undefined && order?._id !== null
        ? String(order._id)
        : `__order_${fallbackIndex}`
);

const compareOrdersOldestFirst = (a, b) => {
    const aTime = new Date(a.order?.date || 0).getTime();
    const bTime = new Date(b.order?.date || 0).getTime();
    const aValid = Number.isFinite(aTime) && aTime > 0;
    const bValid = Number.isFinite(bTime) && bTime > 0;
    if (aValid && bValid && aTime !== bTime) return aTime - bTime;
    const aId = a.order?._id !== undefined && a.order?._id !== null ? String(a.order._id) : '';
    const bId = b.order?._id !== undefined && b.order?._id !== null ? String(b.order._id) : '';
    if (aId && bId && aId !== bId) return aId.localeCompare(bId);
    return a.index - b.index;
};

const buildDebtLedger = (orders = [], payments = []) => {
    const activeDebtOrders = (orders || [])
        .map((order, index) => ({ order, index }))
        .filter(({ order }) => isDebtOrder(order));

    const activePayments = (payments || [])
        .map((payment, index) => ({ payment, index }))
        .filter(({ payment }) => isActivePayment(payment));

    const ordersByCustomer = new Map();
    activeDebtOrders.forEach((entry) => {
        const { order } = entry;
        if (order.customerId === undefined || order.customerId === null) return;
        const customerKey = String(order.customerId);
        if (!ordersByCustomer.has(customerKey)) ordersByCustomer.set(customerKey, []);
        ordersByCustomer.get(customerKey).push(entry);
    });
    ordersByCustomer.forEach((entries) => entries.sort(compareOrdersOldestFirst));

    const paymentsByCustomer = new Map();
    activePayments.forEach((entry) => {
        const { payment } = entry;
        const customerKey = payment.customerId === undefined || payment.customerId === null
            ? null
            : String(payment.customerId);
        if (!customerKey) return;
        if (!paymentsByCustomer.has(customerKey)) paymentsByCustomer.set(customerKey, []);
        paymentsByCustomer.get(customerKey).push(entry);
    });
    paymentsByCustomer.forEach((entries) => entries.sort((a, b) => {
        const aTime = new Date(a.payment?.date || 0).getTime();
        const bTime = new Date(b.payment?.date || 0).getTime();
        const aValid = Number.isFinite(aTime) && aTime > 0;
        const bValid = Number.isFinite(bTime) && bTime > 0;
        if (aValid && bValid && aTime !== bTime) return aTime - bTime;
        return a.index - b.index;
    }));

    const orderBalances = {};
    const paymentAllocations = {};
    const debtsByCustomer = {};
    const totalDebtTotals = {};
    const manualDebtTotals = {};
    const manualDebtOrderIds = [];

    const customerKeys = new Set([...ordersByCustomer.keys(), ...paymentsByCustomer.keys()]);
    customerKeys.forEach((customerKey) => {
        const customerOrders = ordersByCustomer.get(customerKey) || [];
        const customerPayments = paymentsByCustomer.get(customerKey) || [];

        const remainingByOrderKey = new Map();
        customerOrders.forEach(({ order, index }) => {
            const key = toOrderKey(order, index);
            const total = roundMoney(toNumber(order.totalAmount));
            remainingByOrderKey.set(key, total);
            orderBalances[key] = {
                orderId: order._id !== undefined && order._id !== null ? String(order._id) : null,
                customerId: customerKey,
                total,
                paid: 0,
                remaining: total
            };
            if (isManualDebtOrder(order) && order._id !== undefined && order._id !== null) {
                manualDebtOrderIds.push(String(order._id));
            }
        });

        customerPayments.forEach(({ payment, index }) => {
            const amount = roundMoney(toNumber(payment.amount));
            let left = amount;
            const allocations = [];

            const applyToOrderKey = (orderKey, requested) => {
                if (left <= 0 || requested <= 0) return;
                const remaining = remainingByOrderKey.get(orderKey);
                if (remaining === undefined || remaining <= 0) return;
                const applied = roundMoney(Math.min(left, remaining, requested));
                if (applied <= 0) return;
                remainingByOrderKey.set(orderKey, roundMoney(remaining - applied));
                left = roundMoney(left - applied);
                const balance = orderBalances[orderKey];
                if (balance) {
                    balance.paid = roundMoney(balance.paid + applied);
                    balance.remaining = roundMoney(Math.max(0, balance.total - balance.paid));
                }
                const order = customerOrders.find(({ order: item, index: orderIndex }) => toOrderKey(item, orderIndex) === orderKey)?.order;
                allocations.push({
                    orderId: order?._id !== undefined && order._id !== null ? String(order._id) : null,
                    orderKey,
                    amount: applied
                });
            };

            const existingAllocations = Array.isArray(payment.allocations) ? payment.allocations : [];
            if (existingAllocations.length > 0) {
                existingAllocations.forEach((allocation) => {
                    const target = allocation?.orderId === undefined || allocation?.orderId === null
                        ? null
                        : customerOrders.find(({ order, index: orderIndex }) => String(order._id) === String(allocation.orderId) || toOrderKey(order, orderIndex) === String(allocation.orderId));
                    if (!target) return;
                    applyToOrderKey(toOrderKey(target.order, target.index), roundMoney(toNumber(allocation.amount)));
                });
            } else if (payment.orderId !== undefined && payment.orderId !== null) {
                const target = customerOrders.find(({ order, index: orderIndex }) => (
                    String(order._id) === String(payment.orderId) || toOrderKey(order, orderIndex) === String(payment.orderId)
                ));
                if (target) applyToOrderKey(toOrderKey(target.order, target.index), left);
            }

            if (left > 0) {
                customerOrders.forEach(({ order, index: orderIndex }) => {
                    if (left <= 0) return;
                    applyToOrderKey(toOrderKey(order, orderIndex), left);
                });
            }

            const paymentKey = payment?._id !== undefined && payment._id !== null
                ? `id:${String(payment._id)}`
                : `idx:${index}`;
            paymentAllocations[paymentKey] = allocations.map(({ orderId, amount: applied }) => ({
                orderId,
                amount: applied
            }));
            paymentAllocations[`idx:${index}`] = allocations.map(({ orderId, amount: applied }) => ({
                orderId,
                amount: applied
            }));
        });

        const debt = roundMoney(customerOrders.reduce((sum, { order }) => sum + toNumber(order.totalAmount), 0));
        const paid = roundMoney(customerPayments.reduce((sum, { payment }) => sum + toNumber(payment.amount), 0));
        const manualDebt = roundMoney(customerOrders.reduce((sum, { order }) => (
            isManualDebtOrder(order) ? sum + toNumber(order.totalAmount) : sum
        ), 0));
        debtsByCustomer[customerKey] = {
            customerId: customerKey,
            debt,
            paid,
            remaining: roundMoney(Math.max(0, debt - paid))
        };
        totalDebtTotals[customerKey] = debt;
        manualDebtTotals[customerKey] = manualDebt;
    });

    return {
        debtsByCustomer,
        totalDebtTotals,
        manualDebtTotals,
        manualDebtOrderIds,
        orderBalances,
        paymentAllocations,
        activeDebtOrders: activeDebtOrders.map(({ order }) => order),
        activePayments: activePayments.map(({ payment }) => payment)
    };
};

const calculateCustomerDebts = (orders = [], payments = []) => (
    buildDebtLedger(orders, payments).debtsByCustomer
);

const loadDebtSummary = async ({ Order, Payment } = {}) => {
    if (typeof Order?.find !== 'function' || typeof Payment?.find !== 'function') {
        return null;
    }

    const orderQuery = {
        isDeleted: { $ne: true },
        paymentMethod: { $regex: 'bor[cç]', $options: 'i' }
    };
    const paymentQuery = {
        isDeleted: { $ne: true },
        writtenOff: { $ne: true },
        refunded: { $ne: true }
    };

    const loadLean = async (model, query) => {
        const result = model.find(query);
        return typeof result?.lean === 'function' ? result.lean() : result;
    };

    const [orders, payments] = await Promise.all([
        loadLean(Order, orderQuery),
        loadLean(Payment, paymentQuery)
    ]);
    const ledger = buildDebtLedger(orders, payments);
    return {
        debtsByCustomer: ledger.debtsByCustomer,
        totalDebtTotals: ledger.totalDebtTotals,
        manualDebtTotals: ledger.manualDebtTotals,
        manualDebtOrderIds: ledger.manualDebtOrderIds,
        orderBalances: ledger.orderBalances,
        paymentAllocations: ledger.paymentAllocations
    };
};

const getPaymentAllocations = (ledger, payment, paymentIndex) => {
    if (!ledger || !ledger.paymentAllocations) return [];
    const byId = payment?._id !== undefined && payment._id !== null
        ? ledger.paymentAllocations[`id:${String(payment._id)}`]
        : null;
    if (byId) return byId;
    return ledger.paymentAllocations[`idx:${paymentIndex}`] || [];
};

const sortOldestFirst = (orders = []) => (orders || [])
    .map((order, index) => ({ order, index }))
    .sort(compareOrdersOldestFirst)
    .map(({ order }) => order);

const planPaymentAllocation = ({ orders = [], payments = [], amount, orderId, excludePaymentId } = {}) => {
    const debtOrders = filterDebtOrders(orders);
    const activePayments = (payments || []).filter((payment) => (
        isActivePayment(payment)
        && (excludePaymentId === undefined || excludePaymentId === null || String(payment._id) !== String(excludePaymentId))
    ));
    const ledger = buildDebtLedger(debtOrders, activePayments);
    const requestedAmount = roundMoney(toNumber(amount));
    if (requestedAmount <= 0) {
        return {
            allocations: [],
            orderId: undefined,
            allocationMode: orderId ? 'order' : 'oldest',
            remaining: 0,
            ledger
        };
    }

    let remainingTotal = 0;
    const remainingByOrder = new Map();
    debtOrders.forEach((order, index) => {
        const key = toOrderKey(order, index);
        const balance = ledger.orderBalances[key];
        const remaining = balance ? balance.remaining : roundMoney(toNumber(order.totalAmount));
        remainingByOrder.set(key, {
            order,
            index,
            remaining
        });
        remainingTotal = roundMoney(remainingTotal + remaining);
    });

    if (remainingTotal <= 0) {
        return {
            allocations: [],
            orderId: undefined,
            allocationMode: orderId ? 'order' : 'oldest',
            remaining: 0,
            ledger
        };
    }

    if (orderId !== undefined && orderId !== null && orderId !== '') {
        const targetKey = String(orderId);
        const target = remainingByOrder.get(targetKey);
        const remaining = target ? target.remaining : 0;
        if (!target) {
            const err = new Error('Sipariş bulunamadı');
            err.status = 400;
            throw err;
        }
        if (requestedAmount > remaining) {
            const err = new Error(`Tahsilat tutarı (₺${requestedAmount}) seçilen siparişin kalan borcundan (₺${remaining}) fazla olamaz.`);
            err.status = 400;
            throw err;
        }
        return {
            allocations: [{ orderId: target.order._id !== undefined && target.order._id !== null ? String(target.order._id) : null, amount: requestedAmount }],
            orderId: target.order._id !== undefined && target.order._id !== null ? String(target.order._id) : undefined,
            allocationMode: 'order',
            remaining: remainingTotal,
            ledger
        };
    }

    if (requestedAmount > remainingTotal) {
        const err = new Error(`Tahsilat tutarı (₺${requestedAmount}) kalan borçtan (₺${remainingTotal}) fazla olamaz.`);
        err.status = 400;
        throw err;
    }

    let left = requestedAmount;
    const allocations = [];
    const sortedOrders = sortOldestFirst(debtOrders);
    sortedOrders.forEach((order) => {
        if (left <= 0) return;
        const originalIndex = debtOrders.findIndex((item) => item === order);
        const key = toOrderKey(order, originalIndex);
        const info = remainingByOrder.get(key);
        if (!info || info.remaining <= 0) return;
        const applied = roundMoney(Math.min(left, info.remaining));
        if (applied <= 0) return;
        info.remaining = roundMoney(info.remaining - applied);
        left = roundMoney(left - applied);
        allocations.push({
            orderId: order._id !== undefined && order._id !== null ? String(order._id) : null,
            amount: applied
        });
    });

    return {
        allocations,
        orderId: allocations[0]?.orderId,
        allocationMode: 'oldest',
        remaining: remainingTotal,
        ledger
    };
};

const syncCustomerPaymentAllocations = async ({ Order, Payment, customerId, session } = {}) => {
    if (!customerId) return [];
    if (typeof Order?.find !== 'function' || typeof Payment?.find !== 'function') return [];
    if (typeof Payment.updateOne !== 'function') return [];
    const findOptions = session ? { session } : {};
    const [rawOrders, rawPayments] = await Promise.all([
        Order.find({ customerId, isDeleted: { $ne: true } }, null, findOptions).lean(),
        Payment.find({
            customerId,
            writtenOff: { $ne: true },
            refunded: { $ne: true },
            isDeleted: { $ne: true }
        }, null, findOptions).lean()
    ]);
    const debtOrders = filterDebtOrders(rawOrders);
    const payments = (rawPayments || []).filter(isActivePayment);
    if (payments.length === 0) return [];

    const strippedPayments = payments.map((payment) => ({
        ...payment,
        allocations: [],
        orderId: undefined
    }));
    const ledger = buildDebtLedger(debtOrders, strippedPayments);
    const updateOptions = session ? { session } : {};
    const updates = [];

    for (let index = 0; index < payments.length; index += 1) {
        const payment = payments[index];
        if (!payment?._id) continue;
        const paymentKey = `id:${String(payment._id)}`;
        const allocations = (ledger.paymentAllocations[paymentKey] || ledger.paymentAllocations[`idx:${index}`] || [])
            .filter((allocation) => allocation?.orderId)
            .map((allocation) => ({
                orderId: allocation.orderId,
                amount: allocation.amount
            }));
        const primaryOrderId = allocations[0]?.orderId;
        const update = {
            $set: {
                allocations,
                allocationMode: 'oldest'
            }
        };
        if (primaryOrderId) {
            update.$set.orderId = primaryOrderId;
        } else {
            update.$unset = { orderId: 1 };
        }
        await Payment.updateOne({ _id: payment._id }, update, updateOptions);
        updates.push({ paymentId: String(payment._id), allocations });
    }

    return updates;
};

const getOrderAllocatedPaid = ({ orders = [], payments = [], orderId, excludePaymentId } = {}) => {
    const debtOrders = filterDebtOrders(orders);
    const activePayments = (payments || []).filter((payment) => (
        isActivePayment(payment)
        && (excludePaymentId === undefined || excludePaymentId === null || String(payment._id) !== String(excludePaymentId))
    ));
    const ledger = buildDebtLedger(debtOrders, activePayments);
    return ledger.orderBalances[String(orderId)]?.paid || 0;
};

module.exports = {
    isActiveRecord,
    isDeliveredOrder,
    isDebtOrder,
    isManualDebtOrder,
    isActivePayment,
    filterDebtOrders,
    buildDebtLedger,
    calculateCustomerDebts,
    loadDebtSummary,
    planPaymentAllocation,
    syncCustomerPaymentAllocations,
    getOrderAllocatedPaid
};
