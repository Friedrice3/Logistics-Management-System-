import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/application.js';
import { hashPassword, tokenHash } from '../src/auth.js';
import { readProfile } from '../src/users.js';

const password = 'Test-password-123';
const passwordHash = await hashPassword(password);

// This test double records transactions; it never opens a real database connection.
function createTestDatabase() {
  const database = {
    users: [
      {
        uid: 'A1',
        uname: 'Test Admin',
        fname: 'Test',
        lname: 'Admin',
        phone: '12345678',
        location: '',
        email: 'admin@example.com',
        role: 3,
        pwd: passwordHash,
      },
    ],
    sessions: new Map(),
    failQuery: false,
    failSessionInsert: false,
    transactions: [],
    async query(sql, parameters = []) {
      if (database.failQuery) {
        throw Object.assign(new Error('Private database details'), { code: 'ECONNRESET' });
      }

      if (sql.includes('FROM lms2.passwords p') && sql.includes('JOIN lms2.admins a')) {
        const user = database.users.find(
          (entry) => entry.uid === parameters[0] && entry.role === 3,
        );
        return { rows: user ? [{ pwd: user.pwd }] : [], rowCount: user ? 1 : 0 };
      }

      if (sql.includes('JOIN lms2.passwords')) {
        const rows = database.users.filter(
          (user) => user.uname.toLowerCase() === parameters[0].toLowerCase(),
        );
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('FROM lms2.sessions s')) {
        const session = database.sessions.get(parameters[0]);
        const user =
          session && session.expiresAt > Date.now()
            ? database.users.find((user) => user.uid === session.uid)
            : null;
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }

      if (sql.startsWith('DELETE FROM lms2.sessions')) {
        database.sessions.delete(parameters[0]);
        return { rowCount: 1, rows: [] };
      }

      if (sql.includes('FROM lms2.admins a')) {
        const rows = database.users
          .filter((user) => user.role === 3)
          .slice()
          .reverse()
          .map((user) => ({
            ...user,
            birth_date: user.birthDate || null,
            acccredate: user.createdAt || '2026-12-01T00:00:00.000Z',
          }));
        return { rows, rowCount: rows.length };
      }

      throw new Error('Unexpected query in test');
    },
    async connect() {
      let pendingSessions;
      let pendingUsers;
      let stagedAdmin;

      return {
        async query(sql, parameters = []) {
          if (sql === 'BEGIN') {
            pendingSessions = new Map(database.sessions);
            pendingUsers = database.users.map((entry) => ({ ...entry }));
            stagedAdmin = null;
            database.transactions.push('BEGIN');
          } else if (sql.includes('JOIN lms2.admins a ON a.uid = p.uid')) {
            const user = pendingUsers.find(
              (entry) => entry.uid === parameters[0] && entry.role === 3,
            );
            return { rows: user ? [{ pwd: user.pwd }] : [], rowCount: user ? 1 : 0 };
          } else if (sql.startsWith('SELECT pwd FROM lms2.passwords')) {
            const user = database.users.find((entry) => entry.uid === parameters[0]);
            return { rows: user ? [{ pwd: user.pwd }] : [], rowCount: user ? 1 : 0 };
          } else if (sql.includes('INSERT INTO lms2.admins')) {
            const adminCount = pendingUsers.filter((entry) => entry.role === 3).length;
            stagedAdmin = {
              uid: 'A' + (adminCount + 1),
              uname: parameters[0],
              fname: parameters[1],
              lname: parameters[2],
              email: parameters[3],
              phone: parameters[4],
              location: parameters[5] || '',
              birthDate: parameters[6] || null,
              createdAt: '2026-12-03T12:00:00.000Z',
              role: 3,
            };
            return {
              rowCount: 1,
              rows: [
                {
                  ...stagedAdmin,
                  birth_date: stagedAdmin.birthDate,
                  acccredate: stagedAdmin.createdAt,
                },
              ],
            };
          } else if (sql.startsWith('INSERT INTO lms2.passwords')) {
            stagedAdmin.pwd = parameters[1];
            pendingUsers.push(stagedAdmin);
          } else if (sql.startsWith('DELETE FROM lms2.sessions')) {
            for (const [hash, session] of pendingSessions) {
              if (session.expiresAt <= Date.now() || hash === parameters[0]) {
                pendingSessions.delete(hash);
              }
            }
          } else if (sql.includes('INSERT INTO lms2.sessions')) {
            if (database.failSessionInsert) {
              throw new Error('Session insert failed');
            }
            if (sql.includes('ON CONFLICT (uid)')) {
              for (const [hash, session] of pendingSessions) {
                if (session.uid === parameters[1]) pendingSessions.delete(hash);
              }
            }
            pendingSessions.set(parameters[0], {
              uid: parameters[1],
              expiresAt: Date.now() + 8 * 60 * 60 * 1000,
            });
          } else if (sql === 'COMMIT') {
            database.sessions = pendingSessions;
            database.users = pendingUsers;
            database.transactions.push('COMMIT');
          } else if (sql === 'ROLLBACK') {
            database.transactions.push('ROLLBACK');
          } else {
            throw new Error('Unexpected transaction query in test');
          }

          return { rowCount: 1, rows: [] };
        },
        release() {
          database.transactions.push('RELEASE');
        },
      };
    },
  };

  return database;
}

