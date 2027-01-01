const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isActiveRecord,
  isDebtOrder,
  isActivePayment,
  filterDebtOrders,
  buildDebtLedger,
  planPaymentAllocation,
  syncCustomerPaymentAllocations,
  getOrderAllocatedPaid
} = require('../utils/debtHelpers');
const { normalizePhone } = require('../utils/phone');

const order = (overrides = {}) => ({
  _id: 'o1',
  customerId: 'c1',
  paymentMethod: 'Borç',
  status: 'Teslim Edildi',
  totalAmount: 100,
  date: '2026-01-01',
  items: [{ productId: 'p1', quantity: 1, price: 100 }],
  ...overrides
});

const payment = (overrides = {}) => ({
  _id: 'p1',
  customerId: 'c1',
  amount: 20,
  date: '2026-01-02',
  ...overrides
});

test('soft-deleted and refunded records stay out of the debt ledger', () => {
  const orders = [
    order({ _id: 'active' }),
    order({ _id: 'deleted', isDeleted: true }),
    order({ _id: 'draft', status: 'Hazırlanıyor' })
  ];
  const payments = [
    payment({ _id: 'active-payment', amount: 10 }),
    payment({ _id: 'refunded', amount: 30, refunded: true }),
    payment({ _id: 'deleted-payment', amount: 40, isDeleted: true }),
    payment({ _id: 'written-off', amount: 50, writtenOff: true })
  ];

  assert.equal(isActiveRecord({ isDeleted: true }), false);
  assert.equal(isDebtOrder(orders[1]), false);
  assert.equal(isDebtOrder(orders[2]), false);
  assert.equal(isActivePayment(payments[1]), false);
  assert.equal(filterDebtOrders(orders).length, 1);

  const ledger = buildDebtLedger(orders, payments);
  assert.equal(ledger.debtsByCustomer.c1.debt, 100);
  assert.equal(ledger.debtsByCustomer.c1.paid, 10);
  assert.equal(ledger.debtsByCustomer.c1.remaining, 90);
  assert.equal(ledger.activeDebtOrders.length, 1);
  assert.equal(ledger.activePayments.length, 1);
});

test('payments without explicit allocations are distributed oldest first', () => {
  const orders = [
    order({ _id: 'new', totalAmount: 50, date: '2026-02-01' }),
    order({ _id: 'old', totalAmount: 40, date: '2026-01-01' })
  ];
  const payments = [payment({ _id: 'p1', amount: 60 })];
  const ledger = buildDebtLedger(orders, payments);

  assert.deepEqual(ledger.paymentAllocations['id:p1'], [
    { orderId: 'old', amount: 40 },
    { orderId: 'new', amount: 20 }
  ]);
  assert.equal(ledger.orderBalances.old.remaining, 0);
  assert.equal(ledger.orderBalances.new.remaining, 30);
  assert.equal(ledger.debtsByCustomer.c1.remaining, 30);
});

test('planPaymentAllocation uses oldest-first or a constrained explicit order', () => {
  const orders = [
    order({ _id: 'old', totalAmount: 100, date: '2026-01-01' }),
    order({ _id: 'new', totalAmount: 50, date: '2026-02-01' })
  ];
  const payments = [payment({ _id: 'p1', amount: 20 })];

  const oldestPlan = planPaymentAllocation({ orders, payments, amount: 100 });
  assert.equal(oldestPlan.allocationMode, 'oldest');
  assert.deepEqual(oldestPlan.allocations, [
    { orderId: 'old', amount: 80 },
    { orderId: 'new', amount: 20 }
  ]);

  const explicitPlan = planPaymentAllocation({ orders, payments, amount: 30, orderId: 'new' });
  assert.equal(explicitPlan.allocationMode, 'order');
  assert.deepEqual(explicitPlan.allocations, [{ orderId: 'new', amount: 30 }]);
  assert.equal(explicitPlan.orderId, 'new');

  assert.throws(
    () => planPaymentAllocation({ orders, payments, amount: 51, orderId: 'new' }),
    /seçilen siparişin kalan borcundan/
  );
  assert.throws(
    () => planPaymentAllocation({ orders, payments, amount: 131 }),
    /kalan borçtan/
  );
});

test('payment updates can exclude the payment being replaced', () => {
  const orders = [order({ _id: 'o1', totalAmount: 100 })];
  const payments = [
    payment({ _id: 'p1', amount: 30 }),
    payment({ _id: 'p2', amount: 20 })
  ];

  const plan = planPaymentAllocation({
    orders,
    payments,
    amount: 50,
    excludePaymentId: 'p1'
  });
  assert.deepEqual(plan.allocations, [{ orderId: 'o1', amount: 50 }]);
  assert.equal(getOrderAllocatedPaid({ orders, payments, orderId: 'o1' }), 50);
  assert.equal(
    getOrderAllocatedPaid({ orders, payments, orderId: 'o1', excludePaymentId: 'p1' }),
    20
  );
});

test('customer payment allocations can be resynchronized oldest first after debt changes', async () => {
  const orders = [
    order({ _id: 'old', totalAmount: 20, date: '2026-01-01' }),
    order({ _id: 'new', totalAmount: 80, date: '2026-02-01' })
  ];
  const payments = [
    payment({
      _id: 'p1',
      amount: 80,
      date: '2026-01-02',
      allocations: [{ orderId: 'new', amount: 80 }],
      allocationMode: 'order'
    }),
    payment({
      _id: 'p2',
      amount: 10,
      date: '2026-01-03',
      allocations: [{ orderId: 'new', amount: 10 }],
      allocationMode: 'order'
    })
  ];
  const updates = [];
  const Order = { find: () => ({ lean: async () => orders }) };
  const Payment = {
    find: () => ({ lean: async () => payments }),
    updateOne: async (filter, update, options) => {
      updates.push({ filter, update, options });
      return { modifiedCount: 1 };
    }
  };

  const result = await syncCustomerPaymentAllocations({
    Order,
    Payment,
    customerId: 'c1'
  });

  assert.equal(result.length, 2);
  assert.deepEqual(updates[0].filter, { _id: 'p1' });
  assert.deepEqual(updates[0].update.$set, {
    allocations: [
      { orderId: 'old', amount: 20 },
      { orderId: 'new', amount: 60 }
    ],
    allocationMode: 'oldest',
    orderId: 'old'
  });
  assert.deepEqual(updates[1].update.$set, {
    allocations: [{ orderId: 'new', amount: 10 }],
    allocationMode: 'oldest',
    orderId: 'new'
  });
});

test('phone normalization removes formatting and Turkish country prefix', () => {
  assert.equal(normalizePhone('0555 000 00 00'), '5550000000');
  assert.equal(normalizePhone('+90 (555) 000-00-00'), '5550000000');
  assert.equal(normalizePhone('abc'), '');
});
