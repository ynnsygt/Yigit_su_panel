const crypto = require('crypto');

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PENDING_TTL_MS = 30 * 1000;
const DEFAULT_WAIT_MS = 3000;
const POLL_INTERVAL_MS = 25;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const stableStringify = (value) => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
};

const hashRequestBody = (body) => crypto
    .createHash('sha256')
    .update(stableStringify(body === undefined ? null : body))
    .digest('hex');

const createMemoryStore = () => {
    const entries = new Map();

    const getLiveEntry = (key) => {
        const entry = entries.get(key);
        if (!entry) return null;
        if (entry.expiresAt <= Date.now()) {
            entries.delete(key);
            return null;
        }
        return entry;
    };

    return {
        async claim(key, { ttlMs, bodyHash }) {
            const existing = getLiveEntry(key);
            if (existing) {
                if (existing.status === 'completed') {
                    return {
                        state: 'completed',
                        statusCode: existing.statusCode,
                        body: existing.body,
                        bodyHash: existing.bodyHash
                    };
                }
                return { state: 'pending', bodyHash: existing.bodyHash };
            }
            entries.set(key, {
                status: 'pending',
                bodyHash,
                expiresAt: Date.now() + Math.min(ttlMs, DEFAULT_PENDING_TTL_MS)
            });
            return { state: 'claimed' };
        },

        async complete(key, { statusCode, body, ttlMs, bodyHash }) {
            entries.set(key, {
                status: 'completed',
                statusCode,
                body,
                bodyHash,
                expiresAt: Date.now() + ttlMs
            });
        },

        async release(key) {
            const existing = getLiveEntry(key);
            if (existing?.status === 'pending') entries.delete(key);
        },

        async wait(key, timeoutMs) {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                const existing = getLiveEntry(key);
                if (!existing) return null;
                if (existing.status === 'completed') {
                    return { statusCode: existing.statusCode, body: existing.body, bodyHash: existing.bodyHash };
                }
                await sleep(POLL_INTERVAL_MS);
            }
            return null;
        },

        async reset() {
            entries.clear();
        }
    };
};

const createMongoStore = ({ model, pollIntervalMs = 50 }) => ({
    async claim(key, { ttlMs, bodyHash }) {
        const now = Date.now();
        const pendingExpiresAt = new Date(now + Math.min(ttlMs, DEFAULT_PENDING_TTL_MS));
        try {
            await model.create({
                key,
                status: 'pending',
                bodyHash,
                expiresAt: pendingExpiresAt
            });
            return { state: 'claimed' };
        } catch (err) {
            if (err?.code !== 11000) throw err;
        }

        let existing = await model.findOne({ key }).lean();
        if (existing?.expiresAt && new Date(existing.expiresAt).getTime() <= now) {
            const reclaimed = await model.findOneAndUpdate(
                {
                    _id: existing._id,
                    status: existing.status,
                    expiresAt: existing.expiresAt
                },
                {
                    $set: {
                        status: 'pending',
                        bodyHash,
                        expiresAt: pendingExpiresAt
                    },
                    $unset: { statusCode: 1, body: 1 }
                },
                { returnDocument: 'after' }
            );
            if (reclaimed) return { state: 'claimed' };
            existing = await model.findOne({ key }).lean();
        }

        if (!existing) return { state: 'claimed' };
        if (existing.status === 'completed') {
            return {
                state: 'completed',
                statusCode: existing.statusCode,
                body: existing.body,
                bodyHash: existing.bodyHash
            };
        }
        return { state: 'pending', bodyHash: existing.bodyHash };
    },

    async complete(key, { statusCode, body, ttlMs, bodyHash }) {
        await model.updateOne(
            { key },
            {
                $set: {
                    status: 'completed',
                    statusCode,
                    body,
                    bodyHash,
                    expiresAt: new Date(Date.now() + ttlMs)
                }
            }
        );
    },

    async release(key) {
        await model.deleteOne({ key, status: 'pending' });
    },

    async wait(key, timeoutMs) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const existing = await model.findOne({ key }).lean();
            if (!existing) return null;
            if (existing.status === 'completed') {
                return { statusCode: existing.statusCode, body: existing.body, bodyHash: existing.bodyHash };
            }
            await sleep(pollIntervalMs);
        }
        return null;
    },

    async reset() {
        await model.deleteMany({});
    }
});

const defaultMemoryStore = createMemoryStore();

const cloneBody = (body) => {
    try {
        return JSON.parse(JSON.stringify(body));
    } catch {
        return body;
    }
};

const idempotency = ({
    ttlMs = DEFAULT_TTL_MS,
    waitMs = DEFAULT_WAIT_MS,
    store = defaultMemoryStore
} = {}) => (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();

    const key = req.get('Idempotency-Key');
    if (!key) return next();

    const cacheKey = `${req.method}:${req.originalUrl}:${key}`;
    const bodyHash = hashRequestBody(req.body);

    const replay = (entry) => {
        if (entry.bodyHash && entry.bodyHash !== bodyHash) {
            return res.status(409).json({
                error: 'Idempotency-Key aynı istek gövdesiyle tekrar kullanılmalıdır',
                code: 'IDEMPOTENCY_CONFLICT'
            });
        }
        return res.status(entry.statusCode).json(entry.body);
    };

    Promise.resolve()
        .then(async () => {
            const claim = await store.claim(cacheKey, { ttlMs, bodyHash });

            if (claim.state === 'completed') {
                return replay(claim);
            }

            if (claim.state === 'pending') {
                if (claim.bodyHash && claim.bodyHash !== bodyHash) {
                    return res.status(409).json({
                        error: 'Idempotency-Key aynı istek gövdesiyle tekrar kullanılmalıdır',
                        code: 'IDEMPOTENCY_CONFLICT'
                    });
                }
                const entry = await store.wait(cacheKey, waitMs);
                if (entry) return replay(entry);
                return res.status(409).json({
                    error: 'Aynı istek şu anda işleniyor',
                    code: 'CONFLICT'
                });
            }

            let finished = false;
            const originalJson = res.json.bind(res);

            res.json = (body) => {
                if (finished) return res;
                finished = true;
                const statusCode = res.statusCode;
                const cacheEntry = {
                    statusCode,
                    body: cloneBody(body),
                    ttlMs,
                    bodyHash
                };
                const persist = statusCode >= 200 && statusCode < 300
                    ? store.complete(cacheKey, cacheEntry)
                    : store.release(cacheKey);

                Promise.resolve(persist)
                    .catch((err) => console.error('❌ Idempotency kaydı güncellenemedi:', err))
                    .finally(() => originalJson(body));
                return res;
            };

            res.on('close', () => {
                if (!finished) {
                    finished = true;
                    Promise.resolve(store.release(cacheKey)).catch(() => {});
                }
            });

            next();
        })
        .catch(next);
};

const resetIdempotency = () => defaultMemoryStore.reset();

module.exports = {
    idempotency,
    resetIdempotency,
    createMemoryStore,
    createMongoStore
};
