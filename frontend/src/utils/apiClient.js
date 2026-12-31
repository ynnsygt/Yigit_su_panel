import axios from 'axios';

const MUTATING_METHODS = new Set(['post', 'put', 'patch']);
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

const generateIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

export const attachIdempotencyInterceptors = (
  instance,
  { maxRetries = 1, retryDelayMs = 300 } = {}
) => {
  instance.interceptors.request.use((config) => {
    if (config.timeout === undefined) {
      config.timeout = 15000;
    }
    const apiKey = import.meta.env?.VITE_API_KEY;
    if (apiKey && !config.headers['X-API-Key']) {
      config.headers['X-API-Key'] = apiKey;
    }
    const method = (config.method || 'get').toLowerCase();
    if (MUTATING_METHODS.has(method) && !config.headers['Idempotency-Key']) {
      config.headers['Idempotency-Key'] = generateIdempotencyKey();
    }
    return config;
  });

  instance.interceptors.response.use(undefined, async (error) => {
    const config = error?.config;
    if (!config || axios.isCancel(error)) {
      return Promise.reject(error);
    }

    const method = (config.method || 'get').toLowerCase();
    const idempotencyKey = config.headers?.['Idempotency-Key'];
    if (!MUTATING_METHODS.has(method) || !idempotencyKey) {
      return Promise.reject(error);
    }

    const status = error.response?.status;
    const retryable = !error.response || RETRYABLE_STATUSES.has(status);
    const retryCount = config.__idempotencyRetryCount || 0;
    if (!retryable || retryCount >= maxRetries) {
      return Promise.reject(error);
    }

    config.__idempotencyRetryCount = retryCount + 1;
    if (retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    return instance(config);
  });
};
