const test = require('node:test');
const assert = require('node:assert/strict');
const { withOptionalTransaction } = require('../utils/transaction');

const createModel = (withTransaction) => {
  let sessionsStarted = 0;
  let sessionsEnded = 0;
  return {
    get sessionsStarted() { return sessionsStarted; },
    get sessionsEnded() { return sessionsEnded; },
    startSession: async () => {
      sessionsStarted += 1;
      return {
        withTransaction,
        endSession: async () => {
          sessionsEnded += 1;
        }
      };
    }
  };
};

test('withOptionalTransaction returns the transaction result and closes the session', async () => {
  const model = createModel(async (callback) => {
    await callback('tx-session');
  });

  const result = await withOptionalTransaction(model, async (session) => {
    assert.equal(session, 'tx-session');
    return 42;
  });

  assert.equal(result, 42);
  assert.equal(model.sessionsStarted, 1);
  assert.equal(model.sessionsEnded, 1);
});

test('withOptionalTransaction retries without a session on standalone MongoDB', async () => {
  const model = createModel(async () => {
    throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
  });

  const result = await withOptionalTransaction(model, async (session) => {
    assert.equal(session, null);
    return 'fallback-result';
  });

  assert.equal(result, 'fallback-result');
  assert.equal(model.sessionsStarted, 1);
  assert.equal(model.sessionsEnded, 1);
});

test('withOptionalTransaction retries without a session when standalone rejects retryable writes', async () => {
  const model = createModel(async () => {
    throw new Error('This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.');
  });

  const result = await withOptionalTransaction(model, async (session) => {
    assert.equal(session, null);
    return 'fallback-result';
  });

  assert.equal(result, 'fallback-result');
  assert.equal(model.sessionsStarted, 1);
  assert.equal(model.sessionsEnded, 1);
});

test('withOptionalTransaction rethrows unrelated errors and closes the session', async () => {
  const model = createModel(async () => {
    throw new Error('duplicate key');
  });

  await assert.rejects(
    () => withOptionalTransaction(model, async () => 'never'),
    /duplicate key/
  );
  assert.equal(model.sessionsEnded, 1);
});
