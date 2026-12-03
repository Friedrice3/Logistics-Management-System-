import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cmToMm,
  mmToCm,
  readDamageReport,
  readExceptionResolution,
  readOrder,
  readOrderSearch,
  readReturnRequest,
} from '../src/order-validation.js';
import {
  availableDrivers,
  listOrders,
  reportOrderDamage,
  requestOrderReturn,
  resolveOrderException,
} from '../src/orders.js';

// Tiny in-memory order store for exception-flow tests; it mirrors only the
// SQL branches those functions use and never connects to PostgreSQL.
function createExceptionDatabase(orders, staff = []) {
  const store = new Map(orders.map((order) => [String(order.oid), { ...order }]));
  const database = {
    store,
    staff,
    async query(sql, parameters = []) {
      if (sql.includes('SET status = 5')) {
        const admin = parameters.length === 3;
        const [reason, by, oid, owner] = parameters;
        const order = store.get(String(oid));
        const allowed =
          order &&
          (admin
            ? [1, 2, 3].includes(order.status)
            : order.duid === owner && [2, 3].includes(order.status));
        if (!allowed) return { rowCount: 0, rows: [] };
        order.status = 5;
        order.exception_reason = reason;
        order.exception_note = null;
        order.exception_by = by;
        return { rowCount: 1, rows: [{ oid: order.oid }] };
      }
      if (sql.includes('WITH target AS')) {
        const [oid, reason, by, owner] = parameters;
        const order = store.get(String(oid));
        const within = order?.withinSevenDays !== false;
        if (
          !order ||
          order.cuid !== owner ||
          order.status !== 4 ||
          !(within || reason.length >= 10)
        ) {
          return { rowCount: 0, rows: [] };
        }
        order.status = 6;
        order.exception_reason = within ? reason || '7天無理由退件' : reason;
        order.exception_note = null;
        order.exception_by = by;
        return { rowCount: 1, rows: [{ oid: order.oid, within_seven_days: within }] };
      }
      if (sql.includes('SET status = $1, exception_note = $2')) {
        const [status, note, by, oid] = parameters;
        const order = store.get(String(oid));
        const allowed =
          order && (status === 7 ? [5, 6].includes(order.status) : order.status === 6);
        if (!allowed) return { rowCount: 0, rows: [] };
        order.status = status;
        order.exception_note = note;
        order.exception_by = by;
        return { rowCount: 1, rows: [{ oid: order.oid }] };
      }
      if (sql.startsWith('SELECT status FROM lms2.orders WHERE oid = $1 AND duid = $2')) {
        const order = store.get(String(parameters[0]));
        const rows = order && order.duid === parameters[1] ? [{ status: order.status }] : [];
        return { rowCount: rows.length, rows };
      }
      if (sql.startsWith('SELECT status FROM lms2.orders WHERE oid = $1')) {
        const order = store.get(String(parameters[0]));
        const rows = order ? [{ status: order.status }] : [];
        return { rowCount: rows.length, rows };
      }
      if (sql.includes('SELECT cuid, status')) {
        const order = store.get(String(parameters[0]));
        const rows = order
          ? [
              {
                cuid: order.cuid,
                status: order.status,
                within_seven_days: order.withinSevenDays !== false,
              },
            ]
          : [];
        return { rowCount: rows.length, rows };
      }
      if (sql.includes('active_count') && sql.includes('FROM lms2.staff')) {
        const rows = staff
          .map((row) => ({
            uid: row.uid,
            sname: row.uid,
            fname: 'Test',
            lname: 'Driver',
            deliveryway: 1,
            active_count: [...store.values()].filter(
              (order) => order.duid === row.uid && [2, 3].includes(order.status),
            ).length,
          }))
          .filter((row) => row.active_count < parameters[0]);
        return { rowCount: rows.length, rows };
      }
      throw new Error('Unexpected query in order exception test');
    },
  };
  return database;
}

test('cm/mm conversion preserves three cm decimals and rejects overflow or excess precision', () => {
  for (const [cm, mm] of [
    ['0.001', '0.01'],
    ['10', '100.00'],
    ['12.345', '123.45'],
    ['999.999', '9999.99'],
  ]) {
    assert.equal(cmToMm(cm), mm);
    assert.equal(Number(mmToCm(mm)), Number(cm));
  }
  for (const invalid of ['0', '-1', '1000', '1.2345', 'NaN', '1e2', null]) {
    assert.throws(
      () => cmToMm(invalid),
      (error) => error.status === 400,
    );
  }
});

