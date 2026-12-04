import { codePointLength, orderError, orderId } from './order-validation.js';
import { geocode } from './routing/lib/geocode.mjs';

export const MAX_TRACKS_PER_ORDER = 50;
const RECORDER_ROLE_LABELS = { C: '客戶', S: '送貨員', A: '管理員' };
const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$/;

function parseOptionalCoord(value, min, max, label) {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || num < min || num > max) {
    throw orderError(`請輸入有效的${label}。`);
  }
  return Math.round(num * 1e6) / 1e6;
}

export function readDriverTrackInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw orderError('請填寫有效的包裹位置資料。');
  }
  const rawLocation = body.locationName;
  const locationName = typeof rawLocation === 'string' ? rawLocation.trim() : '';
  const locationLen = codePointLength(locationName);
  if (!locationLen || locationLen > 150) {
    throw orderError('請填寫目前位置（1 至 150 字）。');
  }

  const rawNote = body.note === undefined || body.note === null ? '' : body.note;
  if (typeof rawNote !== 'string') throw orderError('備註格式無效。');
  const note = rawNote.trim();
  if (codePointLength(note) > 200) {
    throw orderError('備註最多 200 字。');
  }

  const lat = parseOptionalCoord(body.lat, -90, 90, '緯度');
  const lng = parseOptionalCoord(body.lng, -180, 180, '經度');
  if ((lat === null) !== (lng === null)) {
    throw orderError('請同時提供緯度與經度，或兩欄皆留空。');
  }

  return { locationName, note: note || null, lat, lng };
}

function recorderName(row, role) {
  if (!row.recorded_by) return null;
  if (row.recorded_by.startsWith('C')) {
    return (
      [row.recorder_customer_family_name, row.recorder_customer_given_name]
        .filter(Boolean)
        .join(' ') ||
      row.recorder_customer_name ||
      null
    );
  }
  if (row.recorded_by.startsWith('S')) {
    if (role === 3) {
      return (
        [row.recorder_staff_family_name, row.recorder_staff_given_name].filter(Boolean).join(' ') ||
        null
      );
    }
    return row.recorder_staff_family_name || null;
  }
  if (row.recorded_by.startsWith('A')) {
    return role === 3 ? row.recorder_admin_name || null : null;
  }
  return null;
}

export function publicOrderTrack(row, role) {
  return {
    id: String(row.uuid),
    orderId: String(row.oid),
    addressId: row.auuid ? String(row.auuid) : null,
    type: Number(row.type),
    locationName: row.location_name,
    note: row.note || '',
    lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
    lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
    recordedByRole: row.recorded_by ? RECORDER_ROLE_LABELS[row.recorded_by[0]] || null : null,
    recordedByName: recorderName(row, role),
    ...(role === 3 && row.recorded_by ? { recordedBy: row.recorded_by } : {}),
    createdAt: row.tdate,
  };
}

export function appendOrderTrack(
  client,
  {
    oid,
    auuid = null,
    type = 1,
    locationName,
    note = null,
    lat = null,
    lng = null,
    recordedBy = null,
  },
) {
  return client.query(
    `INSERT INTO lms2.track
       (oid, auuid, type, location_name, note, lat, lng, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING uuid, oid, auuid, type, location_name, note, lat, lng, recorded_by, tdate`,
    [oid, auuid, type, locationName, note, lat, lng, recordedBy],
  );
}

export async function listOrderTracks(database, oid, role) {
  const result = await database.query(
    `SELECT t.uuid, t.oid, t.auuid, t.type, t.location_name, t.note, t.lat, t.lng,
       t.recorded_by, t.tdate,
       rc.uname AS recorder_customer_name,
       rc.fname AS recorder_customer_family_name,
       rc.lname AS recorder_customer_given_name,
       rs.fname AS recorder_staff_family_name${role === 3 ? ',\n       rs.lname AS recorder_staff_given_name,\n       ra.aname AS recorder_admin_name' : ''}
     FROM lms2.track t
     LEFT JOIN lms2.customers rc ON rc.uid = t.recorded_by
     LEFT JOIN lms2.staff rs ON rs.uid = t.recorded_by${role === 3 ? '\n     LEFT JOIN lms2.admins ra ON ra.uid = t.recorded_by' : ''}
     WHERE t.oid = $1
     ORDER BY t.tdate DESC, t.uuid DESC`,
    [oid],
  );
  return result.rows.map((row) => publicOrderTrack(row, role));
}

export async function addDriverTrackUpdate(database, user, id, body) {
  if (user.role !== 2) {
    throw orderError('只有送貨員可以更新包裹位置。', 403);
  }
  const oid = orderId(id);
  const input = readDriverTrackInput(body);

  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const orderResult = await client.query(
      'SELECT oid, duid, status FROM lms2.orders WHERE oid = $1 FOR UPDATE',
      [oid],
    );
    if (!orderResult.rowCount || orderResult.rows[0].duid !== user.uid) {
      throw orderError('找不到此訂單。', 404);
    }
    if (Number(orderResult.rows[0].status) !== 3) {
      throw orderError('只有配送中的訂單可以更新包裹位置。', 409);
    }
    const countResult = await client.query(
      'SELECT count(*)::integer AS count FROM lms2.track WHERE oid = $1',
      [oid],
    );
    if (Number(countResult.rows[0]?.count || 0) >= MAX_TRACKS_PER_ORDER) {
      throw orderError('此訂單的位置更新次數已達上限。', 409);
    }
    const inserted = await appendOrderTrack(client, {
      oid,
      type: 2,
      locationName: input.locationName,
      note: input.note,
      lat: input.lat,
      lng: input.lng,
      recordedBy: user.uid,
    });
    await client.query('COMMIT');
    return publicOrderTrack(inserted.rows[0], user.role);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function roundCoord(value) {
  return Math.round(Number(value) * 1e6) / 1e6;
}

export async function getOrderDestination(database, user, id, { geocoder = geocode } = {}) {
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
    `SELECT o.oid, a.adreen
     FROM lms2.orders o
     JOIN lms2.addresses a ON a.uuid = o.auuid
     WHERE ${conditions.join(' AND ')}`,
    parameters,
  );
  if (!result.rowCount) {
    throw orderError('找不到此訂單。', 404);
  }

  const address = String(result.rows[0].adreen || '').trim();
  if (!address) return { destination: null };

  const rawCoord = address.match(COORD_PATTERN);
  if (rawCoord) {
    const lat = Number(rawCoord[1]);
    const lng = Number(rawCoord[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return {
        destination: {
          address,
          matchedName: null,
          lat: roundCoord(lat),
          lng: roundCoord(lng),
        },
      };
    }
  }

  try {
    const results = await geocoder(address, { limit: 5 });
    const list = Array.isArray(results) ? results : [];
    const best = list.find((item) => Number.isFinite(item?.score)) ?? list[0];
    const lat = Number(best?.lat);
    const lng = Number(best?.lng);
    if (!best || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { destination: null };
    }
    return {
      destination: {
        address,
        matchedName: typeof best.name === 'string' && best.name.trim() ? best.name.trim() : null,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
      },
    };
  } catch {
    return { destination: null };
  }
}
