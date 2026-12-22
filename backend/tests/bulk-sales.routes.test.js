const test = require('node:test');
const assert = require('node:assert/strict');
const bulkSalesRoutes = require('../routes/bulk-sales');
const { startTestServer } = require('./helpers/testServer');

const bulkSaleId = '507f1f77bcf86cd799439011';

const createHarness = () => {
  const expenses = [];
  const session = {
    withTransaction: async (work) => work(session),
    endSession: () => {}
  };
  const bulkSale = {
    _id: bulkSaleId,
    customer: { _id: '507f1f77bcf86cd799439012', name: 'Ali' },
    items: [
      { product: { name: 'Su' }, quantity: 5, delivered: 2, unitPrice: 10 },
      { product: { name: 'Bardak' }, quantity: 2, delivered: 0, unitPrice: 5 }
    ],
    totalAmount: 60,
    status: 'Kısmi Teslim',
    isCancelled: false,
    save: async function save() {
      return this;
    }
  };

  function Expense(data) {
    Object.assign(this, data);
    this._id = '507f1f77bcf86cd799439013';
  }
  Expense.prototype.save = async function save() {
    expenses.push({ ...this });
    return this;
  };

  const BulkSale = {
    findById: async (id) => (String(id) === bulkSaleId ? bulkSale : null),
    startSession: async () => session
  };
  const Product = {};

  return { BulkSale, Product, Expense, bulkSale, expenses };
};

test('DELETE /api/bulk-sales/:id cancels once and is idempotent on repeat', async () => {
  const harness = createHarness();
  const router = bulkSalesRoutes({
    BulkSale: harness.BulkSale,
    Product: harness.Product,
    Expense: harness.Expense
  });
  const server = await startTestServer('/api/bulk-sales', router);

  try {
    const firstRes = await fetch(`${server.baseUrl}/${bulkSaleId}`, { method: 'DELETE' });
    const firstBody = await firstRes.json();

    assert.equal(firstRes.status, 200);
    assert.equal(firstBody.alreadyCancelled, false);
    assert.equal(firstBody.undeliveredValue, 40);
    assert.equal(harness.bulkSale.status, 'İptal');
    assert.equal(harness.bulkSale.isCancelled, true);
    assert.equal(harness.bulkSale.cancelledRemainingQty, 5);
    assert.equal(harness.bulkSale.cancelledRemainingValue, 40);
    assert.equal(harness.expenses.length, 1);
    assert.equal(harness.expenses[0].amount, 40);
    assert.equal(harness.expenses[0].category, 'Zayi/Fire');

    const secondRes = await fetch(`${server.baseUrl}/${bulkSaleId}`, { method: 'DELETE' });
    const secondBody = await secondRes.json();

    assert.equal(secondRes.status, 200);
    assert.equal(secondBody.alreadyCancelled, true);
    assert.equal(secondBody.undeliveredValue, 40);
    assert.equal(harness.expenses.length, 1);
  } finally {
    await server.close();
  }
});

test('DELETE /api/bulk-sales/:id rejects invalid ids', async () => {
  const harness = createHarness();
  const router = bulkSalesRoutes({
    BulkSale: harness.BulkSale,
    Product: harness.Product,
    Expense: harness.Expense
  });
  const server = await startTestServer('/api/bulk-sales', router);

  try {
    const res = await fetch(`${server.baseUrl}/gecersiz-id`, { method: 'DELETE' });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /Geçersiz/);
    assert.equal(harness.expenses.length, 0);
  } finally {
    await server.close();
  }
});

test('PATCH /api/bulk-sales/:id/deliver records delivery events in the database', async () => {
  const productId = '507f1f77bcf86cd799439014';
  const session = {
    withTransaction: async (work) => work(session),
    endSession: () => {}
  };
  const product = {
    _id: productId,
    name: 'Su',
    stock: 5,
    save: async function save() {
      return this;
    }
  };
  const bulkSale = {
    _id: bulkSaleId,
    customer: { _id: '507f1f77bcf86cd799439012', name: 'Ali' },
    items: [{
      product: { _id: productId, name: 'Su' },
      quantity: 5,
      delivered: 2,
      unitPrice: 10
    }],
    status: 'Kısmi Teslim',
    isCancelled: false,
    save: async function save() {
      return this;
    }
  };

  const BulkSale = {
    findById: async (id) => (String(id) === bulkSaleId ? bulkSale : null),
    startSession: async () => session
  };
  const Product = {
    findById: async (id) => (String(id) === productId ? product : null)
  };
  const router = bulkSalesRoutes({ BulkSale, Product, Expense: function Expense() {} });
  const server = await startTestServer('/api/bulk-sales', router);

  try {
    const res = await fetch(`${server.baseUrl}/${bulkSaleId}/deliver`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemIndex: 0, deliveredQuantity: 4 })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.bulkSale.items[0].delivered, 4);
    assert.equal(product.stock, 3);
    assert.equal(body.bulkSale.deliveries.length, 1);
    assert.equal(body.bulkSale.deliveries[0].itemIndex, 0);
    assert.equal(body.bulkSale.deliveries[0].productId, productId);
    assert.equal(body.bulkSale.deliveries[0].productName, 'Su');
    assert.equal(body.bulkSale.deliveries[0].quantity, 2);
    assert.equal(body.bulkSale.deliveries[0].unitPrice, 10);
    assert.equal(Number.isNaN(Date.parse(body.bulkSale.deliveries[0].date)), false);
  } finally {
    await server.close();
  }
});
