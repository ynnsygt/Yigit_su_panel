const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requirePositiveNumber,
    optionalDate
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { calculateCustomerDebts, filterDebtOrders } = require('../utils/debtHelpers');
const { requirePaymentMethod } = require('../utils/paymentMethods');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { schemas, validateBody } = require('../validation');

const loadDebtSources = async ({ Order, Payment, BulkSale }, session) => {
    const findOptions = session ? { session } : {};
    const [rawOrders, payments, bulkSales] = await Promise.all([
        Order.find({ status: 'Teslim Edildi' }, null, findOptions).lean(),
        Payment.find({ writtenOff: { $ne: true } }, null, findOptions).lean(),
        BulkSale
            ? BulkSale.find({}, null, findOptions).lean()
            : Promise.resolve([])
    ]);
    return { orders: filterDebtOrders(rawOrders), payments, bulkSales };
};

const ensureCustomerExists = async (Customer, customerId, txSession) => {
    if (!Customer) return null;
    const customer = await Customer.findById(customerId, null, txSession ? { session: txSession } : {});
    if (!customer) {
        throw createHttpError(400, 'Müşteri bulunamadı');
    }
    return customer;
};

module.exports = ({ Payment, Order, BulkSale, Customer }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const pagination = getPagination(req.query);
            const dateRange = getQueryDateRange(req.query.startDate, req.query.endDate);
            const query = dateRange ? dateRange.dateFilter : {};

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
            const amount = requirePositiveNumber(req.body.amount, 'Tahsilat tutarı');
            const method = requirePaymentMethod(req.body.method, 'Ödeme yöntemi', 'Nakit');
            const orderId = req.body.orderId === undefined || req.body.orderId === null || req.body.orderId === ''
                ? undefined
                : requireObjectId(req.body.orderId, 'sipariş kimliği');
            const paymentDate = req.body.date !== undefined ? optionalDate(req.body.date, 'tarih') : undefined;

            const newPayment = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                await ensureCustomerExists(Customer, customerId, txSession);
                const { orders, payments, bulkSales } = await loadDebtSources({ Order, Payment, BulkSale }, txSession);
                const debts = calculateCustomerDebts(orders, payments, bulkSales);
                const remaining = debts[customerId]?.remaining || 0;

                if (remaining <= 0) {
                    throw createHttpError(400, `Bu müşterinin borcu bulunmamaktadır. (Kalan: ₺${remaining})`);
                }

                if (amount > remaining) {
                    throw createHttpError(400, `Tahsilat tutarı (₺${amount}) kalan borçtan (₺${remaining}) fazla olamaz.`);
                }

                const payment = new Payment({
                    customerId,
                    amount,
                    method,
                    orderId,
                    date: paymentDate || new Date()
                });
                await payment.save(findOptions);
                return payment;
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
            if (!lockPayment) {
                return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            }
            const customerId = lockPayment.customerId?.toString();
            const lockKey = customerId ? `customer:${customerId}` : `payment:${id}`;

            const updatedPayment = await withKeyedMutex(lockKey, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const payment = await Payment.findById(id, null, findOptions);
                if (!payment) {
                    throw createHttpError(404, 'Tahsilat kaydı bulunamadı');
                }

                const update = {};
                if (req.body.amount !== undefined) {
                    update.amount = requirePositiveNumber(req.body.amount, 'Tahsilat tutarı');
                }
                if (req.body.method !== undefined) {
                    update.method = requirePaymentMethod(req.body.method, 'Ödeme yöntemi');
                }
                if (req.body.date !== undefined) {
                    update.date = optionalDate(req.body.date, 'tarih');
                }

                if (update.amount !== undefined && !payment.writtenOff) {
                    const currentCustomerId = payment.customerId?.toString();
                    const { orders, payments, bulkSales } = await loadDebtSources({ Order, Payment, BulkSale }, txSession);
                    const otherPayments = payments.filter((item) => String(item._id) !== String(payment._id));
                    const debts = calculateCustomerDebts(orders, otherPayments, bulkSales);
                    const maxAllowed = debts[currentCustomerId]?.remaining || 0;

                    if (update.amount > maxAllowed) {
                        throw createHttpError(400, `Tahsilat tutarı (₺${update.amount}) kalan borçtan (₺${maxAllowed}) fazla olamaz.`);
                    }
                }

                if (Object.keys(update).length === 0) return payment;

                const updateOptions = txSession
                    ? { new: true, runValidators: true, session: txSession }
                    : { new: true, runValidators: true };
                return Payment.findByIdAndUpdate(id, update, updateOptions);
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
            if (!existing) return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            const customerId = existing.customerId?.toString();
            const lockKey = customerId ? `customer:${customerId}` : `payment:${id}`;

            const payment = await withKeyedMutex(lockKey, async () => {
                const found = await Payment.findById(id);
                if (!found) return null;
                return Payment.findByIdAndDelete(id);
            });
            if (!payment) return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            res.json({ msg: 'Tahsilat kaydı silindi', payment });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
