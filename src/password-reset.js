import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { hashPassword, tokenHash } from './auth.js';
import { ACCOUNT_QUERY, validateNewPassword } from './users.js';

const TOKEN_SECONDS = 15 * 60;
const COOLDOWN_SECONDS = 60;
const INVALID_LINK = '重設連結無效、已過期或已使用，請重新申請。';
const REQUEST_MESSAGE = '若此電郵對應帳戶，我們會寄出重設連結。請檢查收件匣及垃圾郵件。';

function resetError(message, status = 400) {
  return Object.assign(new Error(message), { publicMessage: message, status });
}

function readToken(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw resetError(INVALID_LINK);
  return tokenHash(token);
}

export async function requestPasswordReset(database, email, mailer) {
  const account = await database.query(
    `SELECT uid FROM (${ACCOUNT_QUERY}) u WHERE lower(u.email) = $1`,
    [email],
  );
  if (!account.rowCount) return;
  const uid = account.rows[0].uid;
  const token = randomBytes(32).toString('hex');
  const digest = tokenHash(token);
  const client = await database.connect();
  let issued;
  try {
    await client.query('BEGIN');
    await client.query('SELECT uid FROM lms2.passwords WHERE uid = $1 FOR UPDATE', [uid]);
    issued = await client.query(
      `UPDATE lms2.passwords p
       SET reset_token_hash = $2, reset_expires_at = now() + $3::integer * interval '1 second'
       WHERE p.uid = $1
         AND (p.reset_expires_at IS NULL OR p.reset_expires_at <= now() + $4::integer * interval '1 second')
         AND EXISTS (SELECT 1 FROM (${ACCOUNT_QUERY}) u WHERE u.uid = p.uid AND lower(u.email) = $5)
       RETURNING p.uid`,
      [uid, digest, TOKEN_SECONDS, TOKEN_SECONDS - COOLDOWN_SECONDS, email],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (!issued.rowCount) return;
  try {
    await mailer.sendPasswordReset({ to: email, token });
  } catch (error) {
    // Do not remove a newer link issued while SMTP was in progress.
    await database.query(
      `UPDATE lms2.passwords SET reset_token_hash = NULL, reset_expires_at = NULL
       WHERE uid = $1 AND reset_token_hash = $2`,
      [uid, digest],
    );
    throw error;
  }
}

export async function validateResetToken(database, token) {
  const result = await database.query(
    `SELECT p.uid FROM lms2.passwords p
     JOIN (${ACCOUNT_QUERY}) u ON u.uid = p.uid
     WHERE p.reset_token_hash = $1 AND p.reset_expires_at > now()`,
    [readToken(token)],
  );
  if (!result.rowCount) throw resetError(INVALID_LINK);
}

export async function resetPassword(database, token, newPassword) {
  const digest = readToken(token);
  validateNewPassword(newPassword);
  const passwordHash = await hashPassword(newPassword);
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT p.uid FROM lms2.passwords p
       JOIN (${ACCOUNT_QUERY}) u ON u.uid = p.uid
       WHERE p.reset_token_hash = $1 AND p.reset_expires_at > now()
       FOR UPDATE OF p`,
      [digest],
    );
    if (!result.rowCount) throw resetError(INVALID_LINK);
    const uid = result.rows[0].uid;
    await client.query(
      `UPDATE lms2.passwords SET pwd = $1, version = now(),
       reset_token_hash = NULL, reset_expires_at = NULL WHERE uid = $2`,
      [passwordHash, uid],
    );
    await client.query('DELETE FROM lms2.sessions WHERE uid = $1', [uid]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function rateLimit(maximum, now) {
  const requests = new Map();
  return (req, res, next) => {
    const timestamp = now();
    for (const [ip, entry] of requests) if (entry.until <= timestamp) requests.delete(ip);
    const entry = requests.get(req.ip) || { count: 0, until: timestamp + 15 * 60 * 1000 };
    if (entry.count >= maximum) {
      res.set('Retry-After', String(Math.ceil((entry.until - timestamp) / 1000)));
      return res.status(429).json({ error: '申請或嘗試次數過多，請稍後再試。' });
    }
    entry.count++;
    requests.set(req.ip, entry);
    next();
  };
}

export function createPasswordResetRouter({ database, mailer, now, logger }) {
  const router = Router();
  router.post('/forgot-password', rateLimit(5, now), (req, res) => {
    const value = req.body?.email;
    if (
      typeof value !== 'string' ||
      value.trim().length > 100 ||
      !/^[^\s@]+@[^\s@]+$/.test(value.trim())
    ) {
      return res.status(400).json({ error: '請輸入有效的電郵地址。' });
    }
    if (!mailer) return res.status(503).json({ error: '目前無法寄送重設郵件，請稍後再試。' });
    // SMTP runs after the same response for existing and unknown accounts.
    res.status(202).json({ message: REQUEST_MESSAGE });
    requestPasswordReset(database, value.trim().toLowerCase(), mailer).catch((error) => {
      logger.error('Password reset request failed:', error.code || error.name);
    });
  });
  const attempts = rateLimit(20, now);
  router.get('/reset-password', attempts, async (req, res) => {
    await validateResetToken(database, req.query.token);
    res.json({ valid: true });
  });
  router.post('/reset-password', attempts, async (req, res) => {
    await resetPassword(database, req.body?.token, req.body?.newPassword);
    res.json({ message: '密碼已重設，請使用新密碼重新登入。' });
  });
  return router;
}
