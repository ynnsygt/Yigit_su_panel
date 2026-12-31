const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    optionalDate
} = require('../utils/validation');
const { calculateCustomerDebts, filterDebtOrders } = require('../utils/debtHelpers');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { schemas, validateBody } = require('../validation');

const loadCustomerSources = async ({ Order, Payment }, customerId, session) => {
    const findOptions = session ? { session } : {};
    const [rawOrders, payments] = await Promise.all([
        Order.find({ customerId, status: 'Teslim Edildi' }, null, findOptions).lean(),
        Payment.find({ customerId, writtenOff: { $ne: true } }, null, findOptions).lean()
    ]);
    return { orders: filterDebtOrders(rawOrders), payments };
};

module.exports = ({ Order, Payment, Customer, Expense }) => {
    const router = express.Router();

    router.post('/manual', validateBody(schemas.manualDebtCreate), async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const fallbackName = requireString(req.body.customerName, 'Müşteri adı');
            const amount = roundMoney(requirePositiveNumber(req.body.amount, 'Borç tutarı'));
            if (amount <= 0) {
                throw createHttpError(400, 'Borç tutarı pozitif bir sayı olmalıdır');
            }
            const date = optionalDate(req.body.date, 'tarih');
            const description = req.body.description === undefined ? '' : optionalString(req.body.description, 'Açıklama');

            const newDebtRecord = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Order, async (txSession) => {
                const saveOptions = txSession ? { session: txSession } : {};
                let customerName = fallbackName;
                if (Customer) {
                    const customer = await Customer.findById(customerId, null, saveOptions);
                    if (!customer) {
                        throw createHttpError(400, 'Müşteri bulunamadı');
                    }
                    customerName = customer.name || fallbackName;
                }

                const record = new Order({
                    customerName,
                    customerId,
                    items: [],
                    totalAmount: amount,
                    status: 'Teslim Edildi',
                    paymentMethod: 'Borç',
                    note: description,
                    date: date || new Date()
                });

                await record.save(saveOptions);
                return record;
            }));
            res.status(201).json(newDebtRecord);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/manual/:id', validateBody(schemas.manualDebtUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'borç kimliği');
            const previewOrder = await Order.findById(id);
            if (!previewOrder) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });
            if (Array.isArray(previewOrder.items) && previewOrder.items.length > 0) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları güncellenebilir. Bu bir sipariş kaydıdır.' });
            }
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `debt:${id}`;

            const order = await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};
                const existing = await Order.findById(id, null, findOptions);
                if (!existing) throw createHttpError(404, 'Borç kaydı bulunamadı');
                if (Array.isArray(existing.items) && existing.items.length > 0) {
                    throw createHttpError(400, 'Sadece manuel borç kayıtları güncellenebilir. Bu bir sipariş kaydıdır.');
                }

                const nextAmount = req.body.amount !== undefined
                    ? roundMoney(requirePositiveNumber(req.body.amount, 'Borç tutarı'))
                    : existing.totalAmount;
                if (req.body.amount !== undefined && nextAmount <= 0) {
                    throw createHttpError(400, 'Borç tutarı pozitif bir sayı olmalıdır');
                }

                if (existing.customerId && req.body.amount !== undefined) {
                    const { orders, payments } = await loadCustomerSources({ Order, Payment }, existing.customerId, txSession);
                    const otherOrders = orders.filter((item) => String(item._id) !== String(existing._id));
                    const debtMap = calculateCustomerDebts(otherOrders, payments);
                    const otherDebt = debtMap[String(existing.customerId)]?.debt || 0;
                    const totalPaid = debtMap[String(existing.customerId)]?.paid || 0;
                    if (nextAmount + otherDebt < totalPaid) {
                        throw createHttpError(400, 'Bu borca bağlı tahsilatlar bulunduğu için tutar bu seviyeye düşürülemez.');
                    }
                }

                if (req.body.amount !== undefined) existing.totalAmount = nextAmount;
                if (req.body.description !== undefined) existing.note = optionalString(req.body.description, 'Açıklama');
                if (req.body.date !== undefined && req.body.date !== null && req.body.date !== '') {
                    const date = optionalDate(req.body.date, 'tarih');
                    if (date) existing.date = date;
                }

                await existing.save(saveOptions);
                return existing;
            }));
            res.json(order);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/manual/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'borç kimliği');
            const previewOrder = await Order.findById(id);
            if (!previewOrder) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });
            if (Array.isArray(previewOrder.items) && previewOrder.items.length > 0) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları silinebilir. Bu bir sipariş kaydıdır.' });
            }
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `debt:${id}`;

            await withKeyedMutex(lockKey, async () => {
                const order = await Order.findById(id);
                if (!order) throw createHttpError(404, 'Borç kaydı bulunamadı');
                if (Array.isArray(order.items) && order.items.length > 0) {
                    throw createHttpError(400, 'Sadece manuel borç kayıtları silinebilir. Bu bir sipariş kaydıdır.');
                }

                if (order.customerId) {
                    const { orders, payments } = await loadCustomerSources({ Order, Payment }, order.customerId);
                    const otherOrders = orders.filter((item) => String(item._id) !== String(order._id));
                    const debtMap = calculateCustomerDebts(otherOrders, payments);
                    const otherDebt = debtMap[String(order.customerId)]?.debt || 0;
                    const totalPaid = debtMap[String(order.customerId)]?.paid || 0;
                    if (otherDebt < totalPaid) {
                        throw createHttpError(400, 'Bu borca bağlı tahsilat kayıtları bulunduğu için manuel borç silinemez.');
                    }
                }

                await Order.findByIdAndDelete(id);
            });
            res.json({ msg: 'Manuel borç kaydı silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/', async (req, res, next) => {
        try {
            const [rawOrders, payments, customers] = await Promise.all([
                Order.find({ status: 'Teslim Edildi' }).lean(),
                Payment.find({ writtenOff: { $ne: true } }).lean(),
                Customer.find({}).lean()
            ]);
            const debtOrders = filterDebtOrders(rawOrders);
            const debtMap = calculateCustomerDebts(debtOrders, payments);
            let debtList = customers.map(cust => {
                const remaining = debtMap[String(cust._id)]?.remaining || 0;
                if (remaining > 0) {
                    return { _id: cust._id, name: cust.name, phone: cust.phone, totalDebt: remaining };
                }
                return null;
            }).filter(item => item !== null);

            const totalReceivable = debtList.reduce((sum, item) => sum + item.totalDebt, 0);
            const search = typeof req.query.search === 'string' ? req.query.search.trim().toLocaleLowerCase('tr-TR') : '';
            if (search) {
                debtList = debtList.filter((item) => `${item.name || ''} ${item.phone || ''}`
                    .toLocaleLowerCase('tr-TR')
                    .includes(search));
            }
            const filteredReceivable = debtList.reduce((sum, item) => sum + item.totalDebt, 0);

            const pagination = getPagination(req.query);
            if (pagination) {
                const paged = debtList.slice(pagination.skip, pagination.skip + pagination.limit);
                return res.json({
                    ...buildPaginatedResponse(paged, pagination, debtList.length),
                    totalReceivable,
                    filteredReceivable
                });
            }

            res.json(debtList);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/detail/:customerId', async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.params.customerId, 'müşteri kimliği');
            const { orders, payments } = await loadCustomerSources({ Order, Payment }, customerId);

            const formattedOrders = orders.map(o => {
                const items = Array.isArray(o.items) ? o.items : [];
                return {
                    type: items.length === 0 ? 'Devir/Manuel Borç' : 'Sipariş',
                    date: o.date,
                    amount: o.totalAmount,
                    description: items.length === 0 ? (o.note || 'Manuel Borç Girişi') : items.map(i => `${i.quantity}x ${i.productName}`).join(', '),
                    isDebt: true
                };
            });

            const formattedPayments = payments.map(p => ({
                _id: p._id,
                type: 'Ödeme',
                date: p.date,
                amount: p.amount,
                description: `Tahsilat (${p.method})`,
                isDebt: false
            }));
            const history = [...formattedOrders, ...formattedPayments]
                .sort((a, b) => new Date(a.date) - new Date(b.date));
            res.json(history);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:customerId', async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.params.customerId, 'müşteri kimliği');

            const applyWriteOff = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};
                const writeOptions = txSession ? { session: txSession } : {};

                const [customer, rawDebtOrders, payments] = await Promise.all([
                    Customer ? Customer.findById(customerId, null, findOptions) : Promise.resolve(null),
                    Order.find({ customerId, status: 'Teslim Edildi' }, null, findOptions),
                    Payment.find({ customerId, writtenOff: { $ne: true } }, null, findOptions)
                ]);
                const debtOrders = filterDebtOrders(rawDebtOrders);

                const debtMap = calculateCustomerDebts(debtOrders, payments);
                const totalDebt = debtMap[customerId]?.debt || 0;
                const totalPaid = debtMap[customerId]?.paid || 0;
                const remaining = Math.max(0, totalDebt - totalPaid);

                if (remaining <= 0) {
                    throw createHttpError(400, 'Bu müşterinin silinecek borcu bulunmamaktadır.');
                }

                const customerName = customer?.name || debtOrders[0]?.customerName || 'Müşteri';
                const paymentIds = payments.map((payment) => payment._id);
                let expense = null;
                let paymentsUpdated = false;
                let ordersDeleted = false;
                try {
                    expense = await new Expense({
                        title: `${customerName} - Silinen Borç`,
                        amount: remaining,
                        category: 'Zayi/Fire',
                        date: new Date()
                    }).save(saveOptions);

                    if (paymentIds.length > 0) {
                        await Payment.updateMany(
                            { _id: { $in: paymentIds }, writtenOff: { $ne: true } },
                            {
                                $set: {
                                    writtenOff: true,
                                    writtenOffAt: new Date(),
                                    writeOffExpenseId: expense._id
                                }
                            },
                            writeOptions
                        );
                        paymentsUpdated = true;
                    }

                    if (debtOrders.length > 0) {
                        await Order.deleteMany(
                            { _id: { $in: debtOrders.map(order => order._id) } },
                            writeOptions
                        );
                        ordersDeleted = true;
                    }
                } catch (err) {
                    if (!txSession) {
                        if (ordersDeleted && typeof Order.insertMany === 'function') {
                            const docs = debtOrders.map((order) => (typeof order.toObject === 'function' ? order.toObject() : order));
                            await Order.insertMany(docs).catch(() => {});
                        }
                        if (paymentsUpdated && paymentIds.length > 0) {
                            await Payment.updateMany(
                                { _id: { $in: paymentIds } },
                                {
                                    $set: { writtenOff: false },
                                    $unset: { writtenOffAt: 1, writeOffExpenseId: 1 }
                                }
                            ).catch(() => {});
                        }
                        if (expense) {
                            await Expense.findByIdAndDelete(expense._id).catch(() => {});
                        }
                    }
                    throw err;
                }

                return { remaining, expense, customerName };
            };

            const result = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Order, applyWriteOff));
            res.json({
                msg: 'Müşterinin borcu silindi ve gider kaydedildi (ödeme geçmişi korundu)',
                writtenOffAmount: result.remaining,
                expense: result.expense
            });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
