const test = require('node:test');
const assert = require('node:assert/strict');
const debtsRoutes = require('../routes/debts');
const { startTestServer } = require('./helpers/testServer');

const customerId = '507f1f77bcf86cd799439011';
const productId = '507f1f77bcf86cd799439012';
const orderId = '507f1f77bcf86cd799439013';

const findResult = (rows) => {
  const result = Promise.resolve(rows);
  result.lean = async () => rows;
  return result;
};

const createHarness = ({ orders = [], payments = [], customer = { _id: customerId, name: 'Ali Veli' } } = {}) => {
  const calls = {
    orderUpdates: [],
    paymentUpdates: [],
    stockUpdates: [],
    expenses: [],
    movements: [],
    changes: []
  };
  let expenseSequence = 0;

  const Order = {
    find: () => findResult(orders),
    updateMany: async (filter, update) => {
      calls.orderUpdates.push({ filter, update });
      return { modifiedCount: orders.length };
    }
  };

  const Payment = {
    find: () => findResult(payments),
    updateMany: async (filter, update) => {
      calls.paymentUpdates.push({ filter, update });
      return { modifiedCount: payments.length };
    }
  };

  const Customer = {
    findById: async () => customer
  };

  function Expense(data) {
    Object.assign(this, data);
    this._id = `expense-${++expenseSequence}`;
  }
  Expense.prototype.save = async function save() {
    calls.expenses.push(this);
    return this;
  };
  Expense.findByIdAndDelete = async () => null;

  const products = new Map([
    [productId, { _id: productId, name: 'Su', stock: 5 }]
  ]);
  const Product = {
    findById: async (id) => products.get(String(id)) || null,
    findByIdAndUpdate: async (id, update) => {
      const product = products.get(String(id));
      if (!product) return null;
      product.stock += update.$inc.stock;
      calls.stockUpdates.push({ productId: id, update });
      return { ...product };
    }
  };

  function StockMovement(data) {
    Object.assign(this, data);
    this._id = `movement-${calls.movements.length + 1}`;
  }
  StockMovement.prototype.save = async function save() {
    calls.movements.push(this);
    return this;
  };

  function ChangeLog(data) {
    Object.assign(this, data);
    this._id = `change-${calls.changes.length + 1}`;
  }
  ChangeLog.prototype.save = async function save() {
    calls.changes.push(this);
    return this;
  };

  return {
    models: { Order, Payment, Customer, Expense, Product, StockMovement, ChangeLog },
    calls,
    products
  };
};

const withServer = async (harness, run) => {
  const router = debtsRoutes(harness.models);
  const server = await startTestServer('/api/debts', router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

const debtOrder = (overrides = {}) => ({
  _id: orderId,
  customerId,
  customerName: 'Ali Veli',
  paymentMethod: 'Borç',
  status: 'Teslim Edildi',
  totalAmount: 100,
  date: new Date('2026-01-01'),
  items: [{ productId, productName: 'Su', quantity: 2, price: 50 }],
  ...overrides
});

test('write-off cancels debt orders, restores stock, refunds payments and creates only a refund expense', async () => {
  const harness = createHarness({
    orders: [debtOrder()],
    payments: [
      { _id: 'pay-1', customerId, amount: 30, method: 'Nakit', date: new Date('2026-01-02') },
      { _id: 'pay-2', customerId, amount: 20, method: 'IBAN', date: new Date('2026-01-03') }
    ]
  });

  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${customerId}`, { method: 'DELETE' });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.writtenOffAmount, 100);
    assert.equal(body.refundedAmount, 50);
    assert.equal(body.refundExpense.category, 'İade');
    assert.equal(body.refundExpense.amount, 50);
    assert.match(body.refundExpense.title, /Tahsilat İadesi/);
  });

  assert.equal(harness.calls.expenses.length, 1, 'Kalan borç için ayrıca gider yazılmamalı');
  assert.equal(harness.calls.paymentUpdates.length, 1);
  const paymentSet = harness.calls.paymentUpdates[0].update.$set;
  assert.equal(paymentSet.refunded, true);
  assert.ok(paymentSet.refundedAt instanceof Date);
  assert.equal(paymentSet.refundExpenseId, 'expense-1');
  assert.equal(paymentSet.writtenOff, undefined);
  assert.equal(harness.calls.orderUpdates.length, 1);
  assert.equal(harness.calls.orderUpdates[0].update.$set.isDeleted, true);
  assert.equal(harness.calls.stockUpdates.length, 1);
  assert.equal(harness.calls.stockUpdates[0].update.$inc.stock, 2);
  assert.equal(harness.products.get(productId).stock, 7);
  assert.equal(harness.calls.movements.length, 1);
  assert.equal(harness.calls.movements[0].type, 'writeoff_return');
  assert.equal(harness.calls.movements[0].quantityDelta, 2);
  assert.equal(harness.calls.changes.length, 1);
  assert.equal(harness.calls.changes[0].action, 'writeoff_cancel');
});

test('write-off without collected payments does not create a refund expense or touch payments', async () => {
  const harness = createHarness({ orders: [debtOrder()], payments: [] });

  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${customerId}`, { method: 'DELETE' });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.writtenOffAmount, 100);
    assert.equal(body.refundedAmount, 0);
    assert.equal(body.refundExpense, null);
  });

  assert.equal(harness.calls.expenses.length, 0);
  assert.equal(harness.calls.paymentUpdates.length, 0);
  assert.equal(harness.calls.orderUpdates.length, 1);
});

test('write-off rejects a customer without remaining debt and writes nothing', async () => {
  const harness = createHarness({
    orders: [debtOrder({ totalAmount: 100 })],
    payments: [{ _id: 'pay-1', customerId, amount: 100, method: 'Nakit', date: new Date('2026-01-02') }]
  });

  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${customerId}`, { method: 'DELETE' });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /silinecek borcu bulunmamaktadır/);
  });

  assert.equal(harness.calls.expenses.length, 0);
  assert.equal(harness.calls.paymentUpdates.length, 0);
  assert.equal(harness.calls.orderUpdates.length, 0);
  assert.equal(harness.calls.stockUpdates.length, 0);
});
