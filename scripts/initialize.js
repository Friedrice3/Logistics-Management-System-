import { readFile } from 'node:fs/promises';
import { hashPassword } from '../src/auth.js';

export async function initializeDatabase({
  database,
  bootstrapEmail = '',
  bootstrapPassword = '',
}) {
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    const namespace = await client.query("SELECT to_regnamespace('lms2') IS NOT NULL AS present");
    if (!namespace.rows[0].present) {
      const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8');
      await client.query(schema);
    }

    const existing = await client.query('SELECT 1 FROM lms2.admins LIMIT 1');

    if (existing.rowCount > 0) {
      await client.query('COMMIT');
      return { adminCreated: false };
    }

    const email = bootstrapEmail.trim().toLowerCase();
    if (
      email.length > 100 ||
      !/^[^\s@]+@[^\s@]+$/.test(email) ||
      bootstrapPassword.length < 12 ||
      bootstrapPassword.length > 256
    ) {
      throw new Error(
        '首次建立管理員時，請設定 BOOTSTRAP_EMAIL 及 12–256 字元的 BOOTSTRAP_PASSWORD。',
      );
    }

    const result = await client.query(
      `INSERT INTO lms2.admins (aname, fname, lname, email, phone)
       VALUES ('Admin', 'System', 'Admin', $1, '')
       RETURNING uid`,
      [email],
    );
    await client.query('INSERT INTO lms2.passwords (uid, pwd) VALUES ($1, $2)', [
      result.rows[0].uid,
      await hashPassword(bootstrapPassword),
    ]);

    await client.query('COMMIT');
    return { adminCreated: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
