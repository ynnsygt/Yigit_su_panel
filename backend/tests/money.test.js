const test = require('node:test');
const assert = require('node:assert/strict');
const { roundMoney } = require('../utils/money');
const { calculateFinanceStats, calculateCustomerDebts } = require('../utils/financeHelpers');
const { calculatePaymentTotals } = require('../utils/paymentMethods');
const { summarizeProductSales } = require('../utils/reportHelpers');

test('roundMoney rounds to two decimal places without floating point artifacts', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(2.675), 2.68);
  assert.equal(roundMoney(-2.675), -2.68);
  assert.equal(roundMoney('abc'), 0);
  assert.equal(roundMoney(Infinity), 0);
  assert.equal(Object.is(roundMoney(-0), 0), true);
});

test('calculateFinanceStats returns clean monetary values', () => {
  const orders = [{
    customerId: 'c1',
    paymentMethod: 'Nakit',
    totalAmount: 0.3,
    items: [{ productId: 'p1', quantity: 3, price: 0.1, unitCost: 0.1 }]
  }];
  const payments = [
    { customerId: 'c2', amount: 0.1, method: 'IBAN' },
    { customerId: 'c2', amount: 0.2, method: 'IBAN' }
  ];
  const expenses = [{ amount: 0.1 }, { amount: 0.2 }];
  const products = [{ _id: 'p1', unitPrice: 0.1 }];

  const stats = calculateFinanceStats({ orders, payments, expenses, products });

  assert.equal(stats.totalSales, 0.3);
  assert.equal(stats.totalCost, 0.3);
  assert.equal(stats.totalExpense, 0.3);
  assert.equal(stats.collections, 0.3);
  assert.equal(stats.cashInflow, 0.6);
  assert.equal(stats.grossProfit, 0);
  assert.equal(stats.netProfit, -0.3);
  assert.equal(stats.currentCash, 0.3);
  assert.equal(stats.paymentMethodTotals.Nakit, 0.3);
  assert.equal(stats.paymentMethodTotals.IBAN, 0.3);
});

test('debt and payment totals are rounded consistently', () => {
  const orders = [
    { customerId: 'c1', paymentMethod: 'Borç', totalAmount: 0.1, items: [] },
    { customerId: 'c1', paymentMethod: 'Borç', totalAmount: 0.2, items: [] },
    { customerId: 'c2', paymentMethod: 'Nakit', totalAmount: 0.1, items: [{ productId: 'p1', quantity: 1 }] },
    { customerId: 'c2', paymentMethod: 'Nakit', totalAmount: 0.2, items: [{ productId: 'p1', quantity: 1 }] }
  ];
  const payments = [
    { customerId: 'c1', amount: 0.1 },
    { customerId: 'c1', amount: 0.2 }
  ];

  const debts = calculateCustomerDebts(orders, payments);
  assert.equal(debts.c1.debt, 0.3);
  assert.equal(debts.c1.paid, 0.3);
  assert.equal(debts.c1.remaining, 0);

  const totals = calculatePaymentTotals({ orders, payments });
  assert.equal(totals.Nakit, 0.3);
  assert.equal(totals['K.Kartı'], 0);
});

test('summarizeProductSales returns rounded revenue, cost and profit', () => {
  const orders = [{
    status: 'Teslim Edildi',
    items: [{ productId: 'p1', productName: 'Su', quantity: 3, price: 0.1, unitCost: 0.1 }]
  }];

  const [sale] = summarizeProductSales({ orders, products: [] });

  assert.equal(sale.totalRevenue, 0.3);
  assert.equal(sale.totalCost, 0.3);
  assert.equal(sale.profit, 0);
  assert.equal(sale.avgPrice, 0.1);
  assert.equal(sale.unitCost, 0.1);
});
