const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { idempotency, resetIdempotency } = require('../middleware/idempotency');
const { notFoundHandler, errorHandler } = require('../middleware/errorHandlers');

test('idempotency middleware replays the first response for the same key', async () => {
  resetIdempotency();
  let calls = 0;
  const app = express();
  app.use(idempotency());
  app.post('/items', (req, res) => {
    calls += 1;
    res.status(201).json({ id: calls });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'same-key' },
      body: JSON.stringify({ name: 'Su' })
    };
    const first = await fetch(`http://127.0.0.1:${port}/items`, options);
    const firstBody = await first.json();
    const second = await fetch(`http://127.0.0.1:${port}/items`, options);
    const secondBody = await second.json();

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(secondBody, firstBody);
    assert.equal(calls, 1);

    const third = await fetch(`http://127.0.0.1:${port}/items`, {
      ...options,
      headers: { ...options.headers, 'Idempotency-Key': 'other-key' }
    });
    assert.equal(third.status, 201);
    assert.equal(calls, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('idempotency middleware rejects the same key with a different body', async () => {
  resetIdempotency();
  let calls = 0;
  const app = express();
  app.use(express.json());
  app.use(idempotency());
  app.post('/items', (req, res) => {
    calls += 1;
    res.status(201).json({ id: calls });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const baseOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'conflict-key' }
    };
    const first = await fetch(`http://127.0.0.1:${port}/items`, {
      ...baseOptions,
      body: JSON.stringify({ name: 'Su' })
    });
    assert.equal(first.status, 201);

    const second = await fetch(`http://127.0.0.1:${port}/items`, {
      ...baseOptions,
      body: JSON.stringify({ name: 'Kola' })
    });
    const secondBody = await second.json();
    assert.equal(second.status, 409);
    assert.equal(secondBody.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('idempotency middleware does not cache 4xx responses', async () => {
  resetIdempotency();
  let calls = 0;
  const app = express();
  app.use(idempotency());
  app.post('/items', (req, res) => {
    calls += 1;
    if (calls === 1) return res.status(400).json({ error: 'geçersiz' });
    return res.status(201).json({ id: calls });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'error-key' },
      body: JSON.stringify({ name: 'Su' })
    };
    const first = await fetch(`http://127.0.0.1:${port}/items`, options);
    assert.equal(first.status, 400);

    const second = await fetch(`http://127.0.0.1:${port}/items`, options);
    assert.equal(second.status, 201);
    assert.equal(calls, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('central error handlers return consistent JSON', async () => {
  const app = express();
  app.get('/missing', (req, res, next) => next());
  app.get('/boom', () => {
    const err = new Error('patladı');
    err.status = 400;
    throw err;
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    const notFound = await fetch(`http://127.0.0.1:${port}/missing`);
    const notFoundBody = await notFound.json();
    assert.equal(notFound.status, 404);
    assert.equal(notFoundBody.code, 'NOT_FOUND');

    const bad = await fetch(`http://127.0.0.1:${port}/boom`);
    const badBody = await bad.json();
    assert.equal(bad.status, 400);
    assert.equal(badBody.code, 'BAD_REQUEST');
    assert.equal(badBody.error, 'patladı');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
