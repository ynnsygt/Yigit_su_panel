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

export const getBulkSaleDeliveryEvents = (bulkSale) => {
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
        ? toNumber(item?.unitPrice)
        : toNumber(log.unitPrice),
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
      unitPrice: toNumber(item.unitPrice),
      date: fallbackDate
    });
  });

  return events;
};

export const filterBulkSaleEventsByRange = (events, range) => {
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

export const getBulkSaleDeliveredValue = (bulkSale) => getBulkSaleDeliveryEvents(bulkSale)
  .reduce((sum, event) => sum + event.quantity * event.unitPrice, 0);
