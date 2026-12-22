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
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { parseLocalDate, getLocalDateString } = require('../utils/dateHelpers');
const { requirePaymentMethod } = require('../utils/paymentMethods');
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

module.exports = ({ Order, Product }) => {
    const router = express.Router();

    router.get('/', async (req, res) => {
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
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    router.get('/last/:customerId', async (req, res) => {
        try {
            const customerId = requireObjectId(req.params.customerId, 'müşteri kimliği');
            const last = await Order.findOne({ customerId }).sort({ date: -1 });
            res.json(last);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    router.post('/', validateBody(schemas.orderCreate), async (req, res) => {
        try {
            const customerName = requireString(req.body.customerName, 'Müşteri adı');
            const customerId = requireObjectId(req.body.customerId, 'müşteri kimliği');
            const items = validateOrderItems(req.body.items === undefined ? [] : req.body.items);
            const paymentMethod = req.body.paymentMethod === undefined || req.body.paymentMethod === '-'
                ? '-'
                : requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi');

            let totalAmount = items.reduce((sum, item) => sum + item.total, 0);
            if (items.length === 0) {
                const providedTotal = toFiniteNumber(req.body.totalAmount);
                totalAmount = providedTotal !== null && providedTotal >= 0 ? providedTotal : 0;
            }

            const applyCreate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};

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
                        await Product.findByIdAndUpdate(
                            productId,
                            { $inc: { stock: -requiredQty } },
                            findOptions
                        );
                        decremented.push({ productId, requiredQty });
                    }

                    return await new Order({
                        customerName,
                        customerId,
                        items: finalItems,
                        totalAmount,
                        paymentMethod,
                        date: Date.now()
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

            const createdOrder = await withOptionalTransaction(Order, applyCreate);
            res.json(createdOrder);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.put('/:id', validateBody(schemas.orderUpdate), async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');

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
                providedTotal = requireNonNegativeNumber(req.body.totalAmount, 'Toplam tutar');
            }

            const applyUpdate = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const updateOptions = txSession ? { new: true, session: txSession } : { new: true };

                const existingOrder = await Order.findById(id, null, findOptions);
                if (!existingOrder) {
                    throw createHttpError(404, 'Sipariş bulunamadı');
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

                const buildQtyMap = (items) => items.reduce((acc, item) => {
                    const productId = item?.productId;
                    if (!productId || !toFiniteNumber(item.quantity)) return acc;
                    acc[productId] = (acc[productId] || 0) + Number(item.quantity);
                    return acc;
                }, {});

                const oldQtyMap = buildQtyMap(oldItems);
                const newQtyMap = buildQtyMap(newItems);
                const allProductIds = new Set([
                    ...Object.keys(oldQtyMap),
                    ...Object.keys(newQtyMap)
                ]);

                for (const productId of allProductIds) {
                    const delta = (newQtyMap[productId] || 0) - (oldQtyMap[productId] || 0);
                    if (delta <= 0) continue;
                    const product = await Product.findById(productId, null, findOptions);
                    if (!product) {
                        throw createHttpError(400, `Ürün bulunamadı: ${productId}`);
                    }
                    if (product.stock < delta) {
                        throw createHttpError(400, `${product.name} için stok yetersiz. Mevcut: ${product.stock}, İstenen: ${delta}`);
                    }
                }

                for (const productId of allProductIds) {
                    const delta = (newQtyMap[productId] || 0) - (oldQtyMap[productId] || 0);
                    if (delta === 0) continue;
                    await Product.findByIdAndUpdate(
                        productId,
                        { $inc: { stock: -delta } },
                        findOptions
                    );
                }

                const updatePayload = { ...bodyUpdate, items: newItems };
                if (providedItems !== undefined) {
                    updatePayload.totalAmount = newItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
                } else if (providedTotal !== undefined) {
                    updatePayload.totalAmount = providedTotal;
                }

                return Order.findByIdAndUpdate(id, updatePayload, updateOptions);
            };

            const updatedOrder = await withOptionalTransaction(Order, applyUpdate);
            if (!updatedOrder) {
                return res.status(404).json({ error: 'Sipariş bulunamadı' });
            }
            res.json(updatedOrder);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.put('/:id/status', validateBody(schemas.orderStatusUpdate), async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');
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

            const updatedOrder = await Order.findByIdAndUpdate(id, update, { new: true, runValidators: true });
            if (!updatedOrder) return res.status(404).json({ error: 'Sipariş bulunamadı' });
            res.json(updatedOrder);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.delete('/:id', async (req, res) => {
        const applyDelete = async (session) => {
            const findOptions = session ? { session } : {};
            const updateOptions = session ? { session } : {};

            const order = await Order.findById(req.params.id, null, findOptions);
            if (!order) {
                throw createHttpError(404, 'Sipariş bulunamadı');
            }

            if (order.status !== 'Teslim Edildi' && Array.isArray(order.items) && order.items.length > 0) {
                for (const item of order.items) {
                    if (!item.productId) continue;
                    await Product.findByIdAndUpdate(
                        item.productId,
                        { $inc: { stock: +item.quantity } },
                        updateOptions
                    );
                }
            }

            await Order.findByIdAndDelete(req.params.id, updateOptions);
        };

        try {
            const id = requireObjectId(req.params.id, 'sipariş kimliği');
            req.params.id = id;

            await withOptionalTransaction(Order, applyDelete);
            res.json({ msg: 'Silindi' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    return router;
};
