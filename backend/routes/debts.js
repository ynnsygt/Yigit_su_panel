const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    optionalDate,
    ensureNotFutureDate,
    toFiniteNumber
} = require('../utils/validation');
const { calculateCustomerDebts, filterDebtOrders, isManualDebtOrder, loadDebtSummary, buildDebtLedger, syncCustomerPaymentAllocations } = require('../utils/debtHelpers');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { softDeleteDocument, isDeleted } = require('../utils/softDelete');
const { recordChange } = require('../utils/changeLog');
const { recordStockMovement } = require('../utils/stockLedger');
const { schemas, validateBody } = require('../validation');

const loadCustomerSources = async ({ Order, Payment }, customerId, session) => {
    const findOptions = session ? { session } : {};
    const [rawOrders, payments] = await Promise.all([
        Order.find({ customerId, isDeleted: { $ne: true } }, null, findOptions).lean(),
        Payment.find({
            customerId,
            writtenOff: { $ne: true },
            refunded: { $ne: true },
            isDeleted: { $ne: true }
        }, null, findOptions).lean()
    ]);
    return { orders: filterDebtOrders(rawOrders), payments };
};

const parseDebtDate = (value) => {
    const date = optionalDate(value, 'tarih');
    return ensureNotFutureDate(date, 'Borç tarihi');
};

