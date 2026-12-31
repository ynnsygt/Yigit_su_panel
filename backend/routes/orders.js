const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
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
const { roundMoney } = require('../utils/money');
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
        const price = roundMoney(requireNonNegativeNumber(item.price, 'Birim fiyat'));
        const productName = typeof item.productName === 'string' && item.productName.trim() !== ''
            ? item.productName.trim()
            : undefined;
        return { productId, productName, quantity, price, total: roundMoney(price * quantity) };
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
            { ...findOptions, returnDocument: 'after' }
        );
    }
    const product = await Product.findById(productId, null, findOptions);
    if (!product || toFiniteNumber(product.stock) === null || Number(product.stock) < quantity) {
        return null;
    }
    return Product.findByIdAndUpdate(productId, { $inc: { stock: -quantity } }, findOptions);
};

const loadProductSnapshotMap = async (Product, items, findOptions = {}) => {
    const cache = {};
    for (const item of items || []) {
        const productId = item?.productId ? String(item.productId) : null;
        if (!productId || cache[productId]) continue;
        const product = await Product.findById(productId, null, findOptions);
        if (!product) {
            throw createHttpError(400, `Ürün bulunamadı: ${productId}`);
        }
        cache[productId] = {
            name: product.name || '',
            unitCost: roundMoney(toFiniteNumber(product.unitPrice) || 0),
            stock: toFiniteNumber(product.stock)
        };
    }
    return cache;
};

const applyProductSnapshots = (items, cache = {}) => (items || []).map((item) => {
    const plain = item && typeof item.toObject === 'function' ? item.toObject() : item;
    const productId = plain?.productId ? String(plain.productId) : null;
    const info = productId ? cache[productId] : null;
    return {
        ...plain,
        productName: plain?.productName || info?.name || '',
        unitCost: info ? info.unitCost : roundMoney(toFiniteNumber(plain?.unitCost) || 0)
    };
});

const reverseStockChanges = async (Product, stockChanges, txSession) => {
    if (txSession) return;
    for (const { productId, delta } of [...stockChanges].reverse()) {
        await Product.findByIdAndUpdate(productId, { $inc: { stock: delta } }).catch(() => {});
    }
};

