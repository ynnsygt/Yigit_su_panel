const { createHttpError } = require('./validation');

const MAX_PAGE_LIMIT = 200;

const isProvided = (value) => value !== undefined && value !== null && value !== '';

const parsePositiveInteger = (value, label, max) => {
    if (typeof value !== 'string' && typeof value !== 'number') {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const text = String(value).trim();
    if (!/^\d+$/.test(text)) {
        throw createHttpError(400, `Geçersiz ${label}`);
    }
    const parsed = Number(text);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
        const range = max !== undefined ? `1 ile ${max} arasında` : '1 veya daha büyük';
        throw createHttpError(400, `${label} ${range} olmalıdır`);
    }
    return parsed;
};

const getPagination = (query = {}) => {
    const hasPage = isProvided(query.page);
    const hasLimit = isProvided(query.limit);
    if (!hasPage && !hasLimit) {
        return null;
    }
    if (!hasPage || !hasLimit) {
        throw createHttpError(400, 'Sayfalama parametreleri (page, limit) birlikte gönderilmelidir');
    }

    const page = parsePositiveInteger(query.page, 'Sayfa numarası');
    const limit = parsePositiveInteger(query.limit, 'Limit', MAX_PAGE_LIMIT);
    return {
        page,
        limit,
        skip: (page - 1) * limit
    };
};

const buildPaginatedResponse = (data, pagination, total) => ({
    data,
    pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit)
    }
});

module.exports = {
    MAX_PAGE_LIMIT,
    getPagination,
    buildPaginatedResponse
};
