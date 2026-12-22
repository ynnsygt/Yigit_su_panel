import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAYMENT_METHODS,
  normalizePaymentMethod,
  calculateDashboardPaymentTotals
} from '../src/utils/dashboardHelpers.js';

test('payment methods normalize into dashboard buckets', () => {
  assert.deepEqual(PAYMENT_METHODS, ['Nakit', 'K.Kartı', 'IBAN', 'Borç']);
  assert.equal(normalizePaymentMethod('Kredi Kartı'), 'K.Kartı');
  assert.equal(normalizePaymentMethod('K.Kartı'), 'K.Kartı');
  assert.equal(normalizePaymentMethod('Kart'), 'K.Kartı');
  assert.equal(normalizePaymentMethod('Havale/IBAN'), 'IBAN');
  assert.equal(normalizePaymentMethod('Borç'), 'Borç');
  assert.equal(normalizePaymentMethod('Nakit'), 'Nakit');
  assert.equal(normalizePaymentMethod('Çek'), 'Diğer');
  assert.equal(normalizePaymentMethod('Diğer'), 'Diğer');
  assert.equal(normalizePaymentMethod('Bilinmeyen'), 'Diğer');
  assert.equal(normalizePaymentMethod(undefined), 'Diğer');
});

test('dashboard payment totals combine orders, collections and delivered bulk sales', () => {
  const totals = calculateDashboardPaymentTotals({
    allOrders: [
      { paymentMethod: 'Nakit', totalAmount: 100 },
      { paymentMethod: 'Kredi Kartı', totalAmount: 250 },
      { paymentMethod: 'Borç', totalAmount: 400 }
    ],
    payments: [
      { _id: 'Nakit', totalAmount: 50 },
      { _id: 'IBAN', totalAmount: 75 },
      { _id: 'Borç', totalAmount: 400 }
    ],
    bulkSales: [
      {
        paymentMethod: 'IBAN',
        items: [{ delivered: 2, unitPrice: 30 }]
      },
      {
        paymentMethod: 'Nakit',
        items: [{ delivered: 1, unitPrice: 10 }]
      },
      {
        paymentMethod: 'Nakit',
        isCancelled: true,
        items: [{ delivered: 5, unitPrice: 20 }]
      }
    ]
  });

  assert.deepEqual(totals, {
    'Nakit': 260,
    'K.Kartı': 250,
    IBAN: 135,
    'Borç': 400
  });
});

test('dashboard payment totals prefer server-provided totals', () => {
  const totals = calculateDashboardPaymentTotals({
    allOrders: [{ paymentMethod: 'Nakit', totalAmount: 100 }],
    paymentTotals: { Nakit: 25, 'Çek': 80 }
  });

  assert.deepEqual(totals, {
    'Nakit': 25,
    'K.Kartı': 0,
    IBAN: 0,
    'Borç': 0
  });
});