async function startServer(t, database = createTestDatabase(), options = {}) {
  const app = createApp({ database, logger: { error() {} }, ...options });
  const server = await new Promise((resolve, reject) => {
    const listening = app.listen(0, '127.0.0.1', (error) => {
      if (error) {
        reject(error);
      } else {
        resolve(listening);
      }
    });
  });

  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const post = (path, body = {}, headers = {}) =>
    fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  return { baseUrl, post, database };
}

async function logIn(post, extraHeaders = {}) {
  const response = await post('/api/login', { username: 'Test Admin', password }, extraHeaders);
  assert.equal(response.status, 200);
  return {
    user: (await response.json()).user,
    cookie: response.headers.get('set-cookie').split(';')[0],
    setCookie: response.headers.get('set-cookie'),
  };
}

test('login, restore and logout use a revocable HttpOnly session', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const { user, cookie, setCookie } = await logIn(post);
  assert.deepEqual(user, {
    id: 'A1',
    name: 'Test Admin',
    familyName: 'Test',
    givenName: 'Admin',
    phone: '12345678',
    location: '',
    email: 'admin@example.com',
    role: 3,
    roleName: 'Admin',
  });
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.equal(setCookie.includes('Secure'), false);
  const token = cookie.split('=')[1];
  assert.equal(database.sessions.has(token), false);
  assert.equal(database.sessions.has(tokenHash(token)), true);

  const restored = await fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).user, user);
  assert.equal(restored.headers.get('cache-control'), 'no-store');

  const loggedOut = await post('/api/logout', {}, { Cookie: cookie });
  assert.equal(loggedOut.status, 200);
  assert.equal(database.sessions.size, 0);
  assert.equal((await fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } })).status, 401);
});

test('successful logins do not consume the failed-login limit', async (t) => {
  const { post } = await startServer(t);
  for (let i = 0; i < 18; i++) {
    await logIn(post);
  }
});

test('failed logins are limited, include Retry-After and recover after the window', async (t) => {
  let clock = Date.now();
  const { post } = await startServer(t, undefined, { now: () => clock });
  for (let i = 0; i < 15; i++) {
    const response = await post('/api/login', { username: 'Test Admin', password: 'wrong' });
    assert.equal(response.status, 401);
  }
  const blocked = await post('/api/login', { username: 'Test Admin', password });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');
  clock += 15 * 60 * 1000 + 1;
  await logIn(post);
});

test('wrong password and unknown account cannot log in', async (t) => {
  const { post, database } = await startServer(t);
  for (const credentials of [
    { username: 'Test Admin', password: 'wrong' },
    { username: 'missing-user', password },
  ]) {
    const response = await post('/api/login', credentials);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, '登入名稱或密碼不正確。');
  }
  assert.equal(database.sessions.size, 0);
});

test('normalises login name and takes the role from the database, not the request', async (t) => {
  const database = createTestDatabase();
  database.users[0].uid = 'C1';
  database.users[0].role = 1;
  const { post } = await startServer(t, database);
  const response = await post('/api/login', {
    username: ' TEST ADMIN ',
    password,
    role: 3,
  });
  assert.equal(response.status, 200);
  const user = (await response.json()).user;
  assert.equal(user.role, 1);
  assert.equal(user.roleName, 'Customer');
});

