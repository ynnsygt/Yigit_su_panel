const mongoose = require('mongoose');

const ChangeLogSchema = new mongoose.Schema({
  entityType: { type: String, required: true },
  entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
  action: { type: String, required: true },
  before: { type: mongoose.Schema.Types.Mixed, default: null },
  after: { type: mongoose.Schema.Types.Mixed, default: null },
  requestId: { type: String, default: '' },
  date: { type: Date, default: Date.now }
}, { timestamps: true });

ChangeLogSchema.index({ entityType: 1, entityId: 1, date: -1 });
ChangeLogSchema.index({ date: -1 });

module.exports = mongoose.model('ChangeLog', ChangeLogSchema);
