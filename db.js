require('dotenv').config();

// 야이거안돼
const { getDatabaseConfig } = require('./database-config');
const databaseConfig = getDatabaseConfig(process.env);

const pool = require('mariadb').createPool({
  ...databaseConfig,
  connectionLimit: 10,
  connectTimeout: 10000,
});

module.exports = pool;
