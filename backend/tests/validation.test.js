const test = require('node:test');
const assert = require('node:assert/strict');
const { schemas } = require('../validation');
const { PAYMENT_METHODS } = require('../utils/paymentMethods');

const customerId = '507f1f77bcf86cd799439011';
const productId = '507f1f77bcf86cd799439012';

test('payment method schemas accept only the four supported methods', () => {
    assert.deepEqual(PAYMENT_METHODS, ['Nakit', 'K.Kartı', 'IBAN', 'Borç']);

    for (const method of ['Nakit', 'Kredi Kartı', 'Kart', 'IBAN', 'Havale/IBAN']) {
        const result = schemas.paymentCreate.safeParse({ customerId, amount: '50', method });
        assert.equal(result.success, true, method);
        assert.ok(PAYMENT_METHODS.includes(result.data.method));
    }

    for (const method of ['Borç', 'Çek', 'Diğer', 'Bilinmeyen']) {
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

test('schemas enforce maximum lengths, item counts, amount limits and strip unknown fields', () => {
    const tooLongName = schemas.customerCreate.safeParse({
        name: 'a'.repeat(201),
        phone: '5550000000'
    });
    assert.equal(tooLongName.success, false);
    assert.match(tooLongName.error.issues[0].message, /en fazla 200/);

    const tooManyItems = schemas.orderCreate.safeParse({
        customerId,
        items: Array.from({ length: 201 }, () => ({ productId, quantity: 1, price: 10 }))
    });
    assert.equal(tooManyItems.success, false);
    assert.match(tooManyItems.error.issues[0].message, /en fazla 200/);

    const hugeAmount = schemas.paymentCreate.safeParse({
        customerId,
        amount: 100000000001,
        method: 'Nakit'
    });
    assert.equal(hugeAmount.success, false);
    assert.match(hugeAmount.error.issues[0].message, /çok büyük/);

    const stripped = schemas.productCreate.safeParse({
        name: 'Su',
        salePrice: 20,
        unexpectedField: 'gizli',
        stock: 5
    });
    assert.equal(stripped.success, true);
    assert.equal('unexpectedField' in stripped.data, false);
    assert.equal(stripped.data.name, 'Su');
    assert.equal(stripped.data.stock, 5);
});
