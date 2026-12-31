const fs = require('fs');
const path = require('path');

const DEFAULT_LOG_DIR = path.join(__dirname, '..', 'logs');
const DEFAULT_MAX_BYTES = Number(process.env.LOG_MAX_BYTES) > 0
    ? Number(process.env.LOG_MAX_BYTES)
    : 5 * 1024 * 1024;
const DEFAULT_MAX_FILES = Number(process.env.LOG_MAX_FILES) > 0
    ? Number(process.env.LOG_MAX_FILES)
    : 5;

const moveWithOverwrite = async (from, to) => {
    await fs.promises.rm(to, { force: true });
    await fs.promises.rename(from, to);
};

const rotateIfNeeded = async (filePath, maxBytes, maxFiles) => {
    if (!(maxBytes > 0) || !(maxFiles > 0)) return;
    let stats;
    try {
        stats = await fs.promises.stat(filePath);
    } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    if (stats.size < maxBytes) return;

    for (let index = maxFiles; index >= 1; index -= 1) {
        const target = `${filePath}.${index}`;
        if (index === maxFiles) {
            await fs.promises.rm(target, { force: true });
        } else {
            await moveWithOverwrite(`${filePath}.${index}`, target).catch((error) => {
                if (error.code !== 'ENOENT') throw error;
            });
        }
    }
    await moveWithOverwrite(filePath, `${filePath}.1`).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
    });
};

const createLogger = ({
    logDir = DEFAULT_LOG_DIR,
    fileEnabled = true,
    consoleEnabled = true,
    maxBytes = DEFAULT_MAX_BYTES,
    maxFiles = DEFAULT_MAX_FILES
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
                    const filePath = path.join(logDir, file);
                    await rotateIfNeeded(filePath, maxBytes, maxFiles);
                    await fs.promises.appendFile(filePath, `${line}\n`);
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
    rotateIfNeeded,
    logger
};
