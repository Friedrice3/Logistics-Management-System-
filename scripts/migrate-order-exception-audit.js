import { readFile } from 'node:fs/promises';
import { createDatabasePool } from '../src/db.js';

const direction = process.argv[2];
if (!['up', 'down'].includes(direction)) {
  console.error('Usage: node --env-file=.env scripts/migrate-order-exception-audit.js up|down');
  process.exitCode = 1;
} else {
  const database = createDatabasePool();
  try {
    const sql = await readFile(
      new URL(`../database/migrations/004-order-exception-audit.${direction}.sql`, import.meta.url),
      'utf8',
    );
    await database.query(sql);
    console.log(
      direction === 'up'
        ? 'Order exception audit table and constraints are ready.'
        : 'Order exception audit table and constraints have been removed.',
    );
  } catch (error) {
    console.error('Order exception audit migration failed:', error.code || error.name);
    process.exitCode = 1;
  } finally {
    await database.end();
  }
}
