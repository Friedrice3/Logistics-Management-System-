import {
  DRIVER_ORDER_LIMIT,
  MAX_RETURN_REQUESTS_PER_ORDER,
  ORDER_STATUSES,
  accountId,
  codePointLength,
  mmToCm,
  orderError,
  orderId,
  readDamageReport,
  readExceptionResolution,
  readOrder,
  readOrderSearch,
  readReturnRequest,
} from './order-validation.js';
import { listOrderPhotos } from './order-photos.js';
import { appendOrderTrack, listOrderTracks } from './order-tracking.js';

const ACTOR_ROLE_LABELS = { C: '客戶', S: '送貨員', A: '管理員' };

function exceptionActorRole(row) {
  if (!row.exception_by) return null;
  return ACTOR_ROLE_LABELS[row.exception_by[0]] || null;
}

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
    returnRequestCount: Number(row.return_request_count || 0),
    maxReturnRequests: MAX_RETURN_REQUESTS_PER_ORDER,
    exceptionReason: row.exception_reason || '',
    exceptionNote: row.exception_note || '',
    ...(role === 3 ? { exceptionBy: row.exception_by || null } : {}),
    exceptionByRole: exceptionActorRole(row),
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
       p.name AS package_name, p.type AS package_type, p.weight, p.length, p.width, p.height,
       (SELECT count(*)::integer FROM lms2.order_events re
        WHERE re.oid = o.oid AND re.action = 'return_requested') AS return_request_count`;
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
  } else if (user.role === 3) {
    // Admin exception totals cover the whole system, independent of search and pagination.
    const counts = await database.query(
      `SELECT count(*) FILTER (WHERE status = 5)::integer AS damaged,
       count(*) FILTER (WHERE status = 6)::integer AS return_requested
       FROM lms2.orders
       WHERE status IN (5, 6)`,
    );
    response.exceptionCounts = {
      damaged: counts.rows[0].damaged,
      returnRequested: counts.rows[0].return_requested,
    };
  }
  return response;
}

function eventActorName(row, role) {
  if (!row.actor_uid) return null;
  if (row.actor_uid.startsWith('C')) {
    return (
      [row.actor_customer_family_name, row.actor_customer_given_name].filter(Boolean).join(' ') ||
      row.actor_customer_name ||
      null
    );
  }
  if (row.actor_uid.startsWith('S')) {
    if (role === 3) {
      return (
        [row.actor_staff_family_name, row.actor_staff_given_name].filter(Boolean).join(' ') || null
      );
    }
    return row.actor_staff_family_name || null;
  }
  if (row.actor_uid.startsWith('A')) {
    return role === 3 ? row.actor_admin_name || null : null;
  }
  return null;
}

function publicOrderEvent(row, role) {
  return {
    id: String(row.id),
    action: row.action,
    fromStatus: row.from_status === null ? null : Number(row.from_status),
    toStatus: row.to_status === null ? null : Number(row.to_status),
    reason: row.reason || '',
    note: row.note || '',
    createdAt: row.created_at,
    actorRole: row.actor_uid ? ACTOR_ROLE_LABELS[row.actor_uid[0]] || null : null,
    actorName: eventActorName(row, role),
    ...(role === 3 ? { actorUid: row.actor_uid } : {}),
  };
}

export async function getOrderDetails(database, user, id) {
  if (![1, 3].includes(user.role)) {
    throw orderError('只有客戶或管理員可以查看訂單詳細資料。', 403);
  }
  const oid = orderId(id);
  const parameters = [oid];
  const conditions = ['o.oid = $1'];
  if (user.role === 1) {
    conditions.push('o.cuid = $2');
    parameters.push(user.uid);
  }
  const result = await database.query(
    `SELECT o.*, a.adreen, a.name AS recipient_name, a.tel, a.pcode, a.type AS address_type,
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
       p.name AS package_name, p.type AS package_type, p.weight, p.length, p.width, p.height,
       (SELECT count(*)::integer FROM lms2.order_events re
        WHERE re.oid = o.oid AND re.action = 'return_requested') AS return_request_count
     FROM lms2.orders o
     JOIN lms2.addresses a ON a.uuid = o.auuid
     JOIN lms2.customers c ON c.uid = o.cuid
     JOIN lms2.packages p ON p.uuid = o.puuid
     LEFT JOIN lms2.staff s ON s.uid = o.duid
     LEFT JOIN lms2.customers ec ON ec.uid = o.exception_by
     LEFT JOIN lms2.staff es ON es.uid = o.exception_by${user.role === 3 ? '\n     LEFT JOIN lms2.admins ea ON ea.uid = o.exception_by' : ''}
     WHERE ${conditions.join(' AND ')}`,
    parameters,
  );
  if (!result.rowCount) throw orderError('找不到此訂單。', 404);
  const events = await database.query(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.actor_uid, e.reason, e.note,
       e.created_at,
       ec.uname AS actor_customer_name,
       ec.fname AS actor_customer_family_name,
       ec.lname AS actor_customer_given_name,
       es.fname AS actor_staff_family_name${user.role === 3 ? ',\n       es.lname AS actor_staff_given_name,\n       ea.aname AS actor_admin_name' : ''}
     FROM lms2.order_events e
     LEFT JOIN lms2.customers ec ON ec.uid = e.actor_uid
     LEFT JOIN lms2.staff es ON es.uid = e.actor_uid${user.role === 3 ? '\n     LEFT JOIN lms2.admins ea ON ea.uid = e.actor_uid' : ''}
     WHERE e.oid = $1
     ORDER BY e.created_at DESC, e.id DESC`,
    [oid],
  );
  const photos = await listOrderPhotos(database, oid, user.role);
  const tracks = await listOrderTracks(database, oid, user.role);
  return {
    order: publicOrder(result.rows[0], user.role),
    events: events.rows.map((row) => publicOrderEvent(row, user.role)),
    photos,
    tracks,
  };
}

