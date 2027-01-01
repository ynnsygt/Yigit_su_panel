const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateFinanceStats,
  calculateCustomerDebts,
  loadDebtSummary
} = require('../utils/financeHelpers');

test('calculateFinanceStats computes delivered revenue, cost, profit, and per-customer debt', () => {
  const orders = [
    {
      customerId: 'c1',
      paymentMethod: 'Nakit',
      totalAmount: 200,
      items: [{ productId: 'p1', quantity: 2, price: 100 }]
    },
    {
      customerId: 'c1',
      paymentMethod: 'Borç',
      totalAmount: 100,
      items: [{ productId: 'p1', quantity: 1, price: 100 }]
    }
  ];

  const payments = [{ customerId: 'c1', amount: 40, method: 'Nakit' }];
  const expenses = [{ amount: 50 }];
  const products = [
    { _id: 'p1', unitPrice: 30 }
  ];

  const stats = calculateFinanceStats({ orders, payments, expenses, products });

  assert.equal(stats.directSales, 200);
  assert.equal(stats.collections, 40);
  assert.deepEqual(stats.paymentMethodTotals, {
    Nakit: 240,
    'K.Kartı': 0,
    IBAN: 0,
    Borç: 100
  });
  assert.equal(stats.totalSales, 300);
  assert.equal(stats.grossSales, 300);
  assert.equal(stats.cashInflow, 240);
  assert.equal(stats.totalExpense, 50);
  assert.equal(stats.totalOutstandingDebt, 60);
  assert.equal(stats.totalCost, 90);
  assert.equal(stats.totalQuantity, 3);
  assert.equal(stats.unitCost, 30);
  assert.equal(stats.grossProfit, 210);
  assert.equal(stats.netProfit, 160);
  assert.equal(stats.currentCash, 190);
});

test('manual debt orders stay out of revenue and profit while their collections add to payment methods and cash', () => {
  const orders = [
    {
      customerId: 'manual-customer',
      paymentMethod: 'Borç',
      totalAmount: 75,
      status: 'Teslim Edildi',
      items: []
    },
    {
      customerId: 'normal-customer',
      paymentMethod: 'Borç',
      totalAmount: 100,
      status: 'Teslim Edildi',
      items: [{ productId: 'p1', quantity: 2, price: 50, unitCost: 10 }]
    }
  ];
  const payments = [
    { customerId: 'manual-customer', amount: 40, method: 'Nakit' },
    { customerId: 'normal-customer', amount: 30, method: 'IBAN' }
  ];

  const stats = calculateFinanceStats({ orders, payments });

  assert.equal(stats.totalSales, 100);
  assert.equal(stats.totalCost, 20);
  assert.equal(stats.manualDebtCollections, 40);
  assert.equal(stats.netProfit, 80);
  assert.equal(stats.cashInflow, 70);
  assert.equal(stats.paymentMethodTotals.Nakit, 40);
  assert.equal(stats.paymentMethodTotals.IBAN, 30);
  assert.equal(stats.paymentMethodTotals['Borç'], 100);
});

test('outstanding debt is calculated per customer and overpayments do not offset other customers', () => {
  const orders = [
    { customerId: 'a', paymentMethod: 'Borç', totalAmount: 100, items: [] },
    { customerId: 'b', paymentMethod: 'Borç', totalAmount: 50, items: [] },
    { customerId: 'd', paymentMethod: 'Borç', totalAmount: 80, items: [] },
    { customerId: 'c', paymentMethod: 'Nakit', totalAmount: 200, items: [] }
  ];
  const payments = [
    { customerId: 'a', amount: 150 },
    { customerId: 'd', amount: 80, writtenOff: true }
  ];

  const debtMap = calculateCustomerDebts(orders, payments);

  assert.equal(debtMap.a.remaining, 0);
  assert.equal(debtMap.b.remaining, 50);
  assert.equal(debtMap.d.remaining, 80);
  assert.equal(debtMap.c, undefined);

  const stats = calculateFinanceStats({ orders, payments });
  assert.equal(stats.totalOutstandingDebt, 130);
});

