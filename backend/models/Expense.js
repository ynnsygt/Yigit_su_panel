const mongoose = require('mongoose');

const ExpenseSchema = new mongoose.Schema({
  title: { type: String, default: '' },
  amount: Number,
  category: { type: String, default: 'Genel' },
  date: { type: Date, default: Date.now },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  deletionReason: { type: String, default: '' }
}, { timestamps: true });

ExpenseSchema.index({ date: -1 });
ExpenseSchema.index({ isDeleted: 1, date: -1 });

module.exports = mongoose.model('Expense', ExpenseSchema);
