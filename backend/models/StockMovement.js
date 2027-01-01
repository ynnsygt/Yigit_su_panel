const mongoose = require('mongoose');

const StockMovementSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productName: { type: String, default: '' },
  type: {
    type: String,
    enum: ['initial', 'sale', 'return', 'waste', 'adjustment', 'writeoff_return'],
    required: true
  },
  quantityDelta: { type: Number, required: true },
  previousStock: { type: Number, required: true },
  newStock: { type: Number, required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  expenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' },
  reason: { type: String, default: '' },
  date: { type: Date, default: Date.now }
}, { timestamps: true });

StockMovementSchema.index({ productId: 1, date: -1 });
StockMovementSchema.index({ date: -1 });
StockMovementSchema.index({ orderId: 1 });

module.exports = mongoose.model('StockMovement', StockMovementSchema);