test('driver counts use the signed-in UID and remain independent of search and pagination', async () => {
  let summaryQueries = 0;
  const database = {
    async query(sql, parameters) {
      if (sql.includes('FILTER')) {
        summaryQueries++;
        assert.deepEqual(parameters, ['S1']);
        assert.match(sql, /WHERE duid = \$1/);
        assert.match(sql, /WHERE status = 2/);
        assert.match(sql, /WHERE status = 3/);
        return { rows: [{ assigned: 2, out_for_delivery: 1 }] };
      }
      return { rows: sql.includes('LIMIT') ? [] : [{ total: 25 }] };
    },
  };

  const response = await listOrders(
    database,
    { uid: 'S1', role: 2 },
    {
      field: 'status',
      q: '4',
      page: '2',
      driverId: 'S2',
    },
  );
  assert.equal(response.page, 2);
  assert.equal(response.total, 25);
  assert.deepEqual(response.driverCounts, { assigned: 2, outForDelivery: 1 });
  assert.equal(summaryQueries, 1);

  for (const role of [1, 3]) {
    const other = await listOrders(database, { uid: role === 1 ? 'C1' : 'A1', role });
    assert.equal(Object.hasOwn(other, 'driverCounts'), false);
  }
  assert.equal(summaryQueries, 1);
});

test('order validation supports saved addresses or a new address and rejects incomplete inputs', () => {
  const body = {
    customerId: 'c1',
    address: { line: 'Test address', recipientName: 'Test User', phone: '+852 1234 5678' },
    package: { name: 'Books' },
  };
  const parsed = readOrder(body);
  assert.equal(parsed.customerId, 'C1');
  assert.equal(parsed.parcel.lengthMm, '100.00');
  assert.equal(parsed.parcel.weightKg, '1.00');
  assert.equal(
    readOrder({ ...body, address: undefined, addressId: '00000000-0000-0000-0000-000000000001' })
      .address,
    null,
  );
  for (const input of [
    null,
    { ...body, customerId: 'A1' },
    { ...body, address: { ...body.address, phone: '123' } },
    { ...body, package: { name: 'Books', weightKg: '1.234' } },
  ]) {
    assert.throws(
      () => readOrder(input),
      (error) => error.status === 400,
    );
  }
});

test('search accepts bigint IDs without number rounding and restricts role-specific fields', () => {
  assert.equal(readOrderSearch({ q: '9223372036854775807' }, 1).value, '9223372036854775807');
  assert.equal(readOrderSearch({ field: 'driverId', q: 's10' }, 3).value, 'S10');
  for (const [query, role] of [
    [{ field: 'customerId', q: 'C2' }, 1],
    [{ field: 'driverId' }, 2],
    [{ q: '9223372036854775808' }, 3],
    [{ q: '1 OR 1=1' }, 3],
    [{ q: ['1', '2'] }, 3],
  ]) {
    assert.throws(
      () => readOrderSearch(query, role),
      (error) => error.status === 400,
    );
  }
});

