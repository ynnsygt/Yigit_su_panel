const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    optionalDate,
    ensureNotFutureDate
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { getQueryDateRange } = require('../utils/reportHelpers');
const { respondWithError } = require('../utils/routeErrors');
const { roundMoney } = require('../utils/money');
const { softDeleteDocument, isDeleted } = require('../utils/softDelete');
const { recordChange } = require('../utils/changeLog');
const { schemas, validateBody } = require('../validation');

const parseExpenseDate = (value) => {
    const date = optionalDate(value, 'tarih');
    return ensureNotFutureDate(date, 'Gider tarihi');
};

module.exports = ({ Expense, Payment, ChangeLog }) => {
    const router = express.Router();

    const ensureNotWriteOffLinked = async (expenseId) => {
        if (!Payment || typeof Payment.exists !== 'function') return;
        const linked = await Payment.exists({
            $or: [
                { writeOffExpenseId: expenseId },
                { refundExpenseId: expenseId }
            ]
        });
        if (linked) {
            throw createHttpError(409, 'Bu gider silinmiş/iade edilmiş borç kaydına bağlı olduğu için değiştirilemez veya silinemez.');
        }
    };

    router.get('/', async (req, res, next) => {
        try {
            const pagination = getPagination(req.query);
            const dateRange = getQueryDateRange(req.query.startDate, req.query.endDate);
            const query = {
                ...(dateRange ? dateRange.dateFilter : {}),
                isDeleted: { $ne: true }
            };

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
            const expenseDate = req.body.date !== undefined ? parseExpenseDate(req.body.date) : new Date();
            const newExpense = new Expense({
                title: note?.trim() || category,
                amount,
                category,
                date: expenseDate
            });
            const saved = await newExpense.save();
            await recordChange({
                ChangeLog,
                entityType: 'Expense',
                entityId: saved?._id || newExpense._id,
                action: 'create',
                before: null,
                after: saved || newExpense,
                requestId: req.requestId
            });
            res.status(201).json(saved || newExpense);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.put('/:id', validateBody(schemas.expenseUpdate), async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            await ensureNotWriteOffLinked(id);
            const before = await Expense.findById(id);
            if (!before || isDeleted(before)) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            const update = {};
            if (req.body.title !== undefined) update.title = requireString(req.body.title, 'Gider açıklaması');
            if (req.body.amount !== undefined) {
                update.amount = roundMoney(requirePositiveNumber(req.body.amount, 'Gider tutarı'));
                if (update.amount <= 0) {
                    throw createHttpError(400, 'Gider tutarı pozitif bir sayı olmalıdır');
                }
            }
            if (req.body.category !== undefined) {
                update.category = (optionalString(req.body.category, 'Kategori') || '').trim() || 'Genel';
            }
            if (req.body.date !== undefined) update.date = parseExpenseDate(req.body.date);

            if (Object.keys(update).length === 0) return res.json(before);
            const updatedExpense = await Expense.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true });
            if (!updatedExpense) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            await recordChange({
                ChangeLog,
                entityType: 'Expense',
                entityId: id,
                action: 'update',
                before,
                after: updatedExpense,
                requestId: req.requestId
            });
            res.json(updatedExpense);
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    router.delete('/:id', async (req, res, next) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            await ensureNotWriteOffLinked(id);
            const existing = await Expense.findById(id);
            if (!existing || isDeleted(existing)) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            const deletedExpense = await softDeleteDocument(Expense, id, {
                reason: 'Gider kaydı silindi',
                returnDocument: 'after'
            });
            await recordChange({
                ChangeLog,
                entityType: 'Expense',
                entityId: id,
                action: 'delete',
                before: existing,
                after: deletedExpense || { ...existing, isDeleted: true },
                requestId: req.requestId
            });
            res.json({ msg: 'Gider kaydı silindi', expense: deletedExpense || existing });
        } catch (err) {
            respondWithError(err, res, next);
        }
    });

    return router;
};
