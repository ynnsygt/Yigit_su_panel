const { logger } = require('./logger');

let warningLogged = false;

const isUnsupportedTransactionError = (err) => {
  const message = err?.message || '';
  return message.includes('Transaction numbers are only allowed')
    || message.includes('does not support retryable writes');
};

const isStrictTransactionMode = () => {
  if (String(process.env.REQUIRE_TRANSACTIONS || '').toLowerCase() === 'true') return true;
  if (process.env.NODE_ENV === 'production'
    && String(process.env.ALLOW_STANDALONE_TRANSACTIONS || '').toLowerCase() !== 'true') {
    return true;
  }
  return false;
};

const standaloneTransactionMessage = () => (
  'MongoDB transaction desteği bulunamadı. Veri tutarlılığı için MongoDB replica set (veya Atlas) kullanın '
  + 'veya geliştirme ortamında ALLOW_STANDALONE_TRANSACTIONS=true / REQUIRE_TRANSACTIONS=false ayarlayın.'
);

const logStandaloneFallback = (err) => {
  if (warningLogged) return;
  warningLogged = true;
  logger.warn('mongodb_transaction_fallback', {
    message: 'MongoDB standalone çalışıyor; çok adımlı işlemler transaction olmadan çalışıyor.',
    error: err?.message
  });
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
    if (isStrictTransactionMode()) {
      const transactionError = new Error(standaloneTransactionMessage());
      transactionError.status = 503;
      transactionError.code = 'TRANSACTIONS_UNAVAILABLE';
      throw transactionError;
    }
    logStandaloneFallback(err);
    return work(null);
  }
};

const withOptionalTransaction = async (model, work) => {
  if (typeof model?.startSession !== 'function') {
    if (isStrictTransactionMode()) {
      const transactionError = new Error(standaloneTransactionMessage());
      transactionError.status = 503;
      transactionError.code = 'TRANSACTIONS_UNAVAILABLE';
      throw transactionError;
    }
    return work(null);
  }
  const session = await model.startSession();
  try {
    return await runInTransaction(session, work);
  } finally {
    await session.endSession();
  }
};

const detectTransactionSupport = async (connection) => {
  try {
    const admin = connection?.db?.admin?.();
    if (!admin || typeof admin.command !== 'function') return { supported: false, topology: 'unknown' };
    const hello = await admin.command({ hello: 1 });
    const supported = Boolean(hello?.setName) || hello?.msg === 'isdbgrid';
    return {
      supported,
      topology: hello?.msg === 'isdbgrid' ? 'sharded' : (hello?.setName ? 'replicaSet' : 'standalone'),
      setName: hello?.setName || null
    };
  } catch (err) {
    return { supported: false, topology: 'unknown', error: err?.message || String(err) };
  }
};

const assertTransactionSupport = async (connection) => {
  const status = await detectTransactionSupport(connection);
  if (status.supported) return status;
  if (isStrictTransactionMode()) {
    const transactionError = new Error(standaloneTransactionMessage());
    transactionError.code = 'TRANSACTIONS_UNAVAILABLE';
    throw transactionError;
  }
  if (!warningLogged) {
    warningLogged = true;
    logger.warn('mongodb_standalone_detected', {
      topology: status.topology,
      message: 'MongoDB standalone tespit edildi. Transaction gerektiren işlemlerde sessiz fallback kullanılacak.'
    });
  }
  return status;
};

module.exports = {
  isUnsupportedTransactionError,
  isStrictTransactionMode,
  runInTransaction,
  withOptionalTransaction,
  detectTransactionSupport,
  assertTransactionSupport
};
