import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabasePool } from '../src/db.js';

test('configuration errors give actionable messages without printing secrets', () => {
  assert.throws(() => createDatabasePool({}), /設定 DATABASE_URL/);
  assert.throws(() => createDatabasePool({ DATABASE_URL: 'not-a-url' }), /格式不正確/);
  assert.throws(() => createDatabasePool({ DATABASE_URL: 'https://localhost' }), /postgres/);
  assert.throws(
    () =>
      createDatabasePool({
        DATABASE_URL: 'postgresql://localhost/postgres',
        DATABASE_CA_PATH: '/nonexistent/logistics-test-ca.crt',
      }),
    /無法讀取 DATABASE_CA_PATH/,
  );
});

test('URI parameters cannot disable TLS verification', async () => {
  const pool = createDatabasePool({
    DATABASE_URL: 'postgresql://localhost/postgres?sslmode=no-verify',
  });
  assert.equal(pool.options.ssl.rejectUnauthorized, true);
  assert.equal(new URL(pool.options.connectionString).searchParams.has('sslmode'), false);
  await pool.end();
});
