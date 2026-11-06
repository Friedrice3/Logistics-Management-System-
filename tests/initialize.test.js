import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeDatabase } from '../scripts/initialize.js';
import { verifyPassword } from '../src/auth.js';

function createSetupDatabase(existingAdmin, schemaExists = true) {
  const queries = [];
  let released = false;
  const client = {
    async query(sql, parameters) {
      queries.push({ sql, parameters });
      if (sql.includes('to_regnamespace')) {
        return { rowCount: 1, rows: [{ present: schemaExists }] };
      }
      if (sql.startsWith('SELECT 1')) {
        return { rowCount: existingAdmin ? 1 : 0, rows: [] };
      }
      if (sql.includes('RETURNING uid')) {
        return { rowCount: 1, rows: [{ uid: 'A5' }] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {
      released = true;
    },
  };
  return {
    queries,
    get released() {
      return released;
    },
    async connect() {
      return client;
    },
  };
}

test('existing Admin allows initialization without bootstrap credentials', async () => {
  const database = createSetupDatabase(true);
  const result = await initializeDatabase({ database });
  assert.equal(result.adminCreated, false);
  assert.equal(database.queries.at(-1).sql, 'COMMIT');
  assert.equal(
    database.queries.some((query) => query.sql.includes('INSERT INTO')),
    false,
  );
  assert.equal(database.released, true);
});

test('first-time initialization validates credentials and rolls back', async () => {
  const database = createSetupDatabase(false, false);
  await assert.rejects(initializeDatabase({ database }), /首次建立管理員/);
  assert.equal(database.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(database.released, true);
});

test('first Admin is created with a salted password hash in one transaction', async () => {
  const database = createSetupDatabase(false);
  const password = 'Initial-password-123';
  const result = await initializeDatabase({
    database,
    bootstrapEmail: ' ADMIN@EXAMPLE.COM ',
    bootstrapPassword: password,
  });
  assert.equal(result.adminCreated, true);
  const accountInsert = database.queries.find((query) =>
    query.sql.includes('INSERT INTO lms2.admins'),
  );
  assert.deepEqual(accountInsert.parameters, ['admin@example.com']);
  const passwordInsert = database.queries.find((query) =>
    query.sql.includes('INSERT INTO lms2.passwords'),
  );
  assert.equal(passwordInsert.parameters[0], 'A5');
  assert.equal(await verifyPassword(password, passwordInsert.parameters[1]), true);
  assert.equal(database.queries[0].sql, 'BEGIN');
  assert.equal(database.queries.at(-1).sql, 'COMMIT');
  assert.equal(database.released, true);
});
