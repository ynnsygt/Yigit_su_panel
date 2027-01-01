const test = require('node:test');
const assert = require('node:assert/strict');
const ordersRoutes = require('../routes/orders');
const { startTestServer } = require('./helpers/testServer');

const createHarness = (orders) => {
  const calls = {
    filters: [],
    countFilters: [],
    sorts: [],
    skips: [],
    limits: []
  };

  const matches = (order, filter) => {
    if (filter.date) {
      const date = new Date(order.date);
      if (filter.date.$gte && date < filter.date.$gte) return false;
      if (filter.date.$lte && date > filter.date.$lte) return false;
    }
    return true;
  };

  const makeQuery = (filter) => {
    const state = { skip: 0, limit: null };
    const query = {
      sort(sort) {
        calls.sorts.push(sort);
        return query;
      },
      skip(skip) {
        state.skip = skip;
        calls.skips.push(skip);
        return query;
      },
      limit(limit) {
        state.limit = limit;
        calls.limits.push(limit);
        return query;
      },
      then(resolve, reject) {
        let result = orders.filter((order) => matches(order, filter));
        result = result.slice(state.skip, state.limit ? state.skip + state.limit : undefined);
        return Promise.resolve(result).then(resolve, reject);
      }
    };
    return query;
  };

  const Order = {
    find(filter = {}) {
      calls.filters.push(filter);
      return makeQuery(filter);
    },
    async countDocuments(filter = {}) {
      calls.countFilters.push(filter);
      return orders.filter((order) => matches(order, filter)).length;
    }
  };

  return { Order, Product: {}, calls };
};

test('GET /api/orders applies server date filters and pagination', async () => {
  const orders = [
    { _id: 'o1', date: new Date(2026, 0, 5, 10).toISOString(), status: 'Hazırlanıyor' },
    { _id: 'o2', date: new Date(2026, 0, 20, 10).toISOString(), status: 'Teslim Edildi' }
  ];
  const harness = createHarness(orders);
  const router = ordersRoutes({ Order: harness.Order, Product: harness.Product });
  const server = await startTestServer('/api/orders', router);

  try {
    const res = await fetch(`${server.baseUrl}?startDate=2026-01-01&endDate=2026-01-31&page=1&limit=1`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.data.length, 1);
    assert.equal(body.data[0]._id, 'o1');
    assert.deepEqual(body.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 });
    const query = harness.calls.filters[0];
    assert.ok(query.date.$gte instanceof Date);
    assert.ok(query.date.$lte instanceof Date);
    assert.equal(query.date.$gte.getFullYear(), 2026);
    assert.equal(query.date.$gte.getMonth(), 0);
    assert.equal(query.date.$gte.getDate(), 1);
    assert.equal(query.date.$lte.getDate(), 31);
    assert.equal(query.date.$lte.getHours(), 23);
    assert.deepEqual(harness.calls.countFilters[0], query);
    assert.deepEqual(harness.calls.sorts[0], { date: -1, createdAt: -1 });
    assert.deepEqual(harness.calls.skips, [0]);
    assert.deepEqual(harness.calls.limits, [1]);
  } finally {
    await server.close();
  }
});

test('GET /api/orders rejects missing or invalid date range', async () => {
  const harness = createHarness([]);
  const router = ordersRoutes({ Order: harness.Order, Product: harness.Product });
  const server = await startTestServer('/api/orders', router);

  try {
    for (const query of [
      'startDate=2026-01-01',
      'endDate=2026-01-31',
      'startDate=2026-02-30&endDate=2026-03-01',
      'startDate=2026-02-01&endDate=2026-01-01'
    ]) {
      const res = await fetch(`${server.baseUrl}?${query}`);
      const body = await res.json();
      assert.equal(res.status, 400, query);
      assert.ok(body.error);
    }
  } finally {
    await server.close();
  }
});
