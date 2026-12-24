const apiKeyAuth = ({ apiKey, publicPaths = ['/api/health'] } = {}) => (req, res, next) => {
    if (!apiKey || req.method === 'OPTIONS') return next();
    if (publicPaths.some((publicPath) => req.originalUrl === publicPath || req.originalUrl.startsWith(`${publicPath}?`))) {
        return next();
    }

    const headerKey = req.get('x-api-key');
    const authorization = req.get('authorization') || '';
    const bearerKey = authorization.toLowerCase().startsWith('bearer ')
        ? authorization.slice(7).trim()
        : '';
    const providedKey = headerKey || bearerKey;

    if (!providedKey || providedKey !== apiKey) {
        return res.status(401).json({
            error: 'Yetkisiz istek',
            code: 'UNAUTHORIZED'
        });
    }
    return next();
};

module.exports = { apiKeyAuth };
