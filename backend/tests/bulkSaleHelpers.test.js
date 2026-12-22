const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getBulkSaleDeliveryEvents,
  filterBulkSaleEventsByRange,
  getBulkSaleDeliveredValue,
  getLatestBulkSaleDeliveryDate
} = require('../utils/bulkSaleHelpers');
const {
  PAYMENT_METHODS,
  normalizePaymentMethod,
  requirePaymentMethod,
  calculatePaymentTotals
} = require('../utils/paymentMethods');

const sale = {
  _id: 'b1',
  customer: { _id: 'c1', name: 'Ali' },
  paymentMethod: 'IBAN',
  items: [{
    product: { _id: 'p1', name: 'Su' },
    quantity: 5,
    delivered: 5,
    unitPrice: 10
  }],
  deliveries: [
    { itemIndex: 0, quantity: 3, date: new Date(2026, 0, 10) },
    { itemIndex: 0, quantity: 2, date: new Date(2026, 1, 10) }
  ],
  createdAt: new Date(2026, 0, 1),
  updatedAt: new Date(2026, 1, 10)
};

test('bulk sale delivery events respect delivery dates across periods', () => {
  const january = { start: new Date(2026, 0, 1), end: new Date(2026, 0, 31, 23, 59, 59, 999) };
  const february = { start: new Date(2026, 1, 1), end: new Date(2026, 1, 28, 23, 59, 59, 999) };
  const events = getBulkSaleDeliveryEvents(sale);

  assert.equal(events.length, 2);
  assert.equal(getBulkSaleDeliveredValue(sale), 50);
  assert.equal(filterBulkSaleEventsByRange(events, january).reduce((sum, e) => sum + e.quantity, 0), 3);
  assert.equal(filterBulkSaleEventsByRange(events, february).reduce((sum, e) => sum + e.quantity, 0), 2);
  assert.equal(getLatestBulkSaleDeliveryDate(sale).getMonth(), 1);
});

test('legacy undelivered logs and downward adjustments keep event totals consistent', () => {
  const legacy = {
    items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 4, delivered: 2, unitPrice: 10 }],
    updatedAt: new Date(2026, 0, 5)
  };
  const adjusted = {
    items: [{ product: { _id: 'p1', name: 'Su' }, quantity: 5, delivered: 3, unitPrice: 10 }],
    deliveries: [
      { itemIndex: 0, quantity: 5, date: new Date(2026, 0, 2) },
      { itemIndex: 0, quantity: -2, date: new Date(2026, 0, 3) }
    ]
  };

  assert.equal(getBulkSaleDeliveredValue(legacy), 20);
  assert.equal(getBulkSaleDeliveryEvents(legacy)[0].date.getMonth(), 0);
  assert.equal(getBulkSaleDeliveredValue(adjusted), 30);
});

test('payment methods are normalized and bulk sales use delivery-event values', () => {
  assert.deepEqual(PAYMENT_METHODS, ['Nakit', 'K.Kartı', 'IBAN', 'Borç']);
  assert.equal(normalizePaymentMethod('Kredi Kartı'), 'K.Kartı');
  assert.equal(normalizePaymentMethod('Kart'), 'K.Kartı');
  assert.equal(normalizePaymentMethod('Havale/IBAN'), 'IBAN');
  assert.equal(normalizePaymentMethod('Çek'), 'Diğer');
  assert.equal(normalizePaymentMethod('Diğer'), 'Diğer');
  assert.equal(normalizePaymentMethod('Bilinmeyen'), 'Diğer');
  assert.equal(requirePaymentMethod('Kredi Kartı'), 'K.Kartı');
  assert.equal(requirePaymentMethod('IBAN'), 'IBAN');
  assert.throws(() => requirePaymentMethod('Çek'), /Geçersiz/);
  assert.throws(() => requirePaymentMethod('Diğer'), /Geçersiz/);

  const january = { start: new Date(2026, 0, 1), end: new Date(2026, 0, 31, 23, 59, 59, 999) };
  const totals = calculatePaymentTotals({
    orders: [{ paymentMethod: 'Borç', totalAmount: 100 }],
    payments: [
      { method: 'Nakit', amount: 40 },
      { method: 'Borç', amount: 999 }
    ],
    bulkSales: [sale],
    bulkRange: january
  });

  assert.equal(totals['Borç'], 100);
  assert.equal(totals.Nakit, 40);
  assert.equal(totals.IBAN, 30);
  assert.equal(totals['K.Kartı'], 0);
  assert.deepEqual(Object.keys(totals), ['Nakit', 'K.Kartı', 'IBAN', 'Borç']);
});
