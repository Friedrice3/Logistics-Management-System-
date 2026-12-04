import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/application.js';
import { hashPassword } from '../src/auth.js';
import {
  MAX_PHOTO_BYTES,
  createMemoryPhotoStorage,
  createPhotoStorage,
  detectImageMimeType,
} from '../src/storage.js';
import { fitDimensions, formatPhotoSize } from '../public/js/shared/photos.js';

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

const password = 'Photo-Test-Password-123';
const passwordHash = await hashPassword(password);

function createPhotoTestDatabase() {
  const users = [
    {
      uid: 'A1',
      uname: 'admin1',
      fname: 'Admin',
      lname: 'One',
      email: 'a1@example.invalid',
      phone: '90000001',
      location: '',
      role: 3,
      pwd: passwordHash,
    },
    {
      uid: 'S1',
      uname: 'driver1',
      fname: 'Chan',
      lname: 'Driver',
      email: 's1@example.invalid',
      phone: '90000002',
      location: '',
      role: 2,
      pwd: passwordHash,
    },
    {
      uid: 'C1',
      uname: 'customer1',
      fname: 'Lee',
      lname: 'One',
      email: 'c1@example.invalid',
      phone: '90000003',
      location: '',
      role: 1,
      pwd: passwordHash,
    },
    {
      uid: 'C2',
      uname: 'customer2',
      fname: 'Wong',
      lname: 'Two',
      email: 'c2@example.invalid',
      phone: '90000004',
      location: '',
      role: 1,
      pwd: passwordHash,
    },
  ];
  const orders = new Map([
    ['10', { oid: '10', cuid: 'C1', duid: 'S1', status: 4 }],
    ['11', { oid: '11', cuid: 'C1', duid: 'S1', status: 3 }],
  ]);
  const photos = [];
  const sessions = new Map();

  return {
    users,
    orders,
    photos,
    sessions,
    failPhotoInsert: false,
    async query(sql, parameters = []) {
      if (sql.includes('JOIN lms2.passwords')) {
        const rows = users.filter((u) => u.uname.toLowerCase() === parameters[0].toLowerCase());
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM lms2.sessions s')) {
        const session = sessions.get(parameters[0]);
        const user =
          session && session.expiresAt > Date.now()
            ? users.find((u) => u.uid === session.uid)
            : null;
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }
      if (sql.startsWith('SELECT oid, cuid, duid, status FROM lms2.orders')) {
        const order = orders.get(String(parameters[0]));
        return { rows: order ? [order] : [], rowCount: order ? 1 : 0 };
      }
      if (sql.includes('count(*)::integer AS count FROM lms2.order_photos')) {
        const count = photos.filter((p) => p.oid === String(parameters[0])).length;
        return { rows: [{ count }], rowCount: 1 };
      }
      if (sql.includes('FROM lms2.order_photos ph') && sql.includes('JOIN lms2.orders o')) {
        const [oid, photoId, scopedUid] = parameters;
        const order = orders.get(String(oid));
        const photo = photos.find((p) => p.oid === String(oid) && p.photo_id === photoId);
        if (!order || !photo) return { rows: [], rowCount: 0 };
        if (sql.includes('o.cuid = $3') && order.cuid !== scopedUid)
          return { rows: [], rowCount: 0 };
        if (sql.includes('o.duid = $3') && order.duid !== scopedUid)
          return { rows: [], rowCount: 0 };
        return { rows: [photo], rowCount: 1 };
      }
      throw new Error('Unexpected query in photo test: ' + sql);
    },
    async connect() {
      let pendingSessions;
      let pendingPhotos;
      return {
        async query(sql, parameters = []) {
          if (sql === 'BEGIN') {
            pendingSessions = new Map(sessions);
            pendingPhotos = photos.slice();
            return { rowCount: 0, rows: [] };
          }
          if (sql.startsWith('SELECT pwd FROM lms2.passwords')) {
            const user = users.find((u) => u.uid === parameters[0]);
            return { rows: user ? [{ pwd: user.pwd }] : [], rowCount: user ? 1 : 0 };
          }
          if (sql.startsWith('DELETE FROM lms2.sessions')) {
            for (const [hash, session] of pendingSessions) {
              if (session.expiresAt <= Date.now() || hash === parameters[0]) {
                pendingSessions.delete(hash);
              }
            }
            return { rowCount: 1, rows: [] };
          }
          if (sql.includes('INSERT INTO lms2.sessions')) {
            for (const [hash, session] of pendingSessions) {
              if (session.uid === parameters[1]) pendingSessions.delete(hash);
            }
            pendingSessions.set(parameters[0], {
              uid: parameters[1],
              expiresAt: Date.now() + 8 * 60 * 60 * 1000,
            });
            return { rowCount: 1, rows: [] };
          }
          if (sql.includes('FROM lms2.orders WHERE oid = $1 FOR UPDATE')) {
            const order = orders.get(String(parameters[0]));
            return { rows: order ? [order] : [], rowCount: order ? 1 : 0 };
          }
          if (sql.includes('count(*)::integer AS count FROM lms2.order_photos')) {
            const count = pendingPhotos.filter((p) => p.oid === String(parameters[0])).length;
            return { rows: [{ count }], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO lms2.order_photos')) {
            if (this.failPhotoInsert) throw new Error('Simulated DB write failure');
            const row = {
              photo_id: parameters[0],
              oid: String(parameters[1]),
              kind: parameters[2],
              storage_path: parameters[3],
              mime_type: parameters[4],
              size_bytes: parameters[5],
              uploaded_by: parameters[6],
              created_at: '2026-12-04T08:00:00.000Z',
            };
            pendingPhotos.push(row);
            return { rows: [row], rowCount: 1 };
          }
          if (sql === 'COMMIT') {
            sessions.clear();
            for (const [k, v] of pendingSessions) sessions.set(k, v);
            photos.length = 0;
            photos.push(...pendingPhotos);
            return { rowCount: 0, rows: [] };
          }
          if (sql === 'ROLLBACK') {
            return { rowCount: 0, rows: [] };
          }
          throw new Error('Unexpected tx query in photo test: ' + sql);
        },
        get failPhotoInsert() {
          return this._db.failPhotoInsert;
        },
        _db: this,
        release() {},
      };
    },
  };
}

async function startPhotoServer(t, { database = createPhotoTestDatabase(), photoStorage } = {}) {
  const app = createApp({
    database,
    photoStorage: photoStorage === undefined ? createMemoryPhotoStorage() : photoStorage,
    logger: { error() {} },
  });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const login = async (username) => {
    const res = await fetch(baseUrl + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };
  return { baseUrl, database, login };
}

test('detectImageMimeType validates JPEG, PNG and WebP magic bytes and rejects spoofed files', () => {
  assert.equal(detectImageMimeType(JPEG_BYTES), 'image/jpeg');
  assert.equal(detectImageMimeType(PNG_BYTES), 'image/png');
  assert.equal(detectImageMimeType(WEBP_BYTES), 'image/webp');
  assert.equal(detectImageMimeType(Buffer.from('<svg></svg>')), null);
  assert.equal(detectImageMimeType(Buffer.from('short')), null);
});

test('frontend photo helpers compute scaled dimensions and readable byte sizes', () => {
  assert.deepEqual(fitDimensions(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitDimensions(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitDimensions(1200, 2400, 1600), { width: 800, height: 1600 });
  assert.equal(formatPhotoSize(512), '512 B');
  assert.equal(formatPhotoSize(204800), '200 KB');
  assert.equal(formatPhotoSize(1572864), '1.50 MB');
});

test('createPhotoStorage validates configuration and calls Supabase Storage REST endpoints', async () => {
  assert.equal(createPhotoStorage({}), null);
  assert.equal(
    createPhotoStorage({
      SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: '',
    }),
    null,
  );
  assert.throws(() =>
    createPhotoStorage({ SUPABASE_URL: 'http://127.0.0.1:9999', SUPABASE_SERVICE_ROLE_KEY: '' }),
  );
  assert.throws(() =>
    createPhotoStorage({
      SUPABASE_URL: 'http://example.invalid',
      SUPABASE_SERVICE_ROLE_KEY: 'test-key',
    }),
  );

  // New opaque secret key omits Authorization: Bearer to avoid compact-JWS errors.
  const secretCalls = [];
  const secretStorage = createPhotoStorage(
    {
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_' + 'secret_' + 'unit_placeholder',
    },
    async (url, init) => {
      secretCalls.push({ url, headers: init.headers });
      return new Response('', { status: 200 });
    },
  );
  await secretStorage.upload('orders/10/delivery/s.png', PNG_BYTES, 'image/png');
  assert.equal(Object.hasOwn(secretCalls[0].headers, 'Authorization'), false);
  assert.ok(secretCalls[0].headers.apikey.startsWith('sb_' + 'secret_'));

  const calls = [];
  const storage = createPhotoStorage(
    {
      SUPABASE_URL: 'http://127.0.0.1:54321/',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
      ORDER_PHOTOS_BUCKET: 'order-photos',
    },
    async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers });
      if (init.method === 'GET') {
        return new Response(PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      return new Response('', { status: 200 });
    },
  );
  await storage.upload('orders/10/delivery/a.png', PNG_BYTES, 'image/png');
  const downloaded = await storage.download('orders/10/delivery/a.png');
  await storage.remove('orders/10/delivery/a.png');

  assert.equal(calls.length, 3);
  assert.equal(
    calls[0].url,
    'http://127.0.0.1:54321/storage/v1/object/order-photos/orders/10/delivery/a.png',
  );
  assert.equal(calls[0].headers['x-upsert'], 'false');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-service-key');
  assert.deepEqual(downloaded.buffer, PNG_BYTES);
  assert.equal(downloaded.mimeType, 'image/png');
});

test('order photo endpoints enforce magic bytes, RBAC isolation, orphan cleanup and proxy streaming', async (t) => {
  const storage = createMemoryPhotoStorage();
  const { baseUrl, database, login } = await startPhotoServer(t, { photoStorage: storage });
  const driverCookie = await login('driver1');
  const customer1Cookie = await login('customer1');
  const customer2Cookie = await login('customer2');
  const adminCookie = await login('admin1');

  // Cross-origin and unsupported Content-Type are rejected.
  const crossSite = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: {
      Cookie: driverCookie,
      'Content-Type': 'image/jpeg',
      'Sec-Fetch-Site': 'cross-site',
    },
    body: JPEG_BYTES,
  });
  assert.equal(crossSite.status, 403);

  const wrongType = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: driverCookie, 'Content-Type': 'application/pdf' },
    body: Buffer.from('%PDF-1.4'),
  });
  assert.equal(wrongType.status, 415);

  // Spoofed JPEG header (actually PNG bytes) is rejected before touching Storage.
  const spoofed = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: driverCookie, 'Content-Type': 'image/jpeg' },
    body: PNG_BYTES,
  });
  assert.equal(spoofed.status, 400);
  assert.equal(storage.objects.size, 0);

  // Oversized payload (> 2 MB) is rejected with 413.
  const tooLarge = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: driverCookie, 'Content-Type': 'image/jpeg' },
    body: Buffer.concat([JPEG_BYTES, Buffer.alloc(MAX_PHOTO_BYTES)]),
  });
  assert.equal(tooLarge.status, 413);

  // Customer cannot upload delivery photo; Driver uploads valid delivery photo.
  const customerDelivery = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: customer1Cookie, 'Content-Type': 'image/jpeg' },
    body: JPEG_BYTES,
  });
  assert.equal(customerDelivery.status, 403);

  const uploaded = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: driverCookie, 'Content-Type': 'image/jpeg' },
    body: JPEG_BYTES,
  });
  assert.equal(uploaded.status, 201);
  const { photo } = await uploaded.json();
  assert.equal(photo.kind, 'delivery');
  assert.equal(photo.mimeType, 'image/jpeg');
  assert.equal(Object.hasOwn(photo, 'uploadedBy'), false);
  assert.equal(storage.objects.size, 1);

  // Proxy download succeeds for owner Customer, assigned Driver, and Admin; 404 for another Customer.
  for (const cookie of [customer1Cookie, driverCookie, adminCookie]) {
    const res = await fetch(baseUrl + photo.url, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPEG_BYTES);
  }
  const otherCustomer = await fetch(baseUrl + photo.url, { headers: { Cookie: customer2Cookie } });
  assert.equal(otherCustomer.status, 404);

  // DB failure after storage upload removes the orphaned storage object cleanly.
  database.failPhotoInsert = true;
  const failedInsert = await fetch(baseUrl + '/api/orders/10/photos?kind=return', {
    method: 'POST',
    headers: { Cookie: customer1Cookie, 'Content-Type': 'image/webp' },
    body: WEBP_BYTES,
  });
  assert.equal(failedInsert.status, 500);
  assert.equal(storage.objects.size, 1);
});

test('photo upload returns 503 when photoStorage is not configured', async (t) => {
  const { baseUrl, login } = await startPhotoServer(t, { photoStorage: null });
  const driverCookie = await login('driver1');
  const res = await fetch(baseUrl + '/api/orders/10/photos?kind=delivery', {
    method: 'POST',
    headers: { Cookie: driverCookie, 'Content-Type': 'image/jpeg' },
    body: JPEG_BYTES,
  });
  assert.equal(res.status, 503);
});
