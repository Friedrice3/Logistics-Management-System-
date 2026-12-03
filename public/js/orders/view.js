import { openDrawer } from '../shared/drawers.js';

export const statusLabels = {
  1: '已建立',
  2: '已指派',
  3: '配送中',
  4: '已送達',
  5: '包裹損壞準備退貨',
  6: '客戶申請退件',
  7: '已退件',
};
export const deliveryLabels = { 1: '步兵', 2: '電單車', 3: '私家車' };

export function renderDriverCounts(counts) {
  document.getElementById('driver-assigned-count').textContent = counts?.assigned ?? '—';
  document.getElementById('driver-delivery-count').textContent = counts?.outForDelivery ?? '—';
}

export function formatDate(value) {
  return value
    ? new Date(value).toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' })
    : '尚未更新';
}

function driverLabel(order) {
  if (!order.driverName) return '未指派';
  return order.driverId ? `${order.driverName} (${order.driverId})` : order.driverName;
}

const actorRoleLabels = { C: '客戶', S: '送貨員', A: '管理員' };

export function exceptionActorLabel(order) {
  if (!order.exceptionBy) return '';
  const roleLabel = actorRoleLabels[order.exceptionBy[0]] || '';
  const name = order.exceptionByName?.trim();
  if (roleLabel && name) return `${roleLabel} ${name} (${order.exceptionBy})`;
  if (roleLabel) return `${roleLabel} (${order.exceptionBy})`;
  if (name) return `${name} (${order.exceptionBy})`;
  return order.exceptionBy;
}

function customerLabel(order) {
  if (!order.customerName) return order.customerId || '未提供';
  return order.customerId ? `${order.customerName} (${order.customerId})` : order.customerName;
}

function cell(row, value, className = '') {
  const td = document.createElement('td');
  td.textContent = value ?? '';
  td.className = className;
  row.append(td);
  return td;
}

function subtext(target, value) {
  const text = document.createElement('span');
  text.className = 'order-subtext';
  text.textContent = value;
  target.append(text);
}

function action(target, order, name, label, primary = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = primary ? 'primary' : 'secondary';
  button.dataset.orderId = order.id;
  button.dataset.action = name;
  button.textContent = label;
  button.setAttribute('aria-label', `${label}：訂單 ${order.id}`);
  if (name === 'damage' || name === 'reject-return') button.classList.add('order-action-danger');
  if (name === 'return-request' || name === 'confirm-return')
    button.classList.add('order-action-exception');
  target.append(button);
}

export function renderOrders(orders, role) {
  const headings =
    role === 2
      ? ['訂單號', '收件地址', '客戶姓氏', '電話尾四位', '狀態', '操作']
      : role === 3
        ? ['訂單號', '客戶', '收件資料', '狀態', '送貨員', '操作']
        : ['訂單號', '收件資料', '狀態', '送貨員', '操作'];
  document.getElementById('order-table-head').replaceChildren(
    ...headings.map((label) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      return th;
    }),
  );
  const fragment = document.createDocumentFragment();
  for (const order of orders) {
    const row = document.createElement('tr');
    row.dataset.orderId = order.id;
    if (role !== 2) row.classList.add('is-clickable');
    cell(row, order.id, 'order-id');
    if (role === 3) subtext(cell(row, order.customerId), order.customerName);
    if (role === 2) {
      cell(row, order.address, 'order-address-cell');
      cell(row, order.customerFamilyName);
      cell(row, '**** ' + order.phoneLastFour, 'order-id');
    } else {
      subtext(cell(row, order.recipientName, 'order-address-cell'), order.address);
    }
    const badge = document.createElement('span');
    badge.className = `status-label order-status order-status-${order.status}`;
    badge.textContent = statusLabels[order.status];
    cell(row, '').append(badge);
    if (role !== 2) cell(row, driverLabel(order));
    const actions = document.createElement('div');
    actions.className = 'order-actions';
    if (role !== 2) action(actions, order, 'details', '查看詳情');
    if (role === 3 && order.status === 1) action(actions, order, 'assign', '指派送貨員', true);
    if (role === 3 && [1, 2, 3].includes(order.status))
      action(actions, order, 'damage', '標記損壞退貨');
    if (role === 3 && [5, 6].includes(order.status))
      action(actions, order, 'confirm-return', '確認完成退貨', true);
    if (role === 3 && order.status === 6) action(actions, order, 'reject-return', '拒絕退件');
    if (role === 2 && order.status === 2) action(actions, order, 'start', '開始配送', true);
    if (role === 2 && order.status === 3) action(actions, order, 'deliver', '確認送達', true);
    if (role === 2 && [2, 3].includes(order.status)) action(actions, order, 'damage', '回報損壞');
    if (role === 1 && order.status === 4)
      action(actions, order, 'return-request', '申請退件', true);
    cell(row, '').append(actions);
    for (const [index, td] of Array.from(row.children).entries())
      td.dataset.label = headings[index];
    fragment.append(row);
  }
  document.getElementById('order-table-body').replaceChildren(fragment);
}

