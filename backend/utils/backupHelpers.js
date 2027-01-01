const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getLocalDateString } = require('./dateHelpers');

const BACKUP_VERSION = 2;
const CHUNK_SIZE = 500;
const DEFAULT_BACKUP_DIR = path.join(__dirname, '..', 'backups');

const getBackupDir = (override) => path.resolve(
    override || process.env.BACKUP_DIR || DEFAULT_BACKUP_DIR
);

const hasBackupForLocalDate = (backupDir = getBackupDir(), date = new Date()) => {
    const targetDate = getLocalDateString(date);
    let entries;
    try {
        entries = fs.readdirSync(backupDir);
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }

    return entries
        .filter((name) => name.startsWith('backup_') && name.endsWith('.json'))
        .some((name) => {
            const filePath = path.join(backupDir, name);
            try {
                const payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                const timestamp = payload?.timestamp ? new Date(payload.timestamp) : null;
                if (timestamp && !Number.isNaN(timestamp.getTime())) {
                    return getLocalDateString(timestamp) === targetDate;
                }
                return getLocalDateString(fs.statSync(filePath).mtime) === targetDate;
            } catch {
                return false;
            }
        });
};

const hasBackupForLocalDateAsync = async (backupDir = getBackupDir(), date = new Date()) => {
    const targetDate = getLocalDateString(date);
    let entries;
    try {
        entries = await fs.promises.readdir(backupDir);
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }

    const candidates = entries
        .filter((name) => name.startsWith('backup_') && name.endsWith('.json'))
        .sort()
        .reverse();

    for (const name of candidates) {
        const filePath = path.join(backupDir, name);
        try {
            const payload = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
            const timestamp = payload?.timestamp ? new Date(payload.timestamp) : null;
            if (timestamp && !Number.isNaN(timestamp.getTime())) {
                if (getLocalDateString(timestamp) === targetDate) return true;
                continue;
            }
            const stat = await fs.promises.stat(filePath);
            if (getLocalDateString(stat.mtime) === targetDate) return true;
        } catch {
            // Bozuk veya okunamayan yedek dosyasını atla
        }
    }
    return false;
};

const BACKUP_LOCK_STALE_MS = 15 * 60 * 1000;

const acquireBackupLock = async (backupDir = getBackupDir(), { staleMs = BACKUP_LOCK_STALE_MS } = {}) => {
    const lockFile = path.join(backupDir, 'backup.lock');
    const tryOpen = async () => {
        try {
            const handle = await fs.promises.open(lockFile, 'wx');
            await handle.writeFile(JSON.stringify({
                pid: process.pid,
                startedAt: new Date().toISOString()
            }));
            return handle;
        } catch (error) {
            if (error.code === 'EEXIST') return null;
            throw error;
        }
    };

    let handle = await tryOpen();
    if (!handle) {
        let isStale = false;
        try {
            const stat = await fs.promises.stat(lockFile);
            isStale = Date.now() - stat.mtimeMs > staleMs;
        } catch (error) {
            if (error.code === 'ENOENT') return acquireBackupLock(backupDir, { staleMs });
            throw error;
        }
        if (!isStale) return null;
        await fs.promises.unlink(lockFile).catch(() => {});
        handle = await tryOpen();
        if (!handle) return null;
    }

    return {
        lockFile,
        async release() {
            try {
                await handle.close();
            } catch {
                // kapanmış handle
            }
            await fs.promises.unlink(lockFile).catch(() => {});
        }
    };
};

const computeCollectionsChecksum = (collections) => crypto
    .createHash('sha256')
    .update(JSON.stringify(collections))
    .digest('hex');

const createBackupDocument = ({ timestamp, mongoUri, collections }) => {
    const wrappedCollections = {};
    for (const [name, data] of Object.entries(collections)) {
        wrappedCollections[name] = {
            count: data.length,
            data
        };
    }

    return {
        version: BACKUP_VERSION,
        timestamp,
        mongoUri,
        checksum: computeCollectionsChecksum(wrappedCollections),
        collections: wrappedCollections
    };
};

const verifyBackupDocument = (backup) => {
    const errors = [];
    const warnings = [];

    if (!backup || typeof backup !== 'object') {
        return { valid: false, errors: ['Yedek içeriği geçersiz'], warnings, counts: {} };
    }

    if (!backup.collections || typeof backup.collections !== 'object') {
        errors.push('Yedekte collections alanı bulunamadı');
        return { valid: false, errors, warnings, counts: {} };
    }

    const counts = {};
    for (const [name, entry] of Object.entries(backup.collections)) {
        if (!entry || !Array.isArray(entry.data)) {
            errors.push(`${name}: veri dizisi bulunamadı`);
            continue;
        }
        if (typeof entry.count === 'number' && entry.count !== entry.data.length) {
            errors.push(`${name}: kayıt sayısı uyuşmuyor (beklenen ${entry.count}, bulunan ${entry.data.length})`);
        }
        counts[name] = entry.data.length;
    }

    if (typeof backup.checksum === 'string' && backup.checksum.length > 0) {
        const expected = computeCollectionsChecksum(backup.collections);
        if (expected !== backup.checksum) {
            errors.push('Yedek checksum doğrulaması başarısız');
        }
    } else {
        warnings.push('Eski format yedek: checksum bulunmadığı için bütünlük doğrulaması sınırlı');
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings,
        counts
    };
};

const parseBackupFile = (filePath) => {
    let payload;
    try {
        payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
        return {
            payload: null,
            verification: {
                valid: false,
                errors: [`Yedek dosyası okunamadı: ${err.message}`],
                warnings: [],
                counts: {}
            }
        };
    }
    return { payload, verification: verifyBackupDocument(payload) };
};

const pruneBackupFiles = async (backupDir, { keep = 7, prefix = 'backup_' } = {}) => {
    const keepCount = Number.isInteger(keep) && keep > 0 ? keep : 7;
    let entries;
    try {
        entries = await fs.promises.readdir(backupDir);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
    const matching = entries
        .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
        .sort()
        .reverse();
    const removed = [];
    for (const name of matching.slice(keepCount)) {
        await fs.promises.unlink(path.join(backupDir, name));
        removed.push(name);
    }
    return removed;
};

const restoreBackupData = async ({ payload, models, replace = false, dryRun = false, session = null }) => {
    const restored = {};
    const writeOptions = session ? { session } : {};

    for (const [name, entry] of Object.entries(payload.collections)) {
        const model = models[name];
        const docs = entry.data || [];
        if (!model) continue;
        restored[name] = docs.length;
        if (dryRun || docs.length === 0) {
            if (!dryRun && replace) await model.deleteMany({}, writeOptions);
            continue;
        }

        if (replace) {
            await model.deleteMany({}, writeOptions);
        }

        for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
            const chunk = docs.slice(i, i + CHUNK_SIZE);
            if (replace) {
                await model.insertMany(chunk, { ordered: false, ...writeOptions });
            } else {
                await model.bulkWrite(
                    chunk.map((doc) => ({
                        replaceOne: {
                            filter: { _id: doc._id },
                            replacement: doc,
                            upsert: true
                        }
                    })),
                    { ordered: false, ...writeOptions }
                );
            }
        }
    }

    return restored;
};

module.exports = {
    BACKUP_VERSION,
    DEFAULT_BACKUP_DIR,
    getBackupDir,
    hasBackupForLocalDate,
    hasBackupForLocalDateAsync,
    acquireBackupLock,
    computeCollectionsChecksum,
    createBackupDocument,
    verifyBackupDocument,
    parseBackupFile,
    pruneBackupFiles,
    restoreBackupData
};
