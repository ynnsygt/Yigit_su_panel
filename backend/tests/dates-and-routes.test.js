const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');
const expensesRoutes = require('../routes/expenses');
const debtsRoutes = require('../routes/debts');
const financeRoutes = require('../routes/finance');
const paymentsRoutes = require('../routes/payments');

const validId = '507f1f77bcf86cd799439011';
const customerId = '507f1f77bcf86cd799439012';

const makeQuery = (data, onFilter) => {
  const state = { skip: 0, limit: null };
  const query = {
    populate() { return query; },
    sort() { return query; },
    skip(value) { state.skip = value; return query; },
    limit(value) { state.limit = value; return query; },
    then(resolve, reject) {
      const result = state.limit ? data.slice(state.skip, state.skip + state.limit) : data;
      return Promise.resolve(result).then(resolve, reject);
    }
  };
  if (onFilter) {
    const original = query.then;
    query.then = (resolve, reject) => {
      onFilter();
      return original(resolve, reject);
    };
  }
  return query;
};

const chainable = (data) => ({ lean: async () => data });

const withServer = async (mountPath, router, run) => {
  const server = await startTestServer(mountPath, router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

test('expense routes validate date queries and persist valid create/update dates', async () => {
  const filters = [];
  const saved = [];
  const updates = [];

  function Expense(data) {
    Object.assign(this, data);
    this._id = validId;
  }
  Expense.prototype.save = async function save() {
    saved.push(this);
    return this;
  };
  Expense.find = (filter) => makeQuery([], () => filters.push(filter));
  Expense.findById = async (id) => ({ _id: id, title: 'Kira', amount: 500, category: 'Kira' });
  Expense.findByIdAndUpdate = async (id, update) => {
    updates.push(update);
    return { ...update, _id: id };
  };

  const router = expensesRoutes({ Expense });
  await withServer('/api/expenses', router, async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/?startDate=2026-01-01`);
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.ok(badBody.error);

    const listRes = await fetch(`${baseUrl}/?startDate=2026-01-01&endDate=2026-01-31`);
    assert.equal(listRes.status, 200);
    assert.equal(filters.length, 1);
    assert.equal(filters[0].date.$gte.getFullYear(), 2026);
    assert.equal(filters[0].date.$gte.getMonth(), 0);
    assert.equal(filters[0].date.$gte.getDate(), 1);
    assert.equal(filters[0].date.$lte.getDate(), 31);

    const createRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Kira', amount: 500, category: 'Kira', date: '2026-01-15' })
    });
    assert.equal(createRes.status, 201);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].date instanceof Date);
    assert.equal(saved[0].date.getFullYear(), 2026);
    assert.equal(saved[0].date.getMonth(), 0);
    assert.equal(saved[0].date.getDate(), 15);

    const futureCreateRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Gelecek', amount: 10, category: 'Genel', date: '2999-01-01' })
    });
    assert.equal(futureCreateRes.status, 400);
    assert.match((await futureCreateRes.json()).error, /gelecekte olamaz/);
    assert.equal(saved.length, 1);

    const optionalNoteRes = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 125, category: 'Benzin' })
    });
    assert.equal(optionalNoteRes.status, 201);
    assert.equal(saved[1].title, 'Benzin');
    assert.equal(saved[1].category, 'Benzin');

    const updateRes = await fetch(`${baseUrl}/${validId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-02-20' })
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].date.getFullYear(), 2026);
    assert.equal(updates[0].date.getMonth(), 1);
    assert.equal(updates[0].date.getDate(), 20);
  });
});

