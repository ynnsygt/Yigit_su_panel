const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    requireNonNegativeNumber,
    requireNonNegativeInteger,
    requirePositiveInteger
} = require('../utils/validation');
const { withOptionalTransaction } = require('../utils/transaction');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { schemas, validateBody } = require('../validation');

module.exports = ({ Product, Expense, Order }) => {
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
            if (req.body.stock !== undefined) update.stock = requireNonNegativeInteger(req.body.stock, 'Stok');

            const updatedProduct = await Product.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true });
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
                const activeOrder = await Order.findOne({
                    'items.productId': id,
                    status: { $ne: 'Teslim Edildi' }
                });
                if (activeOrder) {
                    return res.status(400).json({ error: 'Bu ürün teslim edilmemiş bir siparişte kullanıldığı için silinemez.' });
                }
            }

            await Product.findByIdAndDelete(id);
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
                    const newExpense = await new Expense({
                        title: `Zayi: ${updatedProduct.name} (${reason})`,
                        amount: cost,
                        category: 'Zayi/Fire',
                        date: new Date()
                    }).save(saveOptions);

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
