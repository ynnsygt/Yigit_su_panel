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
const { withKeyedMutex } = require('../utils/keyedMutex');
const { getPagination, buildPaginatedResponse } = require('../utils/pagination');
const { requirePaymentMethod } = require('../utils/paymentMethods');
const { respondWithError } = require('../utils/routeErrors');
const { schemas, validateBody } = require('../validation');

module.exports = ({ BulkSale, Product, Expense, Customer }) => {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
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
      respondWithError(err, res, next);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');
      const bulkSale = await BulkSale.findById(id);
      if (!bulkSale) return res.status(404).json({ error: 'Toplu satış bulunamadı' });
      res.json(bulkSale);
    } catch (err) {
      respondWithError(err, res, next);
    }
  });

  router.post('/', validateBody(schemas.bulkSaleCreate), async (req, res, next) => {
    try {
      const rawCustomer = req.body.customer;
      if (!rawCustomer || typeof rawCustomer !== 'object') {
        throw createHttpError(400, 'Müşteri bilgisi zorunludur');
      }
      const customerId = requireObjectId(rawCustomer._id, 'müşteri kimliği');
      const customerName = requireString(rawCustomer.name, 'Müşteri adı');
      const contact = rawCustomer.contact === undefined ? '' : optionalString(rawCustomer.contact, 'İletişim');

      if (Customer) {
        const customer = await Customer.findById(customerId);
        if (!customer) {
          throw createHttpError(400, 'Müşteri bulunamadı');
        }
      }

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
      respondWithError(err, res, next);
    }
  });

  router.patch('/:id/deliver', validateBody(schemas.bulkSaleDeliver), async (req, res, next) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');
      const itemIndex = requireNonNegativeInteger(req.body.itemIndex, 'Ürün satırı');
      const deliveredQuantity = requireNonNegativeInteger(req.body.deliveredQuantity, 'Teslim miktarı');

      const updatedBulkSale = await withKeyedMutex(`bulk-sale:${id}`, () => withOptionalTransaction(BulkSale, async (txSession) => {
        const findOptions = txSession ? { session: txSession } : {};
        const saveOptions = txSession ? { session: txSession } : {};

        const bulkSale = await BulkSale.findById(id, null, findOptions);
        if (!bulkSale) throw createHttpError(404, 'Toplu satış bulunamadı');
        if (bulkSale.status === 'İptal' || bulkSale.isCancelled) {
          throw createHttpError(400, 'İptal edilen satışa teslimat yapılamaz');
        }
        const saleItems = Array.isArray(bulkSale.items) ? bulkSale.items : [];
        if (itemIndex >= saleItems.length) {
          throw createHttpError(400, 'Geçersiz ürün satırı');
        }

        const item = saleItems[itemIndex];
        if (deliveredQuantity > (item.quantity || 0)) {
          throw createHttpError(400, 'Teslim miktarı sipariş miktarını aşamaz');
        }

        const prevDelivered = item.delivered || 0;
        const delta = deliveredQuantity - prevDelivered;
        let stockAdjusted = false;
        let deliveryUnitCost = Number(item.unitCost);
        if (!Number.isFinite(deliveryUnitCost)) deliveryUnitCost = 0;
        const productId = item.product?._id || item.productId;

        if (delta !== 0) {
          if (!productId) throw createHttpError(400, 'Ürün bilgisi bulunamadı');
          const product = await Product.findById(productId, null, findOptions);
          if (!product) throw createHttpError(400, 'Ürün bulunamadı');
          if (!Number.isFinite(Number(item.unitCost))) {
            deliveryUnitCost = Number(product.unitPrice) || 0;
          }

          if (delta > 0 && typeof Product.findOneAndUpdate === 'function') {
            const updatedProduct = await Product.findOneAndUpdate(
              { _id: productId, stock: { $gte: delta } },
              { $inc: { stock: -delta } },
              { ...findOptions, new: true }
            );
            if (!updatedProduct) {
              throw createHttpError(400, 'Stok yetersiz');
            }
          } else {
            if (delta > 0 && product.stock < delta) {
              throw createHttpError(400, 'Stok yetersiz');
            }
            product.stock -= delta;
            await product.save(saveOptions);
          }
          stockAdjusted = true;
        }

        if (delta !== 0) {
          if (!Array.isArray(bulkSale.deliveries)) bulkSale.deliveries = [];
          bulkSale.deliveries.push({
            itemIndex,
            productId,
            productName: item.product?.name || item.name || 'Ürün',
            quantity: delta,
            unitPrice: item.unitPrice || 0,
            unitCost: deliveryUnitCost,
            date: new Date()
          });
        }

        item.delivered = deliveredQuantity;

        const allDelivered = saleItems.every(row => (row.delivered || 0) >= (row.quantity || 0));
        const someDelivered = saleItems.some(row => (row.delivered || 0) > 0);

        if (allDelivered) {
          bulkSale.status = 'Tamamlandı';
        } else if (someDelivered) {
          bulkSale.status = 'Kısmi Teslim';
        } else {
          bulkSale.status = 'Bekleme';
        }

        bulkSale.updatedAt = new Date();

        try {
          await bulkSale.save(saveOptions);
        } catch (err) {
          if (!txSession && stockAdjusted && productId) {
            if (typeof Product.findByIdAndUpdate === 'function') {
              await Product.findByIdAndUpdate(productId, { $inc: { stock: delta } }).catch(() => {});
            } else {
              await Product.findById(productId).then(async (rollbackProduct) => {
                if (!rollbackProduct) return;
                rollbackProduct.stock += delta;
                await rollbackProduct.save();
              }).catch(() => {});
            }
          }
          throw err;
        }

        return bulkSale;
      }));

      res.json({ msg: 'Teslim güncellendi', bulkSale: updatedBulkSale });
    } catch (err) {
      respondWithError(err, res, next);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const id = requireObjectId(req.params.id, 'toplu satış kimliği');

      const result = await withKeyedMutex(`bulk-sale:${id}`, () => withOptionalTransaction(BulkSale, async (txSession) => {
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

        (bulkSale.items || []).forEach(item => {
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

        const cancelledRemainingQty = undeliveredItems.reduce((sum, item) => sum + (item.remaining || 0), 0);
        bulkSale.status = 'İptal';
        bulkSale.isCancelled = true;
        bulkSale.cancelledAt = new Date();
        bulkSale.cancelledRemainingQty = cancelledRemainingQty;
        bulkSale.cancelledRemainingValue = undeliveredValue;
        bulkSale.updatedAt = new Date();
        await bulkSale.save(saveOptions);

        return { alreadyCancelled: false, bulkSale, undeliveredValue, undeliveredItems };
      }));

      if (result.alreadyCancelled) {
        return res.json({
          msg: 'Toplu satış zaten iptal edilmiş',
          alreadyCancelled: true,
          undeliveredValue: result.undeliveredValue,
          undeliveredItems: result.undeliveredItems
        });
      }

      res.json({
        msg: 'Toplu satış iptal edildi',
        alreadyCancelled: false,
        undeliveredValue: result.undeliveredValue,
        undeliveredItems: result.undeliveredItems
      });
    } catch (err) {
      respondWithError(err, res, next);
    }
  });

  return router;
};
