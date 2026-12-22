const mongoose = require('mongoose');
const { parseLocalDate } = require('./dateHelpers');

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

const optionalDate = (value, label) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string') {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const date = parseLocalDate(value);
    if (!date || Number.isNaN(date.getTime())) {
        throw createHttpError(400, `Geçersiz ${label}`);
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
    escapeRegex,
    pickFields
};