test('exception statuses are searchable and exception inputs enforce their limits', () => {
  for (const status of ['1', '2', '3', '4', '5', '6', '7']) {
    assert.equal(readOrderSearch({ field: 'status', q: status }, 3).value, Number(status));
  }
  for (const query of ['0', '8', '1 OR 1=1', '']) {
    if (!query) continue;
    assert.throws(
      () => readOrderSearch({ field: 'status', q: query }, 1),
      (error) => error.status === 400,
    );
  }

  assert.deepEqual(readDamageReport({ reason: '  外箱破損  ' }), { reason: '外箱破損' });
  for (const body of [null, {}, { reason: '   ' }, { reason: 'x'.repeat(301) }]) {
    assert.throws(
      () => readDamageReport(body),
      (error) => error.status === 400,
    );
  }

  assert.equal(readReturnRequest({}), '');
  assert.equal(readReturnRequest({ reason: '   ' }), '');
  assert.equal(readReturnRequest({ reason: '  外箱破損  ' }), '外箱破損');
  assert.throws(
    () => readReturnRequest({ reason: 'x'.repeat(301) }),
    (error) => error.status === 400,
  );
  const lateMessage = '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。';
  for (const body of [{}, { reason: '123456789' }]) {
    assert.throws(
      () => readReturnRequest(body, { requireDetailedReason: true }),
      (error) => error.status === 400 && error.message === lateMessage,
    );
  }
  assert.equal(
    readReturnRequest({ reason: ' 1234567890 ' }, { requireDetailedReason: true }),
    '1234567890',
  );

  assert.deepEqual(readExceptionResolution({ action: 'confirm_return' }), {
    action: 'confirm_return',
    note: '',
  });
  assert.deepEqual(readExceptionResolution({ action: 'confirm_return', note: '   ' }), {
    action: 'confirm_return',
    note: '',
  });
  assert.deepEqual(readExceptionResolution({ action: 'confirm_return', note: ' 已收回包裹 ' }), {
    action: 'confirm_return',
    note: '已收回包裹',
  });
  assert.deepEqual(readExceptionResolution({ action: 'reject_return', note: ' 資料不足 ' }), {
    action: 'reject_return',
    note: '資料不足',
  });
  for (const body of [
    null,
    { action: 'unknown', note: 'x' },
    { action: 'reject_return' },
    { action: 'reject_return', note: '   ' },
    { action: 'confirm_return', note: 'x'.repeat(301) },
  ]) {
    assert.throws(
      () => readExceptionResolution(body),
      (error) => error.status === 400,
    );
  }
});

test('damage reports enforce role ownership and release the driver capacity slot', async () => {
  const orders = Array.from({ length: 10 }, (_, index) => ({
    oid: String(index + 1),
    cuid: 'C1',
    duid: 'S1',
    status: 2,
  }));
  const database = createExceptionDatabase(orders, [{ uid: 'S1' }]);
  assert.deepEqual(await availableDrivers(database), []);

  assert.equal(
    (await reportOrderDamage(database, { uid: 'S1', role: 2 }, '1', { reason: '外箱破損' })).status,
    5,
  );
  assert.equal(database.store.get('1').status, 5);
  const available = await availableDrivers(database);
  assert.equal(available.length, 1);
  assert.equal(available[0].id, 'S1');
  assert.equal(available[0].activeOrderCount, 9);

  database.store.set('2', { oid: '2', cuid: 'C1', duid: 'S2', status: 2 });
  await assert.rejects(
    reportOrderDamage(database, { uid: 'S1', role: 2 }, '2', { reason: '外箱破損' }),
    (error) => error.status === 404,
  );
  database.store.set('3', { oid: '3', cuid: 'C1', duid: 'S1', status: 1 });
  await assert.rejects(
    reportOrderDamage(database, { uid: 'S1', role: 2 }, '3', { reason: '外箱破損' }),
    (error) => error.status === 409,
  );
  await assert.rejects(
    reportOrderDamage(database, { uid: 'C1', role: 1 }, '4', { reason: '外箱破損' }),
    (error) => error.status === 403,
  );
  assert.equal(
    (await reportOrderDamage(database, { uid: 'A1', role: 3 }, '3', { reason: '外箱破損' })).status,
    5,
  );
  database.store.set('5', { oid: '5', cuid: 'C1', duid: 'S1', status: 4 });
  await assert.rejects(
    reportOrderDamage(database, { uid: 'A1', role: 3 }, '5', { reason: '外箱破損' }),
    (error) => error.status === 409,
  );
  await assert.rejects(
    reportOrderDamage(database, { uid: 'A1', role: 3 }, '999', { reason: '外箱破損' }),
    (error) => error.status === 404,
  );
});

