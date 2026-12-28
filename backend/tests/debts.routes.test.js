const test = require('node:test');
const assert = require('node:assert/strict');
const debtsRoutes = require('../routes/debts');
const { startTestServer } = require('./helpers/testServer');

const chainable = (data) => ({
  lean: async () => data
});

test('GET /api/debts returns per-customer remaining debt and ignores overpayments', async () => {
  const customers = [
    { _id: 'a', name: 'Ahmet', phone: '111' },
    { _id: 'b', name: 'Berna', phone: '222' },
    { _id: 'c', name: 'Cem', phone: '333' }
  ];
  const orders = [
    { customerId: 'a', paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 100, items: [] },
    { customerId: 'b', paymentMethod: 'Borç', status: 'Teslim Edildi', totalAmount: 50, items: [] },
    { customerId: 'c', paymentMethod: 'Nakit', status: 'Teslim Edildi', totalAmount: 200, items: [] }
  ];
  const payments = [
    { customerId: 'a', amount: 150, writtenOff: false },
    { customerId: 'b', amount: 20, writtenOff: false },
    { customerId: 'c', amount: 50, writtenOff: false }
  ];

  const Order = { find: () => chainable(orders) };
  const Payment = { find: () => chainable(payments) };
  const Customer = { find: () => chainable(customers) };
  const Expense = {};

  const router = debtsRoutes({ Order, Payment, Customer, Expense });
  const server = await startTestServer('/api/debts', router);
  try {
    const res = await fetch(`${server.baseUrl}/`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body, [
      { _id: 'b', name: 'Berna', phone: '222', totalDebt: 30 }
    ]);
  } finally {
    await server.close();
  }
});
