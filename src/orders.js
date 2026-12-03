import {
  DRIVER_ORDER_LIMIT,
  ORDER_STATUSES,
  accountId,
  mmToCm,
  orderError,
  orderId,
  readDamageReport,
  readExceptionResolution,
  readOrder,
  readOrderSearch,
  readReturnRequest,
} from './order-validation.js';

function exceptionActorName(row, role) {
  if (!row.exception_by) return null;
  if (row.exception_by.startsWith('C')) {
    return (
      [row.exception_customer_family_name, row.exception_customer_given_name]
        .filter(Boolean)
        .join(' ') ||
      row.exception_customer_name ||
      null
    );
  }
  if (row.exception_by.startsWith('S')) {
    if (role === 3) {
      return (
        [row.exception_staff_family_name, row.exception_staff_given_name]
          .filter(Boolean)
          .join(' ') || null
      );
    }
    return row.exception_staff_family_name || null;
  }
  if (row.exception_by.startsWith('A')) {
    return role === 3 ? row.exception_admin_name || null : null;
  }
  return null;
}

function publicOrder(row, role) {
  const common = {
    id: String(row.oid),
    status: Number(row.status),
    statusName: ORDER_STATUSES[row.status],
    address: row.adreen,
  };
  if (role === 2) {
    return {
      ...common,
      customerFamilyName: row.customer_family_name,
      phoneLastFour: row.phone_last_four,
    };
  }
  return {
    ...common,
    customerId: row.cuid,
    customerName: row.customer_name,
    customerFamilyName: row.customer_family_name,
    ...(role === 3 ? { driverId: row.duid } : {}),
    driverName:
      row.driver_family_name === null
        ? null
        : role === 3
          ? [row.driver_family_name, row.driver_given_name].filter(Boolean).join(' ')
          : row.driver_family_name,
    recipientName: row.recipient_name,
    phone: row.tel,
    postalCode: row.pcode || '',
    addressType: Number(row.address_type),
    createdAt: row.cdate,
    updatedAt: row.up_date,
    deliveredAt: row.delivered_at || null,
    withinReturnWindow:
      typeof row.within_return_window === 'boolean' ? row.within_return_window : null,
    exceptionReason: row.exception_reason || '',
    exceptionNote: row.exception_note || '',
    exceptionBy: row.exception_by || null,
    exceptionByName: exceptionActorName(row, role),
    package: {
      name: row.package_name,
      type: Number(row.package_type),
      weightKg: row.weight,
      lengthCm: mmToCm(row.length),
      widthCm: mmToCm(row.width),
      heightCm: mmToCm(row.height),
    },
  };
}