export async function findCustomers(database, query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value || codePointLength(value) > 20)
    throw orderError('請輸入客戶 UID 或登入名稱（最多 20 字）。');
  const result = await database.query(
    `SELECT uid, uname, fname, lname FROM lms2.customers
     WHERE lower(uid) = lower($1) OR lower(uname) LIKE lower($2) ESCAPE '\\'
     ORDER BY uid LIMIT 20`,
    [value, '%' + value.replace(/[\\%_]/g, '\\$&') + '%'],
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

export async function createOrder(database, body, actorUid = null) {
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
    await appendOrderTrack(client, {
      oid: result.rows[0].oid,
      type: 1,
      locationName: '香港總部物流中心',
      note: '訂單已建立，等待指派送貨員',
      recordedBy: actorUid,
    });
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

export async function assignOrder(database, id, driver, actorUid = null) {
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
    await appendOrderTrack(client, {
      oid,
      type: 1,
      locationName: '物流分揀站',
      note: '已指派送貨員準備取件',
      recordedBy: actorUid,
    });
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
  const deliveredAt = action === 'deliver' ? ', delivered_at = COALESCE(delivered_at, now())' : '';
  return withTransaction(database, async (client) => {
    const result = await client.query(
      `UPDATE lms2.orders SET status = $1${deliveredAt}
       WHERE oid = $2 AND duid = $3 AND status = $4
       RETURNING oid, auuid`,
      [transition[1], oid, user.uid, transition[0]],
    );
    if (!result.rowCount) {
      const visible = await client.query(
        'SELECT oid FROM lms2.orders WHERE oid = $1 AND duid = $2',
        [oid, user.uid],
      );
      if (!visible.rowCount) throw orderError('找不到此訂單。', 404);
      throw orderError('訂單狀態已變更，請重新整理；配送狀態必須依序更新。', 409);
    }
    if (action === 'start') {
      await appendOrderTrack(client, {
        oid,
        type: 1,
        locationName: '配送出發',
        note: '送貨員已取件並開始配送',
        recordedBy: user.uid,
      });
    } else {
      const addressResult = await client.query(
        'SELECT adreen FROM lms2.addresses WHERE uuid = $1',
        [result.rows[0].auuid],
      );
      await appendOrderTrack(client, {
        oid,
        auuid: result.rows[0].auuid,
        type: 1,
        locationName: addressResult.rows[0]?.adreen || '收件地址',
        note: '包裹已送達收件地址',
        recordedBy: user.uid,
      });
    }
    return { id: oid, status: transition[1], statusName: ORDER_STATUSES[transition[1]] };
  });
}

async function withTransaction(database, work) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function appendOrderEvent(client, { oid, action, fromStatus, toStatus, actorUid, reason, note }) {
  return client.query(
    `INSERT INTO lms2.order_events
       (oid, action, from_status, to_status, actor_uid, reason, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [oid, action, fromStatus, toStatus, actorUid, reason || null, note || null],
  );
}

export async function reportOrderDamage(database, user, id, body) {
  if (![2, 3].includes(user.role)) {
    throw orderError('只有送貨員或管理員可以回報包裹損壞。', 403);
  }
  const oid = orderId(id);
  const { reason } = readDamageReport(body);
  const admin = user.role === 3;
  return withTransaction(database, async (client) => {
    const target = await client.query(
      'SELECT oid, duid, status FROM lms2.orders WHERE oid = $1 FOR UPDATE',
      [oid],
    );
    if (!target.rowCount) throw orderError('找不到此訂單。', 404);
    const order = target.rows[0];
    if (!admin && order.duid !== user.uid) throw orderError('找不到此訂單。', 404);
    const fromStatus = Number(order.status);
    if (!(admin ? [1, 2, 3] : [2, 3]).includes(fromStatus)) {
      throw orderError('訂單狀態已變更，請重新整理。', 409);
    }
    const result = await client.query(
      `UPDATE lms2.orders
       SET status = 5, exception_reason = $1, exception_note = NULL, exception_by = $2
       WHERE oid = $3 AND status = $4
       RETURNING oid`,
      [reason, user.uid, oid, fromStatus],
    );
    if (!result.rowCount) throw orderError('訂單狀態已變更，請重新整理。', 409);
    await appendOrderEvent(client, {
      oid,
      action: 'damage_reported',
      fromStatus,
      toStatus: 5,
      actorUid: user.uid,
      reason,
      note: null,
    });
    await appendOrderTrack(client, {
      oid,
      type: 1,
      locationName: '異常暫存',
      note: '已回報包裹損壞，準備退貨處理',
      recordedBy: user.uid,
    });
    return { id: oid, status: 5, statusName: ORDER_STATUSES[5] };
  });
}

export async function requestOrderReturn(database, user, id, body) {
  if (user.role !== 1) throw orderError('只有客戶可以申請退件。', 403);
  const oid = orderId(id);
  // Validate the general 300-character limit before locking the order. The
  // over-7-day minimum is checked again only after the database decides the window.
  const requestedReason = readReturnRequest(body);
  return withTransaction(database, async (client) => {
    const target = await client.query(
      `SELECT oid, cuid, status, exception_reason,
         COALESCE(delivered_at, up_date, cdate) >= now() - interval '7 days'
           AS within_seven_days
       FROM lms2.orders
       WHERE oid = $1
       FOR UPDATE`,
      [oid],
    );
    if (!target.rowCount || target.rows[0].cuid !== user.uid) {
      throw orderError('找不到此訂單。', 404);
    }
    const order = target.rows[0];
    if (Number(order.status) !== 4) {
      throw orderError('只有已送達的訂單可以申請退件。', 409);
    }
    const returnRequests = await client.query(
      `SELECT count(*)::integer AS count
       FROM lms2.order_events
       WHERE oid = $1 AND action = 'return_requested'`,
      [oid],
    );
    if (returnRequests.rows[0].count >= MAX_RETURN_REQUESTS_PER_ORDER) {
      throw orderError(
        `此訂單的退件申請次數已達上限（最多 ${MAX_RETURN_REQUESTS_PER_ORDER} 次），無法再次申請。`,
        409,
      );
    }
    const within = order.within_seven_days === true;
    const reason = within
      ? requestedReason || '7天無理由退件'
      : readReturnRequest(body, { requireDetailedReason: true });
    const result = await client.query(
      `UPDATE lms2.orders
       SET status = 6, exception_reason = $1, exception_note = NULL, exception_by = $2
       WHERE oid = $3 AND cuid = $4 AND status = 4
       RETURNING oid`,
      [reason, user.uid, oid, user.uid],
    );
    if (!result.rowCount) throw orderError('訂單狀態已變更，請重新整理。', 409);
    await appendOrderEvent(client, {
      oid,
      action: 'return_requested',
      fromStatus: 4,
      toStatus: 6,
      actorUid: user.uid,
      reason,
      note: null,
    });
    return { id: oid, status: 6, statusName: ORDER_STATUSES[6] };
  });
}

export async function resolveOrderException(database, user, id, body) {
  if (user.role !== 3) throw orderError('只有管理員可以處理訂單異常。', 403);
  const oid = orderId(id);
  const { action, note } = readExceptionResolution(body);
  const confirming = action === 'confirm_return';
  const status = confirming ? 7 : 4;
  return withTransaction(database, async (client) => {
    const target = await client.query(
      'SELECT oid, status, exception_reason FROM lms2.orders WHERE oid = $1 FOR UPDATE',
      [oid],
    );
    if (!target.rowCount) throw orderError('找不到此訂單。', 404);
    const order = target.rows[0];
    const fromStatus = Number(order.status);
    if (!(confirming ? [5, 6] : [6]).includes(fromStatus)) {
      throw orderError('訂單狀態已變更，請重新整理。', 409);
    }
    const result = await client.query(
      `UPDATE lms2.orders
       SET status = $1, exception_note = $2, exception_by = $3
       WHERE oid = $4 AND status = $5
       RETURNING oid`,
      [status, note || null, user.uid, oid, fromStatus],
    );
    if (!result.rowCount) throw orderError('訂單狀態已變更，請重新整理。', 409);
    await appendOrderEvent(client, {
      oid,
      action: confirming ? 'return_confirmed' : 'return_rejected',
      fromStatus,
      toStatus: status,
      actorUid: user.uid,
      reason: order.exception_reason || null,
      note: note || null,
    });
    if (confirming) {
      await appendOrderTrack(client, {
        oid,
        type: 1,
        locationName: '退貨倉庫',
        note: '倉庫已確認收回退件包裹',
        recordedBy: user.uid,
      });
    }
    return { id: oid, status, statusName: ORDER_STATUSES[status] };
  });
}
