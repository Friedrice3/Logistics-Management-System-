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
    const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8');
    await client.query(schema);

    const existing = await client.query('SELECT 1 FROM lms.users WHERE permission_role = 3');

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
      `INSERT INTO lms.users (uname, fname, lname, email, phone, permission_role)
       VALUES ('Admin', 'System', 'Admin', $1, '', 3)
       RETURNING uid`,
      [email],
    );
    await client.query('INSERT INTO lms.passwords (uid, password_hash) VALUES ($1, $2)', [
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
