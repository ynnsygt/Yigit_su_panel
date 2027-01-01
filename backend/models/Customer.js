const mongoose = require('mongoose');

const CustomerSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phone: { type: String, required: true },
  phoneNormalized: { type: String },
  address: { type: String, default: '' },
  note: { type: String, default: '' }
}, { timestamps: true });

CustomerSchema.index({ name: 1 });
CustomerSchema.index({ phone: 1 });
CustomerSchema.index({ phoneNormalized: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Customer', CustomerSchema);
