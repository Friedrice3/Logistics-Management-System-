import { randomUUID } from 'node:crypto';
import { orderError, orderId } from './order-validation.js';
import {
  ALLOWED_PHOTO_MIME_TYPES,
  MAX_PHOTO_BYTES,
  MIME_EXTENSIONS,
  detectImageMimeType,
} from './storage.js';

export const MAX_PHOTOS_PER_ORDER = 6;
const VALID_PHOTO_KINDS = new Set(['delivery', 'damage', 'return']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPLOADER_ROLE_LABELS = { C: '客戶', S: '送貨員', A: '管理員' };

function readPhotoKind(value) {
  const kind = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!VALID_PHOTO_KINDS.has(kind)) {
    throw orderError('請指定有效的照片類型（簽收、損壞或退件）。');
  }
  return kind;
}

function readPhotoId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!UUID_PATTERN.test(id)) throw orderError('照片編號格式無效。');
  return id;
}

function uploaderName(row, role) {
  if (!row.uploaded_by) return null;
  if (row.uploaded_by.startsWith('C')) {
    return (
      [row.uploader_customer_family_name, row.uploader_customer_given_name]
        .filter(Boolean)
        .join(' ') ||
      row.uploader_customer_name ||
      null
    );
  }
  if (row.uploaded_by.startsWith('S')) {
    if (role === 3) {
      return (
        [row.uploader_staff_family_name, row.uploader_staff_given_name].filter(Boolean).join(' ') ||
        null
      );
    }
    return row.uploader_staff_family_name || null;
  }
  if (row.uploaded_by.startsWith('A')) {
    return role === 3 ? row.uploader_admin_name || null : null;
  }
  return null;
}

export function publicOrderPhoto(row, role) {
  const oid = String(row.oid);
  const id = String(row.photo_id);
  return {
    id,
    orderId: oid,
    kind: row.kind,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at,
    uploadedByRole: row.uploaded_by ? UPLOADER_ROLE_LABELS[row.uploaded_by[0]] || null : null,
    uploadedByName: uploaderName(row, role),
    ...(role === 3 ? { uploadedBy: row.uploaded_by } : {}),
    url: `/api/orders/${encodeURIComponent(oid)}/photos/${encodeURIComponent(id)}`,
  };
}

export async function listOrderPhotos(database, oid, role) {
  const result = await database.query(
    `SELECT ph.photo_id, ph.oid, ph.kind, ph.mime_type, ph.size_bytes,
       ph.uploaded_by, ph.created_at,
       uc.uname AS uploader_customer_name,
       uc.fname AS uploader_customer_family_name,
       uc.lname AS uploader_customer_given_name,
       us.fname AS uploader_staff_family_name${role === 3 ? ',\n       us.lname AS uploader_staff_given_name,\n       ua.aname AS uploader_admin_name' : ''}
     FROM lms2.order_photos ph
     LEFT JOIN lms2.customers uc ON uc.uid = ph.uploaded_by
     LEFT JOIN lms2.staff us ON us.uid = ph.uploaded_by${role === 3 ? '\n     LEFT JOIN lms2.admins ua ON ua.uid = ph.uploaded_by' : ''}
     WHERE ph.oid = $1
     ORDER BY ph.created_at DESC, ph.photo_id DESC`,
    [oid],
  );
  return result.rows.map((row) => publicOrderPhoto(row, role));
}

function assertUploadPermission(order, user, kind) {
  const status = Number(order.status);
  if (kind === 'delivery') {
    if (user.role === 2) {
      if (order.duid !== user.uid) throw orderError('找不到此訂單。', 404);
      if (![3, 4].includes(status)) {
        throw orderError('只有配送中或已送達的訂單可上傳簽收照片。', 409);
      }
      return;
    }
    if (user.role === 3) {
      if (status !== 4) throw orderError('只有已送達的訂單可補傳簽收照片。', 409);
      return;
    }
    throw orderError('只有送貨員或管理員可以上傳簽收照片。', 403);
  }

  if (kind === 'damage') {
    if (user.role === 2) {
      if (order.duid !== user.uid) throw orderError('找不到此訂單。', 404);
      if (![2, 3, 5].includes(status)) {
        throw orderError('只有配送相關或已標記損壞的訂單可上傳損壞照片。', 409);
      }
      return;
    }
    if (user.role === 3) {
      if (![1, 2, 3, 5].includes(status)) {
        throw orderError('目前訂單狀態不可上傳損壞照片。', 409);
      }
      return;
    }
    throw orderError('只有送貨員或管理員可以上傳損壞照片。', 403);
  }

  // kind === 'return'
  if (user.role !== 1) {
    throw orderError('只有客戶可以上傳退件舉證照片。', 403);
  }
  if (order.cuid !== user.uid) throw orderError('找不到此訂單。', 404);
  if (![4, 6].includes(status)) {
    throw orderError('只有已送達或退件申請中的訂單可上傳退件照片。', 409);
  }
}

