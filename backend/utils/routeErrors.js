const respondWithError = (err, res, next) => {
    const status = err?.status || err?.statusCode;
    if (status && status >= 400 && status < 500) {
        return res.status(status).json({ error: err.message || 'İstek geçersiz' });
    }
    if (typeof next === 'function') return next(err);
    return res.status(500).json({ error: err?.message || 'Sunucu hatası' });
};

module.exports = { respondWithError };
