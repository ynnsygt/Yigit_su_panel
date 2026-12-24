const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    optionalDate
} = require('../utils/validation');
const {
    getBulkSaleDeliveryEvents
} = require('../utils/bulkSaleHelpers');
const { normalizePaymentMethod } = require('../utils/paymentMethods');
const { calculateCustomerDebts, filterDebtOrders } = require('../utils/debtHelpers');
const { withOptionalTransaction } = require('../utils/transaction');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { schemas, validateBody } = require('../validation');

const loadCustomerSources = async ({ Order, Payment, BulkSale }, customerId, session) => {
    const findOptions = session ? { session } : {};
    const [rawOrders, payments, bulkSales] = await Promise.all([
        Order.find({ customerId, status: 'Teslim Edildi' }, null, findOptions).lean(),
        Payment.find({ customerId, writtenOff: { $ne: true } }, null, findOptions).lean(),
        BulkSale
            ? BulkSale.find({ 'customer._id': customerId }, null, findOptions).lean()
            : Promise.resolve([])
    ]);
    return { orders: filterDebtOrders(rawOrders), payments, bulkSales };
};

module.exports = ({ Order, Payment, Customer, BulkSale, Expense }) => {
    const router = express.Router();

    router.post('/manual', validateBody(schemas.manualDebtCreate), async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const fallbackName = requireString(req.body.customerName, 'Müşteri adı');
            const amount = requirePositiveNumber(req.body.amount, 'Borç tutarı');
            const date = optionalDate(req.body.date, 'tarih');
            const description = req.body.description === undefined ? '' : optionalString(req.body.description, 'Açıklama');

            let customerName = fallbackName;
            if (Customer) {
                const customer = await Customer.findById(customerId);
                if (!customer) {
                    throw createHttpError(400, 'Müşteri bulunamadı');
                }
                customerName = customer.name || fallbackName;
            }

            const newDebtRecord = new Order({
                customerName,
                customerId,
                items: [],
                totalAmount: amount,
                status: 'Teslim Edildi',
                paymentMethod: 'Borç',
                note: description,
                date: date || new Date()
            });

            await newDebtRecord.save();
            res.status(201).json(newDebtRecord);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/manual/:id', validateBody(schemas.manualDebtUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'borç kimliği');
            const order = await Order.findById(id);
            if (!order) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });

            if (Array.isArray(order.items) && order.items.length > 0) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları güncellenebilir. Bu bir sipariş kaydıdır.' });
            }

            const nextAmount = req.body.amount !== undefined
                ? requirePositiveNumber(req.body.amount, 'Borç tutarı')
                : order.totalAmount;

            if (order.customerId && req.body.amount !== undefined) {
                const { orders, payments, bulkSales } = await loadCustomerSources({ Order, Payment, BulkSale }, order.customerId);
                const otherOrders = orders.filter((item) => String(item._id) !== String(order._id));
                const debtMap = calculateCustomerDebts(otherOrders, payments, bulkSales);
                const otherDebt = debtMap[String(order.customerId)]?.debt || 0;
                const totalPaid = debtMap[String(order.customerId)]?.paid || 0;
                if (nextAmount + otherDebt < totalPaid) {
                    throw createHttpError(400, 'Bu borca bağlı tahsilatlar bulunduğu için tutar bu seviyeye düşürülemez.');
                }
            }

            if (req.body.amount !== undefined) order.totalAmount = nextAmount;
            if (req.body.description !== undefined) order.note = optionalString(req.body.description, 'Açıklama');
            if (req.body.date !== undefined && req.body.date !== null && req.body.date !== '') {
                const date = optionalDate(req.body.date, 'tarih');
                if (date) order.date = date;
            }

            await order.save();
            res.json(order);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/manual/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'borç kimliği');
            const order = await Order.findById(id);
            if (!order) return res.status(404).json({ error: 'Borç kaydı bulunamadı' });

            if (Array.isArray(order.items) && order.items.length > 0) {
                return res.status(400).json({ error: 'Sadece manuel borç kayıtları silinebilir. Bu bir sipariş kaydıdır.' });
            }

            if (order.customerId) {
                const { orders, payments, bulkSales } = await loadCustomerSources({ Order, Payment, BulkSale }, order.customerId);
                const otherOrders = orders.filter((item) => String(item._id) !== String(order._id));
                const debtMap = calculateCustomerDebts(otherOrders, payments, bulkSales);
                const otherDebt = debtMap[String(order.customerId)]?.debt || 0;
                const totalPaid = debtMap[String(order.customerId)]?.paid || 0;
                if (otherDebt < totalPaid) {
                    throw createHttpError(400, 'Bu borca bağlı tahsilat kayıtları bulunduğu için manuel borç silinemez.');
                }
            }

            await Order.findByIdAndDelete(id);
            res.json({ msg: 'Manuel borç kaydı silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/', async (req, res, next) => {
        try {
            const [rawOrders, payments, customers, bulkSales] = await Promise.all([
                Order.find({ status: 'Teslim Edildi' }).lean(),
                Payment.find({ writtenOff: { $ne: true } }).lean(),
                Customer.find({}).lean(),
                BulkSale ? BulkSale.find({}).lean() : Promise.resolve([])
            ]);
            const debtOrders = filterDebtOrders(rawOrders);
            const debtMap = calculateCustomerDebts(debtOrders, payments, bulkSales);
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
            const { orders, payments, bulkSales } = await loadCustomerSources({ Order, Payment, BulkSale }, customerId);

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

            const formattedBulkSales = (bulkSales || [])
                .filter((bulkSale) => !bulkSale.debtWrittenOff && normalizePaymentMethod(bulkSale.paymentMethod) === 'Borç')
                .flatMap((bulkSale) => getBulkSaleDeliveryEvents(bulkSale)
                    .filter((event) => event.quantity > 0)
                    .map((event) => ({
                        type: 'Toplu Satış',
                        date: event.date,
                        amount: event.quantity * event.unitPrice,
                        description: `${event.quantity}x ${event.productName || 'Ürün'} (Toplu Satış)`,
                        isDebt: true
                    })));

            const formattedPayments = payments.map(p => ({
                _id: p._id,
                type: 'Ödeme',
                date: p.date,
                amount: p.amount,
                description: `Tahsilat (${p.method})`,
                isDebt: false
            }));
            const history = [...formattedOrders, ...formattedBulkSales, ...formattedPayments]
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

                const [customer, rawDebtOrders, payments, bulkSales] = await Promise.all([
                    Customer ? Customer.findById(customerId, null, findOptions) : Promise.resolve(null),
                    Order.find({ customerId, status: 'Teslim Edildi' }, null, findOptions),
                    Payment.find({ customerId, writtenOff: { $ne: true } }, null, findOptions),
                    BulkSale
                        ? BulkSale.find({ 'customer._id': customerId }, null, findOptions)
                        : Promise.resolve([])
                ]);
                const debtOrders = filterDebtOrders(rawDebtOrders);

                const debtMap = calculateCustomerDebts(debtOrders, payments, bulkSales);
                const totalDebt = debtMap[customerId]?.debt || 0;
                const totalPaid = debtMap[customerId]?.paid || 0;
                const remaining = Math.max(0, totalDebt - totalPaid);

                if (remaining <= 0) {
                    throw createHttpError(400, 'Bu müşterinin silinecek borcu bulunmamaktadır.');
                }

                const customerName = customer?.name || debtOrders[0]?.customerName || 'Müşteri';
                const debtBulkSaleIds = (bulkSales || [])
                    .filter((bulkSale) => !bulkSale.debtWrittenOff && normalizePaymentMethod(bulkSale.paymentMethod) === 'Borç')
                    .map((bulkSale) => bulkSale._id);
                let expense = null;
                try {
                    expense = await new Expense({
                        title: `${customerName} - Silinen Borç`,
                        amount: remaining,
                        category: 'Zayi/Fire',
                        date: new Date()
                    }).save(saveOptions);

                    await Payment.updateMany(
                        { customerId, writtenOff: { $ne: true } },
                        {
                            $set: {
                                writtenOff: true,
                                writtenOffAt: new Date(),
                                writeOffExpenseId: expense._id
                            }
                        },
                        writeOptions
                    );

                    if (BulkSale && debtBulkSaleIds.length > 0) {
                        await BulkSale.updateMany(
                            { _id: { $in: debtBulkSaleIds } },
                            {
                                $set: {
                                    debtWrittenOff: true,
                                    debtWrittenOffAt: new Date()
                                }
                            },
                            writeOptions
                        );
                    }

                    if (debtOrders.length > 0) {
                        await Order.deleteMany(
                            { _id: { $in: debtOrders.map(order => order._id) } },
                            writeOptions
                        );
                    }
                } catch (err) {
                    if (!txSession && expense) {
                        await Expense.findByIdAndDelete(expense._id).catch(() => {});
                    }
                    throw err;
                }

                return { remaining, expense, customerName };
            };

            const result = await withOptionalTransaction(Order, applyWriteOff);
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
