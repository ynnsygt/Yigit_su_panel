const express = require('express');
const {
    createHttpError,
    requireObjectId,
    requireString,
    optionalString,
    requirePositiveNumber,
    requireNonNegativeNumber,
    requireNonNegativeInteger,
    requirePositiveInteger
} = require('../utils/validation');
const { withOptionalTransaction } = require('../utils/transaction');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { requirePaymentMethod } = require('../utils/paymentMethods');
const { schemas, validateBody } = require('../validation');

module.exports = ({ BulkSale, Product, Expense }) => {
  const router = express.Router();

  router.get('/', async (req, res) => {
    try {
      const pagination = getPagination(req.query);
      if (pagination) {
        const [bulkSales, total] = await Promise.all([
          BulkSale.find()
            .sort({ isCancelled: 1, createdAt: -1 })
            .skip(pagination.skip)
            .limit(pagination.limit),
          BulkSale.countDocuments()
        ]);
        return res.json(buildPaginatedResponse(bulkSales, pagination, total));
      }

      const bulkSales = await BulkSale.find().sort({ isCancelled: 1, createdAt: -1 });
      res.json(bulkSales);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');
      const bulkSale = await BulkSale.findById(id);
      if (!bulkSale) return res.status(404).json({ error: 'Toplu satış bulunamadı' });
      res.json(bulkSale);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/', validateBody(schemas.bulkSaleCreate), async (req, res) => {
    try {
      const rawCustomer = req.body.customer;
      if (!rawCustomer || typeof rawCustomer !== 'object') {
        throw createHttpError(400, 'Müşteri bilgisi zorunludur');
      }
      const customerId = requireObjectId(rawCustomer._id, 'müşteri kimliği');
      const customerName = requireString(rawCustomer.name, 'Müşteri adı');
      const contact = rawCustomer.contact === undefined ? '' : optionalString(rawCustomer.contact, 'İletişim');

      if (!Array.isArray(req.body.items) || req.body.items.length === 0) {
        throw createHttpError(400, 'En az bir ürün satırı gerekli');
      }

      const items = [];
      for (const rawItem of req.body.items) {
        if (!rawItem || typeof rawItem !== 'object') {
          throw createHttpError(400, 'Geçersiz ürün satırı');
        }
        const rawProduct = rawItem.product;
        if (!rawProduct || typeof rawProduct !== 'object') {
          throw createHttpError(400, 'Ürün bilgisi zorunludur');
        }
        const productId = requireObjectId(rawProduct._id, 'ürün kimliği');
        const quantity = requirePositiveInteger(rawItem.quantity, 'Adet');
        const unitPrice = requirePositiveNumber(rawItem.unitPrice, 'Birim fiyat');
        const productDoc = await Product.findById(productId);
        if (!productDoc) {
          throw createHttpError(400, `Ürün bulunamadı: ${rawProduct.name || productId}`);
        }

        items.push({
          product: {
            _id: productId,
            name: requireString(rawProduct.name || productDoc.name, 'Ürün adı'),
            category: rawProduct.category === undefined ? (productDoc.category || '') : optionalString(rawProduct.category, 'Kategori'),
            salePrice: rawProduct.salePrice === undefined
              ? (productDoc.salePrice || 0)
              : requireNonNegativeNumber(rawProduct.salePrice, 'Satış fiyatı')
          },
          quantity,
          unitPrice,
          unitCost: requireNonNegativeNumber(productDoc.unitPrice === undefined ? 0 : productDoc.unitPrice, 'Birim maliyet'),
          totalPrice: quantity * unitPrice,
          delivered: 0
        });
      }

      const totalAmount = items.reduce((sum, item) => sum + item.totalPrice, 0);
      const paymentMethod = requirePaymentMethod(req.body.paymentMethod, 'Ödeme yöntemi', 'Nakit');
      const notes = req.body.notes === undefined ? '' : optionalString(req.body.notes, 'Notlar');

      const bulkSale = new BulkSale({
        customer: { _id: customerId, name: customerName, contact },
        items,
        totalAmount,
        paymentMethod,
        notes,
        status: 'Bekleme'
      });
      await bulkSale.save();

      res.json({ msg: 'Toplu satış oluşturuldu', bulkSale });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.patch('/:id/deliver', validateBody(schemas.bulkSaleDeliver), async (req, res) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');
      const itemIndex = requireNonNegativeInteger(req.body.itemIndex, 'Ürün satırı');
      const deliveredQuantity = requireNonNegativeInteger(req.body.deliveredQuantity, 'Teslim miktarı');

      const applyDeliver = async (txSession) => {
        const findOptions = txSession ? { session: txSession } : {};
        const saveOptions = txSession ? { session: txSession } : {};

        const bulkSale = await BulkSale.findById(id, null, findOptions);
        if (!bulkSale) throw createHttpError(404, 'Toplu satış bulunamadı');
        if (bulkSale.status === 'İptal' || bulkSale.isCancelled) {
          throw createHttpError(400, 'İptal edilen satışa teslimat yapılamaz');
        }
        if (itemIndex >= bulkSale.items.length) {
          throw createHttpError(400, 'Geçersiz ürün satırı');
        }

        const item = bulkSale.items[itemIndex];
        if (deliveredQuantity > (item.quantity || 0)) {
          throw createHttpError(400, 'Teslim miktarı sipariş miktarını aşamaz');
        }

        const prevDelivered = item.delivered || 0;
        const delta = deliveredQuantity - prevDelivered;
        let stockAdjusted = false;
        let deliveryUnitCost = Number(item.unitCost);
        if (!Number.isFinite(deliveryUnitCost)) deliveryUnitCost = 0;

        if (delta !== 0) {
          const productId = item.product?._id || item.productId;
          if (!productId) throw createHttpError(400, 'Ürün bilgisi bulunamadı');
          const product = await Product.findById(productId, null, findOptions);
          if (!product) throw createHttpError(400, 'Ürün bulunamadı');
          if (!Number.isFinite(Number(item.unitCost))) {
            deliveryUnitCost = Number(product.unitPrice) || 0;
          }

          if (delta > 0) {
            if (product.stock < delta) {
              throw createHttpError(400, 'Stok yetersiz');
            }
            product.stock -= delta;
          } else {
            product.stock += Math.abs(delta);
          }
          await product.save(saveOptions);
          stockAdjusted = true;
        }

        if (delta !== 0) {
          if (!Array.isArray(bulkSale.deliveries)) bulkSale.deliveries = [];
          bulkSale.deliveries.push({
            itemIndex,
            productId: item.product?._id || item.productId,
            productName: item.product?.name || item.name || 'Ürün',
            quantity: delta,
            unitPrice: item.unitPrice || 0,
            unitCost: deliveryUnitCost,
            date: new Date()
          });
        }

        item.delivered = deliveredQuantity;

        const allDelivered = bulkSale.items.every(row => (row.delivered || 0) >= (row.quantity || 0));
        const someDelivered = bulkSale.items.some(row => (row.delivered || 0) > 0);

        if (allDelivered) {
          bulkSale.status = 'Tamamlandı';
        } else if (someDelivered) {
          bulkSale.status = 'Kısmi Teslim';
        } else {
          bulkSale.status = 'Bekleme';
        }

        bulkSale.updatedAt = Date.now();

        try {
          await bulkSale.save(saveOptions);
        } catch (err) {
          if (!txSession && stockAdjusted) {
            const rollbackProductId = item.product?._id || item.productId;
            if (rollbackProductId) {
              await Product.findByIdAndUpdate(rollbackProductId, { $inc: { stock: delta } }).catch(() => {});
            }
          }
          throw err;
        }

        return bulkSale;
      };

      const updatedBulkSale = await withOptionalTransaction(BulkSale, applyDeliver);
      res.json({ msg: 'Teslim güncellendi', bulkSale: updatedBulkSale });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.delete('/:id', async (req, res) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');

      const applyCancel = async (txSession) => {
        const findOptions = txSession ? { session: txSession } : {};
        const saveOptions = txSession ? { session: txSession } : {};

        const bulkSale = await BulkSale.findById(id, null, findOptions);
        if (!bulkSale) throw createHttpError(404, 'Toplu satış bulunamadı');

        if (bulkSale.isCancelled || bulkSale.status === 'İptal') {
          return {
            alreadyCancelled: true,
            bulkSale,
            undeliveredValue: bulkSale.cancelledRemainingValue || 0,
            undeliveredItems: []
          };
        }

        let undeliveredValue = 0;
        const undeliveredItems = [];

        bulkSale.items.forEach(item => {
          const delivered = item.delivered || 0;
          const quantity = item.quantity || 0;
          const remaining = quantity - delivered;

          if (remaining > 0) {
            const unitPrice = item.unitPrice || 0;
            const itemValue = remaining * unitPrice;
            undeliveredValue += itemValue;
            undeliveredItems.push({
              name: item.product?.name || item.name || 'Bilinmeyen Ürün',
              remaining,
              unitPrice,
              value: itemValue
            });
          }
        });

        let createdExpense = null;
        try {
          if (undeliveredValue > 0) {
            const customerName = bulkSale.customer?.name || 'Bilinmeyen Müşteri';
            const expenseDescription = `Toplu Satış İptali (${customerName}) - Teslim Edilmeyen: ${undeliveredItems.map(i => `${i.remaining}x ${i.name}`).join(', ')}`;

            createdExpense = await new Expense({
              title: expenseDescription,
              amount: undeliveredValue,
              category: 'Zayi/Fire',
              date: Date.now()
            }).save(saveOptions);
          }

          const cancelledRemainingQty = undeliveredItems.reduce((sum, item) => sum + (item.remaining || 0), 0);
          bulkSale.status = 'İptal';
          bulkSale.isCancelled = true;
          bulkSale.cancelledAt = new Date();
          bulkSale.cancelledRemainingQty = cancelledRemainingQty;
          bulkSale.cancelledRemainingValue = undeliveredValue;
          bulkSale.updatedAt = Date.now();
          await bulkSale.save(saveOptions);
        } catch (err) {
          if (!txSession && createdExpense) {
            await Expense.findByIdAndDelete(createdExpense._id).catch(() => {});
          }
          throw err;
        }

        return { alreadyCancelled: false, bulkSale, undeliveredValue, undeliveredItems };
      };

      const result = await withOptionalTransaction(BulkSale, applyCancel);
      if (result.alreadyCancelled) {
        return res.json({
          msg: 'Toplu satış zaten iptal edilmiş',
          alreadyCancelled: true,
          undeliveredValue: result.undeliveredValue,
          undeliveredItems: result.undeliveredItems
        });
      }

      res.json({
        msg: 'Toplu satış silindi',
        alreadyCancelled: false,
        undeliveredValue: result.undeliveredValue,
        undeliveredItems: result.undeliveredItems
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'Toplu satış silinemedi' });
    }
  });

  return router;
};
