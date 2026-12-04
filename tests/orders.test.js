import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RETURN_REQUESTS_PER_ORDER,
  cmToMm,
  codePointLength,
  mmToCm,
  readDamageReport,
  readExceptionResolution,
  readOrder,
  readOrderSearch,
  readReturnRequest,
} from '../src/order-validation.js';
import {
  availableDrivers,
  getOrderDetails,
  listOrders,
  reportOrderDamage,
  requestOrderReturn,
  resolveOrderException,
} from '../src/orders.js';

// Tiny in-memory order store for exception-flow tests; it mirrors only the
// SQL branches those functions use and never connects to PostgreSQL.
function createExceptionDatabase(orders, staff = []) {
  const store = new Map(orders.map((order) => [String(order.oid), { ...order }]));
  const events = [];
  const transactions = [];
  let eventId = 0;
  let snapshot = null;

  function begin() {
    snapshot = {
      store: new Map([...store].map(([key, value]) => [key, structuredClone(value)])),
      events: events.map((event) => ({ ...event })),
    };
    transactions.push('BEGIN');
  }

  function commit() {
    snapshot = null;
    transactions.push('COMMIT');
  }

  function rollback() {
    if (snapshot) {
      store.clear();
      for (const [key, value] of snapshot.store) store.set(key, value);
      events.splice(0, events.length, ...snapshot.events);
      snapshot = null;
    }
    transactions.push('ROLLBACK');
  }

  async function query(sql, parameters = []) {
    const statement = sql.replace(/\s+/g, ' ').trim();
    if (statement === 'BEGIN') {
      begin();
      return { rowCount: 0, rows: [] };
    }
    if (statement === 'COMMIT') {
      commit();
      return { rowCount: 0, rows: [] };
    }
    if (statement === 'ROLLBACK') {
      rollback();
      return { rowCount: 0, rows: [] };
    }
    if (statement.startsWith('SELECT oid, duid, status FROM lms2.orders')) {
      const order = store.get(String(parameters[0]));
      const rows = order ? [{ oid: order.oid, duid: order.duid, status: order.status }] : [];
      return { rowCount: rows.length, rows };
    }
    if (statement.startsWith('SELECT oid, status, exception_reason FROM lms2.orders')) {
      const order = store.get(String(parameters[0]));
      const rows = order
        ? [{ oid: order.oid, status: order.status, exception_reason: order.exception_reason }]
        : [];
      return { rowCount: rows.length, rows };
    }
    if (statement.includes('within_seven_days')) {
      const order = store.get(String(parameters[0]));
      const rows = order
        ? [
            {
              oid: order.oid,
              cuid: order.cuid,
              status: order.status,
              exception_reason: order.exception_reason,
              within_seven_days: order.withinSevenDays !== false,
            },
          ]
        : [];
      return { rowCount: rows.length, rows };
    }
    if (
      statement.startsWith(
        'SELECT count(*)::integer AS count FROM lms2.order_events WHERE oid = $1',
      )
    ) {
      const oid = String(parameters[0]);
      const count = events.filter(
        (event) => event.oid === oid && event.action === 'return_requested',
      ).length;
      return { rowCount: 1, rows: [{ count }] };
    }
    if (statement.startsWith('UPDATE lms2.orders SET status = 5')) {
      const [reason, by, oid, fromStatus] = parameters;
      const order = store.get(String(oid));
      if (!order || order.status !== Number(fromStatus)) return { rowCount: 0, rows: [] };
      order.status = 5;
      order.exception_reason = reason;
      order.exception_note = null;
      order.exception_by = by;
      return { rowCount: 1, rows: [{ oid: order.oid }] };
    }
    if (statement.startsWith('UPDATE lms2.orders SET status = 6')) {
      const [reason, by, oid, owner] = parameters;
      const order = store.get(String(oid));
      if (!order || order.cuid !== owner || order.status !== 4) {
        return { rowCount: 0, rows: [] };
      }
      order.status = 6;
      order.exception_reason = reason;
      order.exception_note = null;
      order.exception_by = by;
      return { rowCount: 1, rows: [{ oid: order.oid }] };
    }
    if (statement.startsWith('UPDATE lms2.orders SET status = $1')) {
      const [status, note, by, oid, fromStatus] = parameters;
      const order = store.get(String(oid));
      if (!order || order.status !== Number(fromStatus)) return { rowCount: 0, rows: [] };
      order.status = Number(status);
      order.exception_note = note;
      order.exception_by = by;
      return { rowCount: 1, rows: [{ oid: order.oid }] };
    }
    if (statement.startsWith('INSERT INTO lms2.order_events')) {
      const [oid, action, fromStatus, toStatus, actorUid, reason, note] = parameters;
      events.push({
        id: String(++eventId),
        oid: String(oid),
        action,
        from_status: Number(fromStatus),
        to_status: Number(toStatus),
        actor_uid: actorUid,
        reason,
        note,
        created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, events.length)).toISOString(),
      });
      return { rowCount: 1, rows: [] };
    }
    if (statement.startsWith('INSERT INTO lms2.track')) {
      return { rowCount: 1, rows: [] };
    }
    if (statement.startsWith('SELECT status FROM lms2.orders WHERE oid = $1 AND duid = $2')) {
      const order = store.get(String(parameters[0]));
      const rows = order && order.duid === parameters[1] ? [{ status: order.status }] : [];
      return { rowCount: rows.length, rows };
    }
    if (statement.startsWith('SELECT status FROM lms2.orders WHERE oid = $1')) {
      const order = store.get(String(parameters[0]));
      const rows = order ? [{ status: order.status }] : [];
      return { rowCount: rows.length, rows };
    }
    if (statement.startsWith('SELECT cuid, status')) {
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
    if (statement.includes('active_count') && statement.includes('FROM lms2.staff')) {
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
    throw new Error('Unexpected query in order exception test: ' + statement.slice(0, 80));
  }

  const client = { query, release() {} };
  return {
    store,
    staff,
    events,
    transactions,
    query,
    async connect() {
      return client;
    },
  };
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

test('driver and admin counts remain independent of search and pagination', async () => {
  let driverSummaryQueries = 0;
  let exceptionSummaryQueries = 0;
  const database = {
    async query(sql, parameters) {
      if (sql.includes('FILTER') && sql.includes('WHERE duid = $1')) {
        driverSummaryQueries++;
        assert.deepEqual(parameters, ['S1']);
        assert.match(sql, /WHERE status = 2/);
        assert.match(sql, /WHERE status = 3/);
        return { rows: [{ assigned: 2, out_for_delivery: 1 }] };
      }
      if (sql.includes('FILTER') && sql.includes('WHERE status IN (5, 6)')) {
        exceptionSummaryQueries++;
        assert.equal(parameters, undefined);
        assert.match(sql, /WHERE status = 5/);
        assert.match(sql, /WHERE status = 6/);
        return { rows: [{ damaged: 4, return_requested: 2 }] };
      }
      return { rows: sql.includes('LIMIT') ? [] : [{ total: 25 }] };
    },
  };

  const driver = await listOrders(
    database,
    { uid: 'S1', role: 2 },
    {
      field: 'status',
      q: '4',
      page: '2',
      driverId: 'S2',
    },
  );
  assert.equal(driver.page, 2);
  assert.equal(driver.total, 25);
  assert.deepEqual(driver.driverCounts, { assigned: 2, outForDelivery: 1 });
  assert.equal(Object.hasOwn(driver, 'exceptionCounts'), false);
  assert.equal(driverSummaryQueries, 1);
  assert.equal(exceptionSummaryQueries, 0);

  const admin = await listOrders(database, { uid: 'A1', role: 3 });
  assert.deepEqual(admin.exceptionCounts, { damaged: 4, returnRequested: 2 });
  assert.equal(Object.hasOwn(admin, 'driverCounts'), false);
  assert.equal(exceptionSummaryQueries, 1);

  const customer = await listOrders(database, { uid: 'C1', role: 1 });
  assert.equal(Object.hasOwn(customer, 'driverCounts'), false);
  assert.equal(Object.hasOwn(customer, 'exceptionCounts'), false);
  assert.equal(driverSummaryQueries, 1);
  assert.equal(exceptionSummaryQueries, 1);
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

test('text limits count Unicode code points like PostgreSQL char_length()', () => {
  const emoji = '😀';
  assert.equal(codePointLength(emoji.repeat(9)), 9);
  assert.equal(emoji.repeat(300).length, 600);
  assert.equal(readDamageReport({ reason: emoji.repeat(300) }).reason, emoji.repeat(300));
  assert.throws(
    () => readDamageReport({ reason: emoji.repeat(301) }),
    (error) => error.status === 400,
  );

  const lateMessage = '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。';
  assert.throws(
    () => readReturnRequest({ reason: emoji.repeat(9) }, { requireDetailedReason: true }),
    (error) => error.status === 400 && error.message === lateMessage,
  );
  assert.equal(
    readReturnRequest({ reason: emoji.repeat(10) }, { requireDetailedReason: true }),
    emoji.repeat(10),
  );
  assert.throws(
    () => readReturnRequest({ reason: emoji.repeat(301) }),
    (error) => error.status === 400,
  );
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
  assert.deepEqual(database.transactions, ['BEGIN', 'COMMIT']);
  assert.deepEqual(
    database.events.map((event) => event.action),
    ['damage_reported'],
  );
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

test('admin can damage an unassigned CREATE order and then confirm its return', async () => {
  const database = createExceptionDatabase([{ oid: '50', cuid: 'C1', duid: null, status: 1 }]);
  assert.equal(
    (
      await reportOrderDamage(database, { uid: 'A1', role: 3 }, '50', {
        reason: '未指派即發現損壞',
      })
    ).status,
    5,
  );
  assert.equal(database.store.get('50').status, 5);
  assert.equal(
    (
      await resolveOrderException(database, { uid: 'A1', role: 3 }, '50', {
        action: 'confirm_return',
        note: '已回收',
      })
    ).status,
    7,
  );
  assert.equal(database.store.get('50').status, 7);
  assert.deepEqual(
    database.events.map((event) => [event.action, event.from_status, event.to_status]),
    [
      ['damage_reported', 1, 5],
      ['return_confirmed', 5, 7],
    ],
  );
  assert.equal(database.events[0].reason, '未指派即發現損壞');
  assert.equal(database.events[1].note, '已回收');
  assert.deepEqual(database.transactions, ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT']);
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

  const tooLong = '😀'.repeat(301);
  await assert.rejects(
    requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {
      reason: tooLong,
    }),
    (error) => error.status === 400,
  );
  assert.equal(database.events.length, 0);
  assert.equal((await requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {})).status, 6);
  assert.equal(database.store.get('10').exception_reason, '7天無理由退件');
  assert.equal(database.events[0].action, 'return_requested');
  assert.equal(database.events[0].reason, '7天無理由退件');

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
  assert.deepEqual(
    database.events.map((event) => event.action),
    ['return_requested', 'return_rejected'],
  );

  database.store.get('10').withinSevenDays = false;
  const lateMessage = '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。';
  const beforeLateAttempts = database.events.length;
  for (const body of [{}, { reason: '😀'.repeat(9) }, { reason: '123456789' }]) {
    await assert.rejects(
      requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', body),
      (error) => error.status === 400 && error.message === lateMessage,
    );
  }
  assert.equal(database.events.length, beforeLateAttempts);
  assert.equal(
    (
      await requestOrderReturn(database, { uid: 'C1', role: 1 }, '10', {
        reason: '😀'.repeat(10),
      })
    ).status,
    6,
  );
  assert.equal(database.store.get('10').exception_reason, '😀'.repeat(10));
  assert.equal(database.events.at(-1).reason, '😀'.repeat(10));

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

test('rejected requests can be applied again without losing earlier audit events', async () => {
  const database = createExceptionDatabase([
    {
      oid: '30',
      cuid: 'C1',
      duid: 'S1',
      status: 4,
      withinSevenDays: true,
    },
  ]);
  await requestOrderReturn(database, { uid: 'C1', role: 1 }, '30', { reason: '尺寸不合' });
  await resolveOrderException(database, { uid: 'A1', role: 3 }, '30', {
    action: 'reject_return',
    note: '請補交照片',
  });
  await requestOrderReturn(database, { uid: 'C1', role: 1 }, '30', {
    reason: '已補交照片，再次申請',
  });
  assert.deepEqual(
    database.events.map((event) => [event.action, event.from_status, event.to_status]),
    [
      ['return_requested', 4, 6],
      ['return_rejected', 6, 4],
      ['return_requested', 4, 6],
    ],
  );
  assert.equal(database.events[1].note, '請補交照片');
  assert.equal(database.events[1].reason, '尺寸不合');
});

test('return requests stop at the third application and the fourth attempt changes nothing', async () => {
  const database = createExceptionDatabase([
    { oid: '60', cuid: 'C1', duid: 'S1', status: 4, withinSevenDays: true },
  ]);
  for (let attempt = 1; attempt <= MAX_RETURN_REQUESTS_PER_ORDER; attempt++) {
    assert.equal(
      (
        await requestOrderReturn(database, { uid: 'C1', role: 1 }, '60', {
          reason: `第 ${attempt} 次申請`,
        })
      ).status,
      6,
    );
    assert.equal(
      (
        await resolveOrderException(database, { uid: 'A1', role: 3 }, '60', {
          action: 'reject_return',
          note: `第 ${attempt} 次資料不足`,
        })
      ).status,
      4,
    );
  }
  assert.equal(database.store.get('60').status, 4);
  assert.equal(database.events.length, MAX_RETURN_REQUESTS_PER_ORDER * 2);
  const beforeAttempt = {
    status: database.store.get('60').status,
    events: database.events.length,
    transactions: database.transactions.length,
  };

  await assert.rejects(
    requestOrderReturn(database, { uid: 'C1', role: 1 }, '60', {
      reason: '第四次申請',
    }),
    (error) =>
      error.status === 409 &&
      error.message === '此訂單的退件申請次數已達上限（最多 3 次），無法再次申請。',
  );
  assert.equal(database.store.get('60').status, beforeAttempt.status);
  assert.equal(database.events.length, beforeAttempt.events);
  assert.deepEqual(database.transactions.slice(beforeAttempt.transactions), ['BEGIN', 'ROLLBACK']);
  assert.equal(
    database.events.filter((event) => event.action === 'return_requested').length,
    MAX_RETURN_REQUESTS_PER_ORDER,
  );
});

test('failed exception transitions roll back without appending history', async () => {
  const database = createExceptionDatabase([
    { oid: '40', cuid: 'C1', duid: 'S1', status: 5, exception_reason: '外箱破損' },
  ]);
  await assert.rejects(
    resolveOrderException(database, { uid: 'A1', role: 3 }, '40', {
      action: 'reject_return',
      note: '狀態不符',
    }),
    { status: 409 },
  );
  assert.deepEqual(database.transactions, ['BEGIN', 'ROLLBACK']);
  assert.equal(database.events.length, 0);
  assert.equal(database.store.get('40').status, 5);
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
      return_request_count: 3,
      exception_by: 'S1',
      exception_staff_family_name: 'Lee',
      exception_staff_given_name: 'Driver',
    },
    {
      ...baseRow,
      oid: 2,
      status: 4,
      within_return_window: false,
      return_request_count: 1,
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
      return_request_count: 0,
      exception_by: 'A1',
      exception_admin_name: 'admin_test',
    },
  ];
  let listSql = '';
  const database = {
    async query(sql) {
      if (sql.includes('FILTER')) {
        return { rows: [{ damaged: 2, return_requested: 1 }] };
      }
      if (sql.includes('AS total FROM lms2.orders o'))
        return { rows: [{ total: mockRows.length }] };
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
    adminView.orders.map((order) => order.exceptionByRole),
    ['送貨員', '客戶', '管理員'],
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.exceptionBy),
    ['S1', 'C1', 'A1'],
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.withinReturnWindow),
    [true, false, null],
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.returnRequestCount),
    [3, 1, 0],
  );
  assert.deepEqual(
    adminView.orders.map((order) => order.maxReturnRequests),
    [MAX_RETURN_REQUESTS_PER_ORDER, MAX_RETURN_REQUESTS_PER_ORDER, MAX_RETURN_REQUESTS_PER_ORDER],
  );
  assert.match(
    listSql,
    /SELECT count\(\*\)::integer FROM lms2\.order_events re\s+WHERE re\.oid = o\.oid AND re\.action = 'return_requested'/,
  );
  assert.deepEqual(adminView.exceptionCounts, { damaged: 2, returnRequested: 1 });

  const customerView = await listOrders(database, { uid: 'C1', role: 1 });
  assert.deepEqual(
    customerView.orders.map((order) => order.exceptionByName),
    ['Lee', 'Chan Ming', null],
  );
  assert.deepEqual(
    customerView.orders.map((order) => order.exceptionByRole),
    ['送貨員', '客戶', '管理員'],
  );
  for (const order of customerView.orders) {
    assert.equal(Object.hasOwn(order, 'exceptionBy'), false);
  }
  assert.equal(JSON.stringify(customerView.orders[0]).includes('S1'), false);
  assert.equal(JSON.stringify(customerView.orders[2]).includes('A1'), false);
  assert.deepEqual(
    customerView.orders.map((order) => order.withinReturnWindow),
    [true, false, null],
  );
  assert.deepEqual(
    customerView.orders.map((order) => order.returnRequestCount),
    [3, 1, 0],
  );

  const driverView = await listOrders(database, { uid: 'S1', role: 2 });
  assert.doesNotMatch(listSql, /return_request_count/);
  for (const order of driverView.orders) {
    assert.equal(Object.hasOwn(order, 'returnRequestCount'), false);
    assert.equal(Object.hasOwn(order, 'maxReturnRequests'), false);
  }
});

test('getOrderDetails returns history but never leaks internal actor UIDs to Customers', async () => {
  const detailRow = {
    oid: '77',
    status: 5,
    adreen: 'Flat 7',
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
    up_date: '2026-12-02T00:00:00.000Z',
    delivered_at: null,
    within_return_window: null,
    return_request_count: 2,
    exception_reason: '外箱破損',
    exception_note: null,
    exception_by: 'S1',
    exception_staff_family_name: 'Lee',
    exception_staff_given_name: 'Driver',
    package_name: 'Books',
    package_type: 1,
    weight: '1.00',
    length: '100.00',
    width: '100.00',
    height: '100.00',
  };
  const eventRows = [
    {
      id: '2',
      action: 'return_confirmed',
      from_status: 5,
      to_status: 7,
      actor_uid: 'A1',
      reason: '外箱破損',
      note: '已收回',
      created_at: '2026-12-03T00:00:00.000Z',
      actor_admin_name: 'admin_test',
    },
    {
      id: '1',
      action: 'damage_reported',
      from_status: 3,
      to_status: 5,
      actor_uid: 'S1',
      reason: '外箱破損',
      note: null,
      created_at: '2026-12-02T00:00:00.000Z',
      actor_staff_family_name: 'Lee',
      actor_staff_given_name: 'Driver',
    },
  ];
  let lastEventSql = '';
  let lastPhotoSql = '';
  let lastTrackSql = '';
  const trackRows = [
    {
      uuid: '22222222-2222-4222-8222-222222222222',
      oid: '77',
      auuid: null,
      type: 2,
      location_name: '灣仔軒尼詩道',
      note: '派送中',
      lat: '22.277600',
      lng: '114.172600',
      recorded_by: 'S1',
      tdate: '2026-12-01T02:10:00.000Z',
      recorder_customer_name: null,
      recorder_customer_family_name: null,
      recorder_customer_given_name: null,
      recorder_staff_family_name: 'Lee',
      recorder_staff_given_name: 'Driver',
      recorder_admin_name: null,
    },
  ];
  const photoRows = [
    {
      photo_id: '11111111-1111-4111-8111-111111111111',
      oid: '77',
      kind: 'damage',
      mime_type: 'image/jpeg',
      size_bytes: 12345,
      uploaded_by: 'S1',
      created_at: '2026-12-01T02:00:00.000Z',
      uploader_customer_name: null,
      uploader_customer_family_name: null,
      uploader_customer_given_name: null,
      uploader_staff_family_name: 'Lee',
      uploader_staff_given_name: 'Driver',
      uploader_admin_name: null,
    },
  ];
  const database = {
    async query(sql, parameters) {
      if (sql.includes('FROM lms2.order_events e')) {
        lastEventSql = sql;
        return { rowCount: eventRows.length, rows: eventRows };
      }
      if (sql.includes('FROM lms2.order_photos')) {
        lastPhotoSql = sql;
        return { rowCount: photoRows.length, rows: photoRows };
      }
      if (sql.includes('FROM lms2.track')) {
        lastTrackSql = sql;
        return { rowCount: trackRows.length, rows: trackRows };
      }
      if (sql.includes('FROM lms2.orders o')) {
        if (parameters[1] === 'C2') return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [detailRow] };
      }
      throw new Error('Unexpected query in order details test');
    },
  };

  const admin = await getOrderDetails(database, { uid: 'A1', role: 3 }, '77');
  assert.match(lastEventSql, /LEFT JOIN lms2\.admins ea/);
  assert.match(lastPhotoSql, /LEFT JOIN lms2\.admins ua/);
  assert.match(lastTrackSql, /LEFT JOIN lms2\.admins ra/);
  assert.equal(admin.tracks.length, 1);
  assert.equal(admin.tracks[0].recordedBy, 'S1');
  assert.equal(admin.tracks[0].recordedByName, 'Lee Driver');
  assert.equal(admin.photos.length, 1);
  assert.equal(admin.photos[0].uploadedBy, 'S1');
  assert.equal(admin.photos[0].uploadedByName, 'Lee Driver');
  assert.equal(admin.order.exceptionBy, 'S1');
  assert.equal(admin.order.exceptionByRole, '送貨員');
  assert.equal(admin.order.exceptionByName, 'Lee Driver');
  assert.equal(admin.order.returnRequestCount, 2);
  assert.equal(admin.order.maxReturnRequests, MAX_RETURN_REQUESTS_PER_ORDER);
  assert.deepEqual(
    admin.events.map((event) => [event.action, event.actorUid, event.actorRole, event.actorName]),
    [
      ['return_confirmed', 'A1', '管理員', 'admin_test'],
      ['damage_reported', 'S1', '送貨員', 'Lee Driver'],
    ],
  );

  const customer = await getOrderDetails(database, { uid: 'C1', role: 1 }, '77');
  assert.doesNotMatch(lastEventSql, /lms2\.admins/);
  assert.doesNotMatch(lastEventSql, /actor_staff_given_name/);
  assert.doesNotMatch(lastPhotoSql, /lms2\.admins/);
  assert.doesNotMatch(lastTrackSql, /lms2\.admins/);
  assert.equal(customer.tracks.length, 1);
  assert.equal(Object.hasOwn(customer.tracks[0], 'recordedBy'), false);
  assert.equal(customer.tracks[0].recordedByRole, '送貨員');
  assert.equal(customer.tracks[0].recordedByName, 'Lee');
  assert.equal(customer.photos.length, 1);
  assert.equal(Object.hasOwn(customer.photos[0], 'uploadedBy'), false);
  assert.equal(customer.photos[0].uploadedByRole, '送貨員');
  assert.equal(customer.photos[0].uploadedByName, 'Lee');
  assert.equal(Object.hasOwn(customer.order, 'exceptionBy'), false);
  assert.equal(customer.order.exceptionByRole, '送貨員');
  assert.equal(customer.order.exceptionByName, 'Lee');
  assert.equal(customer.order.returnRequestCount, 2);
  assert.equal(customer.order.maxReturnRequests, MAX_RETURN_REQUESTS_PER_ORDER);
  assert.deepEqual(
    customer.events.map((event) => [event.action, event.actorRole, event.actorName]),
    [
      ['return_confirmed', '管理員', null],
      ['damage_reported', '送貨員', 'Lee'],
    ],
  );
  for (const event of customer.events) {
    assert.equal(Object.hasOwn(event, 'actorUid'), false);
  }
  assert.equal(JSON.stringify(customer).includes('"actorUid":'), false);
  assert.equal(JSON.stringify(customer).includes('"exceptionBy":'), false);

  await assert.rejects(
    getOrderDetails(database, { uid: 'C2', role: 1 }, '77'),
    (error) => error.status === 404,
  );
  await assert.rejects(
    getOrderDetails(database, { uid: 'S1', role: 2 }, '77'),
    (error) => error.status === 403,
  );
});
