import pg from 'pg';
import { readFileSync } from 'node:fs';
if (!process.env.DATABASE_URL) throw new Error('請先建立 .env 並設定 DATABASE_URL。');
const uri = new URL(process.env.DATABASE_URL);
// TLS settings are controlled here, never by URI parameters that override verification.
for (const name of ['sslmode','sslcert','sslkey','sslrootcert']) uri.searchParams.delete(name);
export const pool = new pg.Pool({
  connectionString: uri.toString(),
  ssl: { rejectUnauthorized: true, ...(process.env.DATABASE_CA_PATH ? {ca:readFileSync(process.env.DATABASE_CA_PATH,'utf8')} : {}) },
  max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000,
});
pool.on('error', error => console.error('Database pool error:', error.code || 'connection error'));
