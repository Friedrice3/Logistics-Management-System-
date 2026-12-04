export const DRIVER_ORDER_LIMIT = 10;
export const MAX_RETURN_REQUESTS_PER_ORDER = 3;
export const ORDER_STATUSES = {
  1: 'CREATE',
  2: 'ASSIGNED',
  3: 'OUT_FOR_DELIVERY',
  4: 'DELIVERED',
  5: 'DAMAGED_RETURN',
  6: 'RETURN_REQUESTED',
  7: 'RETURNED',
};

export function orderError(message, status = 400) {
  return Object.assign(new Error(message), { status, publicMessage: message });
}

// Count Unicode code points, matching PostgreSQL char_length() for emoji input.
export function codePointLength(value) {
  return [...value].length;
}

function text(value, label, maximum, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string') {
    throw orderError(`請填寫${label}（最多 ${maximum} 字）。`);
  }
  const trimmed = value.trim();
  if (!trimmed || codePointLength(trimmed) > maximum) {
    throw orderError(`請填寫${label}（最多 ${maximum} 字）。`);
  }
  return trimmed;
}

export function accountId(value, prefix) {
  const id = text(value, prefix === 'C' ? '客戶 UID' : '送貨員 UID', 19).toUpperCase();
  if (!new RegExp(`^${prefix}[0-9]{1,18}$`).test(id)) throw orderError('帳戶 UID 格式不正確。');
  return id;
}

export function orderId(value) {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{0,18}$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  ) {
    throw orderError('請輸入有效的訂單號。');
  }
  return value;
}

function choice(value, values, label, fallback) {
  const number = typeof value === 'string' && /^[1-7]$/.test(value) ? Number(value) : value;
  const selected = number === undefined ? fallback : number;
  if (!values.includes(selected)) throw orderError(`請選擇有效的${label}。`);
  return selected;
}

// Parse decimal strings into integer units so cm -> mm never uses float rounding.
function decimalUnits(value, scale, min, max, label) {
  const source = typeof value === 'number' ? String(value) : value;
  const match = typeof source === 'string' && source.trim().match(/^(\d{1,7})(?:\.(\d+))?$/);
  if (!match || (match[2]?.length || 0) > scale) {
    throw orderError(`${label}最多 ${scale} 位小數。`);
  }
  const units = Number(match[1]) * 10 ** scale + Number((match[2] || '').padEnd(scale, '0'));
  if (units < min || units > max) throw orderError(`${label}超出可接受範圍。`);
  return units;
}

function fixedDecimal(units, scale) {
  return `${Math.floor(units / 10 ** scale)}.${String(units % 10 ** scale).padStart(scale, '0')}`;
}

export function cmToMm(value, label = '尺寸') {
  return fixedDecimal(decimalUnits(value, 3, 1, 999999, label), 2);
}

export function mmToCm(value) {
  // PostgreSQL NUMERIC(6,2) is returned as text. Keep all three cm decimals.
  const units = decimalUnits(value, 2, 1, 999999, '尺寸');
  return fixedDecimal(units, 3);
}

export function readOrder(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw orderError('請填寫訂單資料。');
  const customerId = accountId(body.customerId, 'C');
  let addressId = null;
  let address = null;
  if (body.addressId) {
    if (
      typeof body.addressId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.addressId)
    ) {
      throw orderError('請選擇有效的收件地址。');
    }
    addressId = body.addressId;
  } else {
    const input = body.address || {};
    address = {
      line: text(input.line, '英文地址', 100),
      recipientName: text(input.recipientName, '收件人姓名', 20),
      phone: text(input.phone, '收件電話', 18),
      postalCode: text(input.postalCode, '郵政編碼', 6, true),
      type: choice(input.type, [1, 2], '地址類型', 1),
    };
    if (address.phone.replace(/\D/g, '').length < 4)
      throw orderError('收件電話至少須有 4 位數字。');
  }
  const input = body.package || {};
  const parcel = {
    name: text(input.name, '包裹名稱', 100),
    type: choice(input.type, [1, 2], '包裹類型', 1),
    weightKg: fixedDecimal(decimalUnits(input.weightKg ?? '1.00', 2, 1, 99999, '重量（kg）'), 2),
    lengthMm: cmToMm(input.lengthCm ?? '10', '長度（cm）'),
    widthMm: cmToMm(input.widthCm ?? '10', '寬度（cm）'),
    heightMm: cmToMm(input.heightCm ?? '10', '高度（cm）'),
  };
  return { customerId, addressId, address, parcel };
}

export function readDamageReport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw orderError('請填寫包裹損壞資料。');
  }
  return { reason: text(body.reason, '損壞原因', 300) };
}

export function readReturnRequest(body, { requireDetailedReason = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw orderError('請填寫退件申請資料。');
  }
  const detailedReasonError = '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。';
  if (body.reason === undefined || body.reason === null || body.reason === '') {
    if (requireDetailedReason) throw orderError(detailedReasonError);
    return '';
  }
  if (typeof body.reason !== 'string') throw orderError('退件原因格式不正確。');
  const reason = body.reason.trim();
  if (!reason) {
    if (requireDetailedReason) throw orderError(detailedReasonError);
    return '';
  }
  const length = codePointLength(reason);
  if (length > 300) throw orderError('退件原因最多 300 字。');
  if (requireDetailedReason && length < 10) throw orderError(detailedReasonError);
  return reason;
}

export function readExceptionResolution(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw orderError('請填寫異常處理資料。');
  }
  if (!['confirm_return', 'reject_return'].includes(body.action)) {
    throw orderError('請選擇有效的處理方式。');
  }
  const rejecting = body.action === 'reject_return';
  const blankOptionalNote =
    !rejecting &&
    (body.note === undefined ||
      body.note === null ||
      (typeof body.note === 'string' && body.note.trim() === ''));
  return {
    action: body.action,
    note: blankOptionalNote
      ? ''
      : text(body.note, rejecting ? '拒絕原因' : '處理備註', 300, !rejecting),
  };
}

export function readOrderSearch(query, role) {
  const field = query.field ?? 'orderId';
  const fields =
    role === 3 ? ['orderId', 'customerId', 'driverId', 'status'] : ['orderId', 'status'];
  if (!fields.includes(field)) throw orderError('請選擇有效的搜尋條件。');
  if (query.q !== undefined && typeof query.q !== 'string')
    throw orderError('搜尋內容格式不正確。');
  let value = (query.q || '').trim();
  if (value) {
    if (field === 'orderId') value = orderId(value);
    if (field === 'customerId') value = accountId(value, 'C');
    if (field === 'driverId') value = accountId(value, 'S');
    if (field === 'status') value = choice(value, [1, 2, 3, 4, 5, 6, 7], '訂單狀態');
  }
  const page = query.page ?? '1';
  if (typeof page !== 'string' || !/^[1-9][0-9]{0,5}$/.test(page)) throw orderError('頁碼不正確。');
  return { field, value, page: Number(page), pageSize: 20 };
}
