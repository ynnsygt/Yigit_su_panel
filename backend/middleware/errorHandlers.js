const { logger } = require('../utils/logger');

const notFoundHandler = (req, res) => {
    res.status(404).json({ error: 'İstenen kaynak bulunamadı', code: 'NOT_FOUND' });
};

const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    let status = err.status || err.statusCode || 500;
    let message = err.message || 'Sunucu hatası';

    if (err.name === 'ValidationError') {
        status = 400;
        message = Object.values(err.errors || {}).map((item) => item.message).join(', ') || 'Doğrulama hatası';
    } else if (err.name === 'CastError') {
        status = 400;
        message = 'Geçersiz kimlik veya veri türü';
    } else if (err.code === 11000) {
        status = 409;
        message = 'Aynı kayıt zaten mevcut';
    } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        status = 400;
        message = 'Geçersiz JSON gövdesi';
    }

    if (status >= 500) {
        logger.error('unhandled_error', {
            requestId: req.requestId,
            method: req.method,
            path: req.originalUrl,
            status,
            error: err.message,
            stack: err.stack
        });
        if (process.env.NODE_ENV === 'production') {
            message = 'Sunucu hatası';
        }
    }

    const code = status >= 500
        ? 'SERVER_ERROR'
        : (status === 404 ? 'NOT_FOUND' : (status === 409 ? 'CONFLICT' : 'BAD_REQUEST'));

    res.status(status).json({ error: message, code });
};

module.exports = {
    notFoundHandler,
    errorHandler
};
