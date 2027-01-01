const test = require('node:test');
const assert = require('node:assert/strict');
const paymentsRoutes = require('../routes/payments');
const { startTestServer } = require('./helpers/testServer');

const customerId = '507f1f77bcf86cd799439011';
const paymentId = '507f1f77bcf86cd799439012';

const chainable = (data) => ({
  lean: async () => data
});

const createHarness = ({
  debtOrders = [],
  paymentsList = [],
  existingPayment = null,
  orderLookup = null
} = {}) => {
  const createdPayments = [];
  const savedPayment = existingPayment ? { ...existingPayment } : null;

  function Payment(data) {
    Object.assign(this, data);
    this._id = paymentId;
  }
  Payment.prototype.save = async function save() {
    createdPayments.push(this);
    return this;
  };
  Payment.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {}
  });
  Payment.find = () => chainable(paymentsList);
  Payment.findById = async (id) => {
    if (!savedPayment || String(savedPayment._id) !== String(id)) return null;
    return savedPayment;
  };
  Payment.findByIdAndUpdate = async (id, update) => {
    if (!savedPayment || String(savedPayment._id) !== String(id)) return null;
    Object.assign(savedPayment, update);
    return savedPayment;
  };
  Payment.findByIdAndDelete = async (id) => {
    if (!savedPayment || String(savedPayment._id) !== String(id)) return null;
    return savedPayment;
  };

  const Order = {
    find: () => chainable(debtOrders),
    findById: async (id) => (orderLookup && String(orderLookup._id) === String(id) ? orderLookup : null)
  };

  return { Payment, Order, createdPayments };
};

const withServer = async (harness, run) => {
  const router = paymentsRoutes({
    Payment: harness.Payment,
    Order: harness.Order
  });
  const server = await startTestServer('/api/payments', router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

const debtOrder = (totalAmount) => ({
  customerId,
  paymentMethod: 'Borç',
  status: 'Teslim Edildi',
  totalAmount,
  items: []
});

test('POST /api/payments rejects negative and non-positive amounts', async () => {
  const harness = createHarness();
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: -50, method: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /pozitif/);
    assert.equal(harness.createdPayments.length, 0);
  });
});

test('POST /api/payments rejects amounts above remaining debt', async () => {
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    paymentsList: [{ _id: 'p1', customerId, amount: 40, writtenOff: false }]
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 61, method: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /fazla olamaz/);
    assert.equal(harness.createdPayments.length, 0);
  });
});

test('POST /api/payments rejects customers with no remaining debt', async () => {
  const harness = createHarness({
    debtOrders: [debtOrder(30)],
    paymentsList: [{ _id: 'p1', customerId, amount: 50, writtenOff: false }]
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 10, method: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /borcu bulunmamaktadır/);
    assert.equal(harness.createdPayments.length, 0);
  });
});

test('POST /api/payments creates a payment within the remaining debt', async () => {
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    paymentsList: [{ _id: 'p1', customerId, amount: 40, writtenOff: false }]
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 60, method: 'IBAN' })
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(body.amount, 60);
    assert.equal(body.method, 'IBAN');
    assert.equal(harness.createdPayments.length, 1);
  });
});

test('POST /api/payments rejects Borç as collection method', async () => {
  const harness = createHarness({ debtOrders: [debtOrder(100)] });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 10, method: 'Borç' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /Geçersiz/);
    assert.equal(harness.createdPayments.length, 0);
  });
});

test('POST /api/payments rejects an order belonging to another customer', async () => {
  const orderId = '507f1f77bcf86cd799439013';
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    orderLookup: { _id: orderId, customerId: '507f1f77bcf86cd799439099' }
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 10, method: 'Nakit', orderId })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /ait değil/);
    assert.equal(harness.createdPayments.length, 0);
  });
});

test('POST /api/payments rejects orders that are not delivered debt orders', async () => {
  const orderId = '507f1f77bcf86cd799439014';
  for (const lookup of [
    { _id: orderId, customerId, status: 'Bekliyor', paymentMethod: 'Borç' },
    { _id: orderId, customerId, status: 'Teslim Edildi', paymentMethod: 'Nakit' }
  ]) {
    const harness = createHarness({
      debtOrders: [debtOrder(100)],
      orderLookup: lookup
    });
    await withServer(harness, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId, amount: 10, method: 'Nakit', orderId })
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.match(body.error, /teslim edilmiş borç siparişine/);
      assert.equal(harness.createdPayments.length, 0);
    });
  }
});