export async function listOrders(database, user, query = {}) {
  const search = readOrderSearch(query, user.role);
  const parameters = [];
  const conditions = [];
  const bind = (value) => {
    parameters.push(value);
    return '$' + parameters.length;
  };
  if (user.role === 1) conditions.push('o.cuid = ' + bind(user.uid));
  else if (user.role === 2) conditions.push('o.duid = ' + bind(user.uid));
  else if (user.role !== 3) throw orderError('帳戶角色無效。', 403);
  const columns = {
    orderId: 'o.oid',
    customerId: 'o.cuid',
    driverId: 'o.duid',
    status: 'o.status',
  };
  if (search.value !== '') conditions.push(columns[search.field] + ' = ' + bind(search.value));
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const count = await database.query(
    `SELECT count(*)::integer AS total FROM lms2.orders o ${where}`,
    parameters,
  );
  const total = count.rows[0].total;
  const page = Math.min(search.page, Math.max(1, Math.ceil(total / search.pageSize)));
  // Driver SQL itself selects only the information permitted for this role.
  const selected =
    user.role === 2
      ? `o.oid, o.status, a.adreen, c.fname AS customer_family_name,
       right(regexp_replace(a.tel, '[^0-9]', '', 'g'), 4) AS phone_last_four`
      : `o.*, a.adreen, a.name AS recipient_name, a.tel, a.pcode, a.type AS address_type,
       c.uname AS customer_name, c.fname AS customer_family_name,
       s.fname AS driver_family_name${user.role === 3 ? ', s.lname AS driver_given_name' : ''},
       CASE
         WHEN o.status = 4
           THEN COALESCE(o.delivered_at, o.up_date, o.cdate) >= now() - interval '7 days'
         ELSE NULL
       END AS within_return_window,
       ec.uname AS exception_customer_name,
       ec.fname AS exception_customer_family_name,
       ec.lname AS exception_customer_given_name,
       es.fname AS exception_staff_family_name${user.role === 3 ? ', es.lname AS exception_staff_given_name, ea.aname AS exception_admin_name' : ''},
       p.name AS package_name, p.type AS package_type, p.weight, p.length, p.width, p.height`;
  const limit = bind(search.pageSize);
  const offset = bind((page - 1) * search.pageSize);
  const detailJoins =
    user.role === 2
      ? ''
      : `JOIN lms2.packages p ON p.uuid = o.puuid
     LEFT JOIN lms2.staff s ON s.uid = o.duid
     LEFT JOIN lms2.customers ec ON ec.uid = o.exception_by
     LEFT JOIN lms2.staff es ON es.uid = o.exception_by${user.role === 3 ? '\n     LEFT JOIN lms2.admins ea ON ea.uid = o.exception_by' : ''}`;
  const result = await database.query(
    `SELECT ${selected}
     FROM lms2.orders o
     JOIN lms2.addresses a ON a.uuid = o.auuid
     JOIN lms2.customers c ON c.uid = o.cuid
     ${detailJoins}
     ${where} ORDER BY o.cdate DESC, o.oid DESC LIMIT ${limit} OFFSET ${offset}`,
    parameters,
  );
  const response = {
    orders: result.rows.map((row) => publicOrder(row, user.role)),
    total,
    page,
    pageSize: search.pageSize,
  };
  if (user.role === 2) {
    // These totals cover all of this driver's orders, regardless of search or page.
    const counts = await database.query(
      `SELECT count(*) FILTER (WHERE status = 2)::integer AS assigned,
       count(*) FILTER (WHERE status = 3)::integer AS out_for_delivery
       FROM lms2.orders WHERE duid = $1`,
      [user.uid],
    );
    response.driverCounts = {
      assigned: counts.rows[0].assigned,
      outForDelivery: counts.rows[0].out_for_delivery,
    };
  }
  return response;
}

export async function findCustomers(database, query) {
  if (typeof query !== 'string' || !query.trim() || query.trim().length > 20)
    throw orderError('請輸入客戶 UID 或登入名稱（最多 20 字）。');
  const result = await database.query(
    `SELECT uid, uname, fname, lname FROM lms2.customers
     WHERE lower(uid) = lower($1) OR lower(uname) LIKE lower($2) ESCAPE '\\'
     ORDER BY uid LIMIT 20`,
    [query.trim(), '%' + query.trim().replace(/[\\%_]/g, '\\$&') + '%'],
  );
  return result.rows.map((row) => ({
    id: row.uid,
    name: row.uname,
    familyName: row.fname,
    givenName: row.lname,
  }));
}

export async function customerAddresses(database, id) {
  const customerId = accountId(id, 'C');
  const result = await database.query(
    `SELECT uuid, adreen, name, tel, pcode, type FROM lms2.addresses WHERE uid = $1 ORDER BY adreen, uuid`,
    [customerId],
  );
  return result.rows.map((row) => ({
    id: row.uuid,
    line: row.adreen,
    recipientName: row.name,
    phone: row.tel,
    postalCode: row.pcode || '',
    type: row.type,
  }));
}

