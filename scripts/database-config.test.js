const assert = require('node:assert/strict');
const test = require('node:test');
const { getDatabaseConfig } = require('../database-config');

// 야이거안돼
const baseEnv = {
  DB_USER: 'app-user',
  DB_PASSWORD: 'test-password',
  DB_NAME: 'main'
};

// 야이거안돼
test('selects the public database endpoint when requested', () => {
  const config = getDatabaseConfig({
    ...baseEnv,
    DB_HOST_MODE: 'public',
    DB_HOST_PUBLIC: 'public.example'
  });

  assert.equal(config.host, 'public.example');
});

// 야이거안돼
test('selects the private database endpoint when requested', () => {
  const config = getDatabaseConfig({
    ...baseEnv,
    DB_HOST_MODE: 'private',
    DB_HOST_PRIVATE: 'private.example'
  });

  assert.equal(config.host, 'private.example');
});

// 야이거안돼
test('keeps supporting DB_HOST when endpoint mode is not set', () => {
  const config = getDatabaseConfig({ ...baseEnv, DB_HOST: 'legacy.example' });

  assert.equal(config.host, 'legacy.example');
});

// 야이거안돼
test('rejects invalid endpoint modes and missing selected endpoints', () => {
  assert.throws(
    () => getDatabaseConfig({ ...baseEnv, DB_HOST_MODE: 'external' }),
    /DB_HOST_MODE must be either public or private/
  );
  assert.throws(
    () => getDatabaseConfig({ ...baseEnv, DB_HOST_MODE: 'public' }),
    /DB_HOST_PUBLIC/
  );
});
