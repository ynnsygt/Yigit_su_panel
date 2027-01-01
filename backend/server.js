const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
process.env.TZ = process.env.TZ || 'Europe/Istanbul';

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const fs = require('fs');
const { spawn } = require('child_process');
const { getLocalDateString, getMsUntilTime } = require('./utils/dateHelpers');
const { getBackupDir, hasBackupForLocalDateAsync } = require('./utils/backupHelpers');
const { idempotency, createMongoStore } = require('./middleware/idempotency');
const { assertTransactionSupport } = require('./utils/transaction');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandlers');
const { requestContext } = require('./middleware/requestContext');
const { apiKeyAuth } = require('./middleware/apiKeyAuth');
const { logger } = require('./utils/logger');
const IdempotencyKey = require('./models/IdempotencyKey');

const app = express();
if (process.env.TRUST_PROXY) {
    const rawTrustProxy = process.env.TRUST_PROXY.trim();
    const trustProxy = /^\d+$/.test(rawTrustProxy)
        ? Number(rawTrustProxy)
        : rawTrustProxy === 'true'
            ? true
            : rawTrustProxy === 'false'
                ? false
                : rawTrustProxy;
    app.set('trust proxy', trustProxy);
}
app.use(requestContext());
app.use(helmet());

const defaultCorsOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    'http://localhost:5000',
    'http://127.0.0.1:5000'
];
const allowedCorsOrigins = (process.env.CORS_ORIGIN || defaultCorsOrigins.join(','))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedCorsOrigins.includes('*') || allowedCorsOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    }
}));

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.originalUrl.split('?')[0] === '/api/health',
    message: { error: 'Çok fazla istek gönderildi, lütfen daha sonra tekrar deneyin.', code: 'RATE_LIMIT_EXCEEDED' }
});
app.use('/api/', limiter);
app.use('/api', apiKeyAuth({
    apiKey: process.env.API_KEY,
    allowMissingKey: process.env.NODE_ENV !== 'production'
}));

app.use(express.json({ limit: '1mb' }));
app.use(idempotency({ store: createMongoStore({ model: IdempotencyKey }) }));

const ERROR_CODES_BY_STATUS = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'CONFLICT',
    422: 'VALIDATION_ERROR',
    429: 'RATE_LIMIT_EXCEEDED'
};

app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (body) => {
        if (body && body.error && !body.code) {
            const defaultCode = res.statusCode >= 500
                ? 'SERVER_ERROR'
                : (ERROR_CODES_BY_STATUS[res.statusCode] || 'BAD_REQUEST');
            return originalJson({ ...body, code: defaultCode });
        }
        return originalJson(body);
    };
    next();
});

const logTimezoneInfo = () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offset = new Date().getTimezoneOffset();
    logger.info('server_timezone', {
        timezone: tz || 'Bilinmiyor',
        utcOffsetHours: -offset / 60
    });
};

mongoose.connection.on('disconnected', () => {
    logger.warn('mongodb_disconnected');
});

mongoose.connection.on('reconnected', () => {
    logger.info('mongodb_reconnected');
});

const connectDatabase = async () => {
    const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';
    for (;;) {
        try {
            await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
            logger.info('mongodb_connected', { message: 'MongoDB Bağlantısı Başarılı (Yiğit Ticaret)' });
            return;
        } catch (err) {
            logger.error('mongodb_connection_error', { error: err.message });
            console.error(`⚠️ MongoDB bağlantısı kurulamadı, 5 saniye sonra tekrar denenecek: ${err.message}`);
            await new Promise((resolve) => setTimeout(resolve, 5000));
        }
    }
};

const Product = require('./models/Product');
const Customer = require('./models/Customer');
const Order = require('./models/Order');
const Payment = require('./models/Payment');
const Expense = require('./models/Expense');
const StockMovement = require('./models/StockMovement');
const ChangeLog = require('./models/ChangeLog');

const productsRoutes = require('./routes/products')({ Product, Expense, Order, StockMovement, ChangeLog });
const customersRoutes = require('./routes/customers')({ Customer, Order, Payment, ChangeLog });
const ordersRoutes = require('./routes/orders')({ Order, Product, Customer, Payment, StockMovement, ChangeLog });
const paymentsRoutes = require('./routes/payments')({ Payment, Order, Customer, ChangeLog });
const expensesRoutes = require('./routes/expenses')({ Expense, Payment, ChangeLog });
const debtsRoutes = require('./routes/debts')({ Order, Payment, Customer, Expense, Product, StockMovement, ChangeLog });
const reportsRoutes = require('./routes/reports')({ Order, Product, Payment, Expense });
const financeRoutes = require('./routes/finance')({ Order, Payment, Expense, Product });

