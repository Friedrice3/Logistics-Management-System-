import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createApp } from '../../src/application.js';
import { hashPassword } from '../../src/auth.js';
import { createMemoryPhotoStorage } from '../../src/storage.js';
import { createCustomer, createDriver, readProfile, listDrivers } from '../../src/users.js';

// Explicit opt-in; never load .env or connect to Supabase from this test.
const url = process.env.LMS_TEST_DATABASE_URL;
test(
  'order lifecycle, role isolation, saved addresses and concurrent capacity against PostgreSQL',
  { skip: !url },
  async (t) => {
    const target = new URL(url);
    assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname));
    assert.match(target.pathname, /^\/lms_orders_test_[a-z0-9_]+$/);
    const database = new pg.Pool({ connectionString: url, ssl: false });
    t.after(() => database.end());
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'),
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    const password = 'Order-Local-Test-123';
    const profile = (username) =>
      readProfile({
        username,
        familyName: 'Chan',
        givenName: 'Test',
        email: username + '@example.invalid',
        phone: '88888888',
      });
    const customer = await createCustomer(database, profile('customer_one'), password);
    const otherCustomer = await createCustomer(database, profile('customer_two'), password);
    const driver = await createDriver(database, profile('driver_one'), password);
    const otherDriver = await createDriver(database, profile('driver_two'), password, 2);
    const admin = await database.connect();
    try {
      await admin.query('BEGIN');
      const result = await admin.query(
        "INSERT INTO lms2.admins(aname,fname,lname,email,phone) VALUES ('admin_test','Test','Admin','admin_test@example.invalid','00000000') RETURNING uid",
      );
      await admin.query('INSERT INTO lms2.passwords(uid,pwd) VALUES ($1,$2)', [
        result.rows[0].uid,
        await hashPassword(password),
      ]);
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    } finally {
      admin.release();
    }
    const photoStorage = createMemoryPhotoStorage();
    const app = createApp({ database, photoStorage, logger: { error() {} } });
    const server = await new Promise((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    async function call(path, cookie, body) {
      const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        data: await response.json(),
        cookie: response.headers.get('set-cookie')?.split(';')[0],
      };
    }
    const login = async (username) => {
      const result = await call('/api/login', null, { username, password });
      assert.equal(result.status, 200);
      return result.cookie;
    };
    const a = await login('admin_test');
    const c = await login('customer_one');
    const c2 = await login('customer_two');
    const d = await login('driver_one');
    const d2 = await login('driver_two');
    const payload = {
      customerId: customer.id,
      address: {
        line: 'Flat 1, Test Road',
        recipientName: 'Secret Recipient',
        phone: '+852 9123 4567',
        type: 1,
      },
      package: {
        name: 'Books',
        type: 1,
        weightKg: '1.25',
        lengthCm: '12.345',
        widthCm: '10',
        heightCm: '20.001',
      },
    };
    const counts = async () =>
      (
        await database.query(
          'SELECT (SELECT count(*) FROM lms2.orders) AS orders, (SELECT count(*) FROM lms2.packages) AS packages, (SELECT count(*) FROM lms2.addresses) AS addresses',
        )
      ).rows[0];
    await t.test(
      'only Admin can create, assign, search accounts or read address lists',
      async () => {
        assert.equal((await call('/api/orders')).status, 401);
        for (const cookie of [c, d]) {
          assert.equal((await call('/api/orders', cookie, { ...payload, role: 3 })).status, 403);
          assert.equal(
            (await call('/api/orders/1/assign', cookie, { driverId: driver.id })).status,
            403,
          );
          assert.equal((await call('/api/orders/customers?q=customer', cookie)).status, 403);
          assert.equal(
            (await call(`/api/orders/customers/${customer.id}/addresses`, cookie)).status,
            403,
          );
          assert.equal((await call('/api/orders/available-drivers', cookie)).status, 403);
        }
        assert.deepEqual(await counts(), { orders: '0', packages: '0', addresses: '0' });
        assert.equal(
          (await call('/api/orders/customers?q=' + customer.id, a)).data.customers[0].id,
          customer.id,
        );
      },
    );
    let oid;
    let addressId;
    await t.test(
      'new address and one parcel are saved atomically with CREATE and exact mm dimensions',
      async () => {
        const created = await call('/api/orders', a, {
          ...payload,
          status: 4,
          driverId: driver.id,
        });
        assert.equal(created.status, 201);
        oid = created.data.order.id;
        const row = (
          await database.query(
            'SELECT o.*, p.length,p.width,p.height FROM lms2.orders o JOIN lms2.packages p ON p.uuid=o.puuid WHERE o.oid=$1',
            [oid],
          )
        ).rows[0];
        addressId = row.auuid;
        assert.equal(row.status, 1);
        assert.equal(row.duid, null);
        assert.equal(row.length, '123.45');
        assert.equal(row.height, '200.01');
        assert.equal(
          (await call('/api/orders?field=orderId&q=' + oid, c)).data.orders[0].package.lengthCm,
          '12.345',
        );
        assert.equal((await call('/api/orders?field=orderId&q=' + oid, c2)).data.total, 0);
        assert.equal((await call('/api/orders', d)).data.total, 0);
      },
    );
    await t.test(
      'saved addresses are reusable only by their owner and failures do not leave partial orders',
      async () => {
        assert.equal(
          (await call(`/api/orders/customers/${customer.id}/addresses`, a)).data.addresses[0].id,
          addressId,
        );
        const saved = await call('/api/orders', a, { ...payload, address: undefined, addressId });
        assert.equal(saved.status, 201);
        assert.equal((await counts()).addresses, '1');
        const before = await counts();
        assert.equal(
          (await call('/api/orders', a, { ...payload, customerId: otherCustomer.id, addressId }))
            .status,
          400,
        );
        assert.equal(
          (await call('/api/orders', a, { ...payload, customerId: 'C999999' })).status,
          404,
        );
        assert.equal(
          (
            await call('/api/orders', a, {
              ...payload,
              package: { ...payload.package, lengthCm: '1000' },
            })
          ).status,
          400,
        );
        assert.deepEqual(await counts(), before);
        // Force a late INSERT failure to verify rollback removes the just-created address and parcel.
        await database.query(
          `CREATE FUNCTION lms2.test_reject_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$; CREATE TRIGGER test_reject_order BEFORE INSERT ON lms2.orders FOR EACH ROW EXECUTE FUNCTION lms2.test_reject_order();`,
        );
        try {
          assert.equal((await call('/api/orders', a, payload)).status, 500);
          assert.deepEqual(await counts(), before);
        } finally {
          await database.query(
            'DROP TRIGGER test_reject_order ON lms2.orders; DROP FUNCTION lms2.test_reject_order()',
          );
        }
      },
    );
    await t.test(
      'assigned driver receives only allowed fields and can advance only own orders in sequence',
      async () => {
        assert.equal(
          (await call(`/api/orders/${oid}/assign`, a, { driverId: driver.id })).status,
          200,
        );
        const assigned = (await call('/api/orders', d)).data.orders[0];
        assert.deepEqual(
          Object.keys(assigned).sort(),
          ['id', 'status', 'statusName', 'address', 'customerFamilyName', 'phoneLastFour'].sort(),
        );
        assert.equal(assigned.customerFamilyName, 'Chan');
        assert.equal(assigned.phoneLastFour, '4567');
        assert.equal(JSON.stringify(assigned).includes('Secret Recipient'), false);
        assert.equal((await call('/api/orders', d2)).data.total, 0);
        assert.equal((await call(`/api/orders/${oid}/start`, d2, {})).status, 404);
        assert.equal((await call(`/api/orders/${oid}/deliver`, d, {})).status, 409);
        assert.equal((await call(`/api/orders/${oid}/start`, c, {})).status, 403);
        assert.equal((await call(`/api/orders/${oid}/start`, a, {})).status, 403);
        assert.equal((await call(`/api/orders/${oid}/start`, d, {})).data.order.status, 3);
        assert.equal((await call(`/api/orders/${oid}/start`, d, {})).status, 409);
        assert.equal((await call(`/api/orders/${oid}/deliver`, d, {})).data.order.status, 4);
        assert.equal((await call(`/api/orders/${oid}/deliver`, d, {})).status, 409);
        assert.equal(
          (await call(`/api/orders/${oid}/assign`, a, { driverId: otherDriver.id })).status,
          409,
        );
        const mine = (await call('/api/orders?field=status&q=4', c)).data.orders[0];
        assert.equal(mine.id, oid);
        assert.equal(mine.driverName, 'Chan');
        assert.equal(Object.hasOwn(mine, 'driverId'), false);
        assert.equal(JSON.stringify(mine).includes('driver_one'), false);
        const adminOrder = (await call('/api/orders?field=orderId&q=' + oid, a)).data.orders[0];
        assert.equal(adminOrder.driverName, 'Chan Test');
        assert.equal(adminOrder.driverId, driver.id);
        assert.ok(mine.updatedAt);
        assert.equal(
          (await listDrivers(database)).find((row) => row.id === driver.id).activeOrderCount,
          0,
        );
      },
    );
    await t.test(
      'capacity is enforced under simultaneous assignment at nine active orders',
      async () => {
        const ids = [];
        for (let i = 0; i < 11; i++)
          ids.push((await call('/api/orders', a, { ...payload, addressId })).data.order.id);
        for (const id of ids.slice(0, 9))
          assert.equal(
            (await call(`/api/orders/${id}/assign`, a, { driverId: driver.id })).status,
            200,
          );
        const responses = await Promise.all(
          ids.slice(9).map((id) => call(`/api/orders/${id}/assign`, a, { driverId: driver.id })),
        );
        assert.deepEqual(responses.map((result) => result.status).sort(), [200, 409]);
        assert.equal(
          (await listDrivers(database)).find((row) => row.id === driver.id).activeOrderCount,
          10,
        );
        assert.equal(
          (await call('/api/orders/available-drivers', a)).data.drivers.some(
            (row) => row.id === driver.id,
          ),
          false,
        );
        assert.equal((await call(`/api/orders/${ids[0]}/start`, d, {})).status, 200);
        assert.equal((await call(`/api/orders/${ids[0]}/deliver`, d, {})).status, 200);
        assert.equal(
          (await call('/api/orders/available-drivers', a)).data.drivers.some(
            (row) => row.id === driver.id,
          ),
          true,
        );
        const pending = ids[9 + responses.findIndex((result) => result.status === 409)];
        assert.equal(
          (await call(`/api/orders/${pending}/assign`, a, { driverId: driver.id })).status,
          200,
        );
      },
    );
    await t.test(
      'search preserves ownership and rejects tampered conditions and malformed IDs',
      async () => {
        assert.equal(
          (await call(`/api/orders?field=customerId&q=${customer.id}`, a)).data.total,
          13,
        );
        assert.equal((await call(`/api/orders?field=driverId&q=${driver.id}`, a)).data.total, 12);
        assert.equal((await call(`/api/orders?field=customerId&q=${customer.id}`, c2)).status, 400);
        assert.equal((await call('/api/orders?field=status&q=4', c2)).data.total, 0);
        assert.equal((await call('/api/orders?q=1%20OR%201=1', a)).status, 400);
        assert.equal((await call('/api/orders?page=2', a)).data.page, 1);
      },
    );
    await t.test(
      'exception and return handling enforces roles, the 7-day rule and capacity release',
      async () => {
        const damagedId = (await call('/api/orders', a, { ...payload, addressId })).data.order.id;
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/assign`, a, {
              driverId: otherDriver.id,
            })
          ).status,
          200,
        );
        assert.equal(
          (await call(`/api/orders/${damagedId}/damage`, c, { reason: '外箱破損' })).status,
          403,
        );
        assert.equal(
          (await call(`/api/orders/${damagedId}/damage`, d, { reason: '外箱破損' })).status,
          404,
        );
        assert.equal((await call(`/api/orders/${damagedId}/damage`, d2, {})).status, 400);
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/damage`, d2, {
              reason: 'x'.repeat(301),
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/damage`, d2, {
              reason: '外箱破損',
            })
          ).data.order.status,
          5,
        );
        const damaged = (
          await database.query(
            'SELECT status, duid, exception_reason, exception_by FROM lms2.orders WHERE oid = $1',
            [damagedId],
          )
        ).rows[0];
        assert.equal(damaged.status, 5);
        assert.equal(damaged.duid, otherDriver.id);
        assert.equal(damaged.exception_reason, '外箱破損');
        assert.equal(damaged.exception_by, otherDriver.id);
        const damagedForAdmin = (await call('/api/orders?field=orderId&q=' + damagedId, a)).data
          .orders[0];
        assert.equal(damagedForAdmin.exceptionByName, 'Chan Test');
        assert.equal(damagedForAdmin.exceptionByRole, '送貨員');
        assert.equal(damagedForAdmin.exceptionBy, otherDriver.id);
        const damagedForCustomer = (await call('/api/orders?field=orderId&q=' + damagedId, c)).data
          .orders[0];
        assert.equal(damagedForCustomer.exceptionByName, 'Chan');
        assert.equal(damagedForCustomer.exceptionByRole, '送貨員');
        assert.equal(Object.hasOwn(damagedForCustomer, 'exceptionBy'), false);
        assert.equal(JSON.stringify(damagedForCustomer).includes('driver_two'), false);
        assert.equal(JSON.stringify(damagedForCustomer).includes(otherDriver.id), false);
        assert.equal(
          (await listDrivers(database)).find((row) => row.id === otherDriver.id).activeOrderCount,
          0,
        );

        const damagedDetailForAdmin = await call(`/api/orders/${damagedId}`, a);
        assert.equal(damagedDetailForAdmin.status, 200);
        assert.equal(damagedDetailForAdmin.data.order.exceptionBy, otherDriver.id);
        assert.deepEqual(
          damagedDetailForAdmin.data.events.map((event) => event.action),
          ['damage_reported'],
        );
        assert.equal(damagedDetailForAdmin.data.events[0].actorUid, otherDriver.id);
        assert.equal(damagedDetailForAdmin.data.events[0].actorRole, '送貨員');
        assert.equal(damagedDetailForAdmin.data.events[0].actorName, 'Chan Test');
        const damagedDetailForCustomer = await call(`/api/orders/${damagedId}`, c);
        assert.equal(damagedDetailForCustomer.status, 200);
        assert.equal(Object.hasOwn(damagedDetailForCustomer.data.order, 'exceptionBy'), false);
        assert.equal(damagedDetailForCustomer.data.order.exceptionByName, 'Chan');
        assert.equal(damagedDetailForCustomer.data.order.exceptionByRole, '送貨員');
        assert.deepEqual(
          damagedDetailForCustomer.data.events.map((event) => event.action),
          ['damage_reported'],
        );
        assert.equal(damagedDetailForCustomer.data.events[0].actorRole, '送貨員');
        assert.equal(damagedDetailForCustomer.data.events[0].actorName, 'Chan');
        assert.equal(Object.hasOwn(damagedDetailForCustomer.data.events[0], 'actorUid'), false);
        assert.equal(JSON.stringify(damagedDetailForCustomer.data).includes(otherDriver.id), false);
        assert.equal((await call(`/api/orders/${damagedId}`, d2)).status, 403);
        for (const cookie of [c, d2]) {
          assert.equal(
            (
              await call(`/api/orders/${damagedId}/resolve-exception`, cookie, {
                action: 'confirm_return',
              })
            ).status,
            403,
          );
        }
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/resolve-exception`, a, {
              action: 'invalid',
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/resolve-exception`, a, {
              action: 'confirm_return',
            })
          ).data.order.status,
          7,
        );
        assert.equal(
          (
            await call(`/api/orders/${damagedId}/resolve-exception`, a, {
              action: 'confirm_return',
            })
          ).status,
          409,
        );
        const damagedHistory = (await call(`/api/orders/${damagedId}`, a)).data.events;
        assert.deepEqual(
          damagedHistory.map((event) => event.action),
          ['return_confirmed', 'damage_reported'],
        );
        assert.equal(
          damagedHistory[0].actorUid,
          (await database.query("SELECT uid FROM lms2.admins WHERE aname = 'admin_test'")).rows[0]
            .uid,
        );
        assert.equal(damagedHistory[1].reason, '外箱破損');

        const unassignedId = (await call('/api/orders', a, { ...payload, addressId })).data.order
          .id;
        assert.equal(
          (
            await call(`/api/orders/${unassignedId}/damage`, a, {
              reason: '未指派即發現損壞',
            })
          ).data.order.status,
          5,
        );
        assert.equal(
          (
            await call(`/api/orders/${unassignedId}/resolve-exception`, a, {
              action: 'confirm_return',
              note: '已回收',
            })
          ).data.order.status,
          7,
        );
        const unassignedHistory = (await call(`/api/orders/${unassignedId}`, a)).data.events;
        assert.deepEqual(
          unassignedHistory.map((event) => [event.action, event.fromStatus, event.toStatus]),
          [
            ['return_confirmed', 5, 7],
            ['damage_reported', 1, 5],
          ],
        );

        const returnedId = (await call('/api/orders', a, { ...payload, addressId })).data.order.id;
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/assign`, a, {
              driverId: otherDriver.id,
            })
          ).status,
          200,
        );
        assert.equal((await call(`/api/orders/${returnedId}/start`, d2, {})).status, 200);
        assert.equal((await call(`/api/orders/${returnedId}/deliver`, d2, {})).status, 200);
        const deliveredAt = (
          await database.query('SELECT delivered_at FROM lms2.orders WHERE oid = $1', [returnedId])
        ).rows[0].delivered_at;
        assert.ok(deliveredAt);
        assert.equal(
          (await call('/api/orders?field=orderId&q=' + returnedId, c)).data.orders[0]
            .withinReturnWindow,
          true,
        );
        assert.equal((await call(`/api/orders/${returnedId}/return-request`, a, {})).status, 403);
        assert.equal((await call(`/api/orders/${returnedId}/return-request`, c2, {})).status, 404);
        const within = await call(`/api/orders/${returnedId}/return-request`, c, {});
        assert.equal(within.status, 200);
        assert.equal(within.data.order.status, 6);
        const exception = (
          await database.query(
            'SELECT status, delivered_at, exception_reason, exception_by FROM lms2.orders WHERE oid = $1',
            [returnedId],
          )
        ).rows[0];
        assert.equal(exception.status, 6);
        assert.equal(exception.exception_reason, '7天無理由退件');
        assert.equal(exception.exception_by, customer.id);
        assert.equal(exception.delivered_at.getTime(), deliveredAt.getTime());
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/resolve-exception`, a, {
              action: 'reject_return',
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/resolve-exception`, a, {
              action: 'reject_return',
              note: '資料不足',
            })
          ).data.order.status,
          4,
        );
        const afterReject = (
          await database.query('SELECT delivered_at FROM lms2.orders WHERE oid = $1', [returnedId])
        ).rows[0].delivered_at;
        assert.equal(afterReject.getTime(), deliveredAt.getTime());

        await database.query(
          "UPDATE lms2.orders SET delivered_at = now() - interval '8 days' WHERE oid = $1",
          [returnedId],
        );
        assert.equal(
          (await call('/api/orders?field=orderId&q=' + returnedId, c)).data.orders[0]
            .withinReturnWindow,
          false,
        );
        assert.equal((await call(`/api/orders/${returnedId}/return-request`, c, {})).status, 400);
        const nineEmoji = '😀'.repeat(9);
        const tenEmoji = '😀'.repeat(10);
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/return-request`, c, {
              reason: nineEmoji,
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/return-request`, c, {
              reason: '😀'.repeat(301),
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call(`/api/orders/${returnedId}/return-request`, c, {
              reason: tenEmoji,
            })
          ).data.order.status,
          6,
        );
        const returnedException = await call(`/api/orders/${returnedId}/resolve-exception`, a, {
          action: 'confirm_return',
          note: '已收回',
        });
        assert.equal(returnedException.data.order.status, 7);
        const returnedHistory = (await call(`/api/orders/${returnedId}`, a)).data.events;
        assert.deepEqual(
          returnedHistory.map((event) => event.action),
          ['return_confirmed', 'return_requested', 'return_rejected', 'return_requested'],
        );
        assert.equal(returnedHistory[1].reason, tenEmoji);
        const returnedHistoryForCustomer = (await call(`/api/orders/${returnedId}`, c)).data;
        assert.equal(Object.hasOwn(returnedHistoryForCustomer.order, 'exceptionBy'), false);
        for (const event of returnedHistoryForCustomer.events)
          assert.equal(Object.hasOwn(event, 'actorUid'), false);
        const resolvedForAdmin = (await call('/api/orders?field=orderId&q=' + returnedId, a)).data
          .orders[0];
        assert.equal(resolvedForAdmin.exceptionByName, 'admin_test');
        assert.equal(resolvedForAdmin.exceptionByRole, '管理員');
        const resolvedForCustomer = (await call('/api/orders?field=orderId&q=' + returnedId, c))
          .data.orders[0];
        assert.equal(resolvedForCustomer.exceptionByName, null);
        assert.equal(resolvedForCustomer.exceptionByRole, '管理員');
        assert.equal(JSON.stringify(resolvedForCustomer).includes('admin_test'), false);

        const limitedId = (await call('/api/orders', a, { ...payload, addressId })).data.order.id;
        assert.equal(
          (await call(`/api/orders/${limitedId}/assign`, a, { driverId: otherDriver.id })).status,
          200,
        );
        assert.equal((await call(`/api/orders/${limitedId}/start`, d2, {})).status, 200);
        assert.equal((await call(`/api/orders/${limitedId}/deliver`, d2, {})).status, 200);
        for (let attempt = 1; attempt <= 3; attempt++) {
          assert.equal(
            (await call(`/api/orders/${limitedId}/return-request`, c, {})).data.order.status,
            6,
          );
          assert.equal(
            (
              await call(`/api/orders/${limitedId}/resolve-exception`, a, {
                action: 'reject_return',
                note: `第 ${attempt} 次資料不足`,
              })
            ).data.order.status,
            4,
          );
        }
        const beforeLimitedAttempt = (
          await database.query(
            'SELECT status, exception_reason, exception_by, up_date FROM lms2.orders WHERE oid = $1',
            [limitedId],
          )
        ).rows[0];
        const limitedAttempt = await call(`/api/orders/${limitedId}/return-request`, c, {});
        assert.equal(limitedAttempt.status, 409);
        assert.equal(
          limitedAttempt.data.error,
          '此訂單的退件申請次數已達上限（最多 3 次），無法再次申請。',
        );
        const afterLimitedAttempt = (
          await database.query(
            'SELECT status, exception_reason, exception_by, up_date FROM lms2.orders WHERE oid = $1',
            [limitedId],
          )
        ).rows[0];
        assert.deepEqual(afterLimitedAttempt, beforeLimitedAttempt);
        assert.equal(afterLimitedAttempt.status, 4);
        const limitedRequested = (
          await database.query(
            "SELECT count(*)::integer AS count FROM lms2.order_events WHERE oid = $1 AND action = 'return_requested'",
            [limitedId],
          )
        ).rows[0];
        assert.equal(limitedRequested.count, 3);
        const limitedForCustomer = (await call('/api/orders?field=orderId&q=' + limitedId, c)).data
          .orders[0];
        assert.equal(limitedForCustomer.returnRequestCount, 3);
        assert.equal(limitedForCustomer.maxReturnRequests, 3);
        const limitedDetailForAdmin = (await call(`/api/orders/${limitedId}`, a)).data.order;
        assert.equal(limitedDetailForAdmin.returnRequestCount, 3);
        assert.equal(limitedDetailForAdmin.maxReturnRequests, 3);
        const limitedForDriver = (await call('/api/orders?field=orderId&q=' + limitedId, d2)).data
          .orders[0];
        assert.equal(Object.hasOwn(limitedForDriver, 'returnRequestCount'), false);
        assert.equal(Object.hasOwn(limitedForDriver, 'maxReturnRequests'), false);
      },
    );

    await t.test(
      'admin directory listing, password re-authentication, cross-table uniqueness and independent sessions',
      async () => {
        assert.equal((await call('/api/admin/admins', c)).status, 403);
        assert.equal((await call('/api/admin/admins', d)).status, 403);

        const wrongAuth = await call('/api/admin/admins', a, {
          username: 'admin_two',
          familyName: 'Lee',
          givenName: 'Ops',
          email: 'admin_two@example.invalid',
          phone: '91112222',
          password: 'Second-Admin-Test-123',
          currentPassword: 'Wrong-Password-123',
        });
        assert.equal(wrongAuth.status, 403);

        // Cross-table duplicate login name (colliding with customer_one) returns 409.
        const duplicateName = await call('/api/admin/admins', a, {
          username: 'CUSTOMER_ONE',
          familyName: 'Lee',
          givenName: 'Ops',
          email: 'admin_two@example.invalid',
          phone: '91112222',
          password: 'Second-Admin-Test-123',
          currentPassword: password,
        });
        assert.equal(duplicateName.status, 409);

        const created = await call('/api/admin/admins', a, {
          username: 'admin_two',
          familyName: 'Lee',
          givenName: 'Ops',
          email: 'admin_two@example.invalid',
          phone: '91112222',
          birthDate: '1995-07-14',
          location: 'Kowloon Bay',
          password: 'Second-Admin-Test-123',
          currentPassword: password,
        });
        assert.equal(created.status, 201);
        assert.match(created.data.user.id, /^A\d+$/);
        assert.equal(created.data.user.birthDate, '1995-07-14');

        const roster = await call('/api/admin/admins', a);
        assert.equal(roster.status, 200);
        assert.equal(roster.data.admins.length, 2);
        assert.equal(roster.data.admins[0].name, 'admin_two');

        const secondLogin = await call('/api/login', null, {
          username: 'admin_two',
          password: 'Second-Admin-Test-123',
        });
        assert.equal(secondLogin.status, 200);
        assert.equal((await call('/api/me', a)).status, 200);
        assert.equal((await call('/api/me', secondLogin.cookie)).status, 200);
      },
    );

    await t.test(
      'order proof photos upload, proxy download, RBAC privacy and storage persistence against PostgreSQL',
      async () => {
        const jpeg = Buffer.from([
          0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
        ]);
        const photoOrder = (await call('/api/orders', a, payload)).data.order;
        assert.equal(
          (await call(`/api/orders/${photoOrder.id}/assign`, a, { driverId: otherDriver.id }))
            .status,
          200,
        );
        assert.equal((await call(`/api/orders/${photoOrder.id}/start`, d2, {})).status, 200);
        assert.equal((await call(`/api/orders/${photoOrder.id}/deliver`, d2, {})).status, 200);

        const uploadDelivery = await fetch(
          `${base}/api/orders/${photoOrder.id}/photos?kind=delivery`,
          {
            method: 'POST',
            headers: { Cookie: d2, 'Content-Type': 'image/jpeg' },
            body: jpeg,
          },
        );
        assert.equal(uploadDelivery.status, 201);
        const { photo: deliveryPhoto } = await uploadDelivery.json();
        assert.equal(deliveryPhoto.kind, 'delivery');

        const adminDetail = (await call(`/api/orders/${photoOrder.id}`, a)).data;
        assert.equal(adminDetail.photos.length, 1);
        assert.equal(adminDetail.photos[0].uploadedBy, otherDriver.id);

        const customerDetail = (await call(`/api/orders/${photoOrder.id}`, c)).data;
        assert.equal(customerDetail.photos.length, 1);
        assert.equal(Object.hasOwn(customerDetail.photos[0], 'uploadedBy'), false);
        assert.equal(customerDetail.photos[0].uploadedByRole, '送貨員');

        const downloadByOwner = await fetch(`${base}${deliveryPhoto.url}`, {
          headers: { Cookie: c },
        });
        assert.equal(downloadByOwner.status, 200);
        assert.deepEqual(Buffer.from(await downloadByOwner.arrayBuffer()), jpeg);

        const downloadByOther = await fetch(`${base}${deliveryPhoto.url}`, {
          headers: { Cookie: c2 },
        });
        assert.equal(downloadByOther.status, 404);
      },
    );

    await t.test(
      'order tracking auto milestones, driver-only location updates and customer privacy against PostgreSQL',
      async () => {
        const trackedOrder = (await call('/api/orders', a, payload)).data.order;
        assert.equal(
          (await call(`/api/orders/${trackedOrder.id}/assign`, a, { driverId: otherDriver.id }))
            .status,
          200,
        );
        assert.equal((await call(`/api/orders/${trackedOrder.id}/start`, d2, {})).status, 200);

        // Only assigned driver on status 3 can post track updates.
        assert.equal(
          (await call(`/api/orders/${trackedOrder.id}/tracks`, a, { locationName: 'Admin Try' }))
            .status,
          403,
        );
        assert.equal(
          (await call(`/api/orders/${trackedOrder.id}/tracks`, c, { locationName: 'Customer Try' }))
            .status,
          403,
        );
        assert.equal(
          (await call(`/api/orders/${trackedOrder.id}/tracks`, d, { locationName: 'Other Driver' }))
            .status,
          404,
        );

        const update = await call(`/api/orders/${trackedOrder.id}/tracks`, d2, {
          locationName: '灣仔軒尼詩道',
          note: '預計 10 分鐘內送達',
          lat: 22.2776,
          lng: 114.1726,
        });
        assert.equal(update.status, 201);
        assert.equal(update.data.track.type, 2);

        assert.equal((await call(`/api/orders/${trackedOrder.id}/deliver`, d2, {})).status, 200);

        const adminDetail = (await call(`/api/orders/${trackedOrder.id}`, a)).data;
        assert.equal(adminDetail.tracks.length, 5);
        assert.equal(adminDetail.tracks[0].locationName, 'Flat 1, Test Road');
        assert.equal(adminDetail.tracks[1].locationName, '灣仔軒尼詩道');
        assert.equal(adminDetail.tracks[1].recordedBy, otherDriver.id);

        const customerDetail = (await call(`/api/orders/${trackedOrder.id}`, c)).data;
        assert.equal(customerDetail.tracks.length, 5);
        for (const track of customerDetail.tracks) {
          assert.equal(Object.hasOwn(track, 'recordedBy'), false);
        }
        assert.equal(customerDetail.tracks[1].recordedByRole, '送貨員');
      },
    );
  },
);
