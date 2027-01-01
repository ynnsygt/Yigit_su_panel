const test = require('node:test');
const assert = require('node:assert/strict');

const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const IdempotencyKey = require('../models/IdempotencyKey');
const StockMovement = require('../models/StockMovement');
const ChangeLog = require('../models/ChangeLog');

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
    assert.ok(hasIndex(Order, { isDeleted: 1, date: -1 }));
    assert.ok(hasIndex(Order, { customerId: 1, isDeleted: 1, status: 1 }));
    assert.ok(hasIndex(Payment, { refunded: 1, customerId: 1 }));
    assert.ok(hasIndex(Payment, { isDeleted: 1, date: -1 }));
    assert.ok(hasIndex(Payment, { 'allocations.orderId': 1 }));
    assert.ok(hasIndex(Expense, { isDeleted: 1, date: -1 }));
    assert.ok(hasIndex(Customer, { name: 1 }));
    assert.ok(hasIndex(Customer, { phone: 1 }));
    assert.ok(hasIndex(Customer, { phoneNormalized: 1 }, { unique: true, sparse: true }));
    assert.ok(hasIndex(Product, { name: 1 }));
    assert.ok(hasIndex(StockMovement, { productId: 1, date: -1 }));
    assert.ok(hasIndex(StockMovement, { orderId: 1 }));
    assert.ok(hasIndex(ChangeLog, { entityType: 1, entityId: 1, date: -1 }));
});

test('idempotency keys have unique key and TTL index', () => {
    assert.ok(hasIndex(IdempotencyKey, { key: 1 }, { unique: true }));
    assert.ok(hasIndex(IdempotencyKey, { expiresAt: 1 }, { expireAfterSeconds: 0 }));
});
