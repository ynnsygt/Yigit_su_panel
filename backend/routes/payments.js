const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requirePositiveNumber,
    optionalDate,
    ensureNotFutureDate
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { filterDebtOrders, buildDebtLedger, planPaymentAllocation } = require('../utils/debtHelpers');
const { requireCollectionPaymentMethod, normalizePaymentMethod } = require('../utils/paymentMethods');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { softDeleteDocument, isDeleted } = require('../utils/softDelete');
const { recordChange } = require('../utils/changeLog');
const { schemas, validateBody } = require('../validation');

const loadDebtSources = async ({ Order, Payment }, customerId, session) => {
    const findOptions = session ? { session } : {};
    const customerFilter = customerId ? { customerId } : {};
    const [rawOrders, payments] = await Promise.all([
        Order.find({ ...customerFilter, isDeleted: { $ne: true } }, null, findOptions).lean(),
        Payment.find({
            ...customerFilter,
            writtenOff: { $ne: true },
            refunded: { $ne: true },
            isDeleted: { $ne: true }
        }, null, findOptions).lean()
    ]);
    return { orders: filterDebtOrders(rawOrders), payments };
};

const ensureCustomerExists = async (Customer, customerId, txSession) => {
    if (!Customer) return null;
    const customer = await Customer.findById(customerId, null, txSession ? { session: txSession } : {});
    if (!customer) {
        throw createHttpError(400, 'Müşteri bulunamadı');
    }
    return customer;
};

const assertPaymentMutable = (payment, actionLabel = 'değiştirilemez') => {
    if (payment.writtenOff) {
        throw createHttpError(400, `Silinmiş borca ait tahsilat kaydı ${actionLabel}`);
    }
    if (payment.refunded) {
        throw createHttpError(400, `İade edilmiş tahsilat kaydı ${actionLabel}`);
    }
};

const parsePaymentDate = (value) => {
    const date = optionalDate(value, 'tarih');
    return ensureNotFutureDate(date, 'Tahsilat tarihi');
};

