const mongoose = require('mongoose');

const IdempotencyKeySchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'completed'], default: 'pending' },
    statusCode: Number,
    body: mongoose.Schema.Types.Mixed,
    bodyHash: String,
    expiresAt: { type: Date, required: true }
}, {
    timestamps: { createdAt: true, updatedAt: false }
});

IdempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('IdempotencyKey', IdempotencyKeySchema);
