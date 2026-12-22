const fs = require('fs');
const path = require('path');

const DEFAULT_LOG_DIR = path.join(__dirname, '..', 'logs');

const createLogger = ({
    logDir = DEFAULT_LOG_DIR,
    fileEnabled = true,
    consoleEnabled = true
} = {}) => {
    const write = (file, level, message, meta = {}) => {
        const entry = {
            timestamp: new Date().toISOString(),
            level,
            message,
            ...meta
        };
        const line = JSON.stringify(entry);

        if (consoleEnabled) {
            const method = level === 'error' ? 'error' : (level === 'warn' ? 'warn' : 'log');
            console[method](line);
        }

        if (fileEnabled) {
            try {
                fs.mkdirSync(logDir, { recursive: true });
                fs.appendFileSync(path.join(logDir, file), `${line}\n`);
            } catch {
                // Log yazımı uygulamayı engellememeli.
            }
        }
    };

    return {
        info: (message, meta) => write('app.log', 'info', message, meta),
        warn: (message, meta) => write('app.log', 'warn', message, meta),
        error: (message, meta) => write('app.log', 'error', message, meta),
        audit: (action, meta = {}) => write('audit.log', 'audit', action, meta)
    };
};

const logger = createLogger({
    fileEnabled: process.env.NODE_ENV !== 'test',
    consoleEnabled: process.env.NODE_ENV !== 'test'
});

module.exports = {
    createLogger,
    logger
};