module.exports = ({ Payment, Order, Customer, ChangeLog }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const pagination = getPagination(req.query);
            const dateRange = getQueryDateRange(req.query.startDate, req.query.endDate);
            const query = {
                ...(dateRange ? dateRange.dateFilter : {}),
                isDeleted: { $ne: true }
            };

            if (pagination) {
                const [payments, total] = await Promise.all([
                    Payment.find(query)
                        .populate('customerId', 'name phone')
                        .sort({ date: -1 })
                        .skip(pagination.skip)
                        .limit(pagination.limit),
                    Payment.countDocuments(query)
                ]);
                return res.json(buildPaginatedResponse(payments, pagination, total));
            }

            const payments = await Payment.find(query).populate('customerId', 'name phone').sort({ date: -1 });
            res.json(payments);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/', validateBody(schemas.paymentCreate), async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const amount = roundMoney(requirePositiveNumber(req.body.amount, 'Tahsilat tutarı'));
            if (amount <= 0) {
                throw createHttpError(400, 'Tahsilat tutarı pozitif bir sayı olmalıdır');
            }
            const method = requireCollectionPaymentMethod(req.body.method, 'Ödeme yöntemi', 'Nakit');
            const orderId = req.body.orderId === undefined || req.body.orderId === null || req.body.orderId === ''
                ? undefined
                : requireObjectId(req.body.orderId, 'sipariş kimliği');
            const paymentDate = req.body.date !== undefined ? parsePaymentDate(req.body.date) : undefined;
            const date = paymentDate || new Date();

            const newPayment = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                await ensureCustomerExists(Customer, customerId, txSession);
                let explicitOrder = null;
                if (orderId) {
                    explicitOrder = await Order.findById(orderId, null, findOptions);
                    if (!explicitOrder || isDeleted(explicitOrder)) {
                        throw createHttpError(400, 'Sipariş bulunamadı');
                    }
                    if (!explicitOrder.customerId || String(explicitOrder.customerId) !== customerId) {
                        throw createHttpError(400, 'Sipariş bu müşteriye ait değil');
                    }
                    if (explicitOrder.status !== 'Teslim Edildi' || normalizePaymentMethod(explicitOrder.paymentMethod) !== 'Borç') {
                        throw createHttpError(400, 'Tahsilat yalnızca teslim edilmiş borç siparişine bağlanabilir');
                    }
                }
                const { orders, payments } = await loadDebtSources({ Order, Payment }, customerId, txSession);
                if (explicitOrder && !orders.some((item) => String(item._id) === String(orderId))) {
                    orders.push(explicitOrder);
                }
                const ledger = buildDebtLedger(orders, payments);
                const remaining = ledger.debtsByCustomer[customerId]?.remaining || 0;

                if (remaining <= 0) {
                    throw createHttpError(400, `Bu müşterinin borcu bulunmamaktadır. (Kalan: ₺${remaining})`);
                }

                const plan = planPaymentAllocation({
                    orders,
                    payments,
                    amount,
                    orderId
                });
                if (amount > remaining) {
                    throw createHttpError(400, `Tahsilat tutarı (₺${amount}) kalan borçtan (₺${remaining}) fazla olamaz.`);
                }
                if (!plan.allocations || plan.allocations.length === 0) {
                    throw createHttpError(400, `Bu müşterinin borcu bulunmamaktadır. (Kalan: ₺${remaining})`);
                }

                const paymentData = {
                    customerId,
                    amount,
                    method,
                    allocations: plan.allocations,
                    allocationMode: plan.allocationMode,
                    date
                };
                const primaryOrderId = plan.orderId !== undefined ? plan.orderId : orderId;
                if (primaryOrderId) paymentData.orderId = primaryOrderId;

                const payment = new Payment(paymentData);
                const saved = await payment.save(findOptions);
                await recordChange({
                    ChangeLog,
                    entityType: 'Payment',
                    entityId: saved?._id || payment._id,
                    action: 'create',
                    before: null,
                    after: saved || payment,
                    session: txSession,
                    requestId: req.requestId
                });
                return saved || payment;
            }));

            res.status(201).json(newPayment);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.paymentUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'tahsilat kimliği');
            const lockPayment = await Payment.findById(id);
            if (!lockPayment || isDeleted(lockPayment)) {
                return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            }
            assertPaymentMutable(lockPayment);
            const customerId = lockPayment.customerId?.toString();
            const lockKey = customerId ? `customer:${customerId}` : `payment:${id}`;

            const updatedPayment = await withKeyedMutex(lockKey, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const payment = await Payment.findById(id, null, findOptions);
                if (!payment || isDeleted(payment)) {
                    throw createHttpError(404, 'Tahsilat kaydı bulunamadı');
                }
                assertPaymentMutable(payment);

                const update = {};
                if (req.body.amount !== undefined) {
                    update.amount = roundMoney(requirePositiveNumber(req.body.amount, 'Tahsilat tutarı'));
                    if (update.amount <= 0) {
                        throw createHttpError(400, 'Tahsilat tutarı pozitif bir sayı olmalıdır');
                    }
                }
                if (req.body.method !== undefined) {
                    update.method = requireCollectionPaymentMethod(req.body.method, 'Ödeme yöntemi');
                }
                if (req.body.date !== undefined) {
                    update.date = parsePaymentDate(req.body.date);
                }

                if (update.amount !== undefined) {
                    const currentCustomerId = payment.customerId?.toString();
                    const { orders, payments } = await loadDebtSources({ Order, Payment }, customerId, txSession);
                    const otherPayments = payments.filter((item) => String(item._id) !== String(payment._id));
                    const targetOrderId = payment.orderId && payment.allocationMode !== 'oldest'
                        ? String(payment.orderId)
                        : undefined;
                    const plan = planPaymentAllocation({
                        orders,
                        payments: otherPayments,
                        amount: update.amount,
                        orderId: targetOrderId,
                        excludePaymentId: payment._id
                    });
                    const ledger = buildDebtLedger(orders, otherPayments);
                    const maxAllowed = ledger.debtsByCustomer[currentCustomerId]?.remaining || 0;
                    if (update.amount > maxAllowed) {
                        throw createHttpError(400, `Tahsilat tutarı (₺${update.amount}) kalan borçtan (₺${maxAllowed}) fazla olamaz.`);
                    }
                    update.allocations = plan.allocations;
                    update.allocationMode = plan.allocationMode;
                    if (plan.orderId !== undefined) update.orderId = plan.orderId;
                }

                if (Object.keys(update).length === 0) return payment;

                const updateOptions = txSession
                    ? { returnDocument: 'after', runValidators: true, session: txSession }
                    : { returnDocument: 'after', runValidators: true };
                const updated = await Payment.findByIdAndUpdate(id, update, updateOptions);
                await recordChange({
                    ChangeLog,
                    entityType: 'Payment',
                    entityId: id,
                    action: 'update',
                    before: payment,
                    after: updated,
                    session: txSession,
                    requestId: req.requestId
                });
                return updated;
            }));

            res.json(updatedPayment);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'tahsilat kimliği');
            const existing = await Payment.findById(id);
            if (!existing || isDeleted(existing)) return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            assertPaymentMutable(existing, 'silinemez');
            const customerId = existing.customerId?.toString();
            const lockKey = customerId ? `customer:${customerId}` : `payment:${id}`;

            const payment = await withKeyedMutex(lockKey, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const found = await Payment.findById(id, null, findOptions);
                if (!found || isDeleted(found)) return null;
                assertPaymentMutable(found, 'silinemez');
                const deleted = await softDeleteDocument(Payment, id, {
                    reason: 'Tahsilat kaydı silindi',
                    session: txSession,
                    returnDocument: 'after'
                });
                await recordChange({
                    ChangeLog,
                    entityType: 'Payment',
                    entityId: id,
                    action: 'delete',
                    before: found,
                    after: deleted || { ...found, isDeleted: true },
                    session: txSession,
                    requestId: req.requestId
                });
                return deleted || found;
            }));
            if (!payment) return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            res.json({ msg: 'Tahsilat kaydı silindi', payment });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
