const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { schemas, validateBody } = require('../validation');

module.exports = ({ Expense }) => {
    const router = express.Router();

    router.get('/', async (req, res, next) => {
        try {
            const pagination = getPagination(req.query);
            const dateRange = getQueryDateRange(req.query.startDate, req.query.endDate);
            const query = dateRange ? dateRange.dateFilter : {};

            if (pagination) {
                const [expenses, total] = await Promise.all([
                    Expense.find(query).sort({ date: -1 }).skip(pagination.skip).limit(pagination.limit),
                    Expense.countDocuments(query)
                ]);
                return res.json(buildPaginatedResponse(expenses, pagination, total));
            }

            const expenses = await Expense.find(query).sort({ date: -1 });
            res.json(expenses);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.post('/', validateBody(schemas.expenseCreate), async (req, res, next) => {
        try {
            const category = req.body.category === undefined ? 'Genel' : (optionalString(req.body.category, 'Kategori').trim() || 'Genel');
            const note = optionalString(req.body.title, 'Gider notu');
            const amount = roundMoney(requirePositiveNumber(req.body.amount, 'Gider tutarı'));
            if (amount <= 0) {
                throw createHttpError(400, 'Gider tutarı pozitif bir sayı olmalıdır');
            }
            const newExpense = new Expense({
                title: note?.trim() || category,
                amount,
                category,
                date: new Date()
            });
            await newExpense.save();
            res.status(201).json(newExpense);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.expenseUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            const update = {};
            if (req.body.title !== undefined) update.title = requireString(req.body.title, 'Gider açıklaması');
            if (req.body.amount !== undefined) {
                update.amount = roundMoney(requirePositiveNumber(req.body.amount, 'Gider tutarı'));
                if (update.amount <= 0) {
                    throw createHttpError(400, 'Gider tutarı pozitif bir sayı olmalıdır');
                }
            }
            if (req.body.category !== undefined) update.category = optionalString(req.body.category, 'Kategori');

            const updatedExpense = await Expense.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true });
            if (!updatedExpense) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            res.json(updatedExpense);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            const deletedExpense = await Expense.findByIdAndDelete(id);
            if (!deletedExpense) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            res.json({ msg: 'Gider kaydı silindi', expense: deletedExpense });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
