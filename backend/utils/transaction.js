const isUnsupportedTransactionError = (err) => {
  const message = err?.message || '';
  return message.includes('Transaction numbers are only allowed')
    || message.includes('does not support retryable writes');
};

const runInTransaction = async (session, work) => {
  let result;
  try {
    await session.withTransaction(async (txSession) => {
      result = await work(txSession);
    });
    return result;
  } catch (err) {
    if (!isUnsupportedTransactionError(err)) throw err;
    return work(null);
  }
};

const withOptionalTransaction = async (model, work) => {
  const session = await model.startSession();
  try {
    return await runInTransaction(session, work);
  } finally {
    await session.endSession();
  }
};

module.exports = {
  isUnsupportedTransactionError,
  runInTransaction,
  withOptionalTransaction
};
