const test = require('node:test');
const assert = require('node:assert/strict');
const { createMongoStore } = require('../middleware/idempotency');

test('mongo idempotency store reclaims an expired pending claim', async () => {
  const staleEntry = {
    _id: 'idem-1',
    key: 'POST:/items:key',
    status: 'pending',
    expiresAt: new Date(Date.now() - 1000)
  };
  let reclaimed = false;
  const model = {
    create: async () => {
      const err = new Error('duplicate');
      err.code = 11000;
      throw err;
    },
    findOne: () => ({ lean: async () => staleEntry }),
    findOneAndUpdate: async (filter, update) => {
      assert.equal(filter._id, staleEntry._id);
      assert.equal(filter.status, 'pending');
      assert.equal(update.$set.status, 'pending');
      reclaimed = true;
      return { ...staleEntry, ...update.$set };
    }
  };

  const store = createMongoStore({ model });
  const result = await store.claim('POST:/items:key', { ttlMs: 60000 });

  assert.equal(result.state, 'claimed');
  assert.equal(reclaimed, true);
});

test('mongo idempotency store keeps a fresh pending claim locked', async () => {
  const freshEntry = {
    _id: 'idem-2',
    key: 'POST:/items:key',
    status: 'pending',
    expiresAt: new Date(Date.now() + 60000)
  };
  let attemptedReclaim = false;
  const model = {
    create: async () => {
      const err = new Error('duplicate');
      err.code = 11000;
      throw err;
    },
    findOne: () => ({ lean: async () => freshEntry }),
    findOneAndUpdate: async () => {
      attemptedReclaim = true;
      return null;
    }
  };

  const store = createMongoStore({ model });
  const result = await store.claim('POST:/items:key', { ttlMs: 60000 });

  assert.equal(result.state, 'pending');
  assert.equal(attemptedReclaim, false);
});
