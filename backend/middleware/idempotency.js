const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PENDING_TTL_MS = 30 * 1000;
const DEFAULT_WAIT_MS = 3000;
const POLL_INTERVAL_MS = 25;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
        async claim(key, { ttlMs }) {
            const existing = getLiveEntry(key);
            if (existing) {
                if (existing.status === 'completed') {
                    return {
                        state: 'completed',
                        statusCode: existing.statusCode,
                        body: existing.body
                    };
                }
                return { state: 'pending' };
            }
            entries.set(key, {
                status: 'pending',
                expiresAt: Date.now() + Math.min(ttlMs, DEFAULT_PENDING_TTL_MS)
            });
            return { state: 'claimed' };
        },

        async complete(key, { statusCode, body, ttlMs }) {
            entries.set(key, {
                status: 'completed',
                statusCode,
                body,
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
                    return { statusCode: existing.statusCode, body: existing.body };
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
    async claim(key, { ttlMs }) {
        const now = Date.now();
        const pendingExpiresAt = new Date(now + Math.min(ttlMs, DEFAULT_PENDING_TTL_MS));
        try {
            await model.create({
                key,
                status: 'pending',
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
                body: existing.body
            };
        }
        return { state: 'pending' };
    },

    async complete(key, { statusCode, body, ttlMs }) {
        await model.updateOne(
            { key },
            {
                $set: {
                    status: 'completed',
                    statusCode,
                    body,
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
                return { statusCode: existing.statusCode, body: existing.body };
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

    Promise.resolve()
        .then(async () => {
            const claim = await store.claim(cacheKey, { ttlMs });

            if (claim.state === 'completed') {
                return res.status(claim.statusCode).json(claim.body);
            }

            if (claim.state === 'pending') {
                const entry = await store.wait(cacheKey, waitMs);
                if (entry) {
                    return res.status(entry.statusCode).json(entry.body);
                }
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
                    ttlMs
                };
                const persist = statusCode < 500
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
