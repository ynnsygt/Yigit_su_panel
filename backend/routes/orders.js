const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    optionalDate,
    requireNonNegativeNumber,
    requirePositiveInteger,
    toFiniteNumber
} = require('../utils/validation');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { parseLocalDate, getLocalDateString } = require('../utils/dateHelpers');
const { requirePaymentMethod, normalizePaymentMethod } = require('../utils/paymentMethods');
const { calculateCustomerDebts } = require('../utils/debtHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { schemas, validateBody } = require('../validation');

const ALLOWED_STATUSES = ['Hazırlanıyor', 'Teslim Edildi'];

const parseOrderDateQuery = (value, label, endOfDay) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const date = parseLocalDate(value, endOfDay);
    if (Number.isNaN(date.getTime()) || getLocalDateString(date) !== value) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    return date;
};

const validateOrderItems = (rawItems) => {
    if (!Array.isArray(rawItems)) {
        throw createHttpError(400, 'Sipariş kalemleri dizi olmalıdır');
    }
    return rawItems.map((item) => {
        if (!item || typeof item !== 'object') {
            throw createHttpError(400, 'Geçersiz sipariş kalemi');
        }
        const productId = requireObjectId(item.productId, 'ürün kimliği');
        const quantity = requirePositiveInteger(item.quantity, 'Adet');
        const price = requireNonNegativeNumber(item.price, 'Birim fiyat');
        const productName = typeof item.productName === 'string' && item.productName.trim() !== ''
            ? item.productName.trim()
            : undefined;
        return { productId, productName, quantity, price, total: price * quantity };
    });
};

const buildQtyMap = (items) => (Array.isArray(items) ? items : []).reduce((acc, item) => {
    const productId = item?.productId ? String(item.productId) : null;
    const quantity = toFiniteNumber(item?.quantity);
    if (!productId || quantity === null || quantity <= 0) return acc;
    acc[productId] = (acc[productId] || 0) + quantity;
    return acc;
}, {});

const ensureCustomerExists = async (Customer, customerId, txSession) => {
    if (!Customer) return null;
    const customer = await Customer.findById(customerId, null, txSession ? { session: txSession } : {});
    if (!customer) {
        throw createHttpError(400, 'Müşteri bulunamadı');
    }
    return customer;
};

const decrementStock = async (Product, productId, quantity, txSession) => {
    const findOptions = txSession ? { session: txSession } : {};
    if (typeof Product.findOneAndUpdate === 'function') {
        return Product.findOneAndUpdate(
            { _id: productId, stock: { $gte: quantity } },
            { $inc: { stock: -quantity } },
            { ...findOptions, new: true }
        );
    }
    const product = await Product.findById(productId, null, findOptions);
    if (!product || toFiniteNumber(product.stock) === null || Number(product.stock) < quantity) {
        return null;
    }
    return Product.findByIdAndUpdate(productId, { $inc: { stock: -quantity } }, findOptions);
};

const loadCustomerDebtSnapshot = async ({ Order, Payment }, customerId, excludeOrderId, txSession) => {
    if (!customerId) return { otherDebt: 0, totalPaid: 0 };
    const findOptions = txSession ? { session: txSession } : {};
    const [orders, payments] = await Promise.all([
        Order.find({ customerId, status: 'Teslim Edildi' }, null, findOptions).lean(),
        Payment.find({ customerId, writtenOff: { $ne: true } }, null, findOptions).lean()
    ]);
    const otherOrders = orders.filter((order) => String(order._id) !== String(excludeOrderId));
    const debtMap = calculateCustomerDebts(otherOrders, payments);
    const customerKey = String(customerId);
    return {
        otherDebt: debtMap[customerKey]?.debt || 0,
        totalPaid: debtMap[customerKey]?.paid || 0
    };
};

const ensureDebtAllowsChange = (debtSnapshot, nextDebt) => {
    if (debtSnapshot.otherDebt + nextDebt < debtSnapshot.totalPaid) {
        throw createHttpError(400, 'Bu müşteriye ait tahsilatlar bulunduğu için sipariş tutarı veya ödeme yöntemi bu şekilde değiştirilemez.');
    }
};

