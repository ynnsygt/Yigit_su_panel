const test = require('node:test');
const assert = require('node:assert/strict');
const ordersRoutes = require('../routes/orders');
const { startTestServer } = require('./helpers/testServer');

const productId = '507f1f77bcf86cd799439011';
const customerId = '507f1f77bcf86cd799439012';
const orderId = '507f1f77bcf86cd799439013';

const baseOrder = ({
  status = 'Hazırlanıyor',
  paymentMethod = '-',
  items = [{ productId, productName: 'Su', quantity: 2, price: 10, total: 20 }],
  totalAmount = 20
} = {}) => ({
  _id: orderId,
  customerName: 'Ali',
  customerId,
  items,
  totalAmount,
  status,
  paymentMethod,
  date: new Date()
});

const createHarness = ({ stock: initialStock = 5, order: initialOrder = null } = {}) => {
  let stock = initialStock;
  let order = initialOrder ? { ...initialOrder } : null;
  let shouldFailSave = false;
  let shouldFailOrderUpdate = false;
  const savedOrders = [];
  const calls = {
    decrements: [],
    increments: [],
    orderUpdates: []
  };
  const product = {
    _id: productId,
    name: 'Su',
    stock: initialStock,
    unitPrice: 2
  };

  const Product = {
    findById: async (id) => (String(id) === productId ? { ...product, stock } : null),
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
    this._id = orderId;
  }
  Order.prototype.save = async function save() {
    if (shouldFailSave) throw new Error('Kayit basarisiz');
    savedOrders.push({ ...this });
    return this;
  };
  Order.startSession = async () => ({
    withTransaction: async () => {
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    },
    endSession: async () => {}
  });
  Order.findById = async (id) => {
    if (String(id) !== orderId || !order) return null;
    return { ...order };
  };
  Order.findByIdAndUpdate = async (_id, update) => {
    calls.orderUpdates.push(update);
    if (shouldFailOrderUpdate) throw new Error('Siparis guncellenemedi');
    if (!order) return null;
    order = { ...order, ...update };
    return { ...order };
  };
  Order.findByIdAndDelete = async (id) => {
    if (String(id) !== orderId || !order) return null;
    const deleted = order;
    order = null;
    return deleted;
  };
  Order.find = () => ({ lean: async () => [] });
  const Payment = { find: () => ({ lean: async () => [] }) };

  return {
    Order,
    Product,
    Payment,
    calls,
    savedOrders,
    getStock: () => stock,
    getOrder: () => order,
    setFailSave: (value) => { shouldFailSave = value; },
    setFailOrderUpdate: (value) => { shouldFailOrderUpdate = value; }
  };
};

const withServer = async (harness, run) => {
  const router = ordersRoutes({
    Order: harness.Order,
    Product: harness.Product,
    Payment: harness.Payment
  });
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
  totalAmount: 20
};

test('POST /api/orders does not change stock and uses the server date', async () => {
  const harness = createHarness({ stock: 5 });
  const before = Date.now();
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...orderPayload, date: '2000-01-01T00:00:00' })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 20);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, []);
    assert.equal(harness.savedOrders.length, 1);
    assert.equal(harness.savedOrders[0].paymentMethod, '-');
    assert.equal(harness.savedOrders[0].unitCost, undefined);
    assert.equal(harness.savedOrders[0].items[0].unitCost, 2);
    assert.ok(harness.savedOrders[0].date.getTime() >= before);
    assert.ok(harness.savedOrders[0].date.getTime() <= Date.now());
  });
});

test('POST /api/orders rounds decimal line and order totals', async () => {
  const harness = createHarness({ stock: 5 });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Ali',
        customerId,
        items: [{ productId, quantity: 3, price: 0.1 }],
        totalAmount: 999
      })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.items[0].total, 0.3);
    assert.equal(body.totalAmount, 0.3);
    assert.equal(harness.savedOrders[0].totalAmount, 0.3);
  });
});

test('PUT /api/orders/:id/status decrements stock when delivered with payment method', async () => {
  const subdocumentItem = (item) => {
    const doc = { toObject: () => ({ ...item }) };
    for (const [key, value] of Object.entries(item)) {
      Object.defineProperty(doc, key, { get: () => value, enumerable: false });
    }
    return doc;
  };
  const order = baseOrder();
  order.items = order.items.map(subdocumentItem);
  const harness = createHarness({ stock: 5, order });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.status, 'Teslim Edildi');
    assert.equal(body.paymentMethod, 'Nakit');
    assert.equal(body.items[0].productId, productId);
    assert.equal(body.items[0].quantity, 2);
    assert.equal(body.items[0].unitCost, 2);
    assert.equal(harness.getStock(), 3);
    assert.deepEqual(harness.calls.decrements, [-2]);
    assert.equal(harness.calls.increments.length, 0);
  });
});

test('PUT /api/orders/:id/status rejects delivery when stock is insufficient', async () => {
  const harness = createHarness({ stock: 1, order: baseOrder() });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /stok yetersiz/i);
    assert.equal(harness.getStock(), 1);
    assert.deepEqual(harness.calls.decrements, []);
    assert.equal(harness.calls.orderUpdates.length, 0);
    assert.equal(harness.getOrder().status, 'Hazırlanıyor');
  });
});

test('PUT /api/orders/:id/status restores stock when saving the delivered order fails', async () => {
  const harness = createHarness({ stock: 5, order: baseOrder() });
  harness.setFailOrderUpdate(true);
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
    });

    assert.equal(res.status, 500);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, [-2]);
    assert.deepEqual(harness.calls.increments, [2]);
    assert.equal(harness.getOrder().status, 'Hazırlanıyor');
  });
});

test('PUT /api/orders/:id editing an active order does not change stock', async () => {
  const harness = createHarness({ stock: 5, order: baseOrder() });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ productId, quantity: 4, price: 10 }],
        totalAmount: 40,
        date: '2000-01-01T00:00:00'
      })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 40);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, []);
    assert.deepEqual(harness.calls.increments, []);
    assert.equal(body.date.getTime ? body.date.getTime() : new Date(body.date).getTime(), harness.getOrder().date.getTime());
  });
});

test('PUT /api/orders/:id editing a delivered order applies stock quantity difference', async () => {
  const harness = createHarness({
    stock: 5,
    order: baseOrder({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ productId, quantity: 4, price: 10 }],
        totalAmount: 40
      })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 40);
    assert.equal(harness.getStock(), 3);
    assert.deepEqual(harness.calls.decrements, [-2]);
    assert.equal(harness.calls.increments.length, 0);
  });
});

test('PUT /api/orders/:id reducing delivered order quantity restores stock', async () => {
  const harness = createHarness({
    stock: 5,
    order: baseOrder({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ productId, quantity: 1, price: 10 }],
        totalAmount: 10
      })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 10);
    assert.equal(harness.getStock(), 6);
    assert.deepEqual(harness.calls.increments, [1]);
    assert.equal(harness.calls.decrements.length, 0);
  });
});

test('DELETE /api/orders/:id restores stock only for delivered orders', async () => {
  const deliveredHarness = createHarness({
    stock: 5,
    order: baseOrder({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
  });
  await withServer(deliveredHarness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal(deliveredHarness.getStock(), 7);
    assert.deepEqual(deliveredHarness.calls.increments, [2]);
  });

  const activeHarness = createHarness({ stock: 5, order: baseOrder() });
  await withServer(activeHarness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal(activeHarness.getStock(), 5);
    assert.deepEqual(activeHarness.calls.increments, []);
    assert.deepEqual(activeHarness.calls.decrements, []);
  });
});
