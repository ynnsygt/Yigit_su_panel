const test = require('node:test');
const assert = require('node:assert/strict');
const ordersRoutes = require('../routes/orders');
const { startTestServer } = require('./helpers/testServer');

const productId = '507f1f77bcf86cd799439011';
const customerId = '507f1f77bcf86cd799439012';

const createHarness = () => {
  let stock = 5;
  let shouldFailSave = false;
  const calls = {
    decrements: [],
    increments: []
  };
  const product = {
    _id: productId,
    name: 'Su',
    stock: 5,
    unitPrice: 2
  };

  const Product = {
    findById: async () => ({ ...product, stock }),
    findOneAndUpdate: async (filter, update) => {
      if (stock < filter.stock.$gte) return null;
      stock += update.$inc.stock;
      calls.decrements.push(update.$inc.stock);
      return { ...product, stock };
    },
    findByIdAndUpdate: async (_id, update) => {
      stock += update.$inc.stock;
      calls.increments.push(update.$inc.stock);
      return { ...product, stock };
    }
  };

  function Order(data) {
    Object.assign(this, data);
    this._id = '507f1f77bcf86cd799439013';
  }
  Order.prototype.save = async function save() {
    if (shouldFailSave) throw new Error('Kayit basarisiz');
    return this;
  };
  Order.startSession = async () => ({
    withTransaction: async () => {
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    },
    endSession: async () => {}
  });

  return {
    Order,
    Product,
    calls,
    getStock: () => stock,
    setFailSave: (value) => { shouldFailSave = value; }
  };
};

const withServer = async (harness, run) => {
  const router = ordersRoutes({ Order: harness.Order, Product: harness.Product });
  const server = await startTestServer('/api/orders', router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

const orderPayload = {
  customerName: 'Ali',
  customerId,
  items: [{ productId, quantity: 2, price: 10 }],
  paymentMethod: 'Nakit'
};

test('POST /api/orders decrements stock atomically and saves the order', async () => {
  const harness = createHarness();
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderPayload)
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 20);
    assert.equal(harness.getStock(), 3);
    assert.deepEqual(harness.calls.decrements, [-2]);
    assert.equal(harness.calls.increments.length, 0);
  });
});

test('POST /api/orders restores stock when saving the order fails', async () => {
  const harness = createHarness();
  harness.setFailSave(true);
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderPayload)
    });

    assert.equal(res.status, 500);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, [-2]);
    assert.deepEqual(harness.calls.increments, [2]);
  });
});

test('POST /api/orders rejects an atomic stock decrement that loses the race', async () => {
  const harness = createHarness();
  harness.Product.findOneAndUpdate = async () => null;
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderPayload)
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.ok(body.error);
    assert.equal(harness.getStock(), 5);
    assert.equal(harness.calls.decrements.length, 0);
  });
});
