const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateFinanceStats,
  calculateCustomerDebts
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

test('manual debt orders stay out of revenue while their collections add to payment methods and net profit', () => {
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
  assert.equal(stats.netProfit, 120);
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
