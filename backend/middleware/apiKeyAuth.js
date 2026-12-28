const crypto = require('crypto');

const safeCompare = (provided, expected) => {
    const providedBuffer = Buffer.from(String(provided));
    const expectedBuffer = Buffer.from(String(expected));
    if (providedBuffer.length !== expectedBuffer.length) return false;
    return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
};

const apiKeyAuth = ({
    apiKey,
    publicPaths = ['/api/health'],
    allowMissingKey = false
} = {}) => (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    if (publicPaths.some((publicPath) => req.originalUrl === publicPath || req.originalUrl.startsWith(`${publicPath}?`))) {
        return next();
    }

    const configuredKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!configuredKey) {
        if (allowMissingKey) return next();
        return res.status(503).json({
            error: 'API anahtarı yapılandırılmamış',
            code: 'CONFIG_ERROR'
        });
    }

    const headerKey = req.get('x-api-key');
    const authorization = req.get('authorization') || '';
    const bearerKey = authorization.toLowerCase().startsWith('bearer ')
        ? authorization.slice(7).trim()
        : '';
    const providedKey = headerKey || bearerKey;

    if (!providedKey || !safeCompare(providedKey, configuredKey)) {
        return res.status(401).json({
            error: 'Yetkisiz istek',
            code: 'UNAUTHORIZED'
        });
    }
    return next();
};

module.exports = { apiKeyAuth };