test('viewing or creating drivers requires a signed-in Admin regardless of the submitted role', async (t) => {
  for (const role of [1, 2]) {
    const database = createTestDatabase();
    database.users[0].uid = role === 1 ? 'C1' : 'S1';
    database.users[0].role = role;
    const { baseUrl, post } = await startServer(t, database);
    assert.equal((await post('/api/admin/drivers', { role: 3 })).status, 401);
    assert.equal((await fetch(baseUrl + '/api/admin/drivers')).status, 401);
    const { cookie } = await logIn(post);
    const before = database.transactions.length;
    const denied = await post('/api/admin/drivers', { role: 3 }, { Cookie: cookie });
    assert.equal(denied.status, 403);
    assert.equal(
      (
        await fetch(baseUrl + '/api/admin/drivers', {
          headers: { Cookie: cookie },
        })
      ).status,
      403,
    );
    assert.equal(database.transactions.length, before);
  }
});

test('Admin driver creation rejects an unsupported delivery method before writing', async (t) => {
  const { post, database } = await startServer(t);
  const { cookie } = await logIn(post);
  const before = database.transactions.length;
  const response = await post(
    '/api/admin/drivers',
    {
      username: 'NewDriver',
      familyName: 'Test',
      givenName: 'Driver',
      email: 'driver@example.invalid',
      phone: '00000000',
      password,
      deliveryWay: 4,
    },
    { Cookie: cookie },
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /派件方式/);
  assert.equal(database.transactions.length, before);
});

test('session replacement rolls back if insertion fails', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const original = await logIn(post);
  database.failSessionInsert = true;
  const response = await post(
    '/api/login',
    { username: 'Test Admin', password },
    {
      Cookie: original.cookie,
    },
  );
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(database.transactions.slice(-3), ['BEGIN', 'ROLLBACK', 'RELEASE']);
  assert.equal(
    (await fetch(baseUrl + '/api/me', { headers: { Cookie: original.cookie } })).status,
    200,
  );
});

test('logging in rotates the current token and cleans up expired sessions', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const original = await logIn(post);
  database.sessions.set('expired', { uid: 'A2', expiresAt: 0 });
  const replacement = await logIn(post, { Cookie: original.cookie });
  assert.notEqual(replacement.cookie, original.cookie);
  assert.equal(database.sessions.size, 1);
  assert.equal(
    (await fetch(baseUrl + '/api/me', { headers: { Cookie: original.cookie } })).status,
    401,
  );
});

test('logging in without the previous cookie replaces the account session', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const original = await logIn(post);
  const replacement = await logIn(post);
  assert.notEqual(replacement.cookie, original.cookie);
  assert.equal(database.sessions.size, 1);

  const checkSession = (cookie) => fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
  assert.equal((await checkSession(original.cookie)).status, 401);
  assert.equal((await post('/api/logout', {}, { Cookie: original.cookie })).status, 200);
  assert.equal((await checkSession(replacement.cookie)).status, 200);
});

test('expired sessions clear the stale cookie and deleted accounts lose access', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const { cookie } = await logIn(post);
  for (const session of database.sessions.values()) {
    session.expiresAt = 0;
  }
  const response = await fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('set-cookie'), /lms_session=;/);
  const activeSession = await logIn(post);
  database.users.length = 0;
  assert.equal(
    (
      await fetch(baseUrl + '/api/me', {
        headers: { Cookie: activeSession.cookie },
      })
    ).status,
    401,
  );
});

test('database outages do not consume login attempts or leak connection details', async (t) => {
  const { post, database } = await startServer(t);
  database.failQuery = true;
  for (let i = 0; i < 16; i++) {
    const response = await post('/api/login', { username: 'Test Admin', password });
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error, '服務暫時無法使用，請稍後再試。');
  }
  database.failQuery = false;
  await logIn(post);
});