const applyStockDeltas = async (Product, oldItems, newItems, txSession, productCache = {}) => {
    const oldQtyMap = buildQtyMap(oldItems);
    const newQtyMap = buildQtyMap(newItems);
    const allProductIds = new Set([
        ...Object.keys(oldQtyMap),
        ...Object.keys(newQtyMap)
    ]);
    const findOptions = txSession ? { session: txSession } : {};
    const stockChanges = [];
    try {
        for (const productId of allProductIds) {
            const delta = (newQtyMap[productId] || 0) - (oldQtyMap[productId] || 0);
            if (delta === 0) continue;

            if (delta > 0) {
                let info = productCache[productId];
                if (!info) {
                    const product = await Product.findById(productId, null, findOptions);
                    if (!product) {
                        throw createHttpError(400, `Ürün bulunamadı: ${productId}`);
                    }
                    info = {
                        name: product.name || productId,
                        stock: toFiniteNumber(product.stock)
                    };
                }
                if (info.stock !== null && info.stock !== undefined && Number(info.stock) < delta) {
                    throw createHttpError(400, `${info.name || productId} için stok yetersiz. Mevcut: ${info.stock}, İstenen: ${delta}`);
                }
                const updatedProduct = await decrementStock(Product, productId, delta, txSession);
                if (!updatedProduct) {
                    throw createHttpError(400, `${info.name || productId} için stok yetersiz`);
                }
                stockChanges.push({ productId, delta });
                continue;
            }

            await Product.findByIdAndUpdate(productId, { $inc: { stock: -delta } }, findOptions);
            stockChanges.push({ productId, delta });
        }
    } catch (err) {
        await reverseStockChanges(Product, stockChanges, txSession);
        throw err;
    }
    return stockChanges;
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

    router.post('/', validateBody(schemas.orderCreate), async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const fallbackCustomerName = typeof req.body.customerName === 'string' ? req.body.customerName.trim() : '';
            const items = validateOrderItems(req.body.items === undefined ? [] : req.body.items);
            const paymentMethod = req.body.paymentMethod === undefined || req.body.paymentMethod === '-'
                ? '-'
                : requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi');
            const note = req.body.note === undefined ? '' : optionalString(req.body.note, 'Not');

            let totalAmount = roundMoney(items.reduce((sum, item) => sum + item.total, 0));
            if (items.length === 0) {
                const providedTotal = toFiniteNumber(req.body.totalAmount);
                totalAmount = providedTotal !== null && providedTotal >= 0 ? roundMoney(providedTotal) : 0;
            }

            const applyCreate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};

                const customer = await ensureCustomerExists(Customer, customerId, txSession);
                const customerName = customer?.name?.trim() || fallbackCustomerName;
                if (!customerName) {
                    throw createHttpError(400, 'Müşteri adı zorunludur');
                }

                const productCache = await loadProductSnapshotMap(Product, items, findOptions);
                const finalItems = applyProductSnapshots(items, productCache);

                return await new Order({
                    customerName,
                    customerId,
                    items: finalItems,
                    totalAmount,
                    paymentMethod,
                    note,
                    date: new Date()
                }).save(saveOptions);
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
            if (req.body.note !== undefined) bodyUpdate.note = optionalString(req.body.note, 'Not');

            const providedItems = req.body.items === undefined ? undefined : validateOrderItems(req.body.items);
            let providedTotal;
            if (req.body.totalAmount !== undefined) {
                providedTotal = roundMoney(requireNonNegativeNumber(req.body.totalAmount, 'Toplam tutar'));
            }

            const applyUpdate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const updateOptions = txSession ? { returnDocument: 'after', session: txSession } : { returnDocument: 'after' };

                const existingOrder = await Order.findById(id, null, findOptions);
                if (!existingOrder) {
                    throw createHttpError(404, 'Sipariş bulunamadı');
                }

                if (bodyUpdate.paymentMethod === '-' && existingOrder.status === 'Teslim Edildi') {
                    throw createHttpError(400, 'Teslim edilmiş siparişin ödeme yöntemi boş bırakılamaz');
                }

                const targetCustomerId = bodyUpdate.customerId !== undefined
                    ? bodyUpdate.customerId
                    : (existingOrder.customerId ? String(existingOrder.customerId) : undefined);
                if (bodyUpdate.customerId !== undefined) {
                    const currentCustomerId = existingOrder.customerId ? String(existingOrder.customerId) : '';
                    if (existingOrder.status === 'Teslim Edildi' && bodyUpdate.customerId !== currentCustomerId) {
                        throw createHttpError(400, 'Teslim edilmiş siparişin müşterisi değiştirilemez');
                    }
                }
                const targetCustomer = targetCustomerId
                    ? await ensureCustomerExists(Customer, targetCustomerId, txSession)
                    : null;
                if (targetCustomer?.name) {
                    bodyUpdate.customerName = targetCustomer.name;
                } else if (bodyUpdate.customerName !== undefined) {
                    bodyUpdate.customerName = requireString(bodyUpdate.customerName, 'Müşteri adı');
                }

                const oldItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
                let newItems = providedItems !== undefined ? providedItems : oldItems;
                let productCache = {};

                if (providedItems !== undefined) {
                    productCache = await loadProductSnapshotMap(Product, newItems, findOptions);
                    newItems = applyProductSnapshots(newItems, productCache);
                }

                let stockChanges = [];
                try {
                    if (providedItems !== undefined && existingOrder.status === 'Teslim Edildi') {
                        stockChanges = await applyStockDeltas(Product, oldItems, newItems, txSession, productCache);
                    }

                    const updatePayload = { ...bodyUpdate, items: newItems };
                    if (providedItems !== undefined) {
                        updatePayload.totalAmount = roundMoney(newItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0));
                    } else if (providedTotal !== undefined) {
                        updatePayload.totalAmount = providedTotal;
                    }

                    if (existingOrder.status === 'Teslim Edildi' && Payment && existingOrder.customerId) {
                        const nextPaymentMethod = updatePayload.paymentMethod !== undefined
                            ? updatePayload.paymentMethod
                            : existingOrder.paymentMethod;
                        const wasDebt = normalizePaymentMethod(existingOrder.paymentMethod) === 'Borç';
                        const willBeDebt = normalizePaymentMethod(nextPaymentMethod) === 'Borç';
                        if (wasDebt || willBeDebt) {
                            const nextTotal = updatePayload.totalAmount !== undefined
                                ? updatePayload.totalAmount
                                : roundMoney(toFiniteNumber(existingOrder.totalAmount) || 0);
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
                    await reverseStockChanges(Product, stockChanges, txSession);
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
                    ? { returnDocument: 'after', runValidators: true, session: txSession }
                    : { returnDocument: 'after', runValidators: true };
                const existing = await Order.findById(id, null, findOptions);
                if (!existing) throw createHttpError(404, 'Sipariş bulunamadı');

                const nextStatus = update.status !== undefined ? update.status : existing.status;
                const nextPaymentMethod = update.paymentMethod !== undefined
                    ? update.paymentMethod
                    : existing.paymentMethod;
                if (existing.status !== 'Teslim Edildi' && nextStatus === 'Teslim Edildi' && nextPaymentMethod === '-') {
                    throw createHttpError(400, 'Teslim edilmiş sipariş için ödeme yöntemi seçilmelidir');
                }

                const wasDelivered = existing.status === 'Teslim Edildi';
                const willBeDelivered = nextStatus === 'Teslim Edildi';
                const wasDeliveredDebt = wasDelivered
                    && normalizePaymentMethod(existing.paymentMethod) === 'Borç';
                const willBeDeliveredDebt = willBeDelivered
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

                const items = Array.isArray(existing.items) ? existing.items : [];
                const updatePayload = { ...update };
                let stockChanges = [];
                try {
                    if (!wasDelivered && willBeDelivered && items.length > 0) {
                        const productCache = await loadProductSnapshotMap(Product, items, findOptions);
                        updatePayload.items = applyProductSnapshots(items, productCache);
                        stockChanges = await applyStockDeltas(Product, [], updatePayload.items, txSession, productCache);
                    } else if (wasDelivered && !willBeDelivered && items.length > 0) {
                        stockChanges = await applyStockDeltas(Product, items, [], txSession);
                    }

                    const updatedOrder = await Order.findByIdAndUpdate(id, updatePayload, updateOptions);
                    if (!updatedOrder) {
                        throw createHttpError(404, 'Sipariş bulunamadı');
                    }
                    return updatedOrder;
                } catch (err) {
                    await reverseStockChanges(Product, stockChanges, txSession);
                    throw err;
                }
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
                let stockChanges = [];
                try {
                    if (order.status === 'Teslim Edildi' && items.length > 0) {
                        stockChanges = await applyStockDeltas(Product, items, [], session);
                    }

                    await Order.findByIdAndDelete(id, updateOptions);
                } catch (err) {
                    await reverseStockChanges(Product, stockChanges, session);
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