module.exports = ({ Order, Product, Customer, Payment }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const query = {};
            const startDate = req.query.startDate;
            const endDate = req.query.endDate;
            const hasStartDate = startDate !== undefined && startDate !== '';
            const hasEndDate = endDate !== undefined && endDate !== '';

            if (hasStartDate !== hasEndDate) {
                throw createHttpError(400, 'Başlangıç ve bitiş tarihi birlikte gönderilmelidir');
            }

            if (hasStartDate) {
                const start = parseOrderDateQuery(startDate, 'başlangıç tarihi', false);
                const end = parseOrderDateQuery(endDate, 'bitiş tarihi', true);
                if (start > end) {
                    throw createHttpError(400, 'Başlangıç tarihi bitiş tarihinden sonra olamaz');
                }
                query.date = { $gte: start, $lte: end };
            }

            const pagination = getPagination(req.query);

            if (pagination) {
                const [orders, total] = await Promise.all([
                    Order.find(query).sort({ date: -1 }).skip(pagination.skip).limit(pagination.limit),
                    Order.countDocuments(query)
                ]);
                return res.json(buildPaginatedResponse(orders, pagination, total));
            }

            const orders = await Order.find(query).sort({ date: -1 });
            res.json(orders);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.get('/last/:customerId', async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.params.customerId, 'müşteri kimliği');
            const last = await Order.findOne({ customerId }).sort({ date: -1 });
            res.json(last);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/', validateBody(schemas.orderCreate), async (req, res, next) => {
        try {
            const customerName = requireString(req.body.customerName, 'Müşteri adı');
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const items = validateOrderItems(req.body.items === undefined ? [] : req.body.items);
            const paymentMethod = req.body.paymentMethod === undefined || req.body.paymentMethod === '-'
                ? '-'
                : requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi');
            const orderDate = req.body.date !== undefined ? optionalDate(req.body.date, 'tarih') : undefined;

            let totalAmount = items.reduce((sum, item) => sum + item.total, 0);
            if (items.length === 0) {
                const providedTotal = toFiniteNumber(req.body.totalAmount);
                totalAmount = providedTotal !== null && providedTotal >= 0 ? providedTotal : 0;
            }

            const applyCreate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};

                await ensureCustomerExists(Customer, customerId, txSession);

                const qtyMap = new Map();
                for (const item of items) {
                    qtyMap.set(item.productId, (qtyMap.get(item.productId) || 0) + item.quantity);
                }

                const productCache = {};
                for (const [productId, requiredQty] of qtyMap.entries()) {
                    const product = await Product.findById(productId, null, findOptions);
                    if (!product) {
                        throw createHttpError(400, `Ürün bulunamadı: ${productId}`);
                    }
                    if (product.stock < requiredQty) {
                        throw createHttpError(400, `${product.name} için stok yetersiz. Mevcut: ${product.stock}, İstenen: ${requiredQty}`);
                    }
                    productCache[productId] = product;
                }

                const finalItems = items.map((item) => ({
                    ...item,
                    productName: item.productName || productCache[item.productId]?.name || '',
                    unitCost: toFiniteNumber(productCache[item.productId]?.unitPrice) || 0
                }));

                const decremented = [];
                try {
                    for (const [productId, requiredQty] of qtyMap.entries()) {
                        const updatedProduct = await decrementStock(Product, productId, requiredQty, txSession);
                        if (!updatedProduct) {
                            const productName = productCache[productId]?.name || productId;
                            throw createHttpError(400, `${productName} için stok yetersiz`);
                        }
                        decremented.push({ productId, requiredQty });
                    }

                    return await new Order({
                        customerName,
                        customerId,
                        items: finalItems,
                        totalAmount,
                        paymentMethod,
                        date: orderDate || new Date()
                    }).save(saveOptions);
                } catch (err) {
                    if (!txSession) {
                        for (const { productId, requiredQty } of decremented) {
                            await Product.findByIdAndUpdate(productId, { $inc: { stock: requiredQty } }).catch(() => {});
                        }
                    }
                    throw err;
                }
            };

            const createdOrder = await withKeyedMutex(`customer:${customerId}`, () => withOptionalTransaction(Order, applyCreate));
            res.json(createdOrder);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.orderUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');
            const previewOrder = await Order.findById(id);
            if (!previewOrder) return res.status(404).json({ error: 'Sipariş bulunamadı' });
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `order:${id}`;

            const bodyUpdate = {};
            if (req.body.customerName !== undefined) bodyUpdate.customerName = requireString(req.body.customerName, 'Müşteri adı');
            if (req.body.customerId !== undefined) bodyUpdate.customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            if (req.body.paymentMethod !== undefined) {
                bodyUpdate.paymentMethod = req.body.paymentMethod === '-'
                    ? '-'
                    : requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi');
            }
            if (req.body.date !== undefined) bodyUpdate.date = optionalDate(req.body.date, 'tarih');
            if (req.body.note !== undefined) bodyUpdate.note = optionalString(req.body.note, 'Not');

            const providedItems = req.body.items === undefined ? undefined : validateOrderItems(req.body.items);
            let providedTotal;
            if (req.body.totalAmount !== undefined) {
                providedTotal = requireNonNegativeNumber(req.body.totalAmount, 'Toplam tutar');
            }

            const applyUpdate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const updateOptions = txSession ? { new: true, session: txSession } : { new: true };

                const existingOrder = await Order.findById(id, null, findOptions);
                if (!existingOrder) {
                    throw createHttpError(404, 'Sipariş bulunamadı');
                }

                if (bodyUpdate.paymentMethod === '-' && existingOrder.status === 'Teslim Edildi') {
                    throw createHttpError(400, 'Teslim edilmiş siparişin ödeme yöntemi boş bırakılamaz');
                }

                if (bodyUpdate.customerId !== undefined) {
                    await ensureCustomerExists(Customer, bodyUpdate.customerId, txSession);
                    const currentCustomerId = existingOrder.customerId ? String(existingOrder.customerId) : '';
                    if (existingOrder.status === 'Teslim Edildi' && bodyUpdate.customerId !== currentCustomerId) {
                        throw createHttpError(400, 'Teslim edilmiş siparişin müşterisi değiştirilemez');
                    }
                }

                const oldItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
                let newItems = providedItems !== undefined ? providedItems : oldItems;

                if (providedItems !== undefined) {
                    const costCache = {};
                    for (const item of newItems) {
                        if (costCache[item.productId] === undefined) {
                            const product = await Product.findById(item.productId, null, findOptions);
                            if (!product) {
                                throw createHttpError(400, `Ürün bulunamadı: ${item.productId}`);
                            }
                            costCache[item.productId] = {
                                unitCost: toFiniteNumber(product.unitPrice) || 0,
                                name: product.name || ''
                            };
                        }
                    }
                    newItems = newItems.map((item) => ({
                        ...item,
                        productName: item.productName || costCache[item.productId]?.name || '',
                        unitCost: costCache[item.productId]?.unitCost || 0
                    }));
                }

                const oldQtyMap = buildQtyMap(oldItems);
                const newQtyMap = buildQtyMap(newItems);
                const allProductIds = new Set([
                    ...Object.keys(oldQtyMap),
                    ...Object.keys(newQtyMap)
                ]);

                const stockChanges = [];
                try {
                    for (const productId of allProductIds) {
                        const delta = (newQtyMap[productId] || 0) - (oldQtyMap[productId] || 0);
                        if (delta === 0) continue;

                        if (delta > 0) {
                            const product = await Product.findById(productId, null, findOptions);
                            if (!product) {
                                throw createHttpError(400, `Ürün bulunamadı: ${productId}`);
                            }
                            if (product.stock < delta) {
                                throw createHttpError(400, `${product.name} için stok yetersiz. Mevcut: ${product.stock}, İstenen: ${delta}`);
                            }
                            const updatedProduct = await decrementStock(Product, productId, delta, txSession);
                            if (!updatedProduct) {
                                throw createHttpError(400, `${product.name} için stok yetersiz`);
                            }
                            stockChanges.push({ productId, delta });
                            continue;
                        }

                        await Product.findByIdAndUpdate(
                            productId,
                            { $inc: { stock: -delta } },
                            findOptions
                        );
                        stockChanges.push({ productId, delta });
                    }

                    const updatePayload = { ...bodyUpdate, items: newItems };
                    if (providedItems !== undefined) {
                        updatePayload.totalAmount = newItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
                    } else if (providedTotal !== undefined) {
                        updatePayload.totalAmount = providedTotal;
                    }
                    if (updatePayload.date === undefined) delete updatePayload.date;

                    if (existingOrder.status === 'Teslim Edildi' && Payment && existingOrder.customerId) {
                        const nextPaymentMethod = updatePayload.paymentMethod !== undefined
                            ? updatePayload.paymentMethod
                            : existingOrder.paymentMethod;
                        const wasDebt = normalizePaymentMethod(existingOrder.paymentMethod) === 'Borç';
                        const willBeDebt = normalizePaymentMethod(nextPaymentMethod) === 'Borç';
                        if (wasDebt || willBeDebt) {
                            const nextTotal = updatePayload.totalAmount !== undefined
                                ? updatePayload.totalAmount
                                : toFiniteNumber(existingOrder.totalAmount) || 0;
                            const debtSnapshot = await loadCustomerDebtSnapshot(
                                { Order, Payment },
                                existingOrder.customerId,
                                id,
                                txSession
                            );
                            ensureDebtAllowsChange(debtSnapshot, willBeDebt ? nextTotal : 0);
                        }
                    }

                    const updatedOrder = await Order.findByIdAndUpdate(id, updatePayload, updateOptions);
                    if (!updatedOrder) {
                        throw createHttpError(404, 'Sipariş bulunamadı');
                    }
                    return updatedOrder;
                } catch (err) {
                    if (!txSession) {
                        for (const { productId, delta } of [...stockChanges].reverse()) {
                            await Product.findByIdAndUpdate(productId, { $inc: { stock: delta } }).catch(() => {});
                        }
                    }
                    throw err;
                }
            };

            const updatedOrder = await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, applyUpdate));
            res.json(updatedOrder);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id/status', validateBody(schemas.orderStatusUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');
            const previewOrder = await Order.findById(id);
            if (!previewOrder) return res.status(404).json({ error: 'Sipariş bulunamadı' });
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `order:${id}`;

            const update = {};
            if (req.body.status !== undefined) {
                const status = requireString(req.body.status, 'Durum');
                if (!ALLOWED_STATUSES.includes(status)) {
                    throw createHttpError(400, 'Geçersiz sipariş durumu');
                }
                update.status = status;
            }
            if (req.body.paymentMethod !== undefined) update.paymentMethod = requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi');
            if (req.body.note !== undefined) update.note = optionalString(req.body.note, 'Not');
            if (Object.keys(update).length === 0) {
                throw createHttpError(400, 'Güncellenecek alan belirtilmedi');
            }

            const updatedOrder = await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const updateOptions = txSession
                    ? { new: true, runValidators: true, session: txSession }
                    : { new: true, runValidators: true };
                const existing = await Order.findById(id, null, findOptions);
                if (!existing) throw createHttpError(404, 'Sipariş bulunamadı');

                const nextStatus = update.status !== undefined ? update.status : existing.status;
                const nextPaymentMethod = update.paymentMethod !== undefined
                    ? update.paymentMethod
                    : existing.paymentMethod;
                if (existing.status !== 'Teslim Edildi' && nextStatus === 'Teslim Edildi' && nextPaymentMethod === '-') {
                    throw createHttpError(400, 'Teslim edilmiş sipariş için ödeme yöntemi seçilmelidir');
                }

                const wasDeliveredDebt = existing.status === 'Teslim Edildi'
                    && normalizePaymentMethod(existing.paymentMethod) === 'Borç';
                const willBeDeliveredDebt = nextStatus === 'Teslim Edildi'
                    && normalizePaymentMethod(nextPaymentMethod) === 'Borç';
                if (existing.customerId && (wasDeliveredDebt || willBeDeliveredDebt)) {
                    const debtSnapshot = await loadCustomerDebtSnapshot(
                        { Order, Payment },
                        existing.customerId,
                        id,
                        txSession
                    );
                    const nextDebt = willBeDeliveredDebt ? (toFiniteNumber(existing.totalAmount) || 0) : 0;
                    ensureDebtAllowsChange(debtSnapshot, nextDebt);
                }

                return Order.findByIdAndUpdate(id, update, updateOptions);
            }));
            if (!updatedOrder) return res.status(404).json({ error: 'Sipariş bulunamadı' });
            res.json(updatedOrder);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');
            const previewOrder = await Order.findById(id);
            if (!previewOrder) return res.status(404).json({ error: 'Sipariş bulunamadı' });
            const lockKey = previewOrder.customerId ? `customer:${previewOrder.customerId}` : `order:${id}`;

            await withKeyedMutex(lockKey, () => withOptionalTransaction(Order, async (session) => {
                const findOptions = session ? { session } : {};
                const updateOptions = session ? { session } : {};

                const order = await Order.findById(id, null, findOptions);
                if (!order) {
                    throw createHttpError(404, 'Sipariş bulunamadı');
                }

                if (order.status === 'Teslim Edildi' && order.customerId) {
                    const debtSnapshot = await loadCustomerDebtSnapshot(
                        { Order, Payment },
                        order.customerId,
                        id,
                        session
                    );
                    if (debtSnapshot.otherDebt < debtSnapshot.totalPaid) {
                        throw createHttpError(400, 'Bu siparişe bağlı tahsilat kayıtları bulunduğu için sipariş silinemez.');
                    }
                }

                const items = Array.isArray(order.items) ? order.items : [];
                const restored = [];
                try {
                    for (const item of items) {
                        if (!item?.productId) continue;
                        const quantity = toFiniteNumber(item.quantity);
                        if (quantity === null || quantity <= 0) continue;
                        await Product.findByIdAndUpdate(
                            item.productId,
                            { $inc: { stock: quantity } },
                            updateOptions
                        );
                        restored.push({ productId: item.productId, quantity });
                    }

                    await Order.findByIdAndDelete(id, updateOptions);
                } catch (err) {
                    if (!session) {
                        for (const { productId, quantity } of [...restored].reverse()) {
                            await Product.findByIdAndUpdate(productId, { $inc: { stock: -quantity } }).catch(() => {});
                        }
                    }
                    throw err;
                }
            }));
            res.json({ msg: 'Silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