test('manual debt route persists date, note and normalized debt payment method', async () => {
  const saved = [];
  const Customer = {
    findById: async () => ({ _id: customerId, name: 'Ali Veli' })
  };
  function Order(data) {
    Object.assign(this, data);
    this._id = validId;
  }
  Order.prototype.save = async function save() {
    saved.push(this);
    return this;
  };
  Order.startSession = async () => ({
    withTransaction: async (work) => work(),
    endSession: async () => {}
  });

  const router = debtsRoutes({ Order, Payment: {}, Customer, Expense: {} });
  await withServer('/api/debts', router, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId,
        customerName: 'Eski Ad',
        amount: 75,
        date: '2026-01-15',
        description: 'Devir bakiye'
      })
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].customerName, 'Ali Veli');
    assert.equal(saved[0].totalAmount, 75);
    assert.equal(saved[0].paymentMethod, 'Borç');
    assert.equal(saved[0].note, 'Devir bakiye');
    assert.equal(saved[0].date.getFullYear(), 2026);
    assert.equal(saved[0].date.getMonth(), 0);
    assert.equal(saved[0].date.getDate(), 15);
    assert.equal(body.totalAmount, 75);
  });
});

test('finance stats exposes manual debt and borrow categories and validates dates', async () => {
  const orders = [
    {
      _id: 'o1',
      customerId,
      customerName: 'Ali',
      items: [],
      totalAmount: 75,
      status: 'Teslim Edildi',
      paymentMethod: 'Borç',
      date: new Date(2026, 0, 15),
      note: 'Devir'
    },
    {
      _id: 'o2',
      customerId,
      customerName: 'Ali',
      items: [{ productName: 'Su', quantity: 2 }],
      totalAmount: 100,
      status: 'Teslim Edildi',
      paymentMethod: 'Borç',
      date: new Date(2026, 0, 16)
    },
    {
      _id: 'o3',
      customerId,
      customerName: 'Veli',
      items: [{ productName: 'Su', quantity: 1 }],
      totalAmount: 40,
      status: 'Teslim Edildi',
      paymentMethod: 'Nakit',
      date: new Date(2026, 0, 17)
    }
  ];
  const Order = { find: () => chainable(orders) };
  const Payment = { find: () => chainable([]) };
  const Expense = { find: () => chainable([]) };
  const Product = { find: () => chainable([]) };

  const router = financeRoutes({ Order, Payment, Expense, Product });
  await withServer('/api/finance', router, async (baseUrl) => {
    const invalidRes = await fetch(`${baseUrl}/stats?startDate=2026-01-01`);
    assert.equal(invalidRes.status, 400);

    const res = await fetch(`${baseUrl}/stats?category=Manuel%20Bor%C3%A7%20Ekleme&startDate=2026-01-01&endDate=2026-01-31`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.transactions.length, 1);
    assert.equal(body.transactions[0].category, 'Manuel Borç Ekleme');
    assert.equal(body.transactions[0].sourceType, 'manual-debt');
    assert.equal(body.filteredTotal, 75);

    const debtRes = await fetch(`${baseUrl}/stats?category=Bor%C3%A7lar&startDate=2026-01-01&endDate=2026-01-31`);
    const debtBody = await debtRes.json();
    assert.equal(debtRes.status, 200);
    assert.equal(debtBody.transactions.length, 1);
    assert.equal(debtBody.transactions[0].category, 'Borçlar');
    assert.equal(debtBody.filteredTotal, 100);
  });
});

test('payment route stores the supplied collection date', async () => {
  const saved = [];
  function Payment(data) {
    Object.assign(this, data);
    this._id = validId;
  }
  Payment.prototype.save = async function save() {
    saved.push(this);
    return this;
  };
  Payment.startSession = async () => ({
    withTransaction: async (work) => work(),
    endSession: async () => {}
  });
  Payment.find = () => chainable([]);

  const debtOrders = [{
    customerId,
    paymentMethod: 'Borç',
    status: 'Teslim Edildi',
    totalAmount: 100,
    items: []
  }];
  const Order = { find: () => chainable(debtOrders) };

  const router = paymentsRoutes({ Payment, Order });
  await withServer('/api/payments', router, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId, amount: 25, method: 'IBAN', date: '2026-01-15' })
    });

    assert.equal(res.status, 201);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].date.getFullYear(), 2026);
    assert.equal(saved[0].date.getMonth(), 0);
    assert.equal(saved[0].date.getDate(), 15);
  });
});
