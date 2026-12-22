const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requirePositiveNumber
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { calculateCustomerDebts } = require('../utils/debtHelpers');
const { requirePaymentMethod } = require('../utils/paymentMethods');
const { schemas, validateBody } = require('../validation');

const loadDebtSources = async ({ Order, Payment, BulkSale }, session) => {
    const findOptions = session ? { session } : {};
    const [orders, payments, bulkSales] = await Promise.all([
        Order.find({ status: 'Teslim Edildi', paymentMethod: 'Borç' }, null, findOptions).lean(),
        Payment.find({ writtenOff: { $ne: true } }, null, findOptions).lean(),
        BulkSale
            ? BulkSale.find({}, null, findOptions).lean()
            : Promise.resolve([])
    ]);
    return { orders, payments, bulkSales };
};

module.exports = ({ Payment, Order, BulkSale }) => {
    const router = express.Router();

    router.get('/', async (req, res) => {
        try {
            const pagination = getPagination(req.query);

            if (pagination) {
                const [payments, total] = await Promise.all([
                    Payment.find()
                        .populate('customerId', 'name phone')
                        .sort({ date: -1 })
                        .skip(pagination.skip)
                        .limit(pagination.limit),
                    Payment.countDocuments()
                ]);
                return res.json(buildPaginatedResponse(payments, pagination, total));
            }

            const payments = await Payment.find().populate('customerId', 'name phone').sort({ date: -1 });
            res.json(payments);
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    router.post('/', validateBody(schemas.paymentCreate), async (req, res) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const amount = requirePositiveNumber(req.body.amount, 'Tahsilat tutarı');
            const method = requirePaymentMethod(req.body.method, 'Ödeme yöntemi', 'Nakit');
            const orderId = req.body.orderId === undefined || req.body.orderId === null || req.body.orderId === ''
                ? undefined
                : requireObjectId(req.body.orderId, 'sipariş kimliği');

            const newPayment = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Payment, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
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
                    date: Date.now()
                });
                await payment.save(findOptions);
                return payment;
            }));

            res.status(201).json(newPayment);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.put('/:id', validateBody(schemas.paymentUpdate), async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'tahsilat kimliği');

            const updatedPayment = await withOptionalTransaction(Payment, async (txSession) => {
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

                if (update.amount !== undefined && !payment.writtenOff) {
                    const customerId = payment.customerId?.toString();
                    const { orders, payments, bulkSales } = await loadDebtSources({ Order, Payment, BulkSale }, txSession);
                    const otherPayments = payments.filter((item) => String(item._id) !== String(payment._id));
                    const debts = calculateCustomerDebts(orders, otherPayments, bulkSales);
                    const maxAllowed = debts[customerId]?.remaining || 0;

                    if (update.amount > maxAllowed) {
                        throw createHttpError(400, `Tahsilat tutarı (₺${update.amount}) kalan borçtan (₺${maxAllowed}) fazla olamaz.`);
                    }
                }

                const updateOptions = txSession
                    ? { new: true, runValidators: true, session: txSession }
                    : { new: true, runValidators: true };
                return Payment.findByIdAndUpdate(id, update, updateOptions);
            });

            res.json(updatedPayment);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'tahsilat kimliği');
            const payment = await Payment.findByIdAndDelete(id);
            if (!payment) return res.status(404).json({ error: 'Tahsilat kaydı bulunamadı' });
            res.json({ msg: 'Tahsilat kaydı silindi', payment });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    return router;
};
