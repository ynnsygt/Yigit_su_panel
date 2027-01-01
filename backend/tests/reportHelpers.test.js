const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getQueryDateRange,
  getPeriodRange,
  summarizeProductSales
} = require('../utils/reportHelpers');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');

test('query and period date ranges build matching Mongo filters', () => {
  const range = getQueryDateRange('2026-01-01', '2026-01-02');
  assert.equal(range.start.getFullYear(), 2026);
  assert.equal(range.end.getHours(), 23);
  assert.ok(range.dateFilter.date.$gte);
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
  assert.equal(getPeriodRange('invalid', now), null);

  const yearly = getPeriodRange('yearly', now);
  assert.equal(yearly.startDate.getFullYear(), 2026);
  assert.equal(yearly.startDate.getMonth(), 0);
  assert.equal(yearly.startDate.getDate(), 1);
  assert.equal(yearly.startDate.getHours(), 0);
  assert.equal(yearly.endDate.getMonth(), 11);
  assert.equal(yearly.endDate.getDate(), 31);
  assert.equal(yearly.endDate.getHours(), 23);
  assert.equal(yearly.year, 2026);

  const january2025 = getPeriodRange('monthly', now, { month: '1', year: '2025' });
  assert.equal(january2025.startDate.getFullYear(), 2025);
  assert.equal(january2025.startDate.getMonth(), 0);
  assert.equal(january2025.startDate.getDate(), 1);
  assert.equal(january2025.endDate.getMonth(), 0);
  assert.equal(january2025.endDate.getDate(), 31);
  assert.equal(january2025.endDate.getHours(), 23);
  assert.equal(january2025.month, 1);
  assert.equal(january2025.year, 2025);

  const leapFebruary = getPeriodRange('monthly', now, { month: 2, year: 2024 });
  assert.equal(leapFebruary.endDate.getMonth(), 1);
  assert.equal(leapFebruary.endDate.getDate(), 29);

  assert.throws(() => getPeriodRange('monthly', now, { month: 13, year: 2026 }), /Geçersiz ay/);
  assert.throws(() => getPeriodRange('monthly', now, { month: 1.5, year: 2026 }), /Geçersiz ay/);
  assert.throws(() => getPeriodRange('yearly', now, { year: 'abcd' }), /Geçersiz yıl/);
});

test('summarizeProductSales combines delivered orders with cost and profit', () => {
  const sales = summarizeProductSales({
    orders: [{
      items: [
        { productId: 'p1', productName: 'Su', quantity: 2, price: 10 },
        { productId: 'p1', productName: 'Su', quantity: 1, price: 10 }
      ]
    }],
    products: [{ _id: 'p1', unitPrice: 4 }]
  });

  assert.equal(sales.length, 1);
  assert.equal(sales[0].totalQuantity, 3);
  assert.equal(sales[0].totalRevenue, 30);
  assert.equal(sales[0].totalCost, 12);
  assert.equal(sales[0].profit, 18);
  assert.equal(sales[0].avgPrice, 10);
  assert.equal(sales[0].profitMargin, 60);
});

test('summarizeProductSales groups by productId, uses current product names and counts unique orders', () => {
  const sales = summarizeProductSales({
    orders: [
      {
        _id: 'o1',
        items: [
          { productId: 'p1', productName: 'Eski Ad', quantity: 1, price: 10 },
          { productId: 'p2', productName: 'Aynı Ad', quantity: 1, price: 20 }
        ]
      },
      {
        _id: 'o2',
        items: [
          { productId: 'p1', productName: 'Eski Ad', quantity: 2, price: 10 },
          { productId: 'p2', productName: 'Aynı Ad', quantity: 1, price: 20 },
          { productName: 'Legacy Ürün', quantity: 1, price: 5 }
        ]
      }
    ],
    products: [
      { _id: 'p1', name: 'Güncel Su', unitPrice: 4 },
      { _id: 'p2', name: 'Aynı Ad', unitPrice: 8 }
    ]
  });

  const p1 = sales.find((sale) => sale.productId === 'p1');
  const p2 = sales.find((sale) => sale.productId === 'p2');
  const legacy = sales.find((sale) => sale.productId === null);

  assert.equal(sales.length, 3);
  assert.equal(p1.productName, 'Güncel Su');
  assert.equal(p1.totalQuantity, 3);
  assert.equal(p1.orderCount, 2);
  assert.equal(p1.totalRevenue, 30);
  assert.equal(p1.totalCost, 12);

  assert.equal(p2.totalQuantity, 2);
  assert.equal(p2.orderCount, 2);
  assert.equal(legacy.productName, 'Legacy Ürün');
  assert.equal(legacy.orderCount, 1);
});

test('pagination helpers validate strict digit parameters and build response metadata', () => {
  const pagination = getPagination({ page: '2', limit: '10' });
  assert.deepEqual(pagination, { page: 2, limit: 10, skip: 10 });
  assert.equal(getPagination({}), null);
  assert.throws(() => getPagination({ page: '0', limit: '10' }), /Sayfa numarası/);
  assert.throws(() => getPagination({ page: '1.5', limit: '10' }), /Geçersiz/);
  assert.throws(() => getPagination({ page: '1', limit: '10abc' }), /Geçersiz/);
  assert.throws(() => getPagination({ page: '1', limit: '0' }), /Limit/);
  assert.throws(() => getPagination({ page: '1', limit: '201' }), /Limit/);
  assert.throws(() => getPagination({ page: '1' }), /birlikte/);
  assert.throws(() => getPagination({ page: '-1', limit: '10' }), /Geçersiz/);
  assert.throws(() => getPagination({ page: '1e2', limit: '10' }), /Geçersiz/);
  assert.deepEqual(buildPaginatedResponse([1, 2], pagination, 25), {
    data: [1, 2],
    pagination: { page: 2, limit: 10, total: 25, totalPages: 3 }
  });
});