export async function uploadOrderPhoto(
  database,
  photoStorage,
  user,
  id,
  rawKind,
  buffer,
  declaredMimeType = '',
) {
  if (!photoStorage) {
    throw orderError('目前尚未啟用照片儲存服務。', 503);
  }
  const oid = orderId(id);
  const kind = readPhotoKind(rawKind);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw orderError('請選擇要上傳的圖片檔案。');
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw orderError('圖片大小不可超過 2 MB。', 413);
  }

  const detectedMime = detectImageMimeType(buffer);
  if (!detectedMime || !ALLOWED_PHOTO_MIME_TYPES.has(detectedMime)) {
    throw orderError('僅支援有效的 JPEG、PNG 或 WebP 圖片檔案。');
  }
  const normalizedDeclared = String(declaredMimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (normalizedDeclared && normalizedDeclared !== detectedMime) {
    throw orderError('圖片檔案內容與宣告格式不相符。');
  }

  const orderResult = await database.query(
    'SELECT oid, cuid, duid, status FROM lms2.orders WHERE oid = $1',
    [oid],
  );
  if (!orderResult.rowCount) throw orderError('找不到此訂單。', 404);
  assertUploadPermission(orderResult.rows[0], user, kind);

  const countResult = await database.query(
    'SELECT count(*)::integer AS count FROM lms2.order_photos WHERE oid = $1',
    [oid],
  );
  if (Number(countResult.rows[0]?.count || 0) >= MAX_PHOTOS_PER_ORDER) {
    throw orderError(`每張訂單最多只可上傳 ${MAX_PHOTOS_PER_ORDER} 張照片。`, 409);
  }

  const photoUuid = randomUUID();
  const extension = MIME_EXTENSIONS[detectedMime];
  const storagePath = `orders/${oid}/${kind}/${photoUuid}.${extension}`;

  await photoStorage.upload(storagePath, buffer, detectedMime);

  const client = await database.connect();
  let inserted;
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      'SELECT oid, cuid, duid, status FROM lms2.orders WHERE oid = $1 FOR UPDATE',
      [oid],
    );
    if (!locked.rowCount) throw orderError('找不到此訂單。', 404);
    assertUploadPermission(locked.rows[0], user, kind);

    const lockedCount = await client.query(
      'SELECT count(*)::integer AS count FROM lms2.order_photos WHERE oid = $1',
      [oid],
    );
    if (Number(lockedCount.rows[0]?.count || 0) >= MAX_PHOTOS_PER_ORDER) {
      throw orderError(`每張訂單最多只可上傳 ${MAX_PHOTOS_PER_ORDER} 張照片。`, 409);
    }

    inserted = await client.query(
      `INSERT INTO lms2.order_photos (photo_id, oid, kind, storage_path, mime_type, size_bytes, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING photo_id, oid, kind, mime_type, size_bytes, uploaded_by, created_at`,
      [photoUuid, oid, kind, storagePath, detectedMime, buffer.length, user.uid],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    // Clean up orphaned object in storage if DB persistence failed.
    await photoStorage.remove(storagePath).catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  return publicOrderPhoto(inserted.rows[0], user.role);
}

export async function getOrderPhotoBinary(database, photoStorage, user, id, rawPhotoId) {
  if (!photoStorage) {
    throw orderError('目前尚未啟用照片儲存服務。', 503);
  }
  const oid = orderId(id);
  const photoId = readPhotoId(rawPhotoId);

  const parameters = [oid, photoId];
  const conditions = ['ph.oid = $1', 'ph.photo_id = $2'];
  if (user.role === 1) {
    conditions.push('o.cuid = $3');
    parameters.push(user.uid);
  } else if (user.role === 2) {
    conditions.push('o.duid = $3');
    parameters.push(user.uid);
  } else if (user.role !== 3) {
    throw orderError('無法存取此照片。', 403);
  }

  const result = await database.query(
    `SELECT ph.storage_path, ph.mime_type
     FROM lms2.order_photos ph
     JOIN lms2.orders o ON o.oid = ph.oid
     WHERE ${conditions.join(' AND ')}`,
    parameters,
  );
  if (!result.rowCount) throw orderError('找不到此照片。', 404);

  const { storage_path: storagePath, mime_type: mimeType } = result.rows[0];
  const object = await photoStorage.download(storagePath);
  if (!object) throw orderError('找不到此照片。', 404);

  return {
    buffer: object.buffer,
    mimeType: ALLOWED_PHOTO_MIME_TYPES.has(mimeType) ? mimeType : object.mimeType,
  };
}
