const getPagination = (query = {}) => {
    const page = parseInt(query.page, 10);
    const limit = parseInt(query.limit, 10);
    if (!Number.isInteger(page) || !Number.isInteger(limit) || page <= 0 || limit <= 0) {
        return null;
    }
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
    getPagination,
    buildPaginatedResponse
};
