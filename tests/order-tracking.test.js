import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/application.js';
import { hashPassword } from '../src/auth.js';
import { readDriverTrackInput } from '../src/order-tracking.js';
import { formatTrackCoords } from '../public/js/orders/tracking-map.js';

const password = 'Track-Test-Password-123';
const passwordHash = await hashPassword(password);

function createTrackingTestDatabase() {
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
      lname: 'One',
      email: 's1@example.invalid',
      phone: '90000002',
      location: '',
      role: 2,
      pwd: passwordHash,
    },
    {
      uid: 'S2',
      uname: 'driver2',
      fname: 'Lee',
      lname: 'Two',
      email: 's2@example.invalid',
      phone: '90000005',
      location: '',
      role: 2,
      pwd: passwordHash,
    },
    {
      uid: 'C1',
      uname: 'customer1',
      fname: 'Wong',
      lname: 'One',
      email: 'c1@example.invalid',
      phone: '90000003',
      location: '',
      role: 1,
      pwd: passwordHash,
    },
  ];
  const orders = new Map([
    ['20', { oid: '20', cuid: 'C1', duid: 'S1', status: 3 }],
    ['21', { oid: '21', cuid: 'C1', duid: 'S1', status: 2 }],
  ]);
  const tracks = [];
  const sessions = new Map();
  let trackSeq = 0;

  return {
    users,
    orders,
    tracks,
    sessions,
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
      throw new Error('Unexpected query in tracking test: ' + sql);
    },
    async connect() {
      let pendingSessions;
      let pendingTracks;
      return {
        async query(sql, parameters = []) {
          if (sql === 'BEGIN') {
            pendingSessions = new Map(sessions);
            pendingTracks = tracks.slice();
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
          if (sql.includes('count(*)::integer AS count FROM lms2.track')) {
            const count = pendingTracks.filter((t) => t.oid === String(parameters[0])).length;
            return { rows: [{ count }], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO lms2.track')) {
            const row = {
              uuid: `00000000-0000-4000-8000-${String(++trackSeq).padStart(12, '0')}`,
              oid: String(parameters[0]),
              auuid: parameters[1],
              type: parameters[2],
              location_name: parameters[3],
              note: parameters[4],
              lat: parameters[5],
              lng: parameters[6],
              recorded_by: parameters[7],
              tdate: '2026-12-04T09:00:00.000Z',
            };
            pendingTracks.push(row);
            return { rows: [row], rowCount: 1 };
          }
          if (sql === 'COMMIT') {
            sessions.clear();
            for (const [k, v] of pendingSessions) sessions.set(k, v);
            tracks.length = 0;
            tracks.push(...pendingTracks);
            return { rowCount: 0, rows: [] };
          }
          if (sql === 'ROLLBACK') {
            return { rowCount: 0, rows: [] };
          }
          throw new Error('Unexpected tx query in tracking test: ' + sql);
        },
        release() {},
      };
    },
  };
}

test('readDriverTrackInput validates location length, note limit and coordinate pairs', () => {
  assert.deepEqual(
    readDriverTrackInput({
      locationName: '  灣仔軒尼詩道  ',
      note: '  15 分鐘後到  ',
      lat: 22.2776123,
      lng: '114.1726123',
    }),
    {
      locationName: '灣仔軒尼詩道',
      note: '15 分鐘後到',
      lat: 22.277612,
      lng: 114.172612,
    },
  );
  assert.deepEqual(readDriverTrackInput({ locationName: '😀'.repeat(150) }), {
    locationName: '😀'.repeat(150),
    note: null,
    lat: null,
    lng: null,
  });
  assert.throws(
    () => readDriverTrackInput({ locationName: '' }),
    (e) => e.status === 400,
  );
  assert.throws(
    () => readDriverTrackInput({ locationName: '😀'.repeat(151) }),
    (e) => e.status === 400,
  );
  assert.throws(
    () => readDriverTrackInput({ locationName: '灣仔', lat: 22.27 }),
    (e) => e.status === 400,
  );
  assert.throws(
    () => readDriverTrackInput({ locationName: '灣仔', lat: 95, lng: 114 }),
    (e) => e.status === 400,
  );
  assert.equal(formatTrackCoords(22.27761, 114.17261), '22.2776, 114.1726');
  assert.equal(formatTrackCoords(null, null), '');
});

test('POST /api/orders/:id/tracks allows only the assigned Driver on OUT_FOR_DELIVERY orders', async (t) => {
  const database = createTrackingTestDatabase();
  const app = createApp({ database, logger: { error() {} } });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const post = (path, body, cookie) =>
    fetch(baseUrl + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  const login = async (username) => {
    const res = await post('/api/login', { username, password });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };

  const adminCookie = await login('admin1');
  const driver1Cookie = await login('driver1');
  const driver2Cookie = await login('driver2');
  const customerCookie = await login('customer1');
  const payload = { locationName: '灣仔軒尼詩道', note: '即將到達', lat: 22.2776, lng: 114.1726 };

  // Admin and Customer are strictly forbidden (403).
  assert.equal((await post('/api/orders/20/tracks', payload, adminCookie)).status, 403);
  assert.equal((await post('/api/orders/20/tracks', payload, customerCookie)).status, 403);

  // Unassigned driver receives 404.
  assert.equal((await post('/api/orders/20/tracks', payload, driver2Cookie)).status, 404);

  // Assigned driver on non-OUT_FOR_DELIVERY order (status 2) receives 409.
  assert.equal((await post('/api/orders/21/tracks', payload, driver1Cookie)).status, 409);

  // Assigned driver on status 3 succeeds (201).
  const ok = await post('/api/orders/20/tracks', payload, driver1Cookie);
  assert.equal(ok.status, 201);
  const { track } = await ok.json();
  assert.equal(track.type, 2);
  assert.equal(track.locationName, '灣仔軒尼詩道');
  assert.equal(track.lat, 22.2776);
  assert.equal(track.lng, 114.1726);
  assert.equal(Object.hasOwn(track, 'recordedBy'), false);
});
