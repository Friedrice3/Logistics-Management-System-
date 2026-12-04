import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('004 audit migration, schema and npm scripts stay consistent', async () => {
  const [up, down, schema, script, packageJson, server] = await Promise.all([
    read('database/migrations/004-order-exception-audit.up.sql'),
    read('database/migrations/004-order-exception-audit.down.sql'),
    read('database/schema.sql'),
    read('scripts/migrate-order-exception-audit.js'),
    read('package.json'),
    read('src/server.js'),
  ]);
  const scripts = JSON.parse(packageJson).scripts;

  assert.match(up, /^BEGIN;/);
  assert.match(up, /COMMIT;\s*$/);
  assert.match(up, /CREATE TABLE IF NOT EXISTS lms2\.order_events/);
  assert.match(up, /oid bigint NOT NULL REFERENCES lms2\.orders\(oid\) ON DELETE CASCADE/);
  assert.match(up, /actor_uid varchar\(19\) NOT NULL REFERENCES lms2\.passwords\(uid\)/);
  assert.match(up, /order_events_oid_created_idx/);
  assert.match(up, /orders_pending_exception_idx/);
  assert.match(up, /orders_exception_by_fkey/);
  assert.match(up, /ON DELETE SET NULL/);
  assert.match(up, /orders_exception_reason_required_check/);
  assert.match(up, /exception_by = NULL/);
  assert.match(up, /未提供原因（系統補錄）/);
  assert.match(up, /orders_status_check/);
  assert.match(up, /orders_driver_status_check/);

  assert.match(down, /^BEGIN;/);
  assert.match(down, /COMMIT;\s*$/);
  assert.match(down, /DROP INDEX IF EXISTS lms2\.order_events_oid_created_idx/);
  assert.match(down, /DROP TABLE IF EXISTS lms2\.order_events/);
  assert.match(down, /DROP INDEX IF EXISTS lms2\.orders_pending_exception_idx/);
  assert.match(down, /DROP CONSTRAINT IF EXISTS orders_exception_reason_required_check/);
  assert.match(down, /DROP CONSTRAINT IF EXISTS orders_exception_by_fkey/);

  assert.match(schema, /CREATE TABLE lms2\.order_events/);
  assert.match(schema, /order_events_oid_created_idx/);
  assert.match(schema, /orders_pending_exception_idx/);
  assert.match(schema, /orders_exception_by_fkey/);
  assert.match(schema, /orders_exception_reason_required_check/);
  assert.match(schema, /CONSTRAINT orders_status_check/);
  assert.match(schema, /CONSTRAINT orders_driver_status_check/);

  assert.match(script, /004-order-exception-audit\.\$\{direction\}\.sql/);
  assert.equal(
    scripts['db:order-exception-audit:up'],
    'node --env-file=.env scripts/migrate-order-exception-audit.js up',
  );
  assert.equal(
    scripts['db:order-exception-audit:down'],
    'node --env-file=.env scripts/migrate-order-exception-audit.js down',
  );
  assert.match(server, /lms2\.order_events/);
  assert.match(server, /order_events_oid_created_idx/);
  assert.match(server, /orders_pending_exception_idx/);
  assert.match(server, /orders_exception_by_fkey/);
  assert.match(server, /orders_exception_reason_required_check/);
  assert.match(server, /orders_status_check/);
  assert.match(server, /orders_driver_status_check/);
});

test('005 order photos migration, schema, server check and npm scripts stay consistent', async () => {
  const [up, down, schema, script, packageJson, server] = await Promise.all([
    read('database/migrations/005-order-photos.up.sql'),
    read('database/migrations/005-order-photos.down.sql'),
    read('database/schema.sql'),
    read('scripts/migrate-order-photos.js'),
    read('package.json'),
    read('src/server.js'),
  ]);
  const scripts = JSON.parse(packageJson).scripts;

  assert.match(up, /^BEGIN;/);
  assert.match(up, /COMMIT;\s*$/);
  assert.match(up, /CREATE TABLE IF NOT EXISTS lms2\.order_photos/);
  assert.match(up, /oid bigint NOT NULL REFERENCES lms2\.orders\(oid\) ON DELETE CASCADE/);
  assert.match(up, /uploaded_by varchar\(19\) NOT NULL REFERENCES lms2\.passwords\(uid\)/);
  assert.match(up, /order_photos_oid_created_idx/);
  assert.match(up, /REVOKE ALL ON TABLE lms2\.order_photos FROM PUBLIC, anon, authenticated/);

  assert.match(down, /^BEGIN;/);
  assert.match(down, /COMMIT;\s*$/);
  assert.match(down, /DROP INDEX IF EXISTS lms2\.order_photos_oid_created_idx/);
  assert.match(down, /DROP TABLE IF EXISTS lms2\.order_photos/);

  assert.match(schema, /CREATE TABLE lms2\.order_photos/);
  assert.match(schema, /order_photos_oid_created_idx/);

  assert.match(script, /005-order-photos\.\$\{direction\}\.sql/);
  assert.equal(
    scripts['db:order-photos:up'],
    'node --env-file=.env scripts/migrate-order-photos.js up',
  );
  assert.equal(
    scripts['db:order-photos:down'],
    'node --env-file=.env scripts/migrate-order-photos.js down',
  );
  assert.match(server, /lms2\.order_photos/);
  assert.match(server, /order_photos_oid_created_idx/);
});

test('006 order tracking migration, schema, server check and npm scripts stay consistent', async () => {
  const [up, down, schema, script, packageJson, server] = await Promise.all([
    read('database/migrations/006-order-tracking.up.sql'),
    read('database/migrations/006-order-tracking.down.sql'),
    read('database/schema.sql'),
    read('scripts/migrate-order-tracking.js'),
    read('package.json'),
    read('src/server.js'),
  ]);
  const scripts = JSON.parse(packageJson).scripts;

  assert.match(up, /^BEGIN;/);
  assert.match(up, /COMMIT;\s*$/);
  assert.match(up, /CREATE TABLE IF NOT EXISTS lms2\.track/);
  assert.match(up, /oid bigint NOT NULL REFERENCES lms2\.orders\(oid\) ON DELETE CASCADE/);
  assert.match(up, /track_coords_pair_check/);
  assert.match(up, /track_oid_tdate_idx/);
  assert.match(up, /REVOKE ALL ON TABLE lms2\.track FROM PUBLIC, anon, authenticated/);

  assert.match(down, /^BEGIN;/);
  assert.match(down, /COMMIT;\s*$/);
  assert.match(down, /DROP INDEX IF EXISTS lms2\.track_oid_tdate_idx/);
  assert.match(down, /DROP TABLE IF EXISTS lms2\.track/);

  assert.match(schema, /CREATE TABLE lms2\.track/);
  assert.match(schema, /track_oid_tdate_idx/);

  assert.match(script, /006-order-tracking\.\$\{direction\}\.sql/);
  assert.equal(
    scripts['db:order-tracking:up'],
    'node --env-file=.env scripts/migrate-order-tracking.js up',
  );
  assert.equal(
    scripts['db:order-tracking:down'],
    'node --env-file=.env scripts/migrate-order-tracking.js down',
  );
  assert.match(server, /lms2\.track/);
  assert.match(server, /track_oid_tdate_idx/);
});
