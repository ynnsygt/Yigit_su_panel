const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    requireNonNegativeNumber,
    requireNonNegativeInteger,
    requirePositiveInteger,
    toFiniteNumber
} = require('../utils/validation');
const { withOptionalTransaction } = require('../utils/transaction');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { recordChange } = require('../utils/changeLog');
const { recordStockMovement } = require('../utils/stockLedger');
const { schemas, validateBody } = require('../validation');

module.exports = ({ Product, Expense, Order, StockMovement, ChangeLog }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const pagination = getPagination(req.query);

            if (pagination) {
                const [products, total] = await Promise.all([
                    Product.find().skip(pagination.skip).limit(pagination.limit),
                    Product.countDocuments()
                ]);
                return res.json(buildPaginatedResponse(products, pagination, total));
            }

            const products = await Product.find();
            res.json(products);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/', validateBody(schemas.productCreate), async (req, res, next) => {
        try {
            const salePrice = roundMoney(requirePositiveNumber(req.body.salePrice, 'Satış fiyatı'));
            if (salePrice <= 0) {
                throw createHttpError(400, 'Satış fiyatı pozitif bir sayı olmalıdır');
            }
            const productData = {
                name: requireString(req.body.name, 'Ürün adı'),
                category: req.body.category === undefined ? 'Su' : (optionalString(req.body.category, 'Kategori') || 'Su'),
                unitPrice: req.body.unitPrice === undefined ? 0 : roundMoney(requireNonNegativeNumber(req.body.unitPrice, 'Birim fiyat')),
                salePrice,
                stock: req.body.stock === undefined ? 0 : requireNonNegativeInteger(req.body.stock, 'Stok')
            };
            const newProduct = await new Product(productData).save();
            if ((Number(productData.stock) || 0) > 0) {
                await recordStockMovement({
                    StockMovement,
                    productId: newProduct._id,
                    productName: newProduct.name || productData.name,
                    type: 'initial',
                    quantityDelta: productData.stock,
                    previousStock: 0,
                    newStock: productData.stock,
                    reason: 'Ürün oluşturma'
                });
            }
            await recordChange({
                ChangeLog,
                entityType: 'Product',
                entityId: newProduct._id,
                action: 'create',
                before: null,
                after: newProduct,
                requestId: req.requestId
            });
            res.json(newProduct);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.productUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'ürün kimliği');
            const update = {};
            if (req.body.name !== undefined) update.name = requireString(req.body.name, 'Ürün adı');
            if (req.body.category !== undefined) update.category = optionalString(req.body.category, 'Kategori');
            if (req.body.unitPrice !== undefined) update.unitPrice = roundMoney(requireNonNegativeNumber(req.body.unitPrice, 'Birim fiyat'));
            if (req.body.salePrice !== undefined) {
                update.salePrice = roundMoney(requirePositiveNumber(req.body.salePrice, 'Satış fiyatı'));
                if (update.salePrice <= 0) {
                    throw createHttpError(400, 'Satış fiyatı pozitif bir sayı olmalıdır');
                }
            }
            const hasStockUpdate = req.body.stock !== undefined;
            const nextStock = hasStockUpdate ? requireNonNegativeInteger(req.body.stock, 'Stok') : undefined;

            const updatedProduct = await withKeyedMutex(`product:${id}`, () => withOptionalTransaction(Product, async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const existing = await Product.findById(id, null, findOptions);
                if (!existing) return null;
                const before = typeof existing.toObject === 'function' ? existing.toObject() : { ...existing };
                const currentStock = roundMoney(toFiniteNumber(existing.stock) || 0);
                const delta = hasStockUpdate ? roundMoney(nextStock - currentStock) : 0;

                let saved;
                if (hasStockUpdate && delta !== 0) {
                    const updateOptions = txSession
                        ? { returnDocument: 'after', runValidators: true, session: txSession }
                        : { returnDocument: 'after', runValidators: true };
                    const atomicUpdate = { $inc: { stock: delta } };
                    if (Object.keys(update).length > 0) atomicUpdate.$set = update;
                    saved = await Product.findOneAndUpdate(
                        { _id: id, stock: currentStock },
                        atomicUpdate,
                        updateOptions
                    );
                    if (!saved) {
                        throw createHttpError(409, 'Ürün stok bilgisi başka bir işlemle değişti. Lütfen tekrar deneyin.');
                    }
                    await recordStockMovement({
                        StockMovement,
                        productId: id,
                        productName: saved.name || before.name || '',
                        type: 'adjustment',
                        quantityDelta: delta,
                        previousStock: currentStock,
                        newStock: nextStock,
                        reason: req.body.stockReason || 'Manuel stok düzeltmesi',
                        session: txSession
                    });
                } else {
                    const updatePayload = { ...update };
                    if (hasStockUpdate) updatePayload.stock = nextStock;
                    if (Object.keys(updatePayload).length === 0) return existing;
                    const updateOptions = txSession
                        ? { returnDocument: 'after', runValidators: true, session: txSession }
                        : { returnDocument: 'after', runValidators: true };
                    saved = await Product.findByIdAndUpdate(id, updatePayload, updateOptions);
                }

                if (saved) {
                    await recordChange({
                        ChangeLog,
                        entityType: 'Product',
                        entityId: id,
                        action: 'update',
                        before,
                        after: saved,
                        session: txSession,
                        requestId: req.requestId
                    });
                }
                return saved;
            }));
            if (!updatedProduct) return res.status(404).json({ error: 'Ürün bulunamadı' });
            res.json(updatedProduct);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'ürün kimliği');
            const product = await Product.findById(id);
            if (!product) return res.status(404).json({ error: 'Ürün bulunamadı' });

            if (product.stock > 0) {
                return res.status(400).json({ error: `Bu ürünün stokta ${product.stock} adedi var. Stokta ürün varken silinemez.` });
            }

            if (Order) {
                const usedOrder = await Order.exists({ 'items.productId': id });
                if (usedOrder) {
                    return res.status(400).json({ error: 'Bu ürün mevcut veya geçmiş bir siparişte kullanıldığı için silinemez.' });
                }
            }

            const deletedProduct = await Product.findByIdAndDelete(id);
            await recordChange({
                ChangeLog,
                entityType: 'Product',
                entityId: id,
                action: 'delete',
                before: product,
                after: deletedProduct || { ...product, deleted: true },
                requestId: req.requestId
            });
            res.json({ msg: 'Ürün silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/waste', validateBody(schemas.wasteCreate), async (req, res, next) => {
        try {
            const productId = requireObjectId(req.body.productId, 'ürün kimliği');
            const quantity = requirePositiveInteger(req.body.quantity, 'Zayi adedi');
            const reason = optionalString(req.body.reason, 'Sebep') || 'Bilinmiyor';

            const applyWaste = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const saveOptions = txSession ? { session: txSession } : {};
                let updatedProduct;

                if (typeof Product.findOneAndUpdate === 'function') {
                    updatedProduct = await Product.findOneAndUpdate(
                        { _id: productId, stock: { $gte: quantity } },
                        { $inc: { stock: -quantity } },
                        { ...findOptions, returnDocument: 'after' }
                    );
                    if (!updatedProduct) {
                        const existingProduct = await Product.findById(productId, null, findOptions);
                        if (!existingProduct) {
                            throw createHttpError(404, 'Ürün bulunamadı');
                        }
                        throw createHttpError(400, 'Stok yetersiz');
                    }
                } else {
                    const product = await Product.findById(productId, null, findOptions);
                    if (!product) {
                        throw createHttpError(404, 'Ürün bulunamadı');
                    }
                    if (product.stock < quantity) {
                        throw createHttpError(400, 'Stok yetersiz');
                    }
                    product.stock -= quantity;
                    updatedProduct = await product.save(saveOptions);
                }

                try {
                    const cost = roundMoney((updatedProduct.unitPrice || 0) * quantity);
                    const newExpense = cost > 0
                        ? await new Expense({
                            title: `Zayi: ${updatedProduct.name} (${reason})`,
                            amount: cost,
                            category: 'Zayi/Fire',
                            date: new Date()
                        }).save(saveOptions)
                        : null;
                    const newStock = toFiniteNumber(updatedProduct.stock);
                    await recordStockMovement({
                        StockMovement,
                        productId,
                        productName: updatedProduct.name || '',
                        type: 'waste',
                        quantityDelta: -quantity,
                        previousStock: newStock !== null ? roundMoney(newStock + quantity) : null,
                        newStock: newStock !== null ? roundMoney(newStock) : null,
                        expenseId: newExpense?._id,
                        reason: `Zayi: ${reason}`,
                        session: txSession
                    });

                    return { updatedProduct, newExpense };
                } catch (err) {
                    if (!txSession) {
                        await Product.findByIdAndUpdate(productId, { $inc: { stock: quantity } }).catch(() => {});
                    }
                    throw err;
                }
            };

            const result = await withOptionalTransaction(Product, applyWaste);
            res.json({ message: 'Zayi işlendi', product: result.updatedProduct, expense: result.newExpense });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
