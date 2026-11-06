import { hashPassword, verifyPassword } from './auth.js';

// A shared read shape keeps the HTTP response unchanged. Roles come from the
// source table, not from a stored PermissionRole or a browser-supplied value.
export const ACCOUNT_QUERY = `
  SELECT uid, uname, fname, lname, email, phone, location, 1 AS role
  FROM lms2.customers
  UNION ALL
  SELECT uid, sname AS uname, fname, lname, email, phone, location, 2 AS role
  FROM lms2.staff
  UNION ALL
  SELECT uid, aname AS uname, fname, lname, email, phone, location, 3 AS role
  FROM lms2.admins`;

export const USER_COLUMNS =
  'u.uid, u.uname, u.fname, u.lname, u.email, u.phone, u.location, u.role';

const ACCOUNT_TABLES = {
  1: { table: 'lms2.customers', nameColumn: 'uname' },
  2: { table: 'lms2.staff', nameColumn: 'sname' },
  3: { table: 'lms2.admins', nameColumn: 'aname' },
};

export function publicUser(row) {
  return {
    id: row.uid,
    name: row.uname,
    familyName: row.fname,
    givenName: row.lname,
    email: row.email,
    phone: row.phone,
    location: row.location || '',
    role: Number(row.role),
    roleName: { 1: 'Customer', 2: 'Driver', 3: 'Admin' }[row.role],
  };
}

function validationError(message, status = 400) {
  return Object.assign(new Error(message), { status, publicMessage: message });
}

// These limits match all three lms2 account tables.
export function readProfile(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError('請填寫有效的個人資料。');
  }
  const fields = [
    ['username', '登入名稱', 20, true],
    ['familyName', '姓氏', 10, true],
    ['givenName', '名字', 20, true],
    ['email', '電郵', 100, true],
    ['phone', '電話', 18, true],
    ['location', '通訊地址', 100, false],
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
      `INSERT INTO lms2.customers
         (uname, fname, lname, email, phone, location)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING uid, uname, fname, lname, email, phone, location, 1 AS role`,
      [
        profile.username,
        profile.familyName,
        profile.givenName,
        profile.email,
        profile.phone,
        profile.location || null,
      ],
    );
    // The database generates the prefixed UID; the deferred FK is checked at COMMIT.
    await client.query('INSERT INTO lms2.passwords (uid, pwd) VALUES ($1, $2)', [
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

export async function updateProfile(database, user, profile) {
  const account = ACCOUNT_TABLES[user.role];
  if (!account) {
    throw validationError('帳戶角色無效，請重新登入。', 401);
  }

  // Identifiers come only from this fixed mapping of the authenticated role.
  const result = await database.query(
    `UPDATE ${account.table}
     SET ${account.nameColumn} = $1, fname = $2, lname = $3, email = $4, phone = $5, location = $6
     WHERE uid = $7
     RETURNING uid, ${account.nameColumn} AS uname, fname, lname, email, phone, location,
       ${Number(user.role)} AS role`,
    [
      profile.username,
      profile.familyName,
      profile.givenName,
      profile.email,
      profile.phone,
      profile.location || null,
      user.uid,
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
      `SELECT p.pwd FROM lms2.passwords p
       JOIN (${ACCOUNT_QUERY}) u ON u.uid = p.uid
       WHERE p.uid = $1
       FOR UPDATE OF p`,
      [uid],
    );
    const storedHash = result.rows[0]?.pwd;
    if (!storedHash || !(await verifyPassword(currentPassword, storedHash))) {
      throw validationError('目前密碼不正確。');
    }

    await client.query('UPDATE lms2.passwords SET pwd = $1, version = now() WHERE uid = $2', [
      await hashPassword(newPassword),
      uid,
    ]);
    // Changing a password invalidates all sessions, including this browser.
    await client.query('DELETE FROM lms2.sessions WHERE uid = $1', [uid]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