export async function createOrder(database, body) {
  const data = readOrder(body);
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const customer = await client.query(
      'SELECT uid FROM lms2.customers WHERE uid = $1 FOR KEY SHARE',
      [data.customerId],
    );
    if (!customer.rowCount) throw orderError('找不到此客戶，請重新選擇。', 404);
    let addressId = data.addressId;
    if (addressId) {
      const address = await client.query(
        'SELECT uuid FROM lms2.addresses WHERE uuid = $1 AND uid = $2 FOR KEY SHARE',
        [addressId, data.customerId],
      );
      if (!address.rowCount) throw orderError('此地址不屬於所選客戶，請重新選擇。');
    } else {
      const a = data.address;
      const address = await client.query(
        'INSERT INTO lms2.addresses (uid, adreen, name, tel, pcode, type) VALUES ($1,$2,$3,$4,$5,$6) RETURNING uuid',
        [data.customerId, a.line, a.recipientName, a.phone, a.postalCode || null, a.type],
      );
      addressId = address.rows[0].uuid;
    }
    const p = data.parcel;
    const parcel = await client.query(
      'INSERT INTO lms2.packages (name,type,weight,length,width,height) VALUES ($1,$2,$3,$4,$5,$6) RETURNING uuid',
      [p.name, p.type, p.weightKg, p.lengthMm, p.widthMm, p.heightMm],
    );
    const result = await client.query(
      'INSERT INTO lms2.orders (cuid,auuid,puuid) VALUES ($1,$2,$3) RETURNING oid',
      [data.customerId, addressId, parcel.rows[0].uuid],
    );
    await client.query('COMMIT');
    return { id: String(result.rows[0].oid), status: 1, statusName: 'CREATE' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function availableDrivers(database) {
  const result = await database.query(
    `SELECT s.uid, s.sname, s.fname, s.lname, s.deliveryway, count(o.oid)::integer AS active_count
     FROM lms2.staff s LEFT JOIN lms2.orders o ON o.duid = s.uid AND o.status IN (2,3)
     GROUP BY s.uid HAVING count(o.oid) < $1 ORDER BY count(o.oid), s.uid`,
    [DRIVER_ORDER_LIMIT],
  );
  return result.rows.map((row) => ({
    id: row.uid,
    name: row.sname,
    familyName: row.fname,
    givenName: row.lname,
    deliveryWay: row.deliveryway,
    activeOrderCount: row.active_count,
    orderLimit: DRIVER_ORDER_LIMIT,
  }));
}

export async function assignOrder(database, id, driver) {
  const oid = orderId(id);
  const driverId = accountId(driver, 'S');
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    // Serialize assignments for this driver before checking their current load.
    const staff = await client.query('SELECT uid FROM lms2.staff WHERE uid = $1 FOR UPDATE', [
      driverId,
    ]);
    if (!staff.rowCount) throw orderError('找不到此送貨員。', 404);
    const order = await client.query('SELECT status FROM lms2.orders WHERE oid = $1 FOR UPDATE', [
      oid,
    ]);
    if (!order.rowCount) throw orderError('找不到此訂單。', 404);
    if (Number(order.rows[0].status) !== 1)
      throw orderError('此訂單已被指派或狀態已變更，請重新整理。', 409);
    const count = await client.query(
      'SELECT count(*)::integer AS total FROM lms2.orders WHERE duid = $1 AND status IN (2,3)',
      [driverId],
    );
    if (count.rows[0].total >= DRIVER_ORDER_LIMIT)
      throw orderError('此送貨員已接滿 10 張訂單，請選擇其他送貨員。', 409);
    await client.query('UPDATE lms2.orders SET duid = $1, status = 2 WHERE oid = $2', [
      driverId,
      oid,
    ]);
    await client.query('COMMIT');
    return { id: oid, status: 2, statusName: 'ASSIGNED' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function advanceOrder(database, user, id, action) {
  const oid = orderId(id);
  const transition = { start: [2, 3], deliver: [3, 4] }[action];
  if (!transition) throw orderError('無效的配送操作。');
  // Ownership and the current state are checked atomically in the UPDATE.
  const deliveredAt = action === 'deliver' ? ', delivered_at = COALESCE(delivered_at, now())' : '';
  const result = await database.query(
    `UPDATE lms2.orders SET status = $1${deliveredAt}
     WHERE oid = $2 AND duid = $3 AND status = $4 RETURNING oid`,
    [transition[1], oid, user.uid, transition[0]],
  );
  if (!result.rowCount) {
    const visible = await database.query(
      'SELECT oid FROM lms2.orders WHERE oid = $1 AND duid = $2',
      [oid, user.uid],
    );
    if (!visible.rowCount) throw orderError('找不到此訂單。', 404);
    throw orderError('訂單狀態已變更，請重新整理；配送狀態必須依序更新。', 409);
  }
  return { id: oid, status: transition[1], statusName: ORDER_STATUSES[transition[1]] };
}

export async function reportOrderDamage(database, user, id, body) {
  if (![2, 3].includes(user.role)) {
    throw orderError('只有送貨員或管理員可以回報包裹損壞。', 403);
  }
  const oid = orderId(id);
  const { reason } = readDamageReport(body);
  const admin = user.role === 3;
  const result = await database.query(
    `UPDATE lms2.orders
     SET status = 5, exception_reason = $1, exception_note = NULL, exception_by = $2
     WHERE oid = $3${admin ? ' AND status IN (1, 2, 3)' : ' AND duid = $4 AND status IN (2, 3)'}
     RETURNING oid`,
    admin ? [reason, user.uid, oid] : [reason, user.uid, oid, user.uid],
  );
  if (!result.rowCount) {
    const visible = await database.query(
      admin
        ? 'SELECT status FROM lms2.orders WHERE oid = $1'
        : 'SELECT status FROM lms2.orders WHERE oid = $1 AND duid = $2',
      admin ? [oid] : [oid, user.uid],
    );
    if (!visible.rowCount) throw orderError('找不到此訂單。', 404);
    throw orderError('訂單狀態已變更，請重新整理。', 409);
  }
  return { id: oid, status: 5, statusName: ORDER_STATUSES[5] };
}

export async function requestOrderReturn(database, user, id, body) {
  if (user.role !== 1) throw orderError('只有客戶可以申請退件。', 403);
  const oid = orderId(id);
  const reason = readReturnRequest(body);
  const result = await database.query(
    `WITH target AS (
       SELECT oid, cuid, status,
         COALESCE(delivered_at, up_date, cdate) >= now() - interval '7 days'
           AS within_seven_days
       FROM lms2.orders
       WHERE oid = $1
     )
     UPDATE lms2.orders o
     SET status = 6,
       exception_reason = CASE
         WHEN t.within_seven_days THEN COALESCE(NULLIF($2, ''), '7天無理由退件')
         ELSE $2
       END,
       exception_note = NULL,
       exception_by = $3
     FROM target t
     WHERE o.oid = t.oid
       AND o.cuid = $4
       AND o.status = 4
       AND (t.within_seven_days OR char_length($2) >= 10)
     RETURNING o.oid, t.within_seven_days`,
    [oid, reason, user.uid, user.uid],
  );
  if (result.rowCount) {
    return { id: oid, status: 6, statusName: ORDER_STATUSES[6] };
  }

  const target = await database.query(
    `SELECT cuid, status,
       COALESCE(delivered_at, up_date, cdate) >= now() - interval '7 days'
         AS within_seven_days
     FROM lms2.orders
     WHERE oid = $1`,
    [oid],
  );
  if (!target.rowCount || target.rows[0].cuid !== user.uid) {
    throw orderError('找不到此訂單。', 404);
  }
  if (Number(target.rows[0].status) !== 4) {
    throw orderError('只有已送達的訂單可以申請退件。', 409);
  }
  if (!target.rows[0].within_seven_days) {
    // Reuse the validator so the over-7-days message stays consistent.
    readReturnRequest(body, { requireDetailedReason: true });
  }
  throw orderError('訂單狀態已變更，請重新整理。', 409);
}

export async function resolveOrderException(database, user, id, body) {
  if (user.role !== 3) throw orderError('只有管理員可以處理訂單異常。', 403);
  const oid = orderId(id);
  const { action, note } = readExceptionResolution(body);
  const confirming = action === 'confirm_return';
  const status = confirming ? 7 : 4;
  const result = await database.query(
    `UPDATE lms2.orders
     SET status = $1, exception_note = $2, exception_by = $3
     WHERE oid = $4 AND ${confirming ? 'status IN (5, 6)' : 'status = 6'}
     RETURNING oid`,
    [status, note || null, user.uid, oid],
  );
  if (!result.rowCount) {
    const visible = await database.query('SELECT status FROM lms2.orders WHERE oid = $1', [oid]);
    if (!visible.rowCount) throw orderError('找不到此訂單。', 404);
    throw orderError('訂單狀態已變更，請重新整理。', 409);
  }
  return { id: oid, status, statusName: ORDER_STATUSES[status] };
}
