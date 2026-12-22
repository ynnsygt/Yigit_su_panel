const express = require('express');
const {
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
const { schemas, validateBody } = require('../validation');

module.exports = ({ Product, Expense }) => {
    const router = express.Router();

    router.get('/', async (req, res) => {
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
            res.status(500).json({ error: err.message });
        }
    });

    router.post('/', validateBody(schemas.productCreate), async (req, res) => {
        try {
            const productData = {
                name: requireString(req.body.name, 'Ürün adı'),
                category: req.body.category === undefined ? 'Su' : (optionalString(req.body.category, 'Kategori') || 'Su'),
                unitPrice: req.body.unitPrice === undefined ? 0 : requireNonNegativeNumber(req.body.unitPrice, 'Birim fiyat'),
                salePrice: requirePositiveNumber(req.body.salePrice, 'Satış fiyatı'),
                stock: req.body.stock === undefined ? 0 : requireNonNegativeInteger(req.body.stock, 'Stok')
            };
            const newProduct = await new Product(productData).save();
            res.json(newProduct);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.put('/:id', validateBody(schemas.productUpdate), async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'ürün kimliği');
            const update = {};
            if (req.body.name !== undefined) update.name = requireString(req.body.name, 'Ürün adı');
            if (req.body.category !== undefined) update.category = optionalString(req.body.category, 'Kategori');
            if (req.body.unitPrice !== undefined) update.unitPrice = requireNonNegativeNumber(req.body.unitPrice, 'Birim fiyat');
            if (req.body.salePrice !== undefined) update.salePrice = requirePositiveNumber(req.body.salePrice, 'Satış fiyatı');
            if (req.body.stock !== undefined) update.stock = requireNonNegativeInteger(req.body.stock, 'Stok');

            const updatedProduct = await Product.findByIdAndUpdate(id, update, { new: true, runValidators: true });
            if (!updatedProduct) return res.status(404).json({ error: 'Ürün bulunamadı' });
            res.json(updatedProduct);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'ürün kimliği');
            const product = await Product.findById(id);
            if (!product) return res.status(404).json({ error: 'Ürün bulunamadı' });

            if (product.stock > 0) {
                return res.status(400).json({ error: `Bu ürünün stokta ${product.stock} adedi var. Stokta ürün varken silinemez.` });
            }

            await Product.findByIdAndDelete(id);
            res.json({ msg: 'Ürün silindi' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    router.post('/waste', validateBody(schemas.wasteCreate), async (req, res) => {
        let productId;
        let quantity;
        let reason;
        try {
            productId = requireObjectId(req.body.productId, 'ürün kimliği');
            quantity = requirePositiveInteger(req.body.quantity, 'Zayi adedi');
            reason = optionalString(req.body.reason, 'Sebep') || 'Bilinmiyor';

            const applyWaste = async (txSession) => {
                const findOptions = txSession ? { session: txSession } : {};
                const product = await Product.findById(productId, null, findOptions);

                if (!product) {
                    const notFoundError = new Error('Ürün bulunamadı');
                    notFoundError.status = 404;
                    throw notFoundError;
                }
                if (product.stock < quantity) {
                    const stockError = new Error('Stok yetersiz');
                    stockError.status = 400;
                    throw stockError;
                }

                product.stock -= quantity;
                const updatedProduct = await product.save(txSession ? { session: txSession } : {});

                const cost = (product.unitPrice || 0) * quantity;
                const newExpense = await new Expense({
                    title: `Zayi: ${product.name} (${reason})`,
                    amount: cost,
                    category: 'Zayi/Fire',
                    date: Date.now()
                }).save(txSession ? { session: txSession } : {});

                return { updatedProduct, newExpense };
            };

            const result = await withOptionalTransaction(Product, applyWaste);
            res.json({ message: 'Zayi işlendi', product: result.updatedProduct, expense: result.newExpense });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    return router;
};
