const crypto = require('crypto');
const { logger } = require('../utils/logger');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const requestContext = ({ log = logger, audit = logger } = {}) => (req, res, next) => {
    const incomingId = req.get('X-Request-Id');
    const requestId = incomingId && incomingId.trim() !== ''
        ? incomingId.trim().slice(0, 128)
        : crypto.randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();
    res.on('finish', () => {
        const durationMs = Date.now() - startedAt;
        const meta = {
            requestId,
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs
        };

        const logMethod = res.statusCode >= 500 ? 'error' : (res.statusCode >= 400 ? 'warn' : 'info');
        log[logMethod]('http_request', meta);

        if (MUTATING_METHODS.has(req.method)) {
            const routePath = req.route?.path || req.path;
            audit.audit(`${req.method} ${req.baseUrl || ''}${routePath}`, {
                requestId,
                method: req.method,
                path: req.originalUrl,
                routePath: `${req.baseUrl || ''}${routePath}`,
                statusCode: res.statusCode,
                success: res.statusCode < 400,
                durationMs,
                ip: req.ip,
                params: req.params,
                queryKeys: Object.keys(req.query || {}),
                bodyFields: req.body && typeof req.body === 'object' ? Object.keys(req.body) : []
            });
        }
    });

    next();
};

module.exports = { requestContext };
