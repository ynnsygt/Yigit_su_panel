module.exports = {
  apps: [
    {
      name: 'su-takip-backend',
      script: './backend/server.js',
      instances: 'max',
      exec_mode: 'cluster',
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
        MONGO_URI: 'mongodb://localhost:27017/su_takip_db',
        TZ: 'Europe/Istanbul'
      }
    }
  ]
};
