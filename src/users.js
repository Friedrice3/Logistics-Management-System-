import { hashPassword, verifyPassword } from './auth.js';
import { DRIVER_ORDER_LIMIT, codePointLength } from './order-validation.js';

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
    if (typeof value !== 'string' || codePointLength(value.trim()) > limit) {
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

async function createAccount(database, profile, password, role, deliveryWay, birthDate) {
  validateNewPassword(password);
  const account = ACCOUNT_TABLES[role];
  const isDriver = role === 2;
  const passwordHash = await hashPassword(password);
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO ${account.table}
         (${account.nameColumn}, fname, lname, email, phone, location${isDriver ? ', deliveryway, bod' : ''})
       VALUES ($1, $2, $3, $4, $5, $6${isDriver ? ', $7, $8' : ''})
       RETURNING uid, ${account.nameColumn} AS uname, fname, lname, email, phone, location`,
      [
        profile.username,
        profile.familyName,
        profile.givenName,
        profile.email,
        profile.phone,
        profile.location || null,
        ...(isDriver ? [deliveryWay, birthDate] : []),
      ],
    );
    // The database generates the prefixed UID; the deferred FK is checked at COMMIT.
    await client.query('INSERT INTO lms2.passwords (uid, pwd) VALUES ($1, $2)', [
      result.rows[0].uid,
      passwordHash,
    ]);
    await client.query('COMMIT');
    return publicUser({ ...result.rows[0], role });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function parseOptionalBirthDate(birthDate = '') {
  if (birthDate === undefined || birthDate === '' || birthDate === null) {
    return null;
  }
  const parsed =
    typeof birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(birthDate)
      ? new Date(birthDate + 'T00:00:00Z')
      : null;
  const today = new Date().toISOString().slice(0, 10);
  if (
    !parsed ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.getUTCFullYear() < 1900 ||
    parsed.toISOString().slice(0, 10) !== birthDate ||
    birthDate > today
  ) {
    throw validationError('請輸入有效的生日。');
  }
  return birthDate;
}

export function createCustomer(database, profile, password) {
  return createAccount(database, profile, password, 1);
}

export async function createDriver(database, profile, password, deliveryWay = 1, birthDate = '') {
  const way =
    typeof deliveryWay === 'string' && /^[123]$/.test(deliveryWay)
      ? Number(deliveryWay)
      : deliveryWay;
  if (![1, 2, 3].includes(way)) {
    throw validationError('請選擇有效的派件方式。');
  }
  const birthday = parseOptionalBirthDate(birthDate);
  const user = await createAccount(database, profile, password, 2, way, birthday);
  return { ...user, deliveryWay: way };
}

export async function createAdmin(
  database,
  actorUid,
  currentPassword,
  profile,
  password,
  birthDate = '',
) {
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 256) {
    throw validationError('請輸入目前管理員密碼。');
  }
  validateNewPassword(password);
  const birthday = parseOptionalBirthDate(birthDate);

  // Verify the current Admin outside the transaction so a wrong password costs
  // neither a new scrypt hash nor a pooled connection holding a row lock.
  const verifiedActor = await database.query(
    `SELECT p.pwd
     FROM lms2.passwords p
     JOIN lms2.admins a ON a.uid = p.uid
     WHERE p.uid = $1`,
    [actorUid],
  );
  const actorHash = verifiedActor.rows[0]?.pwd;
  if (!actorHash) {
    throw validationError('登入已過期，請重新登入。', 401);
  }
  if (!(await verifyPassword(currentPassword, actorHash))) {
    throw validationError('目前管理員密碼不正確。', 403);
  }

  const passwordHash = await hashPassword(password);
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    const currentActor = await client.query(
      `SELECT p.pwd
       FROM lms2.passwords p
       JOIN lms2.admins a ON a.uid = p.uid
       WHERE p.uid = $1
       FOR UPDATE OF p`,
      [actorUid],
    );
    const currentHash = currentActor.rows[0]?.pwd;
    if (!currentHash || currentHash !== actorHash) {
      throw validationError('密碼已更新，請重新登入。', 401);
    }

    const result = await client.query(
      `INSERT INTO lms2.admins (aname, fname, lname, email, phone, location, bod)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING uid, aname AS uname, fname, lname, email, phone, location,
         to_char(bod, 'YYYY-MM-DD') AS birth_date, acccredate`,
      [
        profile.username,
        profile.familyName,
        profile.givenName,
        profile.email,
        profile.phone,
        profile.location || null,
        birthday,
      ],
    );
    await client.query('INSERT INTO lms2.passwords (uid, pwd) VALUES ($1, $2)', [
      result.rows[0].uid,
      passwordHash,
    ]);
    await client.query('COMMIT');
    return {
      ...publicUser({ ...result.rows[0], role: 3 }),
      birthDate: result.rows[0].birth_date,
      createdAt: result.rows[0].acccredate,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listAdmins(database) {
  const result = await database.query(
    `SELECT a.uid, a.aname AS uname, a.fname, a.lname, a.email, a.phone,
       a.location, to_char(a.bod, 'YYYY-MM-DD') AS birth_date, a.acccredate
     FROM lms2.admins a
     ORDER BY a.acccredate DESC, a.uid DESC`,
  );
  return result.rows.map((row) => ({
    ...publicUser({ ...row, role: 3 }),
    birthDate: row.birth_date,
    createdAt: row.acccredate,
  }));
}

export async function listDrivers(database) {
  const result = await database.query(
    `SELECT s.uid, s.sname AS uname, s.fname, s.lname, s.email, s.phone,
       s.location, s.deliveryway, to_char(s.bod, 'YYYY-MM-DD') AS birth_date,
       s.acccredate, count(o.oid)::integer AS active_order_count
     FROM lms2.staff s
     LEFT JOIN lms2.orders o ON o.duid = s.uid AND o.status IN (2, 3)
     GROUP BY s.uid
     ORDER BY s.acccredate DESC, s.uid DESC`,
  );
  return result.rows.map((row) => ({
    ...publicUser({ ...row, role: 2 }),
    deliveryWay: Number(row.deliveryway),
    birthDate: row.birth_date,
    createdAt: row.acccredate,
    activeOrderCount: Number(row.active_order_count),
    orderLimit: DRIVER_ORDER_LIMIT,
    isAvailable: Number(row.active_order_count) < DRIVER_ORDER_LIMIT,
  }));
}

export async function updateProfile(database, user, profile) {
  const account = ACCOUNT_TABLES[user.role];
  if (!account) {
    throw validationError('帳戶角色無效，請重新登入。', 401);
  }

  // Identifiers come only from this fixed mapping of the authenticated role.
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT uid FROM lms2.passwords WHERE uid = $1 FOR UPDATE', [user.uid]);
    const result = await client.query(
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
    await client.query(
      'UPDATE lms2.passwords SET reset_token_hash = NULL, reset_expires_at = NULL WHERE uid = $1',
      [user.uid],
    );
    await client.query('COMMIT');
    return publicUser(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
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

    await client.query(
      'UPDATE lms2.passwords SET pwd = $1, version = now(), reset_token_hash = NULL, reset_expires_at = NULL WHERE uid = $2',
      [await hashPassword(newPassword), uid],
    );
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
