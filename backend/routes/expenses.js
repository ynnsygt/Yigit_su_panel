const express = require('express');
const {
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber
} = require('../utils/validation');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { schemas, validateBody } = require('../validation');

module.exports = ({ Expense }) => {
    const router = express.Router();

    router.get('/', async (req, res) => {
        try {
            const pagination = getPagination(req.query);

            if (pagination) {
                const [expenses, total] = await Promise.all([
                    Expense.find().sort({ date: -1 }).skip(pagination.skip).limit(pagination.limit),
                    Expense.countDocuments()
                ]);
                return res.json(buildPaginatedResponse(expenses, pagination, total));
            }

            const expenses = await Expense.find().sort({ date: -1 });
            res.json(expenses);
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    router.post('/', validateBody(schemas.expenseCreate), async (req, res) => {
        try {
            const newExpense = new Expense({
                title: requireString(req.body.title, 'Gider açıklaması'),
                amount: requirePositiveNumber(req.body.amount, 'Gider tutarı'),
                category: req.body.category === undefined ? 'Genel' : (optionalString(req.body.category, 'Kategori') || 'Genel'),
                date: Date.now()
            });
            await newExpense.save();
            res.status(201).json(newExpense);
        } catch (err) {
            res.status(400).json({ error: err.message });
        }
    });

    router.put('/:id', validateBody(schemas.expenseUpdate), async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            const update = {};
            if (req.body.title !== undefined) update.title = requireString(req.body.title, 'Gider açıklaması');
            if (req.body.amount !== undefined) update.amount = requirePositiveNumber(req.body.amount, 'Gider tutarı');
            if (req.body.category !== undefined) update.category = optionalString(req.body.category, 'Kategori');

            const updatedExpense = await Expense.findByIdAndUpdate(id, update, { new: true, runValidators: true });
            if (!updatedExpense) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            res.json(updatedExpense);
        } catch (err) {
            res.status(err.status || 400).json({ error: err.message });
        }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const id = requireObjectId(req.params.id, 'gider kimliği');
            const deletedExpense = await Expense.findByIdAndDelete(id);
            if (!deletedExpense) return res.status(404).json({ error: 'Gider kaydı bulunamadı' });
            res.json({ msg: 'Gider kaydı silindi', expense: deletedExpense });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    });

    return router;
};