test('invalid inputs and cross-origin requests are rejected', async (t) => {
  const { baseUrl, post } = await startServer(t);
  assert.equal((await post('/api/login', {})).status, 400);
  assert.equal((await post('/api/login', { username: '', password })).status, 400);
  assert.equal(
    (await post('/api/login', { username: 'Test Admin', password: 'x'.repeat(257) })).status,
    400,
  );
  assert.equal((await post('/api/login', {}, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await post('/api/login', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);

  const malformed = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers.get('cache-control'), 'no-store');
  assert.ok(malformed.headers.get('content-security-policy'));
  assert.equal((await post('/api/login', { payload: 'x'.repeat(9000) })).status, 413);
});

test('only frontend assets are public and missing API routes return JSON', async (t) => {
  const { baseUrl } = await startServer(t);
  for (const path of [
    '/login',
    '/register',
    '/orders',
    '/drivers',
    '/admins',
    '/profile',
    '/password',
    '/css/base.css',
    '/js/shared/api.js',
    '/js/admins.js',
  ]) {
    assert.equal((await fetch(baseUrl + path)).status, 200);
  }
  const adminsNewRedirect = await fetch(baseUrl + '/admins/new', { redirect: 'manual' });
  assert.equal(adminsNewRedirect.status, 302);
  assert.equal(adminsNewRedirect.headers.get('location'), '/admins');
  for (const path of [
    '/.env',
    '/application.js',
    '/server.js',
    '/db.js',
    '/schema.sql',
    '/demo-app.js',
  ]) {
    assert.equal((await fetch(baseUrl + path)).status, 404);
  }
  const response = await fetch(baseUrl + '/api/missing');
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, '找不到此服務。');
});

test('secure deployments set the Secure session cookie', async (t) => {
  const { post } = await startServer(t, undefined, { secureCookies: true });
  const { setCookie } = await logIn(post);
  assert.match(setCookie, /; Secure/i);
});

test('healthz responds without requiring authentication', async (t) => {
  const { baseUrl } = await startServer(t);
  const response = await fetch(baseUrl + '/healthz');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true });
});

test('registration rate limit counts successful and duplicate attempts and enforces map bounds with trustProxy', async (t) => {
  let nextId = 1;
  const database = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('INSERT INTO lms2.customers')) {
            return {
              rowCount: 1,
              rows: [
                {
                  uid: 'C' + nextId++,
                  uname: 'cust_' + nextId,
                  fname: 'Chan',
                  lname: 'Ming',
                  email: `cust${nextId}@example.invalid`,
                  phone: '12345678',
                  location: null,
                },
              ],
            };
          }
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
    },
  };
  let clock = Date.now();
  const { post } = await startServer(t, database, {
    now: () => clock,
    trustProxy: true,
    rateLimitMaxEntries: 2,
  });
  const body = (index) => ({
    username: `cust_${index}`,
    familyName: 'Chan',
    givenName: 'Ming',
    email: `cust${index}@example.invalid`,
    phone: '12345678',
    password,
  });

  for (let i = 0; i < 10; i++) {
    const response = await post('/api/register', body(i), { 'X-Forwarded-For': '203.0.113.10' });
    assert.equal(response.status, 201);
  }
  const blocked = await post('/api/register', body(11), { 'X-Forwarded-For': '203.0.113.10' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');

  // A second distinct IP fits within maxEntries = 2, while a third is rejected when the map is full.
  assert.equal(
    (await post('/api/register', body(12), { 'X-Forwarded-For': '203.0.113.11' })).status,
    201,
  );
  assert.equal(
    (await post('/api/register', body(13), { 'X-Forwarded-For': '203.0.113.12' })).status,
    429,
  );

  clock += 15 * 60 * 1000 + 1;
  assert.equal(
    (await post('/api/register', body(14), { 'X-Forwarded-For': '203.0.113.12' })).status,
    201,
  );
});

test('non-login and non-email 23505 violations return a generic conflict message', async (t) => {
  const database = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('INSERT INTO lms2.customers')) {
            throw Object.assign(new Error('duplicate key'), {
              code: '23505',
              constraint: 'orders_puuid_key',
            });
          }
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
    },
  };
  const { post } = await startServer(t, database);
  const response = await post('/api/register', {
    username: 'dup_case',
    familyName: 'Chan',
    givenName: 'Ming',
    email: 'dup@example.invalid',
    phone: '12345678',
    password,
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, '提交的資料與現有紀錄重複，請重新確認。');
});

