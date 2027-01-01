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

const createHarness = ({
  stock: initialStock = 5,
  order: initialOrder = null,
  useTransaction = false,
  extraOrders = [],
  payments = []
} = {}) => {
  let stock = initialStock;
  let order = initialOrder ? { ...initialOrder } : null;
  let shouldFailSave = false;
  let shouldFailOrderUpdate = false;
  const savedOrders = [];
  const session = { id: 'tx-session' };
  const calls = {
    decrements: [],
    increments: [],
    orderUpdates: [],
    movements: [],
    paymentUpdates: []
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
    withTransaction: async (work) => {
      if (!useTransaction) {
        throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
      }
      await work(session);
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
  Order.find = () => ({ lean: async () => (order ? [order, ...extraOrders] : [...extraOrders]) });
  const Payment = {
    find: () => ({ lean: async () => payments }),
    updateOne: async (filter, update, options) => {
      calls.paymentUpdates.push({ filter, update, options });
      return { modifiedCount: 1 };
    }
  };

  function StockMovement(data) {
    Object.assign(this, data);
    this._id = `movement-${calls.movements.length + 1}`;
  }
  StockMovement.prototype.save = async function save(options) {
    this.saveOptions = options;
    calls.movements.push(this);
    return this;
  };

  return {
    Order,
    Product,
    Payment,
    StockMovement,
    session,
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
    Payment: harness.Payment,
    StockMovement: harness.StockMovement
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

test('POST /api/orders does not change stock and persists the supplied valid date', async () => {
  const harness = createHarness({ stock: 5 });
  await withServer(harness, async (baseUrl) => {
    const before = new Date();
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...orderPayload, date: '2000-01-01' })
    });
    const body = await res.json();
    const after = new Date();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 20);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, []);
    assert.equal(harness.savedOrders.length, 1);
    assert.equal(harness.savedOrders[0].paymentMethod, '-');
    assert.equal(harness.savedOrders[0].unitCost, undefined);
    assert.equal(harness.savedOrders[0].items[0].unitCost, 2);
    assert.equal(harness.savedOrders[0].date.getFullYear(), 2000);
    assert.equal(harness.savedOrders[0].date.getMonth(), 0);
    assert.equal(harness.savedOrders[0].date.getDate(), 1);
    const clockMs = (date) => (((date.getHours() * 60 + date.getMinutes()) * 60 + date.getSeconds()) * 1000) + date.getMilliseconds();
    const savedClock = clockMs(harness.savedOrders[0].date);
    const beforeDiff = Math.abs(savedClock - clockMs(before));
    const afterDiff = Math.abs(savedClock - clockMs(after));
    assert.ok(Math.min(beforeDiff, 86400000 - beforeDiff) < 10000, 'Sipariş saati güncel saatten sapmamalı');
    assert.ok(Math.min(afterDiff, 86400000 - afterDiff) < 10000, 'Sipariş saati güncel saatten sapmamalı');
  });
});

test('POST /api/orders rejects future dates and mismatched totals', async () => {
  const harness = createHarness({ stock: 5 });
  await withServer(harness, async (baseUrl) => {
    const futureRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...orderPayload, date: '2999-01-01' })
    });
    assert.equal(futureRes.status, 400);
    assert.match((await futureRes.json()).error, /gelecekte olamaz/);

    const mismatchRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Ali',
        customerId,
        items: [{ productId, quantity: 3, price: 0.1 }],
        totalAmount: 999
      })
    });
    assert.equal(mismatchRes.status, 400);
    assert.match((await mismatchRes.json()).error, /uyuşmuyor/);
    assert.equal(harness.savedOrders.length, 0);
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
        items: [{ productId, quantity: 3, price: 0.1 }]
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
    assert.deepEqual(harness.calls.movements.map((m) => [m.type, m.quantityDelta]), [
      ['sale', -2],
      ['return', 2]
    ]);
  });
});

test('PUT /api/orders/:id/status records stock movement with the active transaction session', async () => {
  const harness = createHarness({ stock: 5, order: baseOrder(), useTransaction: true });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Teslim Edildi', paymentMethod: 'Nakit' })
    });

    assert.equal(res.status, 200);
    assert.equal(harness.getStock(), 3);
  });

  assert.equal(harness.calls.movements.length, 1);
  assert.equal(harness.calls.movements[0].type, 'sale');
  assert.equal(harness.calls.movements[0].saveOptions?.session, harness.session);
});

test('reducing a delivered debt order reallocates existing payments oldest first', async () => {
  const otherOrderId = '507f1f77bcf86cd799439014';
  const paymentId = '507f1f77bcf86cd799439015';
  const harness = createHarness({
    stock: 5,
    order: baseOrder({ status: 'Teslim Edildi', paymentMethod: 'Borç' }),
    extraOrders: [{
      _id: otherOrderId,
      customerId,
      paymentMethod: 'Borç',
      status: 'Teslim Edildi',
      totalAmount: 50,
      date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      items: []
    }],
    payments: [{
      _id: paymentId,
      customerId,
      amount: 20,
      method: 'Nakit',
      date: new Date(),
      allocations: [{ orderId, amount: 20 }],
      allocationMode: 'order'
    }]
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
  });

  assert.equal(harness.calls.paymentUpdates.length, 1);
  assert.deepEqual(harness.calls.paymentUpdates[0].filter, { _id: paymentId });
  assert.deepEqual(harness.calls.paymentUpdates[0].update.$set, {
    allocations: [
      { orderId, amount: 10 },
      { orderId: otherOrderId, amount: 10 }
    ],
    allocationMode: 'oldest',
    orderId
  });
});

test('order mutation endpoints reject manual debt records', async () => {
  const manualDebt = baseOrder({
    status: 'Teslim Edildi',
    paymentMethod: 'Borç',
    items: [],
    totalAmount: 100
  });
  const harness = createHarness({ stock: 5, order: manualDebt });
  await withServer(harness, async (baseUrl) => {
    const updateRes = await fetch(`${baseUrl}/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalAmount: 50 })
    });
    assert.equal(updateRes.status, 400);
    assert.match((await updateRes.json()).error, /Manuel borç/);

    const statusRes = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Hazırlanıyor' })
    });
    assert.equal(statusRes.status, 400);
    assert.match((await statusRes.json()).error, /Manuel borç/);

    const deleteRes = await fetch(`${baseUrl}/${orderId}`, { method: 'DELETE' });
    assert.equal(deleteRes.status, 400);
    assert.match((await deleteRes.json()).error, /Manuel borç/);
  });
  assert.equal(harness.calls.orderUpdates.length, 0);
  assert.equal(harness.getStock(), 5);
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
        date: '2000-01-01'
      })
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.totalAmount, 40);
    assert.equal(harness.getStock(), 5);
    assert.deepEqual(harness.calls.decrements, []);
    assert.deepEqual(harness.calls.increments, []);
    const orderDate = new Date(harness.getOrder().date);
    assert.equal(orderDate.getFullYear(), 2000);
    assert.equal(orderDate.getMonth(), 0);
    assert.equal(orderDate.getDate(), 1);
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
