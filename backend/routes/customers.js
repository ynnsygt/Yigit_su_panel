const express = require('express');
const {
    requireObjectId,
    requireString,
    optionalString,
    escapeRegex
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { calculateCustomerDebts, filterDebtOrders } = require('../utils/debtHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { schemas, validateBody } = require('../validation');

module.exports = ({ Customer, Order, Payment, BulkSale }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const { search } = req.query;
            const pagination = getPagination(req.query);
            let query = {};
            if (search) {
                const safeSearch = escapeRegex(search);
                query = {
                    $or: [
                        { name: { $regex: safeSearch, $options: 'i' } },
                        { phone: { $regex: safeSearch, $options: 'i' } }
                    ]
                };
            }
            if (pagination) {
                const [customers, total] = await Promise.all([
                    Customer.find(query).sort({ name: 1 }).skip(pagination.skip).limit(pagination.limit),
                    Customer.countDocuments(query)
                ]);
                return res.json(buildPaginatedResponse(customers, pagination, total));
            }

            const customers = await Customer.find(query).sort({ name: 1 });
            res.json(customers);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/', validateBody(schemas.customerCreate), async (req, res, next) => {
        try {
            const customerData = {
                name: requireString(req.body.name, 'Müşteri adı'),
                phone: requireString(req.body.phone, 'Telefon'),
                address: req.body.address === undefined ? '' : optionalString(req.body.address, 'Adres'),
                note: req.body.note === undefined ? '' : optionalString(req.body.note, 'Not')
            };
            const newCustomer = await new Customer(customerData).save();
            res.json(newCustomer);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.customerUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'müşteri kimliği');
            const update = {};
            if (req.body.name !== undefined) update.name = requireString(req.body.name, 'Müşteri adı');
            if (req.body.phone !== undefined) update.phone = requireString(req.body.phone, 'Telefon');
            if (req.body.address !== undefined) update.address = optionalString(req.body.address, 'Adres');
            if (req.body.note !== undefined) update.note = optionalString(req.body.note, 'Not');

            const updatedCustomer = await Customer.findByIdAndUpdate(id, update, { new: true, runValidators: true });
            if (!updatedCustomer) return res.status(404).json({ error: 'Müşteri bulunamadı' });
            res.json(updatedCustomer);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.params.id, 'müşteri kimliği');

            const [rawOrders, payments, bulkSales] = await Promise.all([
                Order.find({ customerId, status: 'Teslim Edildi', paymentMethod: 'Borç' }).lean(),
                Payment.find({ customerId, writtenOff: { $ne: true } }).lean(),
                BulkSale ? BulkSale.find({ 'customer._id': customerId }).lean() : Promise.resolve([])
            ]);
            const debtMap = calculateCustomerDebts(filterDebtOrders(rawOrders), payments, bulkSales);
            const remaining = debtMap[customerId]?.remaining || 0;

            if (remaining > 0) {
                return res.status(400).json({ error: `Bu müşterinin ${remaining} ₺ borcu var. Borçlu müşteri silinemez.` });
            }

            const [hasOrders, hasPayments, hasBulkSales] = await Promise.all([
                Order.exists({ customerId }),
                Payment.exists({ customerId }),
                BulkSale ? BulkSale.exists({ 'customer._id': customerId }) : Promise.resolve(null)
            ]);
            if (hasOrders || hasPayments || hasBulkSales) {
                return res.status(400).json({ error: 'Bu müşteriye ait sipariş, ödeme veya toplu satış kayıtları bulunduğu için silinemez.' });
            }

            const deletedCustomer = await Customer.findByIdAndDelete(customerId);
            if (!deletedCustomer) return res.status(404).json({ error: 'Müşteri bulunamadı' });
            res.json({ msg: 'Müşteri silindi' });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