test('profile validation counts Unicode code points like PostgreSQL varchar limits', () => {
  const valid = readProfile({
    username: '😀'.repeat(20),
    familyName: '😀'.repeat(10),
    givenName: 'Ming',
    email: 'unicode@example.invalid',
    phone: '12345678',
  });
  assert.equal(valid.familyName, '😀'.repeat(10));
  assert.throws(
    () =>
      readProfile({
        username: 'unicode_user',
        familyName: '😀'.repeat(11),
        givenName: 'Ming',
        email: 'unicode@example.invalid',
        phone: '12345678',
      }),
    (error) => error.status === 400,
  );
});

test('viewing or creating admins requires a signed-in Admin', async (t) => {
  for (const role of [1, 2]) {
    const database = createTestDatabase();
    database.users[0].uid = role === 1 ? 'C1' : 'S1';
    database.users[0].role = role;
    const { baseUrl, post } = await startServer(t, database);
    assert.equal((await post('/api/admin/admins', { role: 3 })).status, 401);
    assert.equal((await fetch(baseUrl + '/api/admin/admins')).status, 401);
    const { cookie } = await logIn(post);
    const before = database.transactions.length;
    assert.equal((await post('/api/admin/admins', { role: 3 }, { Cookie: cookie })).status, 403);
    assert.equal(
      (await fetch(baseUrl + '/api/admin/admins', { headers: { Cookie: cookie } })).status,
      403,
    );
    assert.equal(database.transactions.length, before);
  }
});

test('creating an admin verifies current admin password, rate-limits failures, and allows independent sessions', async (t) => {
  let clock = Date.now();
  const { baseUrl, post, database } = await startServer(t, undefined, { now: () => clock });
  const { cookie: adminOneCookie } = await logIn(post);

  const basePayload = {
    username: 'second_admin',
    familyName: '李',
    givenName: '嘉欣',
    email: 'Second.Admin@example.invalid',
    phone: '93456789',
    birthDate: '1996-05-21',
    location: '九龍觀塘',
    password: 'Second-Admin-Pass-123',
  };

  // Pre-transaction validation rejects missing currentPassword or bad birthDate without opening a transaction.
  const txBeforeValidation = database.transactions.length;
  const missingCurrent = await post('/api/admin/admins', basePayload, { Cookie: adminOneCookie });
  assert.equal(missingCurrent.status, 400);
  assert.match((await missingCurrent.json()).error, /目前管理員密碼/);

  for (const birthDate of ['2026-02-30', '2099-12-31', '1899-12-31']) {
    const badBirthDate = await post(
      '/api/admin/admins',
      { ...basePayload, currentPassword: password, birthDate },
      { Cookie: adminOneCookie },
    );
    assert.equal(badBirthDate.status, 400);
    assert.match((await badBirthDate.json()).error, /生日/);
  }
  assert.equal(database.transactions.length, txBeforeValidation);

  // Wrong currentPassword is rejected before a transaction is opened, keeps A1 signed in,
  // and counts toward the brute-force rate limit.
  const txBeforeWrongPassword = database.transactions.length;
  for (let i = 0; i < 15; i++) {
    const wrong = await post(
      '/api/admin/admins',
      { ...basePayload, currentPassword: 'Wrong-Password-999' },
      { Cookie: adminOneCookie },
    );
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json()).error, '目前管理員密碼不正確。');
  }
  assert.equal(database.transactions.length, txBeforeWrongPassword);
  assert.equal(database.users.length, 1);

  const rateLimited = await post(
    '/api/admin/admins',
    { ...basePayload, currentPassword: password },
    { Cookie: adminOneCookie },
  );
  assert.equal(rateLimited.status, 429);

  // Advance window and create A2 with valid currentPassword.
  clock += 15 * 60 * 1000 + 1;
  const created = await post(
    '/api/admin/admins',
    { ...basePayload, currentPassword: password },
    { Cookie: adminOneCookie },
  );
  assert.equal(created.status, 201);
  const { user: createdAdmin } = await created.json();
  assert.equal(createdAdmin.id, 'A2');
  assert.equal(createdAdmin.name, 'second_admin');
  assert.equal(createdAdmin.email, 'second.admin@example.invalid');
  assert.equal(createdAdmin.role, 3);
  assert.equal(createdAdmin.birthDate, '1996-05-21');

  const listResponse = await fetch(baseUrl + '/api/admin/admins', {
    headers: { Cookie: adminOneCookie },
  });
  assert.equal(listResponse.status, 200);
  const { admins } = await listResponse.json();
  assert.deepEqual(
    admins.map((entry) => entry.id),
    ['A2', 'A1'],
  );

  // A2 logs in independently without invalidating A1's active session.
  const secondLogin = await post('/api/login', {
    username: 'second_admin',
    password: 'Second-Admin-Pass-123',
  });
  assert.equal(secondLogin.status, 200);
  const adminTwoCookie = secondLogin.headers.get('set-cookie').split(';')[0];
  assert.equal(
    (await fetch(baseUrl + '/api/me', { headers: { Cookie: adminOneCookie } })).status,
    200,
  );
  assert.equal(
    (await fetch(baseUrl + '/api/me', { headers: { Cookie: adminTwoCookie } })).status,
    200,
  );
});

