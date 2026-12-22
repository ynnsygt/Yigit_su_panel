const mongoose = require('mongoose');

const PaymentSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  amount: Number,
  method: { type: String, default: 'Nakit' },
  writtenOff: { type: Boolean, default: false },
  writtenOffAt: { type: Date },
  writeOffExpenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' },
  date: { type: Date, default: Date.now }
});

PaymentSchema.index({ date: -1 });
PaymentSchema.index({ customerId: 1, date: -1 });
PaymentSchema.index({ writtenOff: 1, customerId: 1 });

module.exports = mongoose.model('Payment', PaymentSchema);