test('POST /api/payments accepts a delivered debt order for the same customer', async () => {
  const orderId = '507f1f77bcf86cd799439015';
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    orderLookup: { _id: orderId, customerId, status: 'Teslim Edildi', paymentMethod: 'Borç', totalAmount: 100 }
  });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 9.994, method: 'Nakit', orderId })
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(body.amount, 9.99);
    assert.equal(body.orderId, orderId);
  });
});

test('PUT and DELETE reject written-off payments', async () => {
  const existingPayment = {
    _id: paymentId,
    customerId,
    amount: 40,
    method: 'Nakit',
    writtenOff: true
  };
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    paymentsList: [existingPayment],
    existingPayment
  });
  await withServer(harness, async (baseUrl) => {
    const putRes = await fetch(`${baseUrl}/${paymentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 10 })
    });
    assert.equal(putRes.status, 400);
    assert.equal(existingPayment.amount, 40);

    const deleteRes = await fetch(`${baseUrl}/${paymentId}`, { method: 'DELETE' });
    assert.equal(deleteRes.status, 400);
  });
});

test('POST /api/payments stores oldest-first allocations across multiple debt orders', async () => {
  const oldOrderId = '507f1f77bcf86cd799439021';
  const newOrderId = '507f1f77bcf86cd799439022';
  const harness = createHarness({
    debtOrders: [
      { _id: oldOrderId, customerId, paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 100, items: [], date: '2026-01-01' },
      { _id: newOrderId, customerId, paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 100, items: [], date: '2026-02-01' }
    ],
    paymentsList: [
      { _id: 'p1', customerId, amount: 20, method: 'Nakit', date: '2026-01-05', writtenOff: false }
    ]
  });

  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 90, method: 'Nakit' })
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(body.allocationMode, 'oldest');
    assert.equal(body.orderId, oldOrderId);
    assert.deepEqual(body.allocations, [
      { orderId: oldOrderId, amount: 80 },
      { orderId: newOrderId, amount: 10 }
    ]);
  });
});

test('POST /api/payments with explicit order constrains allocation to that order', async () => {
  const oldOrderId = '507f1f77bcf86cd799439031';
  const newOrderId = '507f1f77bcf86cd799439032';
  const debtOrders = [
    { _id: oldOrderId, customerId, paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 100, items: [], date: '2026-01-01' },
    { _id: newOrderId, customerId, paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 50, items: [], date: '2026-02-01' }
  ];
  const harness = createHarness({
    debtOrders,
    orderLookup: { ...debtOrders[1] }
  });

  await withServer(harness, async (baseUrl) => {
    const okRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 30, method: 'IBAN', orderId: newOrderId })
    });
    const okBody = await okRes.json();
    assert.equal(okRes.status, 201);
    assert.equal(okBody.allocationMode, 'order');
    assert.equal(okBody.orderId, newOrderId);
    assert.deepEqual(okBody.allocations, [{ orderId: newOrderId, amount: 30 }]);
  });

  const overHarness = createHarness({
    debtOrders,
    orderLookup: { ...debtOrders[1] }
  });
  await withServer(overHarness, async (baseUrl) => {
    const tooMuchRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 51, method: 'IBAN', orderId: newOrderId })
    });
    assert.equal(tooMuchRes.status, 400);
    assert.match((await tooMuchRes.json()).error, /seçilen siparişin kalan borcundan/);
  });
});

test('PUT /api/payments/:id rejects amount above remaining debt and negative amounts', async () => {
  const existingPayment = { _id: paymentId, customerId, amount: 40, method: 'Nakit', writtenOff: false };
  const harness = createHarness({
    debtOrders: [debtOrder(100)],
    paymentsList: [existingPayment, { _id: 'other', customerId, amount: 20, method: 'Nakit', writtenOff: false }],
    existingPayment
  });

  await withServer(harness, async (baseUrl) => {
    const overRes = await fetch(`${baseUrl}/${paymentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 81 })
    });
    const overBody = await overRes.json();
    assert.equal(overRes.status, 400);
    assert.match(overBody.error, /fazla olamaz/);

    const negativeRes = await fetch(`${baseUrl}/${paymentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: -5 })
    });
    const negativeBody = await negativeRes.json();
    assert.equal(negativeRes.status, 400);
    assert.match(negativeBody.error, /pozitif/);

    const validRes = await fetch(`${baseUrl}/${paymentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50, method: 'IBAN' })
    });
    const validBody = await validRes.json();
    assert.equal(validRes.status, 200);
    assert.equal(validBody.amount, 50);
    assert.equal(validBody.method, 'IBAN');
  });
});
