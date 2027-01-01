/**
 * Excel formatter helpers
 */
import { roundMoney, SERVER_TIME_ZONE } from './appHelpers.js';

export const formatDateForExcel = (date) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('tr-TR', { timeZone: SERVER_TIME_ZONE });
};

export const formatDateTimeForExcel = (date) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return `${parsed.toLocaleDateString('tr-TR', { timeZone: SERVER_TIME_ZONE })} ${parsed.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: SERVER_TIME_ZONE })}`;
};

export const formatDisplayDate = (date) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('tr-TR', { timeZone: SERVER_TIME_ZONE });
};

export const formatDisplayTime = (date, options = { hour: '2-digit', minute: '2-digit' }) => {
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString('tr-TR', { ...options, timeZone: SERVER_TIME_ZONE });
};

export const formatDisplayDateTime = (date) => {
  const datePart = formatDisplayDate(date);
  if (!datePart) return '';
  return `${datePart} ${formatDisplayTime(date, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
};

export const formatCurrencyForExcel = (amount) => {
  if (amount === null || amount === undefined || amount === '') return '0 ₺';
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return '0 ₺';
  return `${roundMoney(numericAmount).toLocaleString('tr-TR')} ₺`;
};
