const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { requestContext } = require('../middleware/requestContext');
const { createLogger } = require('../utils/logger');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('request context adds request id, structured logs, and audit log for writes', async () => {
    const logs = [];
    const auditLogs = [];
    const log = {
        info: (message, meta) => logs.push({ level: 'info', message, meta }),
        warn: (message, meta) => logs.push({ level: 'warn', message, meta }),
        error: (message, meta) => logs.push({ level: 'error', message, meta })
    };
    const audit = { audit: (action, meta) => auditLogs.push({ action, meta }) };

    const app = express();
    app.use(requestContext({ log, audit }));
    app.get('/items', (req, res) => res.json({ ok: true }));
    app.post('/items', (req, res) => res.status(201).json({ id: 1 }));

    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();

    try {
        const getRes = await fetch(`http://127.0.0.1:${port}/items`, {
            headers: { 'X-Request-Id': 'req-123' }
        });
        assert.equal(getRes.headers.get('x-request-id'), 'req-123');

        const postRes = await fetch(`http://127.0.0.1:${port}/items`, { method: 'POST' });
        assert.equal(postRes.status, 201);
        assert.ok(postRes.headers.get('x-request-id'));

        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(logs.length, 2);
        assert.equal(logs[0].meta.requestId, 'req-123');
        assert.equal(logs[0].meta.path, '/items');
        assert.equal(logs[1].meta.statusCode, 201);
        assert.equal(auditLogs.length, 1);
        assert.equal(auditLogs[0].action, 'POST /items');
        assert.equal(auditLogs[0].meta.statusCode, 201);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('request context uses custom logger instances', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yigit-logs-'));
    const logger = createLogger({ logDir: dir, fileEnabled: true, consoleEnabled: false });
    logger.info('test_mesaj', { requestId: 'x' });
    logger.audit('POST /x', { statusCode: 201 });
    await logger.flush();
    const appContent = fs.readFileSync(path.join(dir, 'app.log'), 'utf8');
    const auditContent = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8');
    assert.match(appContent, /test_mesaj/);
    assert.match(auditContent, /POST \/x/);
    fs.rmSync(dir, { recursive: true, force: true });
});
