import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateRequired,
  validateAmount,
  validateNonNegativeAmount,
  roundMoney,
  getLocalDateString,
  parseLocalDate,
  getLocalDayRange,
  parseServerDate,
  getServerDayRange,
  getDateStringForOffset,
  getMsUntilNextMidnightForOffset,
  getDateRangeError,
  searchItems
} from '../src/utils/appHelpers.js';
import { formatDateForExcel, formatCurrencyForExcel } from '../src/utils/formatters.js';

test('validation helpers validate required fields and amounts', () => {
  assert.equal(validateRequired({ name: 'Ali', phone: '123' }, ['name', 'phone']), true);
  assert.equal(validateRequired({ name: '  ', phone: '123' }, ['name', 'phone']), false);
  assert.equal(validateAmount('12.5'), true);
  assert.equal(validateAmount('0'), false);
  assert.equal(validateAmount(-1), false);
  assert.equal(validateAmount('abc'), false);

  assert.equal(validateNonNegativeAmount('0'), true);
  assert.equal(validateNonNegativeAmount(0), true);
  assert.equal(validateNonNegativeAmount('12.5'), true);
  assert.equal(validateNonNegativeAmount(-0.01), false);
  assert.equal(validateNonNegativeAmount(''), false);
  assert.equal(validateNonNegativeAmount('abc'), false);
});

test('roundMoney rounds monetary values to two decimals', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(-2.675), -2.68);
  assert.equal(roundMoney('abc'), 0);
  assert.equal(Object.is(roundMoney(-0), 0), true);
});

test('date helpers create local and server day ranges', () => {
  assert.equal(getLocalDateString(new Date(2026, 11, 20)), '2026-12-20');

  const start = parseLocalDate('2026-12-20');
  const end = parseLocalDate('2026-12-20', true);
  assert.equal(start.getFullYear(), 2026);
  assert.equal(start.getMonth(), 11);
  assert.equal(start.getDate(), 20);
  assert.equal(start.getHours(), 0);
  assert.equal(end.getHours(), 23);
  assert.equal(end.getMinutes(), 59);
  assert.equal(end.getSeconds(), 59);

  const localRange = getLocalDayRange('2026-12-20', '2026-12-21');
  assert.equal(localRange.start.getDate(), 20);
  assert.equal(localRange.end.getDate(), 21);
  assert.equal(localRange.end.getHours(), 23);

  const serverStart = parseServerDate('2026-01-01', 0);
  assert.equal(serverStart.toISOString(), '2026-01-01T00:00:00.000Z');
  const serverRange = getServerDayRange('2026-01-01', '2026-01-02', 0);
  assert.equal(serverRange.start.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(serverRange.end.toISOString(), '2026-01-02T23:59:59.999Z');

  const istanbulOffset = -180;
  const utcEvening = Date.parse('2026-01-01T21:30:00.000Z');
  assert.equal(getDateStringForOffset(utcEvening, istanbulOffset), '2026-01-02');
  assert.equal(getDateStringForOffset(Date.parse('2026-01-01T20:30:00.000Z'), istanbulOffset), '2026-01-01');
  assert.equal(getMsUntilNextMidnightForOffset(utcEvening, istanbulOffset), 23.5 * 60 * 60 * 1000);
});

test('date range validation reports missing, invalid and reversed ranges', () => {
  assert.equal(getDateRangeError('2026-01-01', '2026-01-31'), '');
  assert.match(getDateRangeError('', '2026-01-31'), /birlikte|seçmelisiniz/);
  assert.match(getDateRangeError('2026-02-30', '2026-03-01'), /Geçersiz/);
  assert.match(getDateRangeError('2026-02-01', '2026-01-31'), /sonra olamaz/);
});

test('searchItems filters items by the requested fields', () => {
  assert.deepEqual(
    searchItems(
      [{ name: 'Ali Veli' }, { name: 'Ayşe' }, { name: 'Mehmet' }],
      'ali',
      ['name']
    ).map(item => item.name),
    ['Ali Veli']
  );
});

test('formatters format dates and currency for Excel', () => {
  assert.equal(formatDateForExcel(new Date(2026, 0, 15)), '15.01.2026');
  assert.equal(formatDateForExcel('gecersiz-tarih'), '');
  assert.equal(formatCurrencyForExcel(null), '0 ₺');
  assert.equal(formatCurrencyForExcel(undefined), '0 ₺');
  assert.equal(formatCurrencyForExcel('abc'), '0 ₺');
  assert.match(formatCurrencyForExcel(1234.5), /1\.234,5\s₺/);
  assert.match(formatCurrencyForExcel('1234.5'), /1\.234,5\s₺/);
  assert.match(formatCurrencyForExcel(0.1 + 0.2), /^0,3\s₺$/);
});
