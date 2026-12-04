import { request } from '../shared/api.js';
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

export function renderExceptionCounts(counts) {
  document.getElementById('admin-damaged-count').textContent = counts?.damaged ?? '—';
  document.getElementById('admin-return-requested-count').textContent =
    counts?.returnRequested ?? '—';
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
  const roleLabel = order.exceptionByRole || actorRoleLabels[order.exceptionBy?.[0]] || '';
  const name = order.exceptionByName?.trim();
  // Only the Admin response includes exceptionBy; Customers never see internal UIDs.
  if (order.exceptionBy) {
    if (roleLabel && name) return `${roleLabel} ${name} (${order.exceptionBy})`;
    if (roleLabel) return `${roleLabel} (${order.exceptionBy})`;
    if (name) return `${name} (${order.exceptionBy})`;
    return order.exceptionBy;
  }
  if (roleLabel && name) return `${roleLabel} ${name}`;
  if (roleLabel) return roleLabel;
  return name || '';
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

export function detailActionsFor(order, role) {
  const actions = [];
  if (role === 1 && order.status === 4) {
    actions.push({ name: 'return-request', label: '申請退件', primary: true });
  }
  if (role === 3) {
    if (order.status === 1) {
      actions.push({ name: 'assign', label: '指派送貨員', primary: true });
    }
    if ([5, 6].includes(order.status)) {
      actions.push({ name: 'confirm-return', label: '確認完成退貨', primary: true });
    }
    if (order.status === 6) {
      actions.push({ name: 'reject-return', label: '拒絕退件', danger: true });
    }
    if ([1, 2, 3].includes(order.status)) {
      actions.push({ name: 'damage', label: '標記損壞退貨', danger: true });
    }
  }
  return actions;
}

function renderDriverCards(orders) {
  const fragment = document.createDocumentFragment();
  for (const order of orders) {
    const card = document.createElement('article');
    card.className = 'driver-order-card';
    card.dataset.orderId = order.id;

    const head = document.createElement('div');
    head.className = 'driver-order-card-head';
    const idLabel = document.createElement('span');
    idLabel.className = 'order-id';
    idLabel.textContent = `#${order.id}`;
    const badge = document.createElement('span');
    badge.className = `status-label order-status order-status-${order.status}`;
    badge.textContent = statusLabels[order.status];
    head.append(idLabel, badge);

    const body = document.createElement('div');
    body.className = 'driver-order-card-body';
    const address = document.createElement('p');
    address.className = 'driver-order-address';
    address.textContent = order.address;
    const meta = document.createElement('p');
    meta.className = 'driver-order-meta';
    meta.textContent = `客戶姓氏：${order.customerFamilyName || '未提供'} · 電話尾四位：**** ${order.phoneLastFour || ''}`;
    body.append(address, meta);

    const actions = document.createElement('div');
    actions.className = 'driver-order-card-actions';
    if (order.status === 2) {
      action(actions, order, 'start', '開始配送', true);
      actions.lastElementChild.classList.add('driver-order-primary');
    }
    if (order.status === 3) {
      action(actions, order, 'deliver', '確認送達', true);
      actions.lastElementChild.classList.add('driver-order-primary');
    }
    if ([2, 3].includes(order.status)) {
      action(actions, order, 'damage', '回報損壞');
    } else {
      const idle = document.createElement('span');
      idle.className = 'driver-order-idle';
      idle.textContent = '無待執行配送操作';
      actions.append(idle);
    }

    card.append(head, body, actions);
    fragment.append(card);
  }
  document.getElementById('driver-orders-grid').replaceChildren(fragment);
  document.getElementById('order-table-body').replaceChildren();
}

export function renderOrders(orders, role) {
  if (role === 2) {
    renderDriverCards(orders);
    return;
  }
  document.getElementById('driver-orders-grid').replaceChildren();
  const headings =
    role === 3
      ? ['訂單號', '客戶', '包裹與收件資料', '狀態', '送貨員', '操作']
      : ['訂單號', '包裹與收件資料', '狀態', '送貨員', '操作'];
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
    row.classList.add('is-clickable');
    cell(row, `#${order.id}`, 'order-id');
    if (role === 3) subtext(cell(row, order.customerId), order.customerName);
    const recipient = cell(row, '', 'order-address-cell');
    const packageName = document.createElement('strong');
    packageName.className = 'order-package-name';
    packageName.textContent = order.package?.name || '未提供包裹名稱';
    recipient.append(packageName);
    const details = [order.recipientName, order.address].filter(Boolean).join(' · ');
    if (details) subtext(recipient, details);
    const badge = document.createElement('span');
    badge.className = `status-label order-status order-status-${order.status}`;
    badge.textContent = statusLabels[order.status];
    const statusCell = cell(row, '');
    statusCell.append(badge);
    if (role === 1 && order.status === 4 && order.withinReturnWindow === true) {
      const hint = document.createElement('span');
      hint.className = 'order-return-hint';
      hint.textContent = '7 天內可無理由退件';
      statusCell.append(hint);
    }
    cell(row, driverLabel(order));
    const actions = document.createElement('div');
    actions.className = 'order-actions';
    if (role === 3 && order.status === 1) action(actions, order, 'assign', '指派送貨員', true);
    if (role === 3 && [5, 6].includes(order.status))
      action(actions, order, 'confirm-return', '確認完成退貨', true);
    if (role === 3 && order.status === 6) action(actions, order, 'reject-return', '拒絕退件');
    if (role === 3 && [1, 2, 3].includes(order.status))
      action(actions, order, 'damage', '標記損壞退貨');
    if (role === 1 && order.status === 4)
      action(actions, order, 'return-request', '申請退件', true);
    const detailsButton = document.createElement('button');
    detailsButton.type = 'button';
    detailsButton.className = 'secondary order-details-trigger';
    detailsButton.dataset.orderId = order.id;
    detailsButton.dataset.action = 'details';
    detailsButton.textContent = '詳情 ›';
    detailsButton.setAttribute('aria-label', `查看詳情：訂單 ${order.id}`);
    actions.append(detailsButton);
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

const eventActionLabels = {
  damage_reported: '回報包裹損壞',
  return_requested: '申請退件',
  return_confirmed: '確認完成退貨',
  return_rejected: '拒絕退件',
};

let detailRevision = 0;
let detailRole = null;
let detailActionHandler = null;
const detailsDialog = document.getElementById('order-details-dialog');
detailsDialog.addEventListener('close', () => {
  detailRevision++;
});

function renderDetailActions(order) {
  const actions = detailsDialog.querySelector('.order-modal-actions');
  for (const button of actions.querySelectorAll('.order-detail-action')) button.remove();
  const close = actions.querySelector('[data-close-order-dialog="order-details-dialog"]');
  for (const entry of detailActionsFor(order, detailRole)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `order-detail-action ${entry.primary ? 'primary' : 'secondary'}`;
    if (entry.danger) button.classList.add('order-action-danger');
    button.textContent = entry.label;
    button.dataset.detailAction = entry.name;
    button.setAttribute('aria-label', `${entry.label}：訂單 ${order.id}`);
    button.addEventListener('click', () => detailActionHandler?.(entry.name, order));
    actions.insertBefore(button, close);
  }
}

function historyMessage(message) {
  const item = document.createElement('li');
  item.className = 'order-history-empty';
  item.textContent = message;
  return item;
}

function eventActorLabel(event) {
  const roleLabel = event.actorRole || '';
  const name = event.actorName?.trim();
  if (event.actorUid) {
    if (roleLabel && name) return `${roleLabel} ${name} (${event.actorUid})`;
    if (roleLabel) return `${roleLabel} (${event.actorUid})`;
    if (name) return `${name} (${event.actorUid})`;
    return event.actorUid;
  }
  if (roleLabel && name) return `${roleLabel} ${name}`;
  if (roleLabel) return roleLabel;
  return name || '';
}

function renderOrderHistory(events) {
  const list = document.getElementById('order-detail-history');
  if (!events.length) {
    list.replaceChildren(historyMessage('尚無異常處理歷程。'));
    return;
  }
  const items = events.map((event) => {
    const item = document.createElement('li');
    item.className = 'order-history-item';
    const heading = document.createElement('div');
    heading.className = 'order-history-heading';
    const title = document.createElement('strong');
    title.textContent = eventActionLabels[event.action] || '異常處理';
    const time = document.createElement('time');
    if (event.createdAt) time.dateTime = event.createdAt;
    time.textContent = formatDate(event.createdAt);
    heading.append(title, time);

    const meta = document.createElement('p');
    meta.className = 'order-history-meta';
    const actor = eventActorLabel(event);
    meta.textContent =
      `狀態：${statusLabels[event.fromStatus] || '未知'} → ${
        statusLabels[event.toStatus] || '未知'
      }` + (actor ? ` · 處理人：${actor}` : '');

    item.append(heading, meta);
    if (event.reason) {
      const reason = document.createElement('p');
      reason.className = 'order-history-reason';
      reason.textContent = `原因：${event.reason}`;
      item.append(reason);
    }
    if (event.note) {
      const note = document.createElement('p');
      note.className = 'order-history-note';
      note.textContent = `備註：${event.note}`;
      item.append(note);
    }
    return item;
  });
  list.replaceChildren(...items);
}

async function loadOrderHistory(orderId, revision, onError) {
  const list = document.getElementById('order-detail-history');
  const panel = document.getElementById('order-details-panel-3');
  panel.setAttribute('aria-busy', 'true');
  list.replaceChildren(historyMessage('正在載入異常處理歷程…'));
  try {
    const data = await request('/api/orders/' + encodeURIComponent(orderId));
    if (revision !== detailRevision || !detailsDialog.open) return;
    if (data.order) renderOrderDetailsContent(data.order);
    renderOrderHistory(data.events || []);
  } catch (error) {
    if (revision !== detailRevision || !detailsDialog.open) return;
    if (error.status === 401) {
      onError?.(error);
      return;
    }
    list.replaceChildren(historyMessage(error.message || '無法載入異常處理歷程。'));
  } finally {
    if (revision === detailRevision && detailsDialog.open) panel.removeAttribute('aria-busy');
  }
}

function renderOrderDetailsContent(order) {
  const overview = [
    ['送貨員', driverLabel(order)],
    ['客戶', customerLabel(order)],
    ['建立時間', formatDate(order.createdAt)],
    ['最後更新', formatDate(order.updatedAt)],
  ];
  if (order.deliveredAt) overview.push(['送達時間', formatDate(order.deliveredAt)]);
  if (order.exceptionBy || order.exceptionByName || order.exceptionByRole)
    overview.push(['最後處理人', exceptionActorLabel(order)]);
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
  const rejectedReturn = order.status === 4 && Boolean(order.exceptionNote);
  const progress = document.getElementById('order-detail-progress');
  progress.hidden = exception;
  const banner = document.getElementById('order-detail-exception');
  banner.hidden = !exception && !rejectedReturn;
  banner.className = rejectedReturn
    ? 'order-exception-banner order-exception-rejected'
    : exception
      ? `order-exception-banner order-exception-${order.status}`
      : 'order-exception-banner';
  banner.textContent = rejectedReturn
    ? '上次退件申請未獲通過，請查看管理員處理備註。'
    : exception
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
  renderDetailActions(order);
}

export function showOrderDetails(order, { onError, role, onAction } = {}) {
  detailRole = role ?? null;
  detailActionHandler = onAction ?? null;
  const revision = ++detailRevision;
  renderOrderDetailsContent(order);
  openDrawer(detailsDialog);
  document.getElementById('order-detail-fields').scrollTop = 0;
  loadOrderHistory(order.id, revision, onError);
}
