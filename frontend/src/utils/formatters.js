/**
 * Excel formatter helpers
 */
import { roundMoney } from './appHelpers.js';

export const formatDateForExcel = (date) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('tr-TR');
};

export const formatDateTimeForExcel = (date) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return `${parsed.toLocaleDateString('tr-TR')} ${parsed.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
};

export const formatCurrencyForExcel = (amount) => {
  if (amount === null || amount === undefined || amount === '') return '0 ₺';
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return '0 ₺';
  return `${roundMoney(numericAmount).toLocaleString('tr-TR')} ₺`;
};
