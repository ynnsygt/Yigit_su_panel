const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getQueryDateRange,
  getPeriodRange,
  summarizeProductSales,
  summarizeDashboardProducts,
  summarizeDashboardCustomers
} = require('../utils/reportHelpers');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');

test('query and period date ranges build matching Mongo filters', () => {
  const range = getQueryDateRange('2026-01-01', '2026-01-02');
  assert.equal(range.start.getFullYear(), 2026);
  assert.equal(range.end.getHours(), 23);
  assert.ok(range.dateFilter.date.$gte);
  assert.equal(range.bulkDateFilter.$or.length, 2);
  assert.equal(getQueryDateRange(undefined, undefined), null);
  assert.throws(() => getQueryDateRange(undefined, '2026-01-02'), /birlikte/);
  assert.throws(() => getQueryDateRange('2026-02-30', '2026-03-01'), /Geçersiz/);
  assert.throws(() => getQueryDateRange('2026-02-01', '2026-01-01'), /sonra olamaz/);

  const now = new Date(2026, 0, 15, 12, 0, 0);
  const daily = getPeriodRange('daily', now);
  assert.equal(daily.startDate.getHours(), 0);
  assert.equal(daily.endDate.getHours(), 23);
  const weekly = getPeriodRange('weekly', now);
  assert.equal(weekly.startDate.getDate(), 9);
  assert.equal(weekly.startDate.getHours(), 0);
  assert.equal(getPeriodRange('yearly', now), null);
});

test('summarizeProductSales combines delivered orders and delivered bulk sale events with cost and profit', () => {
  const sales = summarizeProductSales({
    orders: [{
      items: [
        { productId: 'p1', productName: 'Su', quantity: 2, price: 10 },
        { productId: 'p1', productName: 'Su', quantity: 1, price: 10 }
      ]
    }],
    bulkSales: [
      {
        status: 'Kısmi Teslim',
        items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 5, delivered: 2, unitPrice: 10 }]
      },
      {
        status: 'İptal',
        isCancelled: true,
        items: [{ product: { _id: 'p1', name: 'Su' }, delivered: 5, unitPrice: 10 }]
      }
    ],
    products: [{ _id: 'p1', unitPrice: 4 }]
  });

  assert.equal(sales.length, 1);
  assert.equal(sales[0].totalQuantity, 10);
  assert.equal(sales[0].totalRevenue, 100);
  assert.equal(sales[0].totalCost, 40);
  assert.equal(sales[0].profit, 60);
  assert.equal(sales[0].avgPrice, 10);
  assert.equal(sales[0].profitMargin, 60);
});

test('dashboard summaries group products and customer revenue consistently', () => {
  const orders = [{
    customerId: 'c1',
    customerName: 'Ali',
    paymentMethod: 'Borç',
    totalAmount: 100,
    items: [{ productName: 'Su', quantity: 3 }]
  }];
  const bulkSales = [{
    _id: 'b1',
    customer: { _id: 'c1', name: 'Ali' },
    paymentMethod: 'Nakit',
    items: [{ product: { name: 'Su' }, delivered: 2, unitPrice: 10 }]
  }];

  assert.deepEqual(summarizeDashboardProducts({ orders, bulkSales }), [
    { _id: 'Su', totalQty: 5 }
  ]);
  assert.deepEqual(summarizeDashboardCustomers({ orders, bulkSales }), [{
    _id: 'c1',
    name: 'Ali',
    totalAmount: 120,
    paidAmount: 20,
    debtAmount: 100,
    isBulkSaleOnly: false
  }]);
});

test('pagination helpers parse valid limits and build response metadata', () => {
  const pagination = getPagination({ page: '2', limit: '10' });
  assert.deepEqual(pagination, { page: 2, limit: 10, skip: 10 });
  assert.equal(getPagination({ page: '0', limit: '10' }), null);
  assert.deepEqual(buildPaginatedResponse([1, 2], pagination, 25), {
    data: [1, 2],
    pagination: { page: 2, limit: 10, total: 25, totalPages: 3 }
  });
});
