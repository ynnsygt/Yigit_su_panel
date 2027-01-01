export const validateRequired = (data, requiredFields) => {
  for (const field of requiredFields) {
    if (!data[field] || (typeof data[field] === 'string' && !data[field].trim())) {
      return false;
    }
  }
  return true;
};

export const validateAmount = (value, min = 0) => {
  const num = parseFloat(value);
  return !isNaN(num) && num > min;
};

export const validateNonNegativeAmount = (value) => {
  if (typeof value === 'string' && value.trim() === '') return false;
  if (value === null || value === undefined) return false;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0;
};

export const roundMoney = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((Math.abs(num) + Number.EPSILON) * 100) / 100;
  const result = num < 0 ? -rounded : rounded;
  return Object.is(result, -0) ? 0 : result;
};

export const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const parseLocalDate = (dateStr, endOfDay = false) => {
  if (!dateStr) return null;
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (endOfDay) date.setHours(23, 59, 59, 999);
  return date;
};

export const getLocalDayRange = (startDate, endDate) => {
  const start = parseLocalDate(startDate, false);
  const end = parseLocalDate(endDate, true);
  return { start, end };
};

export const parseServerDate = (dateStr, timezoneOffsetMinutes) => {
  if (!dateStr) return null;
  const [year, month, day] = dateStr.split('-').map(Number);
  const offsetMinutes = timezoneOffsetMinutes ?? new Date().getTimezoneOffset();
  const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  return new Date(utcMidnight + offsetMinutes * 60 * 1000);
};

export const getServerDayRange = (startDate, endDate, timezoneOffsetMinutes) => {
  const start = parseServerDate(startDate, timezoneOffsetMinutes);
  const endStart = parseServerDate(endDate, timezoneOffsetMinutes);
  const end = endStart ? new Date(endStart.getTime() + 24 * 60 * 60 * 1000 - 1) : null;
  return { start, end };
};

const resolveTimezoneOffset = (epochMs, timezoneOffsetMinutes) => {
  if (typeof timezoneOffsetMinutes === 'number' && Number.isFinite(timezoneOffsetMinutes)) {
    return timezoneOffsetMinutes;
  }
  return new Date(epochMs).getTimezoneOffset();
};

export const getDateStringForOffset = (epochMs, timezoneOffsetMinutes) => {
  const offset = resolveTimezoneOffset(epochMs, timezoneOffsetMinutes);
  const serverLocal = new Date(epochMs - offset * 60 * 1000);
  const year = serverLocal.getUTCFullYear();
  const month = String(serverLocal.getUTCMonth() + 1).padStart(2, '0');
  const day = String(serverLocal.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const getMsUntilNextMidnightForOffset = (epochMs, timezoneOffsetMinutes) => {
  const offset = resolveTimezoneOffset(epochMs, timezoneOffsetMinutes);
  const serverLocal = new Date(epochMs - offset * 60 * 1000);
  const nextLocalMidnightAsUtc = Date.UTC(
    serverLocal.getUTCFullYear(),
    serverLocal.getUTCMonth(),
    serverLocal.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  const nextMidnightEpochMs = nextLocalMidnightAsUtc + offset * 60 * 1000;
  return Math.max(nextMidnightEpochMs - epochMs, 0);
};

export const isValidDateString = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = parseLocalDate(value);
  return Boolean(date) && !Number.isNaN(date.getTime()) && getLocalDateString(date) === value;
};

export const getDateRangeError = (startDate, endDate) => {
  const hasStart = Boolean(startDate);
  const hasEnd = Boolean(endDate);
  if (!hasStart && !hasEnd) return 'Başlangıç ve bitiş tarihi seçmelisiniz.';
  if (!hasStart || !hasEnd) return 'Başlangıç ve bitiş tarihi birlikte seçilmelidir.';
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) return 'Geçersiz tarih aralığı.';
  if (startDate > endDate) return 'Başlangıç tarihi bitiş tarihinden sonra olamaz.';
  return '';
};

export const SERVER_TIME_ZONE = 'Europe/Istanbul';

export const searchItems = (items, searchTerm, searchFields = ['name']) => {
  if (!searchTerm) return items;
  const term = searchTerm.toLocaleLowerCase('tr-TR');
  return items.filter(item =>
    searchFields.some(field => {
      const value = item[field];
      return value && value.toString().toLocaleLowerCase('tr-TR').includes(term);
    })
  );
};
