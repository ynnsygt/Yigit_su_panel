const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BACKUP_VERSION = 2;
const CHUNK_SIZE = 500;
const DEFAULT_BACKUP_DIR = path.join(__dirname, '..', 'backups');

const getBackupDir = (override) => path.resolve(
    override || process.env.BACKUP_DIR || DEFAULT_BACKUP_DIR
);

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
    computeCollectionsChecksum,
    createBackupDocument,
    verifyBackupDocument,
    parseBackupFile,
    restoreBackupData
};
