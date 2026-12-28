import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExcelFileName } from '../src/utils/excelExporter.js';

test('excel file names use local date and sanitize unsafe characters', () => {
  const date = new Date(2026, 0, 5, 23, 30);
  assert.equal(buildExcelFileName('siparisler', date), 'siparisler_2026-01-05.xlsx');
  assert.equal(
    buildExcelFileName('hesap/ekstresi: Ali?', date),
    'hesap_ekstresi_Ali_2026-01-05.xlsx'
  );
  assert.equal(buildExcelFileName('', date), 'rapor_2026-01-05.xlsx');
});
