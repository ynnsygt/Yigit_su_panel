const mongoose = require('mongoose');

const ExpenseSchema = new mongoose.Schema({
  title: { type: String, required: true },
  amount: Number,
  category: { type: String, default: 'Genel' },
  date: { type: Date, default: Date.now }
});

ExpenseSchema.index({ date: -1 });

module.exports = mongoose.model('Expense', ExpenseSchema);
