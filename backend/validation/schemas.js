const { z } = require('zod');
const { normalizePaymentMethod, PAYMENT_METHODS } = require('../utils/paymentMethods');

const objectId = (label) => z.string({ error: `Geçersiz ${label}` })
    .regex(/^[0-9a-fA-F]{24}$/, `Geçersiz ${label}`);

const requiredString = (label) => z.string({ error: `${label} zorunludur` })
    .trim()
    .min(1, `${label} zorunludur`);

const optionalString = (label) => z.string({ error: `${label} metin olmalıdır` }).optional();

const positiveNumber = (label) => z.coerce.number({ error: `${label} pozitif bir sayı olmalıdır` })
    .finite(`${label} pozitif bir sayı olmalıdır`)
    .positive(`${label} pozitif bir sayı olmalıdır`);

const nonNegativeNumber = (label) => z.coerce.number({ error: `${label} negatif olamaz` })
    .finite(`${label} negatif olamaz`)
    .min(0, `${label} negatif olamaz`);

const nonNegativeInteger = (label) => z.coerce.number({ error: `${label} negatif olmayan bir tam sayı olmalıdır` })
    .int(`${label} negatif olmayan bir tam sayı olmalıdır`)
    .min(0, `${label} negatif olamaz`);

const positiveInteger = (label) => z.coerce.number({ error: `${label} pozitif bir tam sayı olmalıdır` })
    .int(`${label} pozitif bir tam sayı olmalıdır`)
    .positive(`${label} pozitif bir tam sayı olmalıdır`);

const paymentMethod = (label = 'Ödeme yöntemi') => z.string({ error: `${label} zorunludur` })
    .trim()
    .min(1, `${label} zorunludur`)
    .refine(
        (value) => PAYMENT_METHODS.includes(normalizePaymentMethod(value)),
        `Geçersiz ${label}`
    )
    .transform(normalizePaymentMethod);

const dateString = (label = 'tarih') => z.string({ error: `Geçersiz ${label}` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `Geçersiz ${label}`);

const orderItem = z.object({
    productId: objectId('ürün kimliği'),
    productName: z.string().optional(),
    quantity: positiveInteger('Adet'),
    price: nonNegativeNumber('Birim fiyat')
}).passthrough();

const orderCreate = z.object({
    customerName: requiredString('Müşteri adı'),
    customerId: objectId('müşteri kimliği'),
    items: z.array(orderItem).optional(),
    totalAmount: nonNegativeNumber('Toplam tutar').optional(),
    paymentMethod: z.union([z.literal('-'), paymentMethod()]).optional(),
    date: dateString('tarih').optional()
}).passthrough();

const orderUpdate = z.object({
    customerName: requiredString('Müşteri adı').optional(),
    customerId: objectId('müşteri kimliği').optional(),
    items: z.array(orderItem).optional(),
    totalAmount: nonNegativeNumber('Toplam tutar').optional(),
    paymentMethod: z.union([z.literal('-'), paymentMethod()]).optional(),
    date: dateString('tarih').optional(),
    note: optionalString('Not')
}).passthrough();

const orderStatusUpdate = z.object({
    status: z.enum(['Hazırlanıyor', 'Teslim Edildi'], {
        error: 'Geçersiz sipariş durumu'
    }).optional(),
    paymentMethod: paymentMethod().optional(),
    note: optionalString('Not')
}).passthrough();

const bulkSaleCreate = z.object({
    customer: z.object({
        _id: objectId('müşteri kimliği'),
        name: requiredString('Müşteri adı'),
        contact: optionalString('İletişim')
    }).passthrough(),
    items: z.array(z.object({
        product: z.object({
            _id: objectId('ürün kimliği'),
            name: optionalString('Ürün adı'),
            category: optionalString('Kategori'),
            salePrice: nonNegativeNumber('Satış fiyatı').optional()
        }).passthrough(),
        quantity: positiveInteger('Adet'),
        unitPrice: positiveNumber('Birim fiyat')
    }).passthrough()).min(1, 'En az bir ürün satırı gerekli'),
    paymentMethod: paymentMethod().optional(),
    notes: optionalString('Notlar')
}).passthrough();

const bulkSaleDeliver = z.object({
    itemIndex: nonNegativeInteger('Ürün satırı'),
    deliveredQuantity: nonNegativeInteger('Teslim miktarı')
}).passthrough();

const paymentCreate = z.object({
    customerId: objectId('müşteri kimliği'),
    amount: positiveNumber('Tahsilat tutarı'),
    method: paymentMethod().optional(),
    orderId: z.union([objectId('sipariş kimliği'), z.literal(''), z.null()]).optional(),
    date: dateString('tarih').optional()
}).passthrough();

const paymentUpdate = z.object({
    amount: positiveNumber('Tahsilat tutarı').optional(),
    method: paymentMethod().optional(),
    date: dateString('tarih').optional()
}).passthrough();

const customerCreate = z.object({
    name: requiredString('Müşteri adı'),
    phone: requiredString('Telefon'),
    address: optionalString('Adres'),
    note: optionalString('Not')
}).passthrough();

const customerUpdate = z.object({
    name: requiredString('Müşteri adı').optional(),
    phone: requiredString('Telefon').optional(),
    address: optionalString('Adres'),
    note: optionalString('Not')
}).passthrough();

const productCreate = z.object({
    name: requiredString('Ürün adı'),
    category: optionalString('Kategori'),
    unitPrice: nonNegativeNumber('Birim fiyat').optional(),
    salePrice: positiveNumber('Satış fiyatı'),
    stock: nonNegativeInteger('Stok').optional()
}).passthrough();

const productUpdate = z.object({
    name: requiredString('Ürün adı').optional(),
    category: optionalString('Kategori'),
    unitPrice: nonNegativeNumber('Birim fiyat').optional(),
    salePrice: positiveNumber('Satış fiyatı').optional(),
    stock: nonNegativeInteger('Stok').optional()
}).passthrough();

const wasteCreate = z.object({
    productId: objectId('ürün kimliği'),
    quantity: positiveInteger('Zayi adedi'),
    reason: optionalString('Sebep')
}).passthrough();

const expenseCreate = z.object({
    title: requiredString('Gider açıklaması'),
    amount: positiveNumber('Gider tutarı'),
    category: optionalString('Kategori'),
    date: dateString('tarih').optional()
}).passthrough();

const expenseUpdate = z.object({
    title: requiredString('Gider açıklaması').optional(),
    amount: positiveNumber('Gider tutarı').optional(),
    category: optionalString('Kategori'),
    date: dateString('tarih').optional()
}).passthrough();

const manualDebtCreate = z.object({
    customerId: objectId('müşteri kimliği'),
    customerName: requiredString('Müşteri adı'),
    amount: positiveNumber('Borç tutarı'),
    date: dateString('tarih').optional(),
    description: optionalString('Açıklama')
}).passthrough();

const manualDebtUpdate = z.object({
    amount: positiveNumber('Borç tutarı').optional(),
    description: optionalString('Açıklama'),
    date: z.union([dateString('tarih'), z.literal(''), z.null()]).optional()
}).passthrough();

module.exports = {
    orderCreate,
    orderUpdate,
    orderStatusUpdate,
    bulkSaleCreate,
    bulkSaleDeliver,
    paymentCreate,
    paymentUpdate,
    customerCreate,
    customerUpdate,
    productCreate,
    productUpdate,
    wasteCreate,
    expenseCreate,
    expenseUpdate,
    manualDebtCreate,
    manualDebtUpdate
};
