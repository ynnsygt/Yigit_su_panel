const fs = require('fs');
const path = require('path');

const DEFAULT_LOG_DIR = path.join(__dirname, '..', 'logs');

const createLogger = ({
    logDir = DEFAULT_LOG_DIR,
    fileEnabled = true,
    consoleEnabled = true
} = {}) => {
    let writeQueue = Promise.resolve();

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
            writeQueue = writeQueue
                .then(async () => {
                    await fs.promises.mkdir(logDir, { recursive: true });
                    await fs.promises.appendFile(path.join(logDir, file), `${line}\n`);
                })
                .catch(() => {});
        }
    };

    return {
        info: (message, meta) => write('app.log', 'info', message, meta),
        warn: (message, meta) => write('app.log', 'warn', message, meta),
        error: (message, meta) => write('app.log', 'error', message, meta),
        audit: (action, meta = {}) => write('audit.log', 'audit', action, meta),
        flush: () => writeQueue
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
