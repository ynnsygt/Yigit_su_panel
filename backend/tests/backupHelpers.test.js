const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createBackupDocument,
    verifyBackupDocument,
    restoreBackupData
} = require('../utils/backupHelpers');

test('backup document includes checksum and verifies counts', () => {
    const doc = createBackupDocument({
        timestamp: '2026-12-22T00:00:00.000Z',
        mongoUri: 'mongodb://localhost:test',
        collections: {
            products: [{ _id: 'p1', name: 'Su' }],
            orders: []
        }
    });

    assert.equal(doc.version, 2);
    assert.match(doc.checksum, /^[0-9a-f]{64}$/);
    const verification = verifyBackupDocument(doc);
    assert.equal(verification.valid, true);
    assert.deepEqual(verification.counts, { products: 1, orders: 0 });
    assert.equal(verification.warnings.length, 0);
});

test('backup verification detects checksum and count corruption', () => {
    const doc = createBackupDocument({
        timestamp: '2026-12-22T00:00:00.000Z',
        mongoUri: 'mongodb://localhost:test',
        collections: { products: [{ _id: 'p1', name: 'Su' }] }
    });

    const tampered = JSON.parse(JSON.stringify(doc));
    tampered.collections.products.data[0].name = 'Değiştirildi';
    const checksumResult = verifyBackupDocument(tampered);
    assert.equal(checksumResult.valid, false);
    assert.ok(checksumResult.errors.some((error) => /checksum/i.test(error)));

    const badCount = JSON.parse(JSON.stringify(doc));
    badCount.collections.products.count = 5;
    const countResult = verifyBackupDocument(badCount);
    assert.equal(countResult.valid, false);
    assert.ok(countResult.errors.some((error) => /kayıt sayısı/i.test(error)));
});

test('legacy backups without checksum are accepted with a warning', () => {
    const legacy = {
        collections: {
            products: { count: 1, data: [{ _id: 'p1' }] }
        }
    };
    const result = verifyBackupDocument(legacy);
    assert.equal(result.valid, true);
    assert.equal(result.warnings.length, 1);
});

test('restore backs up via replace upsert and supports dry-run', async () => {
    const calls = [];
    const model = {
        deleteMany: async () => calls.push('deleteMany'),
        bulkWrite: async (ops) => calls.push({ type: 'bulkWrite', ops }),
        insertMany: async (ops) => calls.push({ type: 'insertMany', ops })
    };
    const payload = createBackupDocument({
        timestamp: '2026-12-22T00:00:00.000Z',
        mongoUri: 'mongodb://localhost:test',
        collections: {
            products: [{ _id: 'p1', name: 'Su' }, { _id: 'p2', name: 'Bardak' }]
        }
    });

    await restoreBackupData({ payload, models: { products: model }, dryRun: true });
    assert.equal(calls.length, 0);

    await restoreBackupData({ payload, models: { products: model }, replace: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].type, 'bulkWrite');
    assert.equal(calls[0].ops.length, 2);
    assert.deepEqual(calls[0].ops[0].replaceOne.filter, { _id: 'p1' });
    assert.equal(calls[0].ops[0].replaceOne.upsert, true);

    calls.length = 0;
    await restoreBackupData({ payload, models: { products: model }, replace: true });
    assert.equal(calls[0], 'deleteMany');
    assert.equal(calls[1].type, 'insertMany');
    assert.equal(calls[1].ops.length, 2);
});
