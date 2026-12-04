import { createApp } from './application.js';
import { createDatabasePool } from './db.js';
import { createMailer } from './mailer.js';
import { createPhotoStorage } from './storage.js';

let pool;

try {
  const port = Number(process.env.PORT || 3000);
  const host = (process.env.HOST || '127.0.0.1').trim();

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  if (!host) {
    throw new Error('HOST must be a non-empty hostname or IP address.');
  }

  pool = createDatabasePool();
  const { rows } = await pool.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = to_regclass('lms2.sessions')
        AND conname = 'sessions_one_per_uid' AND contype = 'u'
    ) AS present
  `);
  if (!rows[0].present) {
    throw new Error('please check database version and apply the latest migrations.');
  }
  const resetColumns = await pool.query(`
    SELECT count(*)::integer AS count FROM information_schema.columns
    WHERE table_schema = 'lms2' AND table_name = 'passwords'
      AND column_name IN ('reset_token_hash', 'reset_expires_at')
  `);
  if (resetColumns.rows[0].count !== 2) {
    throw new Error('Run npm run db:password-reset:up before starting this version.');
  }
  const exceptionColumns = await pool.query(`
    SELECT count(*)::integer AS count FROM information_schema.columns
    WHERE table_schema = 'lms2' AND table_name = 'orders'
      AND column_name IN (
        'delivered_at', 'exception_reason', 'exception_note', 'exception_by'
      )
  `);
  if (exceptionColumns.rows[0].count !== 4) {
    throw new Error('Run npm run db:order-exceptions:up before starting this version.');
  }

  const audit = await pool.query(`
    SELECT
      to_regclass('lms2.order_events') IS NOT NULL AS events_table,
      to_regclass('lms2.order_events_oid_created_idx') IS NOT NULL AS events_index,
      to_regclass('lms2.orders_pending_exception_idx') IS NOT NULL AS pending_index,
      EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('lms2.orders')
          AND conname = 'orders_exception_by_fkey' AND contype = 'f'
      ) AS exception_fk,
      EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('lms2.orders')
          AND conname = 'orders_exception_reason_required_check' AND contype = 'c'
      ) AS reason_check,
      EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('lms2.orders')
          AND conname = 'orders_status_check' AND contype = 'c'
      ) AS status_check,
      EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('lms2.orders')
          AND conname = 'orders_driver_status_check' AND contype = 'c'
      ) AS driver_status_check
  `);
  if (Object.values(audit.rows[0]).some((present) => !present)) {
    throw new Error('Run npm run db:order-exception-audit:up before starting this version.');
  }

  const photos = await pool.query(`
    SELECT
      to_regclass('lms2.order_photos') IS NOT NULL AS photos_table,
      to_regclass('lms2.order_photos_oid_created_idx') IS NOT NULL AS photos_index
  `);
  if (Object.values(photos.rows[0]).some((present) => !present)) {
    throw new Error('Run npm run db:order-photos:up before starting this version.');
  }

  const tracking = await pool.query(`
    SELECT
      to_regclass('lms2.track') IS NOT NULL AS track_table,
      to_regclass('lms2.track_oid_tdate_idx') IS NOT NULL AS track_index
  `);
  if (Object.values(tracking.rows[0]).some((present) => !present)) {
    throw new Error('Run npm run db:order-tracking:up before starting this version.');
  }

  const app = createApp({
    database: pool,
    secureCookies: process.env.COOKIE_SECURE === 'true',
    trustProxy: process.env.TRUST_PROXY,
    mailer: createMailer(),
    photoStorage: createPhotoStorage(),
  });

  const server = app.listen(port, host, (error) => {
    if (!error) {
      console.log(`LMS: http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`);
    }
  });

  server.on('error', async (error) => {
    console.error('Failed to start server:', error.code || error.name);
    await pool.end();
    process.exitCode = 1;
  });

  let shuttingDown = false;
  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExit = setTimeout(async () => {
      server.closeAllConnections?.();
      await pool.end().catch(() => {});
      process.exit(1);
    }, 10000);
    forceExit.unref();
    server.closeIdleConnections?.();
    server.close(async () => {
      clearTimeout(forceExit);
      await pool.end();
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error('Failed to start:', error.message);
  if (pool) {
    await pool.end();
  }
  process.exitCode = 1;
}
