const recordStockMovement = async ({
    StockMovement,
    productId,
    productName,
    type,
    quantityDelta,
    previousStock,
    newStock,
    orderId,
    expenseId,
    reason,
    session
}) => {
    if (!StockMovement) return null;
    try {
        const movement = new StockMovement({
            productId,
            productName: productName || '',
            type,
            quantityDelta,
            previousStock,
            newStock,
            orderId,
            expenseId,
            reason: reason || ''
        });
        if (session) return await movement.save({ session });
        return await movement.save();
    } catch (err) {
        console.error('stock_movement_failed', err?.message || err);
        return null;
    }
};

const movementTypeForDelta = (delta, fallbackType) => {
    if (fallbackType) return fallbackType;
    return delta > 0 ? 'return' : 'sale';
};

module.exports = {
    recordStockMovement,
    movementTypeForDelta
};
