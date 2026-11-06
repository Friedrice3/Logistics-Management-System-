import { readFileSync } from 'node:fs';
import pg from 'pg';

// Creating the pool explicitly lets the CLI report configuration errors cleanly.
export function createDatabasePool(env = process.env) {
  if (!env.DATABASE_URL) {
    throw new Error('Please create a .env file and set DATABASE_URL.');
  }

  let uri;
  try {
    uri = new URL(env.DATABASE_URL);
  } catch {
    throw new Error(
      'DATABASE_URL is in the wrong format. Please use the Supabase PostgreSQL connection string.',
    );
  }

  if (!['postgres:', 'postgresql:'].includes(uri.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://.');
  }

  // Keep TLS verification under our control, even if the URI has SSL parameters.
  for (const name of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    uri.searchParams.delete(name);
  }

  const ssl = { rejectUnauthorized: true };

  if (env.DATABASE_CA_PATH) {
    try {
      ssl.ca = readFileSync(env.DATABASE_CA_PATH, 'utf8');
    } catch {
      throw new Error(
        'Failed to read the certificate specified by DATABASE_CA_PATH. Please ensure the file is downloaded, the path is correct, and it is readable.',
      );
    }
  }

  const pool = new pg.Pool({
    connectionString: uri.toString(),
    ssl,
    max: 5,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  });

  pool.on('error', (error) => {
    console.error('Database pool error:', error.code || 'connection error');
  });

  return pool;
}
