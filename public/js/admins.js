import { request } from './shared/api.js';
import { initWorkspace, redirectToLogin, setFormBusy, showFeedback } from './shared/workspace.js';
import { openDrawer } from './shared/drawers.js';

const panel = document.getElementById('admins-panel');
const actions = document.getElementById('admin-actions');
const denied = document.getElementById('admin-access-denied');
const refresh = document.getElementById('admins-refresh');
const openCreate = document.getElementById('admin-open-create');
const listFeedback = document.getElementById('admin-list-feedback');
const loading = document.getElementById('admin-list-loading');
const tableWrap = document.getElementById('admin-table-wrap');
const tableBody = document.getElementById('admin-table-body');
const empty = document.getElementById('admins-empty');
const createDialog = document.getElementById('admin-create-dialog');
const detailsDialog = document.getElementById('admin-details-dialog');
const form = document.getElementById('admin-create-form');
const submit = document.getElementById('admin-create-submit');
const formFeedback = document.getElementById('admin-create-feedback');
const newPasswordInput = document.getElementById('admin-password');
const confirmation = document.getElementById('admin-confirm-password');
const currentPasswordInput = document.getElementById('admin-current-password');
const createCloseButtons = document.querySelectorAll('[data-close-dialog="admin-create-dialog"]');
let isAdmin = false;
let currentUserId = '';
let initialized = false;
let loadRevision = 0;
let adminsById = new Map();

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

function renderAdmins(admins) {
  adminsById = new Map(admins.map((admin) => [admin.id, admin]));
  const fragment = document.createDocumentFragment();
  for (const admin of admins) {
    const row = document.createElement('tr');
    addCell(row, admin.id, 'driver-uid');
    const identity = addCell(row, '');
    const head = document.createElement('div');
    head.className = 'admin-identity-head';
    const name = document.createElement('strong');
    name.textContent = [admin.familyName, admin.givenName].filter(Boolean).join(' ');
    head.append(name);
    if (admin.id === currentUserId) {
      const selfBadge = document.createElement('span');
      selfBadge.className = 'status-label driver-available';
      selfBadge.textContent = '目前登入';
      head.append(selfBadge);
    }
    const login = document.createElement('span');
    login.className = 'driver-subtext';
    login.textContent = admin.name;
    identity.append(head, login);
    addCell(row, admin.email);
    addCell(row, admin.phone, 'driver-workload');
    addCell(row, formatCreatedAt(admin.createdAt), 'driver-workload');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'driver-details-button';
    button.dataset.adminId = admin.id;
    button.textContent = '詳細資料';
    button.setAttribute('aria-label', `查看 ${admin.name} 的詳細資料`);
    addCell(row, '').append(button);
    fragment.append(row);
  }
  tableBody.replaceChildren(fragment);
  document.getElementById('admin-count').textContent = `共 ${admins.length} 位管理員`;
  tableWrap.hidden = admins.length === 0;
  empty.hidden = admins.length !== 0;
}

async function loadAdmins() {
  if (!isAdmin) return;
  const revision = ++loadRevision;
  refresh.disabled = true;
  refresh.textContent = '整理中…';
  loading.hidden = false;
  panel.setAttribute('aria-busy', 'true');
  try {
    const { admins } = await request('/api/admin/admins');
    if (revision !== loadRevision) return;
    if (!Array.isArray(admins)) throw new Error('暫時無法讀取名單，請稍後再試。');
    renderAdmins(admins);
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
  document.getElementById('admin-username').focus();
});

refresh.addEventListener('click', () => {
  showFeedback(listFeedback, '');
  loadAdmins();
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
  .getElementById('admin-details-form')
  .addEventListener('submit', (event) => event.preventDefault());

tableBody.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-admin-id]');
  const admin = button && adminsById.get(button.dataset.adminId);
  if (!isAdmin || !admin) return;
  const fields = {
    uid: admin.id,
    name: admin.name,
    'family-name': admin.familyName,
    'given-name': admin.givenName,
    email: admin.email,
    phone: admin.phone,
    'birth-date': admin.birthDate,
    'created-at': formatCreatedAt(admin.createdAt),
    location: admin.location,
  };
  for (const [field, value] of Object.entries(fields)) {
    document.getElementById('admin-detail-' + field).textContent = value || '未提供';
  }
  openDrawer(detailsDialog);
});

for (const input of [newPasswordInput, confirmation]) {
  input.addEventListener('input', () => confirmation.setCustomValidity(''));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled || !isAdmin) return;
  const data = Object.fromEntries(new FormData(form));
  if (data.password !== data.confirmPassword) {
    showFeedback(formFeedback, '兩次輸入的初始密碼不一致。');
    confirmation.focus();
    return;
  }
  delete data.confirmPassword;
  showFeedback(formFeedback, '');
  setFormBusy(form, submit, true, '建立管理員帳戶', '建立中…');
  for (const button of createCloseButtons) button.disabled = true;
  let refocusCurrentPassword = false;
  try {
    const { user } = await request('/api/admin/admins', { method: 'POST', body: data });
    form.reset();
    createDialog.close();
    showFeedback(listFeedback, `已建立管理員「${user.name}」（${user.id}）。`, true);
    await loadAdmins();
  } catch (error) {
    if (error.status === 401) {
      redirectToLogin({ message: error.message });
    } else {
      if (error.status === 403) {
        currentPasswordInput.value = '';
        refocusCurrentPassword = true;
      }
      showFeedback(formFeedback, error.message);
    }
  } finally {
    setFormBusy(form, submit, false, '建立管理員帳戶', '建立中…');
    for (const button of createCloseButtons) button.disabled = false;
    if (refocusCurrentPassword && createDialog.open) {
      currentPasswordInput.focus();
    }
  }
});

await initWorkspace('admins', {
  onUserChanged(user) {
    const previousId = currentUserId;
    currentUserId = user.id;
    setAccess(user.role === 3);
    if (isAdmin && (!initialized || previousId !== currentUserId)) {
      initialized = true;
      loadAdmins();
    }
  },
});
