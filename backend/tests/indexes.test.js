const test = require('node:test');
const assert = require('node:assert/strict');

const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const BulkSale = require('../models/BulkSale');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const IdempotencyKey = require('../models/IdempotencyKey');

const hasIndex = (model, expected, options = {}) => model.schema.indexes().some(([fields, settings]) => {
    if (JSON.stringify(fields) !== JSON.stringify(expected)) return false;
    return Object.entries(options).every(([key, value]) => settings?.[key] === value);
});

test('operational query patterns have database indexes', () => {
    assert.ok(hasIndex(Order, { date: -1 }));
    assert.ok(hasIndex(Order, { customerId: 1, date: -1 }));
    assert.ok(hasIndex(Order, { customerId: 1, status: 1, paymentMethod: 1 }));
    assert.ok(hasIndex(Payment, { date: -1 }));
    assert.ok(hasIndex(Payment, { customerId: 1, date: -1 }));
    assert.ok(hasIndex(Payment, { writtenOff: 1, customerId: 1 }));
    assert.ok(hasIndex(Expense, { date: -1 }));
    assert.ok(hasIndex(BulkSale, { isCancelled: 1, createdAt: -1 }));
    assert.ok(hasIndex(BulkSale, { 'customer._id': 1 }));
    assert.ok(hasIndex(BulkSale, { 'deliveries.date': -1 }));
    assert.ok(hasIndex(Customer, { name: 1 }));
    assert.ok(hasIndex(Customer, { phone: 1 }));
    assert.ok(hasIndex(Product, { name: 1 }));
});

test('idempotency keys have unique key and TTL index', () => {
    assert.ok(hasIndex(IdempotencyKey, { key: 1 }, { unique: true }));
    assert.ok(hasIndex(IdempotencyKey, { expiresAt: 1 }, { expireAfterSeconds: 0 }));
});
