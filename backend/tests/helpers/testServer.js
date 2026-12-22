const express = require('express');
const { once } = require('node:events');

const startTestServer = async (mountPath, router) => {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}${mountPath}`,
    close: () => new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    })
  };
};

module.exports = { startTestServer };
