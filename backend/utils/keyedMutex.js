const queues = new Map();

const withKeyedMutex = async (key, work) => {
    const previous = queues.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
        release = resolve;
    });
    const next = previous.then(() => current);
    queues.set(key, next);

    await previous;
    try {
        return await work();
    } finally {
        release();
        if (queues.get(key) === next) {
            queues.delete(key);
        }
    }
};

const resetKeyedMutex = () => {
    queues.clear();
};

module.exports = {
    withKeyedMutex,
    resetKeyedMutex
};
