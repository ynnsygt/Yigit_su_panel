import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { attachIdempotencyInterceptors } from '../src/utils/apiClient.js';

const createHttpError = (config, status) => {
  const error = new Error(`HTTP ${status}`);
  error.config = config;
  error.response = { status, data: {}, headers: {}, config };
  return error;
};

test('idempotency interceptor adds a key to mutation requests only', async () => {
  const seenKeys = [];
  const instance = axios.create({
    adapter: async (config) => {
      seenKeys.push(config.headers['Idempotency-Key']);
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    }
  });
  attachIdempotencyInterceptors(instance, { retryDelayMs: 0 });

  await instance.get('/items');
  await instance.post('/items', { name: 'Su' });
  await instance.put('/items/1', { name: 'Su' });
  await instance.patch('/items/1', { name: 'Su' });

  assert.equal(seenKeys[0], undefined);
  assert.match(seenKeys[1], /^[0-9a-f-]{36}$/i);
  assert.match(seenKeys[2], /^[0-9a-f-]{36}$/i);
  assert.match(seenKeys[3], /^[0-9a-f-]{36}$/i);
  assert.equal(new Set(seenKeys.slice(1)).size, 3);
});

test('applies default timeout when axios leaves it at zero or unset', async () => {
  const seenTimeouts = [];
  const instance = axios.create({
    adapter: async (config) => {
      seenTimeouts.push(config.timeout);
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    }
  });
  attachIdempotencyInterceptors(instance, { retryDelayMs: 0 });

  await instance.get('/items');
  await instance.get('/items', { timeout: 2500 });

  assert.equal(seenTimeouts[0], 15000);
  assert.equal(seenTimeouts[1], 2500);
});

test('retries retryable mutation failures with the same idempotency key', async () => {
  const seenKeys = [];
  let attempts = 0;
  const instance = axios.create({
    adapter: async (config) => {
      attempts += 1;
      seenKeys.push(config.headers['Idempotency-Key']);
      if (attempts === 1) throw createHttpError(config, 503);
      return { data: { id: 1 }, status: 201, statusText: 'Created', headers: {}, config };
    }
  });
  attachIdempotencyInterceptors(instance, { retryDelayMs: 0 });

  const response = await instance.post('/items', { name: 'Su' });

  assert.equal(response.status, 201);
  assert.equal(attempts, 2);
  assert.ok(seenKeys[0]);
  assert.equal(seenKeys[1], seenKeys[0]);
});

test('does not retry non-retryable mutation failures or GET requests', async () => {
  let mutationAttempts = 0;
  const instance = axios.create({
    adapter: async (config) => {
      mutationAttempts += 1;
      throw createHttpError(config, config.method === 'post' ? 400 : 503);
    }
  });
  attachIdempotencyInterceptors(instance, { retryDelayMs: 0 });

  await assert.rejects(() => instance.post('/items', { name: 'Su' }));
  await assert.rejects(() => instance.get('/items'));
  assert.equal(mutationAttempts, 2);
});
