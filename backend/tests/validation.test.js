const test = require('node:test');
const assert = require('node:assert/strict');
const { schemas } = require('../validation');
const { PAYMENT_METHODS } = require('../utils/paymentMethods');

const customerId = '507f1f77bcf86cd799439011';
const productId = '507f1f77bcf86cd799439012';

test('payment method schemas accept only the four supported methods', () => {
    assert.deepEqual(PAYMENT_METHODS, ['Nakit', 'K.Kartı', 'IBAN', 'Borç']);

    for (const method of ['Nakit', 'Kredi Kartı', 'Kart', 'IBAN', 'Havale/IBAN', 'Borç']) {
        const result = schemas.paymentCreate.safeParse({ customerId, amount: '50', method });
        assert.equal(result.success, true, method);
        assert.ok(PAYMENT_METHODS.includes(result.data.method));
    }

    for (const method of ['Çek', 'Diğer', 'Bilinmeyen']) {
        const result = schemas.paymentCreate.safeParse({ customerId, amount: 50, method });
        assert.equal(result.success, false, method);
        assert.match(result.error.issues[0].message, /Geçersiz/);
    }
});

test('schemas coerce numeric fields and reject invalid values', () => {
    const valid = schemas.productCreate.safeParse({
        name: ' Su ',
        salePrice: '25.5',
        unitPrice: '',
        stock: '10'
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.name, 'Su');
    assert.equal(valid.data.salePrice, 25.5);
    assert.equal(valid.data.unitPrice, 0);
    assert.equal(valid.data.stock, 10);

    const invalid = schemas.productCreate.safeParse({ name: '', salePrice: -1, stock: 1.5 });
    assert.equal(invalid.success, false);

    const invalidOrder = schemas.orderCreate.safeParse({
        customerName: 'Ali',
        customerId,
        items: [{ productId, quantity: 0, price: 10 }]
    });
    assert.equal(invalidOrder.success, false);
    assert.match(invalidOrder.error.issues[0].message, /Adet/);
});
