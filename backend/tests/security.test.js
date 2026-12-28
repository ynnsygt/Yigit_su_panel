const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { apiKeyAuth } = require('../middleware/apiKeyAuth');
const { startTestServer } = require('./helpers/testServer');

test('apiKeyAuth protects routes but keeps health and preflight public', async () => {
  const router = express.Router();
  router.use(apiKeyAuth({ apiKey: 'secret-key' }));
  router.get('/health', (req, res) => res.json({ ok: true }));
  router.get('/secure', (req, res) => res.json({ ok: true }));
  router.options('/secure', (req, res) => res.status(204).end());

  const server = await startTestServer('/api', router);
  try {
    const missing = await fetch(`${server.baseUrl}/secure`);
    const missingBody = await missing.json();
    assert.equal(missing.status, 401);
    assert.equal(missingBody.code, 'UNAUTHORIZED');

    const wrong = await fetch(`${server.baseUrl}/secure`, {
      headers: { 'X-API-Key': 'wrong' }
    });
    assert.equal(wrong.status, 401);

    const headerOk = await fetch(`${server.baseUrl}/secure`, {
      headers: { 'X-API-Key': 'secret-key' }
    });
    assert.equal(headerOk.status, 200);

    const bearerOk = await fetch(`${server.baseUrl}/secure`, {
      headers: { Authorization: 'Bearer secret-key' }
    });
    assert.equal(bearerOk.status, 200);

    const health = await fetch(`${server.baseUrl}/health`);
    assert.equal(health.status, 200);

    const preflight = await fetch(`${server.baseUrl}/secure`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
  } finally {
    await server.close();
  }
});

test('apiKeyAuth fails closed when no API key is configured', async () => {
  const router = express.Router();
  router.use(apiKeyAuth({}));
  router.get('/secure', (req, res) => res.json({ ok: true }));
  router.get('/health', (req, res) => res.json({ ok: true }));

  const server = await startTestServer('/api', router);
  try {
    const res = await fetch(`${server.baseUrl}/secure`);
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.code, 'CONFIG_ERROR');

    const health = await fetch(`${server.baseUrl}/health`);
    assert.equal(health.status, 200);
  } finally {
    await server.close();
  }
});

test('apiKeyAuth allows missing API key only when explicitly opted in for development', async () => {
  const router = express.Router();
  router.use(apiKeyAuth({ allowMissingKey: true }));
  router.get('/secure', (req, res) => res.json({ ok: true }));

  const server = await startTestServer('/api', router);
  try {
    const res = await fetch(`${server.baseUrl}/secure`);
    assert.equal(res.status, 200);
  } finally {
    await server.close();
  }
});

test('server allows configured CORS origins and blocks others', async () => {
  process.env.NODE_ENV = 'test';
  delete process.env.API_KEY;
  delete process.env.CORS_ORIGIN;
  const { app } = require('../server');

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' }
    });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.ok([200, 503].includes(allowed.status));

    const blocked = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://evil.example' }
    });
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);

    const preflight = await fetch(`${baseUrl}/api/debts`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET'
      }
    });
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(preflight.status, 204);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