app.use('/api/products', productsRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/expenses', expensesRoutes);
app.use('/api/debts', debtsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/finance', financeRoutes);

app.get('/api/system/time', (req, res) => {
    const now = new Date();
    res.json({
        now: now.toISOString(),
        date: getLocalDateString(now),
        timezoneOffsetMinutes: now.getTimezoneOffset()
    });
});

app.get('/api/health', (req, res) => {
    const now = new Date();
    const dbState = mongoose.connection.readyState;
    const dbConnected = dbState === 1;
    res.status(dbConnected ? 200 : 503).json({
        status: dbConnected ? 'ok' : 'degraded',
        db: dbConnected ? 'connected' : 'disconnected',
        time: now.toISOString(),
        date: getLocalDateString(now),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Bilinmiyor'
    });
});

const frontendDist = path.join(__dirname, '../frontend/dist');
if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get(/.*/, (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        res.sendFile(path.join(frontendDist, 'index.html'));
    });
}

app.use(notFoundHandler);
app.use(errorHandler);

let backupTimer = null;
let server = null;
let shuttingDown = false;
let backupInProgress = false;

const runBackup = (label = 'Otomatik yedekleme') => {
    if (backupInProgress) {
        console.log(`ℹ️ ${label} atlanıyor; başka bir yedekleme sürüyor.`);
        return null;
    }
    backupInProgress = true;
    const backupScript = path.join(__dirname, 'backup-database.js');
    const backupDir = getBackupDir();
    const alertFile = path.join(backupDir, 'last_backup_alert.json');
    console.log(`💾 ${label} başlatılıyor...`);
    const child = spawn(process.execPath, [backupScript], { stdio: 'inherit' });
    let completed = false;
    const handleFailure = (code, error) => {
        if (completed) return;
        completed = true;
        backupInProgress = false;
        console.log(`⚠️ ${label} hata ile çıktı. Kod: ${code}`);
        logger.error('backup_failed', {
            label,
            exitCode: code,
            error: error?.message
        });
        fs.promises.mkdir(backupDir, { recursive: true })
            .then(() => fs.promises.writeFile(alertFile, JSON.stringify({
                timestamp: new Date().toISOString(),
                label,
                exitCode: code,
                error: error?.message || null
            }, null, 2)))
            .catch(() => {});
    };
    child.on('error', (err) => handleFailure(-1, err));
    child.on('exit', (code) => {
        if (code === 0) {
            if (completed) return;
            completed = true;
            backupInProgress = false;
            console.log(`✅ ${label} tamamlandı.`);
            logger.info('backup_completed', { label });
            fs.promises.rm(alertFile, { force: true }).catch(() => {});
        } else {
            handleFailure(code);
        }
    });
    return child;
};

const runAutomaticBackup = async (label) => {
    if (await hasBackupForLocalDateAsync(getBackupDir())) {
        console.log(`ℹ️ Bugün için yedek zaten alınmış, ${label} atlanıyor.`);
        return null;
    }
    return runBackup(label);
};

const scheduleDailyBackup = (hour = 2, minute = 0) => {
    const msUntilRun = getMsUntilTime(hour, minute, 0);
    backupTimer = setTimeout(() => {
        runAutomaticBackup('Otomatik yedekleme');
        scheduleDailyBackup(hour, minute);
    }, msUntilRun);
    return backupTimer;
};

const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`🛑 ${signal} alındı, sunucu kapatılıyor...`);

    if (backupTimer) {
        clearTimeout(backupTimer);
        backupTimer = null;
    }

    const forceExit = setTimeout(() => {
        console.error('⚠️ Kapatma zaman aşımına uğradı.');
        process.exit(1);
    }, 10000);
    forceExit.unref();

    try {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        await mongoose.connection.close();
        await logger.flush();
    } catch (err) {
        console.error('❌ Kapatma sırasında hata:', err);
    } finally {
        clearTimeout(forceExit);
        process.exit(0);
    }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const startServer = async () => {
    logTimezoneInfo();
    if (process.env.NODE_ENV === 'production' && !String(process.env.API_KEY || '').trim()) {
        throw new Error('Production ortamında API_KEY tanımlanmalıdır.');
    }
    if (process.env.NODE_ENV !== 'production' && !String(process.env.API_KEY || '').trim()) {
        logger.warn('api_key_missing_dev', { message: 'API_KEY tanımlı değil; geliştirme ortamında API koruması devre dışı.' });
    }
    await connectDatabase();
    await assertTransactionSupport(mongoose.connection);
    const isBackupWorker = !process.env.NODE_APP_INSTANCE || process.env.NODE_APP_INSTANCE === '0';
    if (isBackupWorker) {
        if (String(process.env.BACKUP_ON_START || 'true').toLowerCase() !== 'false') {
            runAutomaticBackup('Açılış yedeği');
        }
        scheduleDailyBackup();
    }
    const PORT = process.env.PORT || 5000;
    server = app.listen(PORT, () => console.log(`🚀 Sunucu ${PORT} portunda çalışıyor...`));
};

if (require.main === module) {
    startServer().catch((err) => {
        logger.error('server_start_error', { error: err.message, stack: err.stack });
        console.error('❌ Sunucu başlatılamadı:', err);
        process.exit(1);
    });
}

module.exports = { app, startServer, shutdown };
