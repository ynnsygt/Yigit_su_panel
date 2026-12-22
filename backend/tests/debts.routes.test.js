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

  const bulkSales = [
    {
      customer: { _id: 'b', name: 'Berna' },
      paymentMethod: 'Borç',
      items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 5, delivered: 2, unitPrice: 15 }]
    },
    {
      customer: { _id: 'b', name: 'Berna' },
      paymentMethod: 'Borç',
      debtWrittenOff: true,
      items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 1, delivered: 1, unitPrice: 99 }]
    }
  ];

  const Order = { find: () => chainable(orders) };
  const Payment = { find: () => chainable(payments) };
  const Customer = { find: () => chainable(customers) };
  const BulkSale = { find: () => chainable(bulkSales) };
  const Expense = {};

  const router = debtsRoutes({ Order, Payment, Customer, BulkSale, Expense });
  const server = await startTestServer('/api/debts', router);
  try {
    const res = await fetch(`${server.baseUrl}/`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body, [
      { _id: 'b', name: 'Berna', phone: '222', totalDebt: 60 }
    ]);
  } finally {
    await server.close();
  }
});
