const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateFinanceStats,
  calculateCustomerDebts,
  getBulkSaleDeliveredValue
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

  const payments = [{ customerId: 'c1', amount: 40 }];
  const expenses = [{ amount: 50 }];
  const bulkSales = [
    {
      status: 'Kısmi Teslim',
      items: [
        {
          product: { _id: 'p2' },
          quantity: 3,
          delivered: 2,
          unitPrice: 30
        }
      ]
    }
  ];
  const products = [
    { _id: 'p1', unitPrice: 30 },
    { _id: 'p2', unitPrice: 20 }
  ];

  const stats = calculateFinanceStats({ orders, payments, expenses, bulkSales, products });

  assert.equal(stats.directSales, 200);
  assert.equal(stats.collections, 40);
  assert.equal(stats.bulkSalesIncome, 60);
  assert.equal(stats.totalSales, 360);
  assert.equal(stats.grossSales, 360);
  assert.equal(stats.cashInflow, 300);
  assert.equal(stats.totalExpense, 50);
  assert.equal(stats.totalOutstandingDebt, 60);
  assert.equal(stats.totalCost, 130);
  assert.equal(stats.totalQuantity, 5);
  assert.equal(stats.unitCost, 26);
  assert.equal(stats.grossProfit, 230);
  assert.equal(stats.netProfit, 180);
  assert.equal(stats.currentCash, 250);
});

test('cancelled and undelivered bulk sales are excluded from income and reported separately', () => {
  const bulkSales = [
    {
      status: 'Kısmi Teslim',
      items: [{ product: { _id: 'p1' }, quantity: 5, delivered: 2, unitPrice: 20 }]
    },
    {
      status: 'Bekleme',
      items: [{ product: { _id: 'p1' }, quantity: 4, delivered: 0, unitPrice: 20 }]
    },
    {
      status: 'İptal',
      isCancelled: true,
      totalAmount: 150,
      items: [{ product: { _id: 'p1' }, quantity: 3, delivered: 1, unitPrice: 50 }]
    },
    {
      status: 'İptal',
      totalAmount: 80,
      items: [{ product: { _id: 'p1' }, quantity: 2, delivered: 2, unitPrice: 40 }]
    }
  ];
  const products = [{ _id: 'p1', unitPrice: 10 }];

  const stats = calculateFinanceStats({ bulkSales, products });

  assert.equal(stats.totalSales, 170);
  assert.equal(stats.grossSales, 170);
  assert.equal(stats.totalCost, 50);
  assert.equal(stats.totalQuantity, 5);
  assert.equal(stats.netProfit, 120);

  assert.deepEqual(stats.cancelledBulkSales, {
    count: 2,
    totalAmount: 230,
    deliveredValue: 130,
    deliveredQuantity: 3,
    remainingQuantity: 2,
    remainingValue: 100
  });
  assert.equal(getBulkSaleDeliveredValue(bulkSales[0]), 40);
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
    { customerId: 'a', paymentMethod: 'Borç', totalAmount: 100, items: [] },
    { customerId: 'b', paymentMethod: 'Borç', totalAmount: 40, items: [] }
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
