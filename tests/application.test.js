import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/application.js';
import { hashPassword, tokenHash } from '../src/auth.js';

const password = 'Test-password-123';
const passwordHash = await hashPassword(password);

// This test double records transactions; it never opens a real database connection.
function createTestDatabase() {
  const database = {
    users: [
      {
        uid: '1',
        uname: 'Test Admin',
        fname: 'Test',
        lname: 'Admin',
        phone: '12345678',
        location: '',
        email: 'admin@example.com',
        permission_role: 3,
        password_hash: passwordHash,
        active: true,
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

      if (sql.includes('JOIN lms.passwords')) {
        const rows = database.users.filter(
          (user) => user.active && user.uname.toLowerCase() === parameters[0].toLowerCase(),
        );
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('FROM lms.sessions s')) {
        const session = database.sessions.get(parameters[0]);
        const user =
          session && session.expiresAt > Date.now()
            ? database.users.find((user) => user.uid === session.uid && user.active)
            : null;
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }

      if (sql.startsWith('DELETE FROM lms.sessions')) {
        database.sessions.delete(parameters[0]);
        return { rowCount: 1, rows: [] };
      }

      throw new Error('Unexpected query in test');
    },
    async connect() {
      let pendingSessions;

      return {
        async query(sql, parameters = []) {
          if (sql === 'BEGIN') {
            pendingSessions = new Map(database.sessions);
            database.transactions.push('BEGIN');
          } else if (sql.startsWith('DELETE FROM lms.sessions')) {
            for (const [hash, session] of pendingSessions) {
              if (session.expiresAt <= Date.now() || hash === parameters[0]) {
                pendingSessions.delete(hash);
              }
            }
          } else if (sql.includes('INSERT INTO lms.sessions')) {
            if (database.failSessionInsert) {
              throw new Error('Session insert failed');
            }
            pendingSessions.set(parameters[0], {
              uid: parameters[1],
              expiresAt: Date.now() + 8 * 60 * 60 * 1000,
            });
          } else if (sql === 'COMMIT') {
            database.sessions = pendingSessions;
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
    id: '1',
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

test('wrong password, unknown account and inactive account cannot log in', async (t) => {
  const { post, database } = await startServer(t);
  for (const credentials of [
    { username: 'Test Admin', password: 'wrong' },
    { username: 'missing-user', password },
  ]) {
    const response = await post('/api/login', credentials);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, '登入名稱或密碼不正確。');
  }
  database.users[0].active = false;
  const inactive = await post('/api/login', { username: 'Test Admin', password });
  assert.equal(inactive.status, 401);
  assert.equal(database.sessions.size, 0);
});

test('normalises login name and takes the role from the database, not the request', async (t) => {
  const database = createTestDatabase();
  database.users[0].permission_role = 1;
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
  database.sessions.set('expired', { uid: '1', expiresAt: 0 });
  const replacement = await logIn(post, { Cookie: original.cookie });
  assert.notEqual(replacement.cookie, original.cookie);
  assert.equal(database.sessions.size, 1);
  assert.equal(
    (await fetch(baseUrl + '/api/me', { headers: { Cookie: original.cookie } })).status,
    401,
  );
});

test('expired sessions clear the stale cookie and disabled accounts lose access', async (t) => {
  const { baseUrl, post, database } = await startServer(t);
  const { cookie } = await logIn(post);
  for (const session of database.sessions.values()) {
    session.expiresAt = 0;
  }
  const response = await fetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('set-cookie'), /lms_session=;/);
  const activeSession = await logIn(post);
  database.users[0].active = false;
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
    '/profile',
    '/password',
    '/css/base.css',
    '/js/shared/api.js',
  ]) {
    assert.equal((await fetch(baseUrl + path)).status, 200);
  }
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
