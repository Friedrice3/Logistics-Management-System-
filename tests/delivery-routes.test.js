import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/application.js';
import { resolveOsrmBaseUrl } from '../src/routing/config.mjs';
import { HttpError, fetchJson } from '../src/routing/lib/http.mjs';
import { optimizeStopOrder } from '../src/routing/lib/optimize.mjs';

async function setup(t, { role = 2, planner, geocoder, now, rateLimitMaxEntries } = {}) {
  const user = { uid: 'S1', uname: 'Test Driver', fname: 'Test', lname: 'Driver', role };
  const database = {
    rows: [
      {
        oid: '8',
        adreen: 'A public test destination',
        customer_family_name: 'Chan',
        phone_last_four: '1234',
      },
    ],
    queries: [],
    async query(sql, values) {
      this.queries.push({ sql, values });
      if (sql.includes('FROM lms2.sessions s')) return { rows: [user], rowCount: 1 };
      assert.match(sql, /WHERE o.duid = \$1 AND o.status = 3/);
      assert.deepEqual(values, ['S1']);
      return { rows: this.rows, rowCount: this.rows.length };
    },
  };
  const app = createApp({
    database,
    deliveryPlanner: planner || (async () => ({ summary: {}, sequence: [], meta: {} })),
    locationGeocoder: geocoder,
    now,
    rateLimitMaxEntries,
    logger: { error() {} },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  async function call(path, body, cookie = true) {
    const response = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie ? { Cookie: 'lms_session=' + 'a'.repeat(64) } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }
  return { database, call };
}
const valid = { orderIds: ['8'], start: { lat: 22.3, lng: 114.17 } };

test('route API requires a session and the driver role', async (t) => {
  const { call } = await setup(t, { role: 3 });
  assert.equal((await call('/api/delivery/orders', undefined, false)).status, 401);
  assert.equal((await call('/api/delivery/orders')).status, 403);
  assert.equal((await call('/api/delivery/plan', valid)).status, 403);
});
test('manifest ignores submitted driver filters and exposes only permitted driver fields', async (t) => {
  const { call } = await setup(t);
  const result = await call('/api/delivery/orders?driverId=S999&page=99&status=4');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.orders, [
    {
      id: '8',
      address: 'A public test destination',
      customerFamilyName: 'Chan',
      phoneLastFour: '1234',
    },
  ]);
});
test('planning uses database addresses and rejects foreign or duplicate orders before calling the provider', async (t) => {
  let calls = 0;
  const { call } = await setup(t, {
    planner: async (payload) => {
      calls++;
      assert.equal(payload.stops[0].query, 'A public test destination');
      assert.equal(payload.stops[0].id, '8');
      assert.equal(payload.options.returnToStart, false);
      return {
        meta: { routingBaseUrl: 'private-provider-setting', profile: 'driving' },
        sequence: [],
      };
    },
  });
  assert.equal((await call('/api/delivery/plan', { ...valid, orderIds: ['999'] })).status, 409);
  assert.equal((await call('/api/delivery/plan', { ...valid, orderIds: ['8', '8'] })).status, 400);
  assert.equal(calls, 0);
  const result = await call('/api/delivery/plan', {
    ...valid,
    stops: [{ query: 'Untrusted client address' }],
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(result.data).includes('private-provider-setting'), false);
});
test('invalid coordinates and too many stops never reach a routing provider', async (t) => {
  let calls = 0;
  const { call } = await setup(t, {
    planner: async () => {
      calls++;
    },
  });
  for (const body of [
    { ...valid, start: { lat: null, lng: 114 } },
    { ...valid, locations: { 9: { lat: 22, lng: 114 } } },
    { ...valid, start: { lat: 91, lng: 114 } },
    { ...valid, orderIds: Array.from({ length: 11 }, (_, i) => String(i + 1)) },
  ])
    assert.equal((await call('/api/delivery/plan', body)).status, 400);
  assert.equal(calls, 0);
});
test('a plan becomes invalid when an order finishes while the provider is calculating', async (t) => {
  let database;
  const setupResult = await setup(t, {
    planner: async () => {
      database.rows = [];
      return { meta: {} };
    },
  });
  database = setupResult.database;
  assert.equal((await setupResult.call('/api/delivery/plan', valid)).status, 409);
  assert.equal(
    database.queries.some(({ sql }) => /INSERT|UPDATE|DELETE/.test(sql)),
    false,
  );
});
test('location search validates trimmed Unicode code point length', async (t) => {
  const queries = [];
  const { call } = await setup(t, {
    geocoder: async (query) => {
      queries.push(query);
      return [];
    },
  });
  const maximum = '😀'.repeat(150);

  assert.equal(
    (await call('/api/delivery/locations?q=' + encodeURIComponent(` ${maximum} `))).status,
    200,
  );
  assert.deepEqual(queries, [maximum]);
  assert.equal(
    (await call('/api/delivery/locations?q=' + encodeURIComponent('😀'.repeat(151)))).status,
    400,
  );
  assert.equal((await call('/api/delivery/locations?q=' + encodeURIComponent('😀'))).status, 400);
});
test('delivery endpoints allow 30 requests per window and return Retry-After when blocked', async (t) => {
  let clock = Date.now();
  const { call } = await setup(t, {
    now: () => clock,
    geocoder: async () => [],
  });

  for (let i = 0; i < 30; i++) {
    assert.equal((await call('/api/delivery/locations?q=Central')).status, 200);
  }

  const blocked = await call('/api/delivery/locations?q=Central');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.error, '操作太頻繁，請稍後再試。');
  assert.equal(blocked.headers.get('retry-after'), '60');

  clock += 60 * 1000 + 1;
  assert.equal((await call('/api/delivery/locations?q=Central')).status, 200);
});
test('provider errors keep connection details private and do not change orders', async (t) => {
  const { call, database } = await setup(t, {
    planner: async () => {
      throw new Error('https://private-provider.invalid/secret');
    },
  });
  const result = await call('/api/delivery/plan', valid);
  assert.equal(result.status, 502);
  assert.equal(JSON.stringify(result.data).includes('private-provider'), false);
  assert.equal(database.rows.length, 1);
});
test('OSRM base URL resolves valid http(s) values and rejects unsafe overrides', () => {
  assert.equal(resolveOsrmBaseUrl(), 'https://router.project-osrm.org');
  assert.equal(
    resolveOsrmBaseUrl('https://router.example.invalid///'),
    'https://router.example.invalid',
  );
  assert.equal(resolveOsrmBaseUrl('http://127.0.0.1:5000/osrm/'), 'http://127.0.0.1:5000/osrm');
  assert.throws(() => resolveOsrmBaseUrl('not a url'), /有效的 URL/);
  assert.throws(() => resolveOsrmBaseUrl('file:///tmp/osrm'), /http 或 https/);
  assert.throws(() => resolveOsrmBaseUrl('https://user:pass@example.invalid'), /帳號或密碼/);
});
test('fetchJson does not schedule a retry delay after the final 503 or 429 attempt', async (t) => {
  const delays = [];
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    delays.push(delay);
    return realSetTimeout(callback, delay, ...args);
  });

  let status = 503;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return new Response('unavailable', { status });
  });

  for (const code of [503, 429]) {
    status = code;
    calls = 0;
    delays.length = 0;
    await assert.rejects(
      fetchJson('https://routing.example.invalid/test', { retries: 0, retryDelayMs: 1234 }),
      (error) => error instanceof HttpError && error.status === code,
    );
    assert.equal(calls, 1);
    assert.equal(delays.includes(1234), false);
  }
});
test('open-route optimization chooses the best final delivery without charging a return leg', () => {
  // Start -> B -> A costs 3; Start -> A -> B costs 11. Last column is a virtual end.
  const open = [
    [0, 10, 1, 0],
    [1, 0, 1, 0],
    [50, 2, 0, 0],
    [0, 0, 0, 0],
  ];
  assert.deepEqual(optimizeStopOrder(open, { stopCount: 2 }).order, [1, 0]);
  assert.equal(optimizeStopOrder(open, { stopCount: 2 }).cost, 3);
  const roundTrip = open.map((row) => [...row]);
  roundTrip[1][3] = 100;
  roundTrip[2][3] = 1;
  assert.deepEqual(optimizeStopOrder(roundTrip, { stopCount: 2 }).order, [0, 1]);
});
