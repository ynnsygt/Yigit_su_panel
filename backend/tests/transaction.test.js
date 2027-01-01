const test = require('node:test');
const assert = require('node:assert/strict');
const {
  withOptionalTransaction,
  isStrictTransactionMode,
  assertTransactionSupport
} = require('../utils/transaction');

const withEnv = async (changes, run) => {
  const previous = {};
  Object.keys(changes).forEach((key) => {
    previous[key] = process.env[key];
    if (changes[key] === undefined) delete process.env[key];
    else process.env[key] = changes[key];
  });
  try {
    return await run();
  } finally {
    Object.keys(changes).forEach((key) => {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    });
  }
};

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

test('strict transaction mode rejects standalone fallback with a 503 error', async () => {
  await withEnv({ REQUIRE_TRANSACTIONS: 'true', ALLOW_STANDALONE_TRANSACTIONS: undefined }, async () => {
    const model = createModel(async () => {
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    });

    await assert.rejects(
      () => withOptionalTransaction(model, async () => 'never'),
      (err) => err.code === 'TRANSACTIONS_UNAVAILABLE'
        && err.status === 503
        && /replica set/.test(err.message)
    );
    assert.equal(model.sessionsStarted, 1);
    assert.equal(model.sessionsEnded, 1);
  });
});

test('strict mode applies in production unless standalone access is explicitly allowed', async () => {
  await withEnv({ NODE_ENV: 'production', REQUIRE_TRANSACTIONS: undefined, ALLOW_STANDALONE_TRANSACTIONS: undefined }, async () => {
    assert.equal(isStrictTransactionMode(), true);
  });
  await withEnv({ NODE_ENV: 'production', REQUIRE_TRANSACTIONS: 'false', ALLOW_STANDALONE_TRANSACTIONS: 'true' }, async () => {
    assert.equal(isStrictTransactionMode(), false);
  });
  await withEnv({ NODE_ENV: 'development', REQUIRE_TRANSACTIONS: undefined, ALLOW_STANDALONE_TRANSACTIONS: undefined }, async () => {
    assert.equal(isStrictTransactionMode(), false);
  });
});

test('assertTransactionSupport accepts replica set and sharded topologies and rejects strict standalone', async () => {
  const connection = (hello) => ({
    db: {
      admin: () => ({
        command: async () => hello
      })
    }
  });

  await withEnv({ REQUIRE_TRANSACTIONS: undefined, ALLOW_STANDALONE_TRANSACTIONS: undefined }, async () => {
    const replica = await assertTransactionSupport(connection({ setName: 'rs0' }));
    assert.equal(replica.supported, true);
    assert.equal(replica.topology, 'replicaSet');

    const sharded = await assertTransactionSupport(connection({ msg: 'isdbgrid' }));
    assert.equal(sharded.supported, true);
    assert.equal(sharded.topology, 'sharded');
  });

  await withEnv({ REQUIRE_TRANSACTIONS: 'true' }, async () => {
    await assert.rejects(
      () => assertTransactionSupport(connection({})),
      (err) => err.code === 'TRANSACTIONS_UNAVAILABLE'
    );
  });
});
