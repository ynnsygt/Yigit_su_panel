const toSnapshot = (doc) => {
    if (!doc) return null;
    if (typeof doc.toObject === 'function') return doc.toObject();
    return { ...doc };
};

const recordChange = async ({ ChangeLog, entityType, entityId, action, before, after, session, requestId }) => {
    if (!ChangeLog || !entityId) return null;
    try {
        const entry = new ChangeLog({
            entityType,
            entityId,
            action,
            before: toSnapshot(before),
            after: toSnapshot(after),
            requestId: requestId || ''
        });
        if (session) return await entry.save({ session });
        return await entry.save();
    } catch (err) {
        // Geçmiş kaydı ana işlemi engellemez; hata üst katmanda loglanır.
        console.error('change_log_failed', err?.message || err);
        return null;
    }
};

module.exports = { recordChange };
