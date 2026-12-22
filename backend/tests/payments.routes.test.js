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
  existingPayment = null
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

  const Order = { find: () => chainable(debtOrders) };
  const BulkSale = { find: () => chainable([]) };

  return { Payment, Order, BulkSale, createdPayments };
};

const withServer = async (harness, run) => {
  const router = paymentsRoutes({
    Payment: harness.Payment,
    Order: harness.Order,
    BulkSale: harness.BulkSale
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

test('POST /api/payments collects bulk sale debt', async () => {
  const PaymentsHarness = createHarness({
    paymentsList: []
  });
  const bulkSales = [{
    customer: { _id: customerId, name: 'Ali' },
    paymentMethod: 'Borç',
    items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 5, delivered: 3, unitPrice: 20 }]
  }];
  PaymentsHarness.BulkSale.find = () => chainable(bulkSales);

  await withServer(PaymentsHarness, async (baseUrl) => {
    const overRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 61, method: 'Nakit' })
    });
    assert.equal(overRes.status, 400);

    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 60, method: 'Nakit' })
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.amount, 60);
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
