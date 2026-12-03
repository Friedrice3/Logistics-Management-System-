import { createApp } from './application.js';
import { createDatabasePool } from './db.js';
import { createMailer } from './mailer.js';

let pool;

try {
  const port = Number(process.env.PORT || 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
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

  const app = createApp({
    database: pool,
    secureCookies: process.env.COOKIE_SECURE === 'true',
    mailer: createMailer(),
  });

  const server = app.listen(port, '127.0.0.1', (error) => {
    if (!error) {
      console.log('LMS: http://localhost:' + port);
    }
  });

  server.on('error', async (error) => {
    console.error('Failed to start server:', error.code || error.name);
    await pool.end();
    process.exitCode = 1;
  });

  function shutdown() {
    server.close(async () => {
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