module.exports = ({ Order, Payment, Customer, Expense, Product, StockMovement, ChangeLog }) => {
    const router = express.Router();

    router.post('/manual', validateBody(schemas.manualDebtCreate), async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const fallbackName = requireString(req.body.customerName, 'Müşteri adı');
            const amount = roundMoney(requirePositiveNumber(req.body.amount, 'Borç tutarı'));
            if (amount <= 0) {
                throw createHttpError(400, 'Borç tutarı pozitif bir sayı olmalıdır');
            }
            const date = req.body.date !== undefined ? parseDebtDate(req.body.date) : undefined;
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
                    isManualDebt: true,
                    note: description,
                    date: date || new Date()
                });

                const saved = await record.save(saveOptions);
                await recordChange({
                    ChangeLog,
                    entityType: 'Order',
                    entityId: saved?._id || record._id,
                    action: 'manual_debt_create',
                    before: null,
                    after: saved || record,
                    session: txSession,
                    requestId: req.requestId
                });
                return saved || record;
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
            if (!previewOrder || isDeleted(previewOrder)) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });
            if (!isManualDebtOrder(previewOrder)) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları güncellenebilir. Bu bir sipariş kaydıdır.' });
            }
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `debt:${id}`;

            const order = await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};
                const existing = await Order.findById(id, null, findOptions);
                if (!existing || isDeleted(existing)) throw createHttpError(404, 'Borç kaydı bulunamadı');
                if (!isManualDebtOrder(existing)) {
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

                const before = typeof existing.toObject === 'function' ? existing.toObject() : { ...existing };
                if (req.body.amount !== undefined) existing.totalAmount = nextAmount;
                if (req.body.description !== undefined) existing.note = optionalString(req.body.description, 'Açıklama');
                if (req.body.date !== undefined && req.body.date !== null && req.body.date !== '') {
                    const date = parseDebtDate(req.body.date);
                    if (date) existing.date = date;
                }

                const saved = await existing.save(saveOptions);
                await recordChange({
                    ChangeLog,
                    entityType: 'Order',
                    entityId: id,
                    action: 'manual_debt_update',
                    before,
                    after: saved || existing,
                    session: txSession,
                    requestId: req.requestId
                });
                if (req.body.amount !== undefined && existing.customerId) {
                    await syncCustomerPaymentAllocations({
                        Order,
                        Payment,
                        customerId: existing.customerId,
                        session: txSession
                    });
                }
                return saved || existing;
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
            if (!previewOrder || isDeleted(previewOrder)) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });
            if (!isManualDebtOrder(previewOrder)) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları silinebilir. Bu bir sipariş kaydıdır.' });
            }
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `debt:${id}`;

            await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const order = await Order.findById(id, null, findOptions);
                if (!order || isDeleted(order)) throw createHttpError(404, 'Borç kaydı bulunamadı');
                if (!isManualDebtOrder(order)) {
                    throw createHttpError(400, 'Sadece manuel borç kayıtları silinebilir. Bu bir sipariş kaydıdır.');
                }

                if (order.customerId) {
                    const { orders, payments } = await loadCustomerSources({ Order, Payment }, order.customerId, txSession);
                    const otherOrders = orders.filter((item) => String(item._id) !== String(order._id));
                    const debtMap = calculateCustomerDebts(otherOrders, payments);
                    const otherDebt = debtMap[String(order.customerId)]?.debt || 0;
                    const totalPaid = debtMap[String(order.customerId)]?.paid || 0;
                    if (otherDebt < totalPaid) {
                        throw createHttpError(400, 'Bu borca bağlı tahsilat kayıtları bulunduğu için manuel borç silinemez.');
                    }
                }

                const deleted = await softDeleteDocument(Order, id, {
                    reason: 'Manuel borç silindi',
                    session: txSession,
                    returnDocument: 'after'
                });
                await recordChange({
                    ChangeLog,
                    entityType: 'Order',
                    entityId: id,
                    action: 'manual_debt_delete',
                    before: order,
                    after: deleted || { ...order, isDeleted: true },
                    session: txSession,
                    requestId: req.requestId
                });
                if (order.customerId) {
                    await syncCustomerPaymentAllocations({
                        Order,
                        Payment,
                        customerId: order.customerId,
                        session: txSession
                    });
                }
            }));
            res.json({ msg: 'Manuel borç kaydı silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/', async (req, res, next) => {
        try {
            const [debtSummary, customers] = await Promise.all([
                loadDebtSummary({ Order, Payment }),
                Customer.find({}).lean()
            ]);
            let debtMap;
            if (debtSummary) {
                debtMap = debtSummary.debtsByCustomer;
            } else {
                const [rawOrders, payments] = await Promise.all([
                    Order.find({ isDeleted: { $ne: true } }).lean(),
                    Payment.find({ writtenOff: { $ne: true }, refunded: { $ne: true }, isDeleted: { $ne: true } }).lean()
                ]);
                debtMap = calculateCustomerDebts(filterDebtOrders(rawOrders), payments);
            }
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
                const manual = isManualDebtOrder(o);
                return {
                    type: manual ? 'Devir/Manuel Borç' : 'Sipariş',
                    date: o.date,
                    amount: o.totalAmount,
                    description: manual ? (o.note || 'Manuel Borç Girişi') : items.map(i => `${i.quantity}x ${i.productName}`).join(', '),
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
                    Order.find({ customerId, isDeleted: { $ne: true } }, null, findOptions),
                    Payment.find({
                        customerId,
                        writtenOff: { $ne: true },
                        refunded: { $ne: true },
                        isDeleted: { $ne: true }
                    }, null, findOptions)
                ]);
                const debtOrders = filterDebtOrders(rawDebtOrders);
                const ledger = buildDebtLedger(debtOrders, payments);
                const totalDebt = ledger.debtsByCustomer[customerId]?.debt || 0;
                const totalPaid = ledger.debtsByCustomer[customerId]?.paid || 0;
                const remaining = Math.max(0, totalDebt - totalPaid);

                if (remaining <= 0) {
                    throw createHttpError(400, 'Bu müşterinin silinecek borcu bulunmamaktadır.');
                }

                const customerName = customer?.name || debtOrders[0]?.customerName || 'Müşteri';
                const paymentIds = payments.map((payment) => payment._id).filter(Boolean);
                const stockRestoreMap = {};
                debtOrders.forEach((order) => {
                    (Array.isArray(order.items) ? order.items : []).forEach((item) => {
                        const productId = item?.productId ? String(item.productId) : null;
                        const quantity = toFiniteNumber(item?.quantity);
                        if (!productId || quantity === null || quantity <= 0) return;
                        stockRestoreMap[productId] = (stockRestoreMap[productId] || 0) + quantity;
                    });
                });

                let refundExpense = null;
                let paymentsRefunded = false;
                let ordersCancelled = false;
                const restoredProducts = [];
                try {
                    if (totalPaid > 0) {
                        refundExpense = await new Expense({
                            title: `${customerName} - Tahsilat İadesi`,
                            amount: totalPaid,
                            category: 'İade',
                            date: new Date()
                        }).save(saveOptions);
                    }

                    if (paymentIds.length > 0 && typeof Payment.updateMany === 'function') {
                        await Payment.updateMany(
                            { _id: { $in: paymentIds }, writtenOff: { $ne: true }, refunded: { $ne: true } },
                            {
                                $set: {
                                    refunded: true,
                                    refundedAt: new Date(),
                                    refundExpenseId: refundExpense?._id
                                }
                            },
                            writeOptions
                        );
                        paymentsRefunded = true;
                    }

                    if (Product && Object.keys(stockRestoreMap).length > 0) {
                        for (const [productId, quantity] of Object.entries(stockRestoreMap)) {
                            const beforeProduct = await Product.findById(productId, null, findOptions).catch(() => null);
                            const updated = await Product.findByIdAndUpdate(
                                productId,
                                { $inc: { stock: quantity } },
                                txSession
                                    ? { returnDocument: 'after', session: txSession }
                                    : { returnDocument: 'after' }
                            );
                            if (updated) restoredProducts.push({ productId, quantity });
                            const newStock = toFiniteNumber(updated?.stock);
                            const previousStock = beforeProduct
                                ? toFiniteNumber(beforeProduct.stock)
                                : (newStock !== null ? roundMoney(newStock - quantity) : null);
                            await recordStockMovement({
                                StockMovement,
                                productId,
                                productName: updated?.name || beforeProduct?.name || '',
                                type: 'writeoff_return',
                                quantityDelta: quantity,
                                previousStock,
                                newStock: newStock !== null ? roundMoney(newStock) : (previousStock !== null ? roundMoney(previousStock + quantity) : null),
                                reason: 'Borç silme - satış iptali stok iadesi',
                                session: txSession
                            });
                        }
                    }

                    if (debtOrders.length > 0 && typeof Order.updateMany === 'function') {
                        const orderIds = debtOrders.map((order) => order._id).filter(Boolean);
                        await Order.updateMany(
                            { _id: { $in: orderIds } },
                            {
                                $set: {
                                    isDeleted: true,
                                    deletedAt: new Date(),
                                    deletionReason: 'Borç silindi - satış iptal edildi'
                                }
                            },
                            writeOptions
                        );
                        ordersCancelled = true;
                        for (const order of debtOrders) {
                            await recordChange({
                                ChangeLog,
                                entityType: 'Order',
                                entityId: order._id,
                                action: 'writeoff_cancel',
                                before: order,
                                after: { ...(typeof order.toObject === 'function' ? order.toObject() : order), isDeleted: true },
                                session: txSession,
                                requestId: req.requestId
                            });
                        }
                    }
                } catch (err) {
                    if (!txSession) {
                        if (ordersCancelled) {
                            const orderIds = debtOrders.map((order) => order._id).filter(Boolean);
                            await Order.updateMany(
                                { _id: { $in: orderIds } },
                                { $set: { isDeleted: false, deletedAt: null, deletionReason: '' } }
                            ).catch(() => {});
                        }
                        if (paymentsRefunded && paymentIds.length > 0 && typeof Payment.updateMany === 'function') {
                            await Payment.updateMany(
                                { _id: { $in: paymentIds } },
                                {
                                    $set: { refunded: false, refundedAt: null },
                                    $unset: { refundExpenseId: 1 }
                                }
                            ).catch(() => {});
                        }
                        for (const { productId, quantity } of restoredProducts) {
                            if (Product) {
                                await Product.findByIdAndUpdate(productId, { $inc: { stock: -quantity } }).catch(() => {});
                            }
                        }
                        if (refundExpense) {
                            await Expense.findByIdAndDelete(refundExpense._id).catch(() => {});
                        }
                    }
                    throw err;
                }

                return {
                    totalDebt,
                    totalPaid,
                    remaining,
                    refundedAmount: totalPaid,
                    refundExpense,
                    customerName
                };
            };

            const result = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Order, applyWriteOff));
            res.json({
                msg: 'Borç silindi: satış iptal edildi, stok iade edildi, tahsilatlar iade olarak işaretlendi',
                writtenOffAmount: result.totalDebt,
                refundedAmount: result.refundedAmount,
                expense: result.refundExpense,
                refundExpense: result.refundExpense
            });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
