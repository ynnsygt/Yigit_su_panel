const path = require('path');
require('dotenv').config({ path: path.join(__dirname, 'backend', '.env') });

module.exports = {
  apps: [
    {
      name: 'su-takip-backend',
      script: './backend/server.js',
      instances: 1,
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 5000,
        MONGO_URI: process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db',
        TZ: process.env.TZ || 'Europe/Istanbul',
        CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5000',
        ...(process.env.API_KEY ? { API_KEY: process.env.API_KEY } : {})
      }
    }
  ]
};
