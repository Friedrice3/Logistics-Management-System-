import { hashPassword, verifyPassword } from './auth.js';

export const USER_COLUMNS =
  'u.uid, u.uname, u.fname, u.lname, u.email, u.phone, u.location, u.permission_role';

export function publicUser(row) {
  return {
    id: row.uid,
    name: row.uname,
    familyName: row.fname,
    givenName: row.lname,
    email: row.email,
    phone: row.phone,
    location: row.location || '',
    role: Number(row.permission_role),
    roleName: { 1: 'Customer', 2: 'Driver', 3: 'Admin' }[row.permission_role],
  };
}

function validationError(message, status = 400) {
  return Object.assign(new Error(message), { status, publicMessage: message });
}

// These limits match the existing lms.users columns; no new personal-data fields.
export function readProfile(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError('請填寫有效的個人資料。');
  }
  const fields = [
    ['username', '登入名稱', 20, true],
    ['familyName', '姓氏', 50, true],
    ['givenName', '名字', 50, true],
    ['email', '電郵', 100, true],
    ['phone', '電話', 18, true],
    ['location', '通訊地址', 240, false],
  ];
  const profile = {};

  for (const [key, label, limit, required] of fields) {
    const value = body[key] === undefined && !required ? '' : body[key];
    if (typeof value !== 'string' || value.trim().length > limit) {
      throw validationError(label + '最多 ' + limit + ' 字。');
    }
    profile[key] = value.trim();
    if (required && !profile[key]) {
      throw validationError('請填寫' + label + '。');
    }
  }

  if (!/^[^\s@]+@[^\s@]+$/.test(profile.email)) {
    throw validationError('請輸入有效的電郵地址。');
  }

  profile.email = profile.email.toLowerCase();
  return profile;
}

export function validateNewPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw validationError('密碼須為 12 至 256 字元。');
  }
}

export async function createCustomer(database, profile, password) {
  validateNewPassword(password);
  const passwordHash = await hashPassword(password);
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO lms.users AS u
         (uname, fname, lname, email, phone, location, permission_role)
       VALUES ($1, $2, $3, $4, $5, $6, 1)
       RETURNING ${USER_COLUMNS}`,
      [
        profile.username,
        profile.familyName,
        profile.givenName,
        profile.email,
        profile.phone,
        profile.location || null,
      ],
    );
    await client.query('INSERT INTO lms.passwords (uid, password_hash) VALUES ($1, $2)', [
      result.rows[0].uid,
      passwordHash,
    ]);
    await client.query('COMMIT');
    return publicUser(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateProfile(database, uid, profile) {
  const result = await database.query(
    `UPDATE lms.users AS u
     SET uname = $1, fname = $2, lname = $3, email = $4, phone = $5, location = $6
     WHERE uid = $7 AND active = true
     RETURNING ${USER_COLUMNS}`,
    [
      profile.username,
      profile.familyName,
      profile.givenName,
      profile.email,
      profile.phone,
      profile.location || null,
      uid,
    ],
  );
  if (!result.rowCount) {
    throw validationError('登入已過期，請重新登入。', 401);
  }
  return publicUser(result.rows[0]);
}

export async function changePassword(database, uid, currentPassword, newPassword) {
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 256) {
    throw validationError('請輸入目前密碼。');
  }
  validateNewPassword(newPassword);
  if (currentPassword === newPassword) {
    throw validationError('新密碼須與目前密碼不同。');
  }

  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT p.password_hash FROM lms.passwords p
       JOIN lms.users u ON u.uid = p.uid
       WHERE p.uid = $1 AND u.active = true
       FOR UPDATE OF p, u`,
      [uid],
    );
    const storedHash = result.rows[0]?.password_hash;
    if (!storedHash || !(await verifyPassword(currentPassword, storedHash))) {
      throw validationError('目前密碼不正確。');
    }

    await client.query(
      'UPDATE lms.passwords SET password_hash = $1, changed_at = now() WHERE uid = $2',
      [await hashPassword(newPassword), uid],
    );
    // Changing a password invalidates all sessions, including this browser.
    await client.query('DELETE FROM lms.sessions WHERE uid = $1', [uid]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
