// 야이거안돼
const hostVariables = {
  public: 'DB_HOST_PUBLIC',
  private: 'DB_HOST_PRIVATE'
};

function getDatabaseConfig(env) {
  const mode = env.DB_HOST_MODE;
  if (mode && !Object.hasOwn(hostVariables, mode)) {
    throw new Error('DB_HOST_MODE must be either public or private.');
  }
  const hostVariable = mode ? hostVariables[mode] : 'DB_HOST';

  const requiredVariables = [hostVariable, 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
  const missingVariables = requiredVariables.filter((name) => !env[name]);
  if (missingVariables.length > 0) {
    throw new Error(`Missing required database environment variables: ${missingVariables.join(', ')}`);
  }

  return {
    host: env[hostVariable],
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined
  };
}

module.exports = { getDatabaseConfig };
