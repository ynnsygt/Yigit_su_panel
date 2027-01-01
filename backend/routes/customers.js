const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    escapeRegex
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { calculateCustomerDebts, filterDebtOrders } = require('../utils/debtHelpers');
const { withKeyedMutex } = require('../utils/keyedMutex');
const { respondWithError } = require('../utils/routeErrors');
const { normalizePhone } = require('../utils/phone');
const { recordChange } = require('../utils/changeLog');
const { schemas, validateBody } = require('../validation');

const duplicatePhoneError = () => {
    const err = new Error('Bu telefon numarası ile kayıtlı müşteri bulunmaktadır.');
    err.status = 409;
    return err;
};

const isDuplicateKeyError = (err) => err?.code === 11000;

const parsePhone = (value) => {
    const phone = requireString(value, 'Telefon');
    const phoneNormalized = normalizePhone(phone);
    if (!phoneNormalized) {
        throw createHttpError(400, 'Telefon numarası en az bir rakam içermelidir');
    }
    return { phone, phoneNormalized };
};

module.exports = ({ Customer, Order, Payment, ChangeLog }) => {
    const router = express.Router();

    const ensureUniquePhone = async (phoneNormalized, excludeId) => {
        if (!phoneNormalized) return;
        if (typeof Customer.findOne !== 'function') return;
        const query = excludeId
            ? { phoneNormalized, _id: { $ne: excludeId } }
            : { phoneNormalized };
        const existing = await Customer.findOne(query);
        if (existing) throw duplicatePhoneError();
    };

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
            const { phone, phoneNormalized } = parsePhone(req.body.phone);
            await ensureUniquePhone(phoneNormalized);
            const customerData = {
                name: requireString(req.body.name, 'Müşteri adı'),
                phone,
                phoneNormalized,
                address: req.body.address === undefined ? '' : optionalString(req.body.address, 'Adres'),
                note: req.body.note === undefined ? '' : optionalString(req.body.note, 'Not')
            };
            let newCustomer;
            try {
                newCustomer = await new Customer(customerData).save();
            } catch (err) {
                if (isDuplicateKeyError(err)) throw duplicatePhoneError();
                throw err;
            }
            await recordChange({
                ChangeLog,
                entityType: 'Customer',
                entityId: newCustomer?._id,
                action: 'create',
                before: null,
                after: newCustomer,
                requestId: req.requestId
            });
            res.json(newCustomer);
        } catch (err) {
            if (isDuplicateKeyError(err)) return respondWithError(duplicatePhoneError(), res, next);
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.customerUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'müşteri kimliği');
            const update = {};
            if (req.body.name !== undefined) update.name = requireString(req.body.name, 'Müşteri adı');
            if (req.body.phone !== undefined) {
                const { phone, phoneNormalized } = parsePhone(req.body.phone);
                await ensureUniquePhone(phoneNormalized, id);
                update.phone = phone;
                update.phoneNormalized = phoneNormalized;
            }
            if (req.body.address !== undefined) update.address = optionalString(req.body.address, 'Adres');
            if (req.body.note !== undefined) update.note = optionalString(req.body.note, 'Not');

            const before = await Customer.findById(id);
            let updatedCustomer;
            try {
                updatedCustomer = await Customer.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true });
            } catch (err) {
                if (isDuplicateKeyError(err)) throw duplicatePhoneError();
                throw err;
            }
            if (!updatedCustomer) return res.status(404).json({ error: 'Müşteri bulunamadı' });
            await recordChange({
                ChangeLog,
                entityType: 'Customer',
                entityId: id,
                action: 'update',
                before,
                after: updatedCustomer,
                requestId: req.requestId
            });
            res.json(updatedCustomer);
        } catch (err) {
            if (isDuplicateKeyError(err)) return respondWithError(duplicatePhoneError(), res, next);
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const customerId = requireObjectId(req.params.id, 'müşteri kimliği');

            const result = await withKeyedMutex(`customer:${customerId}`, async () => {
                const [rawOrders, payments] = await Promise.all([
                    Order.find({ customerId, isDeleted: { $ne: true } }).lean(),
                    Payment.find({ customerId, writtenOff: { $ne: true }, refunded: { $ne: true }, isDeleted: { $ne: true } }).lean()
                ]);
                const debtMap = calculateCustomerDebts(filterDebtOrders(rawOrders), payments);
                const remaining = debtMap[customerId]?.remaining || 0;

                if (remaining > 0) {
                    return { status: 400, body: { error: `Bu müşterinin ${remaining} ₺ borcu var. Borçlu müşteri silinemez.` } };
                }

                const [hasOrders, hasPayments] = await Promise.all([
                    Order.exists({ customerId }),
                    Payment.exists({ customerId })
                ]);
                if (hasOrders || hasPayments) {
                    return { status: 400, body: { error: 'Bu müşteriye ait sipariş veya ödeme kayıtları bulunduğu için silinemez.' } };
                }

                const deletedCustomer = await Customer.findByIdAndDelete(customerId);
                if (!deletedCustomer) return { status: 404, body: { error: 'Müşteri bulunamadı' } };
                return { status: 200, body: { msg: 'Müşteri silindi' } };
            });
            res.status(result.status).json(result.body);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
