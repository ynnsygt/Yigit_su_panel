const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    createBackupDocument,
    verifyBackupDocument,
    restoreBackupData,
    hasBackupForLocalDate,
    pruneBackupFiles,
    acquireBackupLock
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

test('hasBackupForLocalDate detects same-day backups and skips missing or other-day backups', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-day-test-'));
    try {
        const today = new Date(2026, 11, 29, 12, 0, 0);
        const yesterday = new Date(2026, 11, 28, 12, 0, 0);

        assert.equal(hasBackupForLocalDate(dir, today), false);
        assert.equal(hasBackupForLocalDate(path.join(dir, 'missing'), today), false);

        const otherDay = createBackupDocument({
            timestamp: yesterday.toISOString(),
            mongoUri: 'mongodb://localhost:test',
            collections: { products: [] }
        });
        fs.writeFileSync(path.join(dir, 'backup_other.json'), JSON.stringify(otherDay));
        assert.equal(hasBackupForLocalDate(dir, today), false);

        const sameDay = createBackupDocument({
            timestamp: today.toISOString(),
            mongoUri: 'mongodb://localhost:test',
            collections: { products: [] }
        });
        fs.writeFileSync(path.join(dir, 'backup_today.json'), JSON.stringify(sameDay));
        assert.equal(hasBackupForLocalDate(dir, today), true);
        assert.equal(hasBackupForLocalDate(dir, yesterday), true);
        assert.equal(hasBackupForLocalDate(dir, new Date(2026, 11, 27, 12, 0, 0)), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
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

test('acquireBackupLock prevents concurrent backups and allows stale lock recovery', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-lock-test-'));
    try {
        const first = await acquireBackupLock(dir);
        assert.ok(first);
        assert.equal(await acquireBackupLock(dir), null);

        await first.release();
        assert.equal(fs.existsSync(path.join(dir, 'backup.lock')), false);

        fs.writeFileSync(path.join(dir, 'backup.lock'), '{}');
        const staleLock = path.join(dir, 'backup.lock');
        const oldTime = new Date(Date.now() - 60 * 60 * 1000);
        fs.utimesSync(staleLock, oldTime, oldTime);
        const recovered = await acquireBackupLock(dir, { staleMs: 1000 });
        assert.ok(recovered);
        await recovered.release();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('restore failure can be rolled back from a safety backup', async () => {
    const stored = new Map([['current-1', { _id: 'current-1', name: 'Mevcut' }]]);
    let failNextInsert = true;
    const model = {
        deleteMany: async () => {
            stored.clear();
        },
        insertMany: async (docs) => {
            docs.forEach((doc) => stored.set(doc._id, doc));
            if (failNextInsert) {
                failNextInsert = false;
                stored.set('partial-1', { _id: 'partial-1', name: 'Yarım' });
                throw new Error('insert failed');
            }
        }
    };
    const targetPayload = createBackupDocument({
        timestamp: '2026-12-22T00:00:00.000Z',
        mongoUri: 'mongodb://localhost:test',
        collections: { products: [{ _id: 'new-1', name: 'Yeni' }] }
    });
    const safetyPayload = createBackupDocument({
        timestamp: '2026-12-22T00:01:00.000Z',
        mongoUri: 'mongodb://localhost:test',
        collections: { products: [{ _id: 'current-1', name: 'Mevcut' }] }
    });

    await assert.rejects(
        restoreBackupData({ payload: targetPayload, models: { products: model }, replace: true }),
        /insert failed/
    );
    assert.equal(stored.has('partial-1'), true);

    await restoreBackupData({ payload: safetyPayload, models: { products: model }, replace: true });
    assert.deepEqual([...stored.keys()], ['current-1']);
});

test('pruneBackupFiles keeps newest files per prefix', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yigit-prune-'));
    try {
        for (const name of [
            'backup_2026-01-01.json',
            'backup_2026-01-02.json',
            'backup_2026-01-03.json',
            'pre_restore_2026-01-01.json',
            'pre_restore_2026-01-02.json',
            'unrelated.json'
        ]) {
            fs.writeFileSync(path.join(dir, name), '{}');
        }

        const removed = await pruneBackupFiles(dir, { keep: 2, prefix: 'backup_' });
        assert.deepEqual(removed, ['backup_2026-01-01.json']);
        assert.equal(fs.existsSync(path.join(dir, 'backup_2026-01-02.json')), true);
        assert.equal(fs.existsSync(path.join(dir, 'pre_restore_2026-01-01.json')), true);

        const missingRemoved = await pruneBackupFiles(path.join(dir, 'missing'), { keep: 2 });
        assert.deepEqual(missingRemoved, []);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
