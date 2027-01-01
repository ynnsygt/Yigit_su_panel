const { z } = require('zod');
const { normalizePaymentMethod, PAYMENT_METHODS, COLLECTION_PAYMENT_METHODS } = require('../utils/paymentMethods');

const objectId = (label) => z.string({ error: `Geçersiz ${label}` })
    .regex(/^[0-9a-fA-F]{24}$/, `Geçersiz ${label}`);

const requiredString = (label, max = 200) => z.string({ error: `${label} zorunludur` })
    .trim()
    .min(1, `${label} zorunludur`)
    .max(max, `${label} en fazla ${max} karakter olabilir`);

const optionalString = (label, max = 1000) => z.string({ error: `${label} metin olmalıdır` })
    .max(max, `${label} en fazla ${max} karakter olabilir`)
    .optional();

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

const collectionPaymentMethod = (label = 'Ödeme yöntemi') => paymentMethod(label)
    .refine(
        (value) => COLLECTION_PAYMENT_METHODS.includes(value),
        `Geçersiz ${label}`
    );

const dateString = (label = 'tarih') => z.string({ error: `Geçersiz ${label}` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `Geçersiz ${label}`);

const orderItem = z.object({
    productId: objectId('ürün kimliği'),
    productName: z.string({ error: 'Ürün adı metin olmalıdır' })
        .max(200, 'Ürün adı en fazla 200 karakter olabilir')
        .optional(),
    quantity: positiveInteger('Adet').max(1000000, 'Adet çok büyük'),
    price: nonNegativeNumber('Birim fiyat').max(1000000000, 'Birim fiyat çok büyük')
});

const orderCreate = z.object({
    customerName: optionalString('Müşteri adı'),
    customerId: objectId('müşteri kimliği'),
    items: z.array(orderItem).max(200, 'Bir sipariş en fazla 200 kalem içerebilir').optional(),
    totalAmount: nonNegativeNumber('Toplam tutar').max(100000000000, 'Toplam tutar çok büyük').optional(),
    paymentMethod: z.union([z.literal('-'), paymentMethod()]).optional(),
    note: optionalString('Not'),
    date: dateString('tarih').optional()
});

const orderUpdate = z.object({
    customerName: requiredString('Müşteri adı').optional(),
    customerId: objectId('müşteri kimliği').optional(),
    items: z.array(orderItem).max(200, 'Bir sipariş en fazla 200 kalem içerebilir').optional(),
    totalAmount: nonNegativeNumber('Toplam tutar').max(100000000000, 'Toplam tutar çok büyük').optional(),
    paymentMethod: z.union([z.literal('-'), paymentMethod()]).optional(),
    note: optionalString('Not'),
    date: dateString('tarih').optional()
});

const orderStatusUpdate = z.object({
    status: z.enum(['Hazırlanıyor', 'Teslim Edildi'], {
        error: 'Geçersiz sipariş durumu'
    }).optional(),
    paymentMethod: paymentMethod().optional(),
    note: optionalString('Not'),
    date: dateString('tarih').optional()
});

const paymentCreate = z.object({
    customerId: objectId('müşteri kimliği'),
    amount: positiveNumber('Tahsilat tutarı').max(100000000000, 'Tahsilat tutarı çok büyük'),
    method: collectionPaymentMethod().optional(),
    orderId: z.union([objectId('sipariş kimliği'), z.literal(''), z.null()]).optional(),
    date: dateString('tarih').optional()
});

const paymentUpdate = z.object({
    amount: positiveNumber('Tahsilat tutarı').max(100000000000, 'Tahsilat tutarı çok büyük').optional(),
    method: collectionPaymentMethod().optional(),
    date: dateString('tarih').optional()
});

const customerCreate = z.object({
    name: requiredString('Müşteri adı'),
    phone: requiredString('Telefon', 40),
    address: optionalString('Adres', 500),
    note: optionalString('Not')
});

const customerUpdate = z.object({
    name: requiredString('Müşteri adı').optional(),
    phone: requiredString('Telefon', 40).optional(),
    address: optionalString('Adres', 500),
    note: optionalString('Not')
});

const productCreate = z.object({
    name: requiredString('Ürün adı'),
    category: optionalString('Kategori', 100),
    unitPrice: nonNegativeNumber('Birim fiyat').optional(),
    salePrice: positiveNumber('Satış fiyatı'),
    stock: nonNegativeInteger('Stok').optional()
});

const productUpdate = z.object({
    name: requiredString('Ürün adı').optional(),
    category: optionalString('Kategori', 100),
    unitPrice: nonNegativeNumber('Birim fiyat').optional(),
    salePrice: positiveNumber('Satış fiyatı').optional(),
    stock: nonNegativeInteger('Stok').optional()
});

const wasteCreate = z.object({
    productId: objectId('ürün kimliği'),
    quantity: positiveInteger('Zayi adedi').max(1000000, 'Zayi adedi çok büyük'),
    reason: optionalString('Sebep', 500)
});

const expenseCreate = z.object({
    title: optionalString('Gider notu', 500),
    amount: positiveNumber('Gider tutarı').max(100000000000, 'Gider tutarı çok büyük'),
    category: optionalString('Kategori', 100),
    date: dateString('tarih').optional()
});

const expenseUpdate = z.object({
    title: requiredString('Gider açıklaması', 500).optional(),
    amount: positiveNumber('Gider tutarı').max(100000000000, 'Gider tutarı çok büyük').optional(),
    category: optionalString('Kategori', 100),
    date: dateString('tarih').optional()
});

const manualDebtCreate = z.object({
    customerId: objectId('müşteri kimliği'),
    customerName: requiredString('Müşteri adı'),
    amount: positiveNumber('Borç tutarı').max(100000000000, 'Borç tutarı çok büyük'),
    date: dateString('tarih').optional(),
    description: optionalString('Açıklama')
});

const manualDebtUpdate = z.object({
    amount: positiveNumber('Borç tutarı').max(100000000000, 'Borç tutarı çok büyük').optional(),
    description: optionalString('Açıklama'),
    date: z.union([dateString('tarih'), z.literal(''), z.null()]).optional()
});

module.exports = {
    orderCreate,
    orderUpdate,
    orderStatusUpdate,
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