test('return requests respect the 7-day window and rejection keeps delivered_at', async () => {
  const database = createExceptionDatabase([
    {
      oid: '10',
      cuid: 'C1',
      duid: 'S1',
      status: 4,
      delivered_at: '2026-11-20T00:00:00.000Z',
      withinSevenDays: true,
    },
  ]);

  await assert.rejects(
    requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {
      reason: 'x'.repeat(301),
    }),
    (error) => error.status === 400,
  );
  assert.equal((await requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {})).status, 6);
  assert.equal(database.store.get('10').exception_reason, '7天無理由退件');

  const deliveredAt = database.store.get('10').delivered_at;
  assert.equal(
    (
      await resolveOrderException(database, { uid: 'A1', role: 3 }, '10', {
        action: 'reject_return',
        note: '資料不足',
      })
    ).status,
    4,
  );
  assert.equal(database.store.get('10').delivered_at, deliveredAt);
  assert.equal(database.store.get('10').exception_note, '資料不足');

  database.store.get('10').withinSevenDays = false;
  const lateMessage = '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。';
  for (const body of [{}, { reason: '123456789' }]) {
    await assert.rejects(
      requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', body),
      (error) => error.status === 400 && error.message === lateMessage,
    );
  }
  assert.equal(
    (
      await requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {
        reason: '1234567890',
      })
    ).status,
    6,
  );
  assert.equal(database.store.get('10').exception_reason, '1234567890');

  await assert.rejects(
    requestOrderReturn(database, { uid: 'C2', role: 1 }, '10', {
      reason: '1234567890',
    }),
    (error) => error.status === 404,
  );
  await assert.rejects(
    requestOrderReturn(database, { uid: 'S1', role: 2 }, '10', {}),
    (error) => error.status === 403,
  );
  await assert.rejects(
    resolveOrderException(database, { uid: 'C1', role: 1 }, '10', {
      action: 'confirm_return',
    }),
    (error) => error.status === 403,
  );
  await assert.rejects(
    resolveOrderException(database, { uid: 'S1', role: 2 }, '10', {
      action: 'confirm_return',
    }),
    (error) => error.status === 403,
  );
  assert.equal(
    (
      await resolveOrderException(database, { uid: 'A1', role: 3 }, '10', {
        action: 'confirm_return',
        note: '已收回',
      })
    ).status,
    7,
  );
  assert.equal(database.store.get('10').exception_note, '已收回');
});

test('listOrders exposes exception actor names according to role privacy', async () => {
  const baseRow = {
    oid: 1,
    status: 5,
    adreen: 'Flat 1',
    cuid: 'C1',
    customer_name: 'customer_one',
    customer_family_name: 'Chan',
    duid: 'S1',
    driver_family_name: 'Lee',
    driver_given_name: 'Driver',
    recipient_name: 'Recipient',
    tel: '12345678',
    pcode: '',
    address_type: 1,
    cdate: '2026-12-01T00:00:00.000Z',
    up_date: '2026-12-01T01:00:00.000Z',
    delivered_at: null,
    exception_reason: '外箱破損',
    exception_note: null,
    package_name: 'Books',
    package_type: 1,
    weight: '1.00',
    length: '100.00',
    width: '100.00',
    height: '100.00',
  };
  const mockRows = [
    {
      ...baseRow,
      oid: 1,
      status: 4,
      within_return_window: true,
      exception_by: 'S1',
      exception_staff_family_name: 'Lee',
      exception_staff_given_name: 'Driver',
    },
    {
      ...baseRow,
      oid: 2,
      status: 4,
      within_return_window: false,
      exception_by: 'C1',
      exception_customer_name: 'customer_one',
      exception_customer_family_name: 'Chan',
      exception_customer_given_name: 'Ming',
    },
    {
      ...baseRow,
      oid: 3,
      status: 7,
      within_return_window: null,
      exception_by: 'A1',
      exception_admin_name: 'admin_test',
    },
  ];
  let listSql = '';
  const database = {
    async query(sql) {
      if (sql.includes('count(*)')) return { rows: [{ total: mockRows.length }] };
      listSql = sql;
      return { rows: mockRows };
    },
  };

  const adminView = await listOrders(database, { uid: 'A1', role: 3 });
  assert.match(
    listSql,
    /COALESCE\(o\.delivered_at, o\.up_date, o\.cdate\) >= now\(\) - interval '7 days'/,
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.exceptionByName),
    ['Lee Driver', 'Chan Ming', 'admin_test'],
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.withinReturnWindow),
    [true, false, null],
  );

  const customerView = await listOrders(database, { uid: 'C1', role: 1 });
  assert.deepEqual(
    customerView.orders.map((order) => order.exceptionByName),
    ['Lee', 'Chan Ming', null],
  );
  assert.deepEqual(
    customerView.orders.map((order) => order.withinReturnWindow),
    [true, false, null],
  );
});
