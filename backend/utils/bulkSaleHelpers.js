const toNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const getItemProductId = (item) => {
    if (item?.product?._id) return String(item.product._id);
    if (item?.productId) return String(item.productId);
    if (item?.product?.id) return String(item.product.id);
    return null;
};

const getItemProductName = (item) => (
    item?.product?.name || item?.productName || item?.name || 'Ürün'
);

const getItemUnitPrice = (item) => toNumber(item?.unitPrice);

const getItemUnitCost = (item) => {
    if (item?.unitCost !== undefined && item?.unitCost !== null && item?.unitCost !== '') {
        return toNumber(item.unitCost);
    }
    return null;
};

const getBulkSaleDeliveryEvents = (bulkSale) => {
    if (!bulkSale) return [];

    const items = Array.isArray(bulkSale.items) ? bulkSale.items : [];
    const logs = Array.isArray(bulkSale.deliveries) ? bulkSale.deliveries : [];
    const fallbackDate = bulkSale.updatedAt || bulkSale.createdAt || null;
    const loggedByItem = new Map();
    const events = [];

    logs.forEach((log) => {
        const itemIndex = Number(log?.itemIndex);
        if (!Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex >= items.length) return;

        const quantity = toNumber(log.quantity);
        if (quantity === 0) return;

        const item = items[itemIndex];
        loggedByItem.set(itemIndex, (loggedByItem.get(itemIndex) || 0) + quantity);
        events.push({
            itemIndex,
            productId: log.productId ? String(log.productId) : getItemProductId(item),
            productName: log.productName || getItemProductName(item),
            quantity,
            unitPrice: log.unitPrice === undefined || log.unitPrice === null
                ? getItemUnitPrice(item)
                : toNumber(log.unitPrice),
            unitCost: log.unitCost === undefined || log.unitCost === null
                ? getItemUnitCost(item)
                : toNumber(log.unitCost),
            date: log.date || fallbackDate
        });
    });

    items.forEach((item, itemIndex) => {
        const logged = loggedByItem.get(itemIndex) || 0;
        const hasDelivered = item?.delivered !== undefined && item?.delivered !== null;
        const delivered = hasDelivered ? toNumber(item.delivered) : logged;
        const unlogged = delivered - logged;
        if (unlogged === 0) return;

        events.push({
            itemIndex,
            productId: getItemProductId(item),
            productName: getItemProductName(item),
            quantity: unlogged,
            unitPrice: getItemUnitPrice(item),
            unitCost: getItemUnitCost(item),
            date: fallbackDate
        });
    });

    return events;
};

const filterBulkSaleEventsByRange = (events, range) => {
    if (!range?.start || !range?.end) return events;

    const start = new Date(range.start);
    const end = new Date(range.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return events;

    return events.filter((event) => {
        if (!event.date) return false;
        const eventDate = new Date(event.date);
        if (Number.isNaN(eventDate.getTime())) return false;
        return eventDate >= start && eventDate <= end;
    });
};

const getBulkSaleDeliveredValue = (bulkSale) => getBulkSaleDeliveryEvents(bulkSale)
    .reduce((sum, event) => sum + event.quantity * event.unitPrice, 0);

const getBulkSaleDeliveredQuantity = (bulkSale) => getBulkSaleDeliveryEvents(bulkSale)
    .reduce((sum, event) => sum + event.quantity, 0);

const getBulkSaleDeliveredValueInRange = (bulkSale, range) => filterBulkSaleEventsByRange(
    getBulkSaleDeliveryEvents(bulkSale),
    range
).reduce((sum, event) => sum + event.quantity * event.unitPrice, 0);

const getBulkSaleDeliveredQuantityInRange = (bulkSale, range) => filterBulkSaleEventsByRange(
    getBulkSaleDeliveryEvents(bulkSale),
    range
).reduce((sum, event) => sum + event.quantity, 0);

const getLatestBulkSaleDeliveryDate = (bulkSale) => {
    const dates = getBulkSaleDeliveryEvents(bulkSale)
        .map((event) => new Date(event.date))
        .filter((date) => !Number.isNaN(date.getTime()));

    if (dates.length === 0) return null;
    return new Date(Math.max(...dates.map((date) => date.getTime())));
};

module.exports = {
    getBulkSaleDeliveryEvents,
    filterBulkSaleEventsByRange,
    getBulkSaleDeliveredValue,
    getBulkSaleDeliveredQuantity,
    getBulkSaleDeliveredValueInRange,
    getBulkSaleDeliveredQuantityInRange,
    getLatestBulkSaleDeliveryDate
};
