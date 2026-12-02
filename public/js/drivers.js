import { request } from './shared/api.js';
import { initWorkspace, redirectToLogin, setFormBusy, showFeedback } from './shared/workspace.js';
import { openDrawer } from './shared/drawers.js';

const deliveryLabels = { 1: '步兵', 2: '電單車', 3: '私家車' };
const panel = document.getElementById('drivers-panel');
const actions = document.getElementById('driver-actions');
const denied = document.getElementById('driver-access-denied');
const refresh = document.getElementById('drivers-refresh');
const openCreate = document.getElementById('driver-open-create');
const listFeedback = document.getElementById('driver-list-feedback');
const loading = document.getElementById('driver-list-loading');
const tableWrap = document.getElementById('driver-table-wrap');
const tableBody = document.getElementById('driver-table-body');
const empty = document.getElementById('drivers-empty');
const createDialog = document.getElementById('driver-create-dialog');
const detailsDialog = document.getElementById('driver-details-dialog');
const form = document.getElementById('driver-create-form');
const submit = document.getElementById('driver-create-submit');
const formFeedback = document.getElementById('driver-create-feedback');
const confirmation = document.getElementById('driver-confirm-password');
const createCloseButtons = document.querySelectorAll('[data-close-dialog="driver-create-dialog"]');
let isAdmin = false;
let initialized = false;
let loadRevision = 0;
let driversById = new Map();

function setAccess(allowed) {
  isAdmin = allowed;
  panel.hidden = !allowed;
  actions.hidden = !allowed;
  denied.hidden = allowed;
  openCreate.disabled = !allowed;
  if (!allowed) {
    createDialog.close();
    detailsDialog.close();
  }
}

function formatCreatedAt(value) {
  if (!value) return '未提供';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '未提供';
  return date.toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' });
}

function addCell(row, value, className = '') {
  const cell = document.createElement('td');
  cell.textContent = value;
  if (className) cell.className = className;
  row.append(cell);
  return cell;
}

function renderDrivers(drivers) {
  driversById = new Map(drivers.map((driver) => [driver.id, driver]));
  const fragment = document.createDocumentFragment();
  for (const driver of drivers) {
    const row = document.createElement('tr');
    addCell(row, driver.id, 'driver-uid');
    const identity = addCell(row, '');
    const name = document.createElement('strong');
    name.textContent = [driver.familyName, driver.givenName].filter(Boolean).join(' ');
    const login = document.createElement('span');
    login.className = 'driver-subtext';
    login.textContent = driver.name;
    identity.append(name, login);
    addCell(row, deliveryLabels[driver.deliveryWay] || '未提供');
    addCell(row, `${driver.activeOrderCount} / ${driver.orderLimit}`, 'driver-workload');
    const availability = document.createElement('span');
    availability.className = 'status-label' + (driver.isAvailable ? ' driver-available' : '');
    availability.textContent = driver.isAvailable ? '可用' : '已滿額';
    addCell(row, '').append(availability);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'driver-details-button';
    button.dataset.driverId = driver.id;
    button.textContent = '詳細資料';
    button.setAttribute('aria-label', `查看 ${driver.name} 的詳細資料`);
    addCell(row, '').append(button);
    fragment.append(row);
  }
  tableBody.replaceChildren(fragment);
  document.getElementById('driver-count').textContent = `共 ${drivers.length} 位送貨員`;
  tableWrap.hidden = drivers.length === 0;
  empty.hidden = drivers.length !== 0;
}

async function loadDrivers() {
  if (!isAdmin) return;
  const revision = ++loadRevision;
  refresh.disabled = true;
  refresh.textContent = '整理中…';
  loading.hidden = false;
  panel.setAttribute('aria-busy', 'true');
  try {
    const { drivers } = await request('/api/admin/drivers');
    if (revision !== loadRevision) return;
    if (!Array.isArray(drivers)) throw new Error('暫時無法讀取名單，請稍後再試。');
    renderDrivers(drivers);
  } catch (error) {
    if (error.status === 401) redirectToLogin({ message: error.message });
    else {
      if (error.status === 403) setAccess(false);
      showFeedback(listFeedback, error.message);
    }
  } finally {
    if (revision === loadRevision) {
      refresh.disabled = false;
      refresh.textContent = '重新整理';
      loading.hidden = true;
      panel.setAttribute('aria-busy', 'false');
    }
  }
}

openCreate.addEventListener('click', () => {
  if (!isAdmin) return;
  form.reset();
  confirmation.setCustomValidity('');
  showFeedback(formFeedback, '');
  openDrawer(createDialog);
  document.getElementById('driver-username').focus();
});

refresh.addEventListener('click', () => {
  showFeedback(listFeedback, '');
  loadDrivers();
});

for (const button of document.querySelectorAll('[data-close-dialog]')) {
  button.addEventListener('click', () =>
    document.getElementById(button.dataset.closeDialog).close(),
  );
}
createDialog.addEventListener('cancel', (event) => {
  if (submit.disabled) event.preventDefault();
});
document
  .getElementById('driver-details-form')
  .addEventListener('submit', (event) => event.preventDefault());

tableBody.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-driver-id]');
  const driver = button && driversById.get(button.dataset.driverId);
  if (!isAdmin || !driver) return;
  const fields = {
    uid: driver.id,
    name: driver.name,
    'family-name': driver.familyName,
    'given-name': driver.givenName,
    email: driver.email,
    phone: driver.phone,
    'delivery-way': deliveryLabels[driver.deliveryWay],
    'birth-date': driver.birthDate,
    'created-at': formatCreatedAt(driver.createdAt),
    'active-orders': `${driver.activeOrderCount} / ${driver.orderLimit}`,
    availability: driver.isAvailable ? '可用' : '已滿額',
    location: driver.location,
  };
  for (const [field, value] of Object.entries(fields)) {
    document.getElementById('driver-detail-' + field).textContent = value || '未提供';
  }
  openDrawer(detailsDialog);
});

for (const input of form.querySelectorAll('input[type="password"]')) {
  input.addEventListener('input', () => confirmation.setCustomValidity(''));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled || !isAdmin) return;
  const data = Object.fromEntries(new FormData(form));
  if (data.password !== data.confirmPassword) {
    confirmation.setCustomValidity('兩次輸入的初始密碼不一致。');
    confirmation.reportValidity();
    return;
  }
  delete data.confirmPassword;
  showFeedback(formFeedback, '');
  setFormBusy(form, submit, true, '建立送貨員帳戶', '建立中…');
  for (const button of createCloseButtons) button.disabled = true;
  try {
    const { user } = await request('/api/admin/drivers', { method: 'POST', body: data });
    form.reset();
    createDialog.close();
    showFeedback(listFeedback, `已建立送貨員「${user.name}」（${user.id}）。`, true);
    await loadDrivers();
  } catch (error) {
    if (error.status === 401) redirectToLogin({ message: error.message });
    else showFeedback(formFeedback, error.message);
  } finally {
    setFormBusy(form, submit, false, '建立送貨員帳戶', '建立中…');
    for (const button of createCloseButtons) button.disabled = false;
  }
});

await initWorkspace('drivers', {
  onUserChanged(user) {
    setAccess(user.role === 3);
    if (isAdmin && !initialized) {
      initialized = true;
      loadDrivers();
    }
  },
});
