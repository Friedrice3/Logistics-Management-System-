import express from 'express';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword, verifyPassword, tokenHash } from './auth.js';
import { createDeliveryRouter } from './delivery-routes.js';
import { createOrderRouter } from './order-routes.js';
import { createPasswordResetRouter } from './password-reset.js';
import {
  ACCOUNT_QUERY,
  USER_COLUMNS,
  publicUser,
  readProfile,
  createCustomer,
  createDriver,
  listDrivers,
  updateProfile,
  changePassword,
} from './users.js';

const SESSION_HOURS = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 15;
const COOKIE_NAME = 'lms_session';
const ROLE_NAMES = { 1: 'Customer', 2: 'Driver', 3: 'Admin' };
const publicRoot = fileURLToPath(new URL('../public/', import.meta.url));
const pagesRoot = fileURLToPath(new URL('../public/pages/', import.meta.url));
const PAGE_FILES = {
  '/login': 'login.html',
  '/register': 'register.html',
  '/orders': 'orders.html',
  '/routes': 'routes.html',
  '/profile': 'profile.html',
  '/password': 'password.html',
  '/drivers': 'drivers.html',
  '/forgot-password': 'forgot-password.html',
  '/reset-password': 'reset-password.html',
};

// Unknown accounts still perform password hashing to avoid a fast-path response.
const dummyHash = hashPassword(randomBytes(32).toString('hex'));

function getSessionToken(request) {
  const cookies = request.headers.cookie || '';
  const match = cookies.match(/(?:^|;\s*)lms_session=([a-f0-9]{64})(?:;|$)/);
  return match?.[1];
}

function validCredentials(username, password) {
  return (
    typeof username === 'string' &&
    username.trim().length > 0 &&
    username.trim().length <= 20 &&
    typeof password === 'string' &&
    password.length > 0 &&
    password.length <= 256
  );
}

function loginLimiter(now) {
  const attempts = new Map();

  return (request, response, next) => {
    const timestamp = now();

    for (const [key, entry] of attempts) {
      if (entry.expiresAt <= timestamp) {
        attempts.delete(key);
      }
    }

    const key = request.ip;
    const entry = attempts.get(key) || {
      count: 0,
      expiresAt: timestamp + LOGIN_WINDOW_MS,
    };

    if (entry.count >= MAX_FAILED_LOGINS) {
      response.set('Retry-After', String(Math.ceil((entry.expiresAt - timestamp) / 1000)));
      return response
        .status(429)
        .json({ error: 'Too many failed login attempts. Please try again later.' });
    }

    // Reserve an attempt before awaiting the database to also limit concurrent requests.
    entry.count += 1;
    attempts.set(key, entry);
    response.on('finish', () => {
      if (![400, 401].includes(response.statusCode)) {
        entry.count = Math.max(0, entry.count - 1);
      }
    });
    next();
  };
}