test('debt stock can use all-time data while income and expense use the period data', () => {
  const periodOrders = [
    {
      paymentMethod: 'Nakit',
      totalAmount: 120,
      items: [{ productId: 'p1', quantity: 1, price: 120 }]
    }
  ];
  const periodPayments = [{ customerId: 'a', amount: 30 }];
  const products = [{ _id: 'p1', unitPrice: 20 }];
  const debtOrders = [
    { customerId: 'a', paymentMethod: 'Borç', totalAmount: 100, items: [{ productId: 'p1', quantity: 1 }] },
    { customerId: 'b', paymentMethod: 'Borç', totalAmount: 40, items: [{ productId: 'p1', quantity: 1 }] }
  ];
  const debtPayments = [{ customerId: 'a', amount: 30 }];

  const stats = calculateFinanceStats({
    orders: periodOrders,
    payments: periodPayments,
    products,
    debtOrders,
    debtPayments
  });

  assert.equal(stats.totalSales, 120);
  assert.equal(stats.cashInflow, 150);
  assert.equal(stats.totalCost, 20);
  assert.equal(stats.netProfit, 100);
  assert.equal(stats.totalOutstandingDebt, 110);
  assert.equal(stats.debtsByCustomer.a.remaining, 70);
  assert.equal(stats.debtsByCustomer.b.remaining, 40);
});

test('manual debt collections linked to orderId use manualDebtOrderIds without proportional sharing', () => {
  const orders = [
    {
      _id: 'manual-1',
      customerId: 'c1',
      paymentMethod: 'Borç',
      totalAmount: 75,
      status: 'Teslim Edildi',
      isManualDebt: true,
      items: []
    },
    {
      _id: 'normal-1',
      customerId: 'c1',
      paymentMethod: 'Borç',
      totalAmount: 100,
      status: 'Teslim Edildi',
      items: [{ productId: 'p1', quantity: 1, price: 100, unitCost: 10 }]
    }
  ];
  const payments = [
    { customerId: 'c1', orderId: 'manual-1', amount: 40, method: 'Nakit' },
    { customerId: 'c1', orderId: 'normal-1', amount: 25, method: 'IBAN' },
    { customerId: 'c1', amount: 30, method: 'Nakit' }
  ];
  const debtSummary = {
    debtsByCustomer: { c1: { customerId: 'c1', debt: 175, paid: 95, remaining: 80 } },
    totalDebtTotals: { c1: 175 },
    manualDebtTotals: { c1: 75 },
    manualDebtOrderIds: ['manual-1']
  };

  const stats = calculateFinanceStats({ orders, payments, debtSummary });

  assert.equal(stats.manualDebtCollections, 52.86);
  assert.equal(stats.netProfit, 90);
  assert.equal(stats.totalOutstandingDebt, 80);
  assert.equal(stats.cashInflow, 95);
});

test('loadDebtSummary uses the shared ledger and falls back to null without find support', async () => {
  assert.equal(await loadDebtSummary({ Order: {}, Payment: {} }), null);

  const orders = [
    {
      _id: 'm1',
      customerId: 'c1',
      paymentMethod: 'Borç',
      status: 'Teslim Edildi',
      totalAmount: 50,
      isManualDebt: true,
      items: [],
      date: new Date(2026, 0, 1)
    },
    {
      _id: 'n1',
      customerId: 'c1',
      paymentMethod: 'Borç',
      status: 'Teslim Edildi',
      totalAmount: 100,
      items: [{ productId: 'p1', quantity: 1, price: 100 }],
      date: new Date(2026, 0, 2)
    }
  ];
  const payments = [
    { _id: 'p1', customerId: 'c1', amount: 30, method: 'Nakit', date: new Date(2026, 0, 3) }
  ];
  const chainable = (data) => ({ lean: async () => data });
  const Order = { find: () => chainable(orders) };
  const Payment = { find: () => chainable(payments) };

  const summary = await loadDebtSummary({ Order, Payment });

  assert.equal(summary.debtsByCustomer.c1.debt, 150);
  assert.equal(summary.debtsByCustomer.c1.paid, 30);
  assert.equal(summary.debtsByCustomer.c1.remaining, 120);
  assert.deepEqual(summary.totalDebtTotals, { c1: 150 });
  assert.deepEqual(summary.manualDebtTotals, { c1: 50 });
  assert.deepEqual(summary.manualDebtOrderIds, ['m1']);
  assert.equal(summary.orderBalances.m1.remaining, 20);
  assert.equal(summary.orderBalances.n1.remaining, 100);
});