const exceptionDescriptions = {
  5: '包裹損壞，正等待退貨處理。',
  6: '客戶已申請退件，等待管理員處理。',
  7: '退件已完成。',
};

export function showOrderDetails(order) {
  const overview = [
    ['送貨員', driverLabel(order)],
    ['客戶', customerLabel(order)],
    ['建立時間', formatDate(order.createdAt)],
    ['最後更新', formatDate(order.updatedAt)],
  ];
  if (order.deliveredAt) overview.push(['送達時間', formatDate(order.deliveredAt)]);
  if (order.exceptionBy) overview.push(['最後處理人', exceptionActorLabel(order)]);
  if (order.exceptionReason) overview.push(['異常／退件原因', order.exceptionReason, true]);
  if (order.exceptionNote) overview.push(['管理員處理備註', order.exceptionNote, true]);
  const groups = {
    overview,
    recipient: [
      ['收件人姓名', order.recipientName],
      ['收件電話', order.phone],
      ['收件地址', order.address, true],
      ['地址類型', order.addressType === 1 ? '住宅地址' : '驛站地址'],
      ['郵政編碼', order.postalCode || '未提供'],
    ],
    package: [
      ['包裹名稱', order.package.name, true],
      ['包裹類型', order.package.type === 1 ? '普通包裹' : '生鮮包裹'],
      ['重量（kg）', order.package.weightKg],
      ['長度（cm）', order.package.lengthCm],
      ['寬度（cm）', order.package.widthCm],
      ['高度（cm）', order.package.heightCm],
    ],
  };
  for (const [name, fields] of Object.entries(groups)) {
    document.getElementById('order-detail-' + name).replaceChildren(
      ...fields.map(([label, value, wide]) => {
        const field = document.createElement('div');
        field.className = 'detail-field' + (wide ? ' full-width' : '');
        const caption = document.createElement('dt');
        caption.textContent = label;
        const content = document.createElement('dd');
        content.textContent = value ?? '未提供';
        field.append(caption, content);
        return field;
      }),
    );
  }
  const exception = order.status >= 5;
  const progress = document.getElementById('order-detail-progress');
  progress.hidden = exception;
  const banner = document.getElementById('order-detail-exception');
  banner.hidden = !exception;
  banner.className = exception
    ? `order-exception-banner order-exception-${order.status}`
    : 'order-exception-banner';
  banner.textContent = exception
    ? `${statusLabels[order.status]}：${exceptionDescriptions[order.status]}`
    : '';
  for (const step of progress.querySelectorAll('li')) {
    const status = Number(step.dataset.orderStatus);
    step.classList.toggle('is-complete', !exception && status < order.status);
    if (!exception && status === order.status) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  }
  document.getElementById('order-details-heading').textContent = `訂單 #${order.id}`;
  document.getElementById('order-details-description').textContent =
    `建立於 ${formatDate(order.createdAt)} · ${
      order.updatedAt ? `最後更新 ${formatDate(order.updatedAt)}` : '尚未更新'
    }`;
  const badge = document.getElementById('order-details-status');
  badge.textContent = statusLabels[order.status] || '未知狀態';
  badge.className = `status-label order-status order-status-${order.status}`;
  badge.hidden = false;
  document.getElementById('order-photo-count').textContent = '0 張';
  openDrawer(document.getElementById('order-details-dialog'));
  document.getElementById('order-detail-fields').scrollTop = 0;
}
