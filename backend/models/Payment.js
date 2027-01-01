const mongoose = require('mongoose');

const AllocationSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  amount: { type: Number, required: true }
}, { _id: false });

const PaymentSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  amount: Number,
  method: { type: String, default: 'Nakit' },
  writtenOff: { type: Boolean, default: false },
  writtenOffAt: { type: Date },
  writeOffExpenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' },
  refunded: { type: Boolean, default: false },
  refundedAt: { type: Date },
  refundExpenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' },
  allocations: { type: [AllocationSchema], default: [] },
  allocationMode: { type: String, enum: ['oldest', 'order'], default: 'oldest' },
  date: { type: Date, default: Date.now },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  deletionReason: { type: String, default: '' }
}, { timestamps: true });

PaymentSchema.index({ date: -1 });
PaymentSchema.index({ customerId: 1, date: -1 });
PaymentSchema.index({ writtenOff: 1, customerId: 1 });
PaymentSchema.index({ refunded: 1, customerId: 1 });
PaymentSchema.index({ isDeleted: 1, date: -1 });
PaymentSchema.index({ 'allocations.orderId': 1 });

module.exports = mongoose.model('Payment', PaymentSchema);
