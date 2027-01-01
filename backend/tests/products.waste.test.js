const test = require('node:test');
const assert = require('node:assert/strict');
const productsRoutes = require('../routes/products');
const { startTestServer } = require('./helpers/testServer');

const productId = '507f1f77bcf86cd799439011';

const createHarness = ({ stock: initialStock = 5, unitPrice = 0 } = {}) => {
  const calls = {
    expenses: [],
    movements: []
  };
  let stock = initialStock;
  let expenseSequence = 0;
  const product = {
    _id: productId,
    name: 'Su',
    stock: initialStock,
    unitPrice,
    salePrice: 10
  };

  const Product = {
    findOneAndUpdate: async (filter, update) => {
      if (stock < filter.stock.$gte) return null;
      stock += update.$inc.stock;
      return { ...product, stock };
    },
    findById: async () => ({ ...product, stock }),
    findByIdAndUpdate: async (_id, update) => {
      stock += update.$inc.stock;
      return { ...product, stock };
    }
  };

  function Expense(data) {
    Object.assign(this, data);
    this._id = `expense-${++expenseSequence}`;
  }
  Expense.prototype.save = async function save() {
    calls.expenses.push(this);
    return this;
  };

  function StockMovement(data) {
    Object.assign(this, data);
    this._id = `movement-${calls.movements.length + 1}`;
  }
  StockMovement.prototype.save = async function save() {
    calls.movements.push(this);
    return this;
  };

  return {
    Product,
    Expense,
    StockMovement,
    calls,
    getStock: () => stock
  };
};

const withServer = async (harness, run) => {
  const router = productsRoutes({
    Product: harness.Product,
    Expense: harness.Expense,
    StockMovement: harness.StockMovement
  });
  const server = await startTestServer('/api/products', router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

const wastePayload = { productId, quantity: 2, reason: 'Bozuk/Kırık' };

test('waste with zero unit cost still moves stock but does not create a zero-amount expense', async () => {
  const harness = createHarness({ stock: 5, unitPrice: 0 });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/waste`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(wastePayload)
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.expense, null);
  });

  assert.equal(harness.getStock(), 3);
  assert.equal(harness.calls.expenses.length, 0);
  assert.equal(harness.calls.movements.length, 1);
  assert.equal(harness.calls.movements[0].type, 'waste');
  assert.equal(harness.calls.movements[0].quantityDelta, -2);
  assert.equal(harness.calls.movements[0].expenseId, undefined);
});

test('waste with a positive unit cost creates the matching expense and links the stock movement', async () => {
  const harness = createHarness({ stock: 5, unitPrice: 10 });
  await withServer(harness, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/waste`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(wastePayload)
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.expense.amount, 20);
    assert.equal(body.expense.category, 'Zayi/Fire');
    assert.match(body.expense.title, /Zayi: Su/);
  });

  assert.equal(harness.calls.expenses.length, 1);
  assert.equal(harness.calls.movements.length, 1);
  assert.equal(harness.calls.movements[0].expenseId, harness.calls.expenses[0]._id);
});