test('admin creation rolls back when the verified password changes before locking', async (t) => {
  const database = createTestDatabase();
  const { post } = await startServer(t, database);
  const { cookie } = await logIn(post);
  const originalQuery = database.query;

  database.query = async (sql, parameters = []) => {
    const result = await originalQuery(sql, parameters);
    if (
      sql.includes('FROM lms2.passwords p') &&
      sql.includes('JOIN lms2.admins a') &&
      !sql.includes('FOR UPDATE')
    ) {
      database.users[0].pwd = await hashPassword('Changed-Password-456');
    }
    return result;
  };

  const response = await post(
    '/api/admin/admins',
    {
      username: 'second_admin',
      familyName: '李',
      givenName: '嘉欣',
      email: 'second.admin@example.invalid',
      phone: '93456789',
      birthDate: '1996-05-21',
      location: '九龍觀塘',
      password: 'Second-Admin-Pass-123',
      currentPassword: password,
    },
    { Cookie: cookie },
  );

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, '密碼已更新，請重新登入。');
  assert.equal(database.users.length, 1);
  assert.deepEqual(database.transactions.slice(-3), ['BEGIN', 'ROLLBACK', 'RELEASE']);
});

test('admin re-authentication rate limits are isolated per Admin account', async (t) => {
  let clock = Date.now();
  const database = createTestDatabase();
  database.users.push({
    uid: 'A2',
    uname: 'Second Admin',
    fname: 'Second',
    lname: 'Admin',
    phone: '87654321',
    location: '',
    email: 'second-admin@example.com',
    role: 3,
    pwd: passwordHash,
  });
  const { post } = await startServer(t, database, { now: () => clock });
  const { cookie: firstCookie } = await logIn(post);
  const secondLogin = await post('/api/login', { username: 'Second Admin', password });
  assert.equal(secondLogin.status, 200);
  const secondCookie = secondLogin.headers.get('set-cookie').split(';')[0];

  const payload = {
    username: 'third_admin',
    familyName: '王',
    givenName: '小明',
    email: 'third.admin@example.invalid',
    phone: '61234567',
    birthDate: '1990-01-01',
    location: '新界沙田',
    password: 'Third-Admin-Pass-123',
  };

  for (let i = 0; i < 15; i++) {
    const wrong = await post(
      '/api/admin/admins',
      { ...payload, currentPassword: 'Wrong-Password-999' },
      { Cookie: firstCookie },
    );
    assert.equal(wrong.status, 403);
  }

  const blocked = await post(
    '/api/admin/admins',
    { ...payload, currentPassword: password },
    { Cookie: firstCookie },
  );
  assert.equal(blocked.status, 429);

  // The second Admin shares the same IP but has an independent limiter key.
  const otherAdminWrong = await post(
    '/api/admin/admins',
    { ...payload, currentPassword: 'Wrong-Password-999' },
    { Cookie: secondCookie },
  );
  assert.equal(otherAdminWrong.status, 403);
  assert.equal((await otherAdminWrong.json()).error, '目前管理員密碼不正確。');

  const created = await post(
    '/api/admin/admins',
    { ...payload, currentPassword: password },
    { Cookie: secondCookie },
  );
  assert.equal(created.status, 201);
});
