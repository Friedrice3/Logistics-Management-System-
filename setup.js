import { readFile } from 'node:fs/promises';
import { pool } from './db.js';
import { hashPassword } from './auth.js';
const email = (process.env.BOOTSTRAP_EMAIL || '').trim().toLowerCase();
const password = process.env.BOOTSTRAP_PASSWORD || '';
try {
  if (!email || email.length > 100 || !email.includes('@') || password.length < 12 || password.length > 256) throw new Error('設定 BOOTSTRAP_EMAIL 及 12–256 字元的 BOOTSTRAP_PASSWORD。');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
    const existing = await client.query('SELECT 1 FROM lms.users WHERE permission_role=3');
    if (existing.rowCount) console.log('已有 Admin；保留原有帳戶及密碼。');
    else {
      const result = await client.query("INSERT INTO lms.users (uname,fname,lname,email,phone,permission_role) VALUES ('Admin','System','Admin',$1,'',3) RETURNING uid",[email]);
      await client.query('INSERT INTO lms.passwords (uid,password_hash) VALUES ($1,$2)',[result.rows[0].uid,await hashPassword(password)]);
      console.log('第一個 Admin 已建立。使用 .env 中設定的電郵及密碼登入。');
    }
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK'); throw error; }
  finally {client.release();}
} catch(error) {console.error('初始化失敗：',error.code || error.message);process.exitCode=1;}
finally {await pool.end();}
