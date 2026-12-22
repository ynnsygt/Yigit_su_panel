const mongoose = require('mongoose');

const BulkSaleSchema = new mongoose.Schema({
  customer: {
    _id: mongoose.Schema.Types.ObjectId,
    name: String,
    contact: String
  },
  items: [{
    product: {
      _id: mongoose.Schema.Types.ObjectId,
      name: String,
      category: String,
      salePrice: Number
    },
    quantity: Number,
    unitPrice: Number,
    unitCost: Number,
    totalPrice: Number,
    delivered: {
      type: Number,
      default: 0
    }
  }],
  deliveries: [{
    itemIndex: {
      type: Number,
      required: true
    },
    productId: mongoose.Schema.Types.ObjectId,
    productName: String,
    quantity: Number,
    unitPrice: Number,
    unitCost: Number,
    date: {
      type: Date,
      default: Date.now
    }
  }],
  totalAmount: Number,
  paymentMethod: String,
  remainingDelivery: {
    type: Number,
    default: 0
  },
  status: {
    type: String,
    enum: ['Bekleme', 'Kısmi Teslim', 'Tamamlandı', 'İptal'],
    default: 'Bekleme'
  },
  isCancelled: {
    type: Boolean,
    default: false
  },
  cancelledAt: {
    type: Date
  },
  cancelledRemainingQty: {
    type: Number,
    default: 0
  },
  cancelledRemainingValue: {
    type: Number,
    default: 0
  },
  debtWrittenOff: {
    type: Boolean,
    default: false
  },
  debtWrittenOffAt: {
    type: Date
  },
  notes: String,
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

BulkSaleSchema.index({ isCancelled: 1, createdAt: -1 });
BulkSaleSchema.index({ 'customer._id': 1 });
BulkSaleSchema.index({ paymentMethod: 1 });
BulkSaleSchema.index({ 'deliveries.date': -1 });

module.exports = mongoose.model('BulkSale', BulkSaleSchema);
