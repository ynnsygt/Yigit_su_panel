const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeCollections, runIntegrityCheck } = require('../scripts/data-integrity');

const ids = {
  customer1: '507f1f77bcf86cd799439011',
  customer2: '507f1f77bcf86cd799439012',
  order1: '507f1f77bcf86cd799439013',
  order2: '507f1f77bcf86cd799439014',
  payment1: '507f1f77bcf86cd799439015',
  payment2: '507f1f77bcf86cd799439016',
  expense1: '507f1f77bcf86cd799439017',
  product1: '507f1f77bcf86cd799439018'
};

test('data integrity check detects order, allocation, phone and refund inconsistencies', () => {
  const result = analyzeCollections({
    customers: [
      { _id: ids.customer1, phone: '0555 000 00 00', phoneNormalized: ids.customer1 },
      { _id: ids.customer2, phone: '+90 (555) 000 00 00', phoneNormalized: '5550000000' }
    ],
    orders: [
      {
        _id: ids.order1,
        customerId: ids.customer1,
        paymentMethod: 'Borç',
        status: 'Teslim Edildi',
        totalAmount: 100,
        items: [{ price: 30, quantity: 2, total: 60 }]
      }
    ],
    payments: [
      {
        _id: ids.payment1,
        customerId: ids.customer2,
        amount: 50,
        allocations: [{ orderId: ids.order1, amount: 40 }]
      },
      {
        _id: ids.payment2,
        customerId: ids.customer1,
        amount: 50,
        refunded: true,
        refundExpenseId: ids.expense1
      }
    ],
    expenses: [
      { _id: ids.expense1, amount: 30, category: 'İade' }
    ],
    products: [
      { _id: ids.product1, stock: -1 }
    ]
  });

  const codes = result.errors.map((error) => error.code);
  assert.ok(codes.includes('duplicate_customer_phone'));
  assert.ok(codes.includes('order_total_mismatch'));
  assert.ok(codes.includes('payment_allocation_total_mismatch'));
  assert.ok(codes.includes('payment_allocation_customer_mismatch'));
  assert.ok(codes.includes('refund_expense_amount_mismatch'));
  assert.ok(codes.includes('product_negative_stock'));
  assert.equal(result.fixablePhones.length, 0);
});

test('data integrity check accepts a consistent data set and fixes phone normalization', async () => {
  const updates = [];
  const Customer = {
    find: () => ({ lean: async () => [{ _id: ids.customer1, phone: '0555 000 00 00' }] }),
    updateOne: async (filter, update) => {
      updates.push({ filter, update });
      return { modifiedCount: 1 };
    }
  };
  const collection = (rows) => ({ find: () => ({ lean: async () => rows }) });
  const modelMap = {
    Product: collection([]),
    Customer,
    Order: collection([]),
    Payment: collection([]),
    Expense: collection([])
  };

  const result = await runIntegrityCheck({ modelMap, fix: true });

  assert.equal(result.errors.length, 0);
  assert.equal(result.fixedPhones, 1);
  assert.equal(updates[0].update.$set.phoneNormalized, '5550000000');
});

test('data integrity check ignores manual debt empty items and does not auto-fix duplicate phones', async () => {
  const customers = [
    { _id: ids.customer1, phone: '0555 000 00 00', phoneNormalized: 'stale-normalized' },
    { _id: ids.customer2, phone: '+90 (555) 000 00 00', phoneNormalized: '5550000000' }
  ];
  const orders = [
    {
      _id: ids.order1,
      customerId: ids.customer1,
      paymentMethod: 'Borç',
      status: 'Teslim Edildi',
      isManualDebt: true,
      totalAmount: 100,
      items: []
    }
  ];

  const analysis = analyzeCollections({ customers: [], orders });
  assert.ok(!analysis.errors.some((error) => error.code === 'order_total_mismatch'));

  const updates = [];
  const rows = (value) => ({ find: () => ({ lean: async () => value }) });
  const Customer = {
    find: () => ({ lean: async () => customers }),
    updateOne: async (filter, update) => {
      updates.push({ filter, update });
      return { modifiedCount: 1 };
    }
  };
  const result = await runIntegrityCheck({
    modelMap: {
      Product: rows([]),
      Customer,
      Order: rows([]),
      Payment: rows([]),
      Expense: rows([])
    },
    fix: true
  });

  assert.ok(result.errors.some((error) => error.code === 'duplicate_customer_phone'));
  assert.equal(result.fixablePhones.length, 0);
  assert.equal(result.fixedPhones, 0);
  assert.equal(updates.length, 0);
});

test('data integrity check validates refund expense links and allocation totals', () => {
  const result = analyzeCollections({
    customers: [{ _id: ids.customer1, phone: '5550000000', phoneNormalized: '5550000000' }],
    orders: [
      {
        _id: ids.order1,
        customerId: ids.customer1,
        paymentMethod: 'Borç',
        status: 'Teslim Edildi',
        totalAmount: 100,
        items: [{ price: 100, quantity: 1, total: 100 }]
      }
    ],
    payments: [
      {
        _id: ids.payment2,
        customerId: ids.customer1,
        amount: 50,
        allocations: [{ orderId: ids.order1, amount: 40 }]
      }
    ],
    expenses: []
  });

  const codes = result.errors.map((error) => error.code);
  assert.deepEqual(codes, ['payment_allocation_total_mismatch']);
});
