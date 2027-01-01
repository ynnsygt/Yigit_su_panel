const mongoose = require('mongoose');
const { parseLocalDate, isValidDateString } = require('./dateHelpers');

const createHttpError = (status, message) => {
    const err = new Error(message);
    err.status = status;
    return err;
};

const isValidObjectId = (value) => {
    if (value instanceof mongoose.Types.ObjectId) return true;
    return typeof value === 'string' && mongoose.isValidObjectId(value);
};

const requireObjectId = (value, label = 'Kimlik') => {
    if (!isValidObjectId(value)) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    return String(value);
};

const toFiniteNumber = (value) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
    }
    return null;
};

const requirePositiveNumber = (value, label) => {
    const num = toFiniteNumber(value);
    if (num === null || num <= 0) {
        throw createHttpError(400, `${label} pozitif bir sayı olmalıdır`);
    }
    return num;
};

const requireNonNegativeNumber = (value, label) => {
    const num = toFiniteNumber(value);
    if (num === null || num < 0) {
        throw createHttpError(400, `${label} negatif olamaz`);
    }
    return num;
};

const requirePositiveInteger = (value, label) => {
    const num = toFiniteNumber(value);
    if (num === null || !Number.isInteger(num) || num <= 0) {
        throw createHttpError(400, `${label} pozitif bir tam sayı olmalıdır`);
    }
    return num;
};

const requireNonNegativeInteger = (value, label) => {
    const num = toFiniteNumber(value);
    if (num === null || !Number.isInteger(num) || num < 0) {
        throw createHttpError(400, `${label} negatif olmayan bir tam sayı olmalıdır`);
    }
    return num;
};

const requireString = (value, label) => {
    if (typeof value !== 'string' || value.trim() === '') {
        throw createHttpError(400, `${label} zorunludur`);
    }
    return value.trim();
};

const optionalString = (value, label) => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') {
        throw createHttpError(400, `${label} metin olmalıdır`);
    }
    return value;
};

const DATE_TIME_PATTERN = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

const optionalDate = (value, label) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string') {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        if (!isValidDateString(value)) {
            throw createHttpError(400, `Geçersiz ${label}`);
        }
        return parseLocalDate(value);
    }
    const match = DATE_TIME_PATTERN.exec(value);
    if (!match || !isValidDateString(match[1])) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const hours = Number(match[2]);
    const minutes = Number(match[3]);
    const seconds = match[4] === undefined ? 0 : Number(match[4]);
    if (hours > 23 || minutes > 59 || seconds > 59) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const date = parseLocalDate(match[1]);
    date.setHours(hours, minutes, seconds, 0);
    return date;
};

const ensureNotFutureDate = (date, label = 'tarih') => {
    if (date && date.getTime() > Date.now()) {
        throw createHttpError(400, `${label} gelecekte olamaz`);
    }
    return date;
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const pickFields = (body, allowedFields) => {
    const result = {};
    if (!body || typeof body !== 'object') return result;
    for (const field of allowedFields) {
        if (body[field] !== undefined) result[field] = body[field];
    }
    return result;
};

module.exports = {
    createHttpError,
    isValidObjectId,
    requireObjectId,
    toFiniteNumber,
    requirePositiveNumber,
    requireNonNegativeNumber,
    requirePositiveInteger,
    requireNonNegativeInteger,
    requireString,
    optionalString,
    optionalDate,
    ensureNotFutureDate,
    escapeRegex,
    pickFields
};