async function replaceSession(database, uid, previousToken, newToken, verifiedPasswordHash) {
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    const password = await client.query(
      'SELECT pwd FROM lms2.passwords WHERE uid = $1 FOR UPDATE',
      [uid],
    );
    if (password.rows[0]?.pwd !== verifiedPasswordHash) {
      throw Object.assign(new Error('Password changed during login'), {
        status: 401,
        publicMessage: '密碼已更新，請使用新密碼登入。',
      });
    }
    await client.query('DELETE FROM lms2.sessions WHERE expiretime <= now() OR tokenhash = $1', [
      previousToken ? tokenHash(previousToken) : null,
    ]);
    await client.query(
      `INSERT INTO lms2.sessions (tokenhash, uid, expiretime)
       VALUES ($1, $2, now() + interval '8 hours')
       ON CONFLICT (uid) DO UPDATE
       SET tokenhash = EXCLUDED.tokenhash, expiretime = EXCLUDED.expiretime`,
      [tokenHash(newToken), uid],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// The database is injected so HTTP behavior can be tested without writing to Supabase.
export function createApp({
  database,
  secureCookies = false,
  now = Date.now,
  logger = console,
  mailer = null,
  deliveryPlanner,
  locationGeocoder,
}) {
  const app = express();
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'strict',
    secure: secureCookies,
    path: '/',
  };

  app.disable('x-powered-by');
  app.use((request, response, next) => {
    response.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'",
    });

    if (request.path === '/routes') {
      response.set(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: https://services.arcgisonline.com; frame-ancestors 'none'; form-action 'self'",
      );
    }

    if (request.path.startsWith('/api/')) {
      response.set('Cache-Control', 'no-store');
    }
    if (request.path === '/reset-password' || request.path === '/api/reset-password') {
      response.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    }

    next();
  });

  // Only accept same-origin JSON writes; never enable cross-origin access here.
  app.use('/api', (request, response, next) => {
    if (request.method !== 'POST') {
      return next();
    }

    const origin = request.get('origin');
    const expectedOrigin = request.protocol + '://' + request.get('host');

    if (request.get('sec-fetch-site') === 'cross-site' || (origin && origin !== expectedOrigin)) {
      return response.status(403).json({ error: '請從本站頁面提交。' });
    }

    if (!request.is('application/json')) {
      return response.status(415).json({ error: '請使用 JSON 格式提交。' });
    }

    next();
  });

  app.use(express.json({ limit: '8kb' }));
  app.use('/api', createPasswordResetRouter({ database, mailer, now, logger }));

  app.post('/api/login', loginLimiter(now), async (request, response) => {
    const { username, password } = request.body || {};

    if (!validCredentials(username, password)) {
      return response.status(400).json({ error: '請輸入登入名稱及密碼。' });
    }

    const result = await database.query(
      `SELECT ${USER_COLUMNS}, p.pwd
       FROM (${ACCOUNT_QUERY}) u
       JOIN lms2.passwords p ON p.uid = u.uid
       WHERE lower(u.uname) = lower($1)`,
      [username.trim()],
    );
    const user = result.rows[0];
    const valid = await verifyPassword(password, user?.pwd || (await dummyHash));

    if (!user || !valid) {
      return response.status(401).json({ error: '登入名稱或密碼不正確。' });
    }

    if (!ROLE_NAMES[user.role]) {
      return response.status(403).json({ error: '帳戶角色無效，請聯絡管理員。' });
    }

    const token = randomBytes(32).toString('hex');
    await replaceSession(database, user.uid, getSessionToken(request), token, user.pwd);

    response.cookie(COOKIE_NAME, token, {
      ...cookieOptions,
      maxAge: SESSION_HOURS * 60 * 60 * 1000,
    });
    response.json({ user: publicUser(user) });
  });

  app.post('/api/register', loginLimiter(now), async (request, response) => {
    const profile = readProfile(request.body);
    const user = await createCustomer(database, profile, request.body.password);
    response.status(201).json({ user });
  });

  async function requireUser(request, response, next) {
    const token = getSessionToken(request);

    if (!token) {
      return response.status(401).json({ error: '請先登入。' });
    }

    const result = await database.query(
      `SELECT ${USER_COLUMNS}
       FROM lms2.sessions s
       JOIN (${ACCOUNT_QUERY}) u ON u.uid = s.uid
       WHERE s.tokenhash = $1 AND s.expiretime > now()`,
      [tokenHash(token)],
    );

    if (!result.rowCount) {
      response.clearCookie(COOKIE_NAME, cookieOptions);
      return response.status(401).json({ error: '登入已過期，請重新登入。' });
    }

    request.user = result.rows[0];
    next();
  }

  app.get('/api/me', requireUser, (request, response) => {
    response.json({ user: publicUser(request.user) });
  });

  app.use('/api/orders', createOrderRouter({ database, requireUser }));
  app.use(
    '/api/delivery',
    createDeliveryRouter({
      database,
      requireUser,
      planner: deliveryPlanner,
      geocoder: locationGeocoder,
    }),
  );

  function requireAdmin(request, response, next) {
    // Always check the current database-backed session, never a submitted role.
    if (request.user.role !== 3) {
      return response.status(403).json({ error: '只有管理員可以管理送貨員名單。' });
    }
    next();
  }

  app.get('/api/admin/drivers', requireUser, requireAdmin, async (request, response) => {
    response.json({ drivers: await listDrivers(database) });
  });

  app.post('/api/admin/drivers', requireUser, requireAdmin, async (request, response) => {
    const profile = readProfile(request.body);
    const user = await createDriver(
      database,
      profile,
      request.body.password,
      request.body.deliveryWay,
      request.body.birthDate,
    );
    response.status(201).json({ user });
  });

  app.post('/api/me/profile', requireUser, async (request, response) => {
    const profile = readProfile(request.body);
    const user = await updateProfile(database, request.user, profile);
    response.json({ user });
  });

  app.post('/api/me/password', requireUser, loginLimiter(now), async (request, response) => {
    const { currentPassword, newPassword } = request.body || {};
    await changePassword(database, request.user.uid, currentPassword, newPassword);
    response.clearCookie(COOKIE_NAME, cookieOptions);
    response.json({ ok: true });
  });

  app.post('/api/logout', async (request, response) => {
    const token = getSessionToken(request);

    if (token) {
      await database.query('DELETE FROM lms2.sessions WHERE tokenhash = $1', [tokenHash(token)]);
    }

    response.clearCookie(COOKIE_NAME, cookieOptions);
    response.json({ ok: true });
  });

  // Only frontend folders are public; server code, .env and certs stay private.
  app.get('/drivers/new', (request, response) => response.redirect('/drivers'));

  app.use(
    '/vendor/leaflet',
    express.static(fileURLToPath(new URL('../node_modules/leaflet/dist/', import.meta.url)), {
      index: false,
      dotfiles: 'deny',
    }),
  );
  app.use('/css', express.static(publicRoot + '/css', { index: false, dotfiles: 'deny' }));
  app.use('/js', express.static(publicRoot + '/js', { index: false, dotfiles: 'deny' }));

  for (const [route, file] of Object.entries(PAGE_FILES)) {
    app.get(route, (request, response) => {
      response.sendFile(file, { root: pagesRoot });
    });
  }

  app.get(['/', '/main.html'], (request, response) => {
    response.redirect('/login');
  });

  app.use('/api', (request, response) => {
    response.status(404).json({ error: '找不到此服務。' });
  });

  app.use((error, request, response, next) => {
    if (error.publicMessage) {
      return response.status(error.status).json({ error: error.publicMessage });
    }

    if (error.code === '23505') {
      const loginConstraints = [
        'account_login_name_unique',
        'customers_uname_lower_unique',
        'admins_aname_lower_unique',
        'staff_sname_lower_unique',
      ];
      const message = loginConstraints.includes(error.constraint)
        ? '此登入名稱已被使用，請使用其他名稱。'
        : '此電郵已被使用，請使用其他電郵。';
      return response.status(409).json({ error: message });
    }

    const clientErrors = {
      'entity.parse.failed': { status: 400, message: '無效的 JSON 請求。' },
      'entity.too.large': { status: 413, message: '提交的資料過大。' },
    };
    const clientError = clientErrors[error.type];

    if (clientError) {
      return response.status(clientError.status).json({ error: clientError.message });
    }

    // Never send connection details, queries or passwords to the browser.
    logger.error('Request failed:', error.code || error.name);
    response.status(500).json({ error: '服務暫時無法使用，請稍後再試。' });
  });

  return app;
}
