import { request } from './shared/api.js';
import { initWorkspace, redirectToLogin, roleDetails, showFeedback } from './shared/workspace.js';
import { initOrderForms } from './orders/forms.js';
import {
  renderOrders,
  renderDriverCounts,
  renderExceptionCounts,
  showOrderDetails,
  statusLabels,
} from './orders/view.js';

const get = (id) => document.getElementById(id);
const feedback = get('order-feedback');
const field = get('order-search-field');
const queryInput = get('order-search-query');
const statusInput = get('order-search-status');
let currentUser;
let revision = 0;
let loading = false;
let search = { field: 'orderId', q: '' };
let page = 1;
let lastPage = 1;
let ordersById = new Map();

function onError(error, element = feedback) {
  if (error.status === 401) redirectToLogin({ message: error.message });
  else showFeedback(element, error.message);
}

async function loadOrders() {
  if (!currentUser) return;
  const requestRevision = ++revision;
  loading = true;
  get('orders-refresh').disabled = true;
  get('orders-refresh').textContent = '整理中…';
  get('orders-loading').hidden = false;
  get('orders').setAttribute('aria-busy', 'true');
  get('orders-previous').disabled = true;
  get('orders-next').disabled = true;
  try {
    const parameters = new URLSearchParams({ ...search, page: String(page) });
    const data = await request('/api/orders?' + parameters);
    if (requestRevision !== revision) return;
    ordersById = new Map(data.orders.map((order) => [order.id, order]));
    renderOrders(data.orders, currentUser.role);
    renderDriverCounts(data.driverCounts);
    renderExceptionCounts(data.exceptionCounts);
    page = data.page;
    lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
    get('orders-table-wrap').hidden = data.orders.length === 0;
    get('orders-empty').hidden = data.orders.length !== 0;
    get('orders-empty-description').textContent = search.q
      ? '請修改搜尋條件或清除搜尋。'
      : currentUser.role === 3
        ? '按「新增訂單」建立第一張訂單。'
        : currentUser.role === 2
          ? '獲指派的訂單會顯示在這裡。'
          : '屬於你的訂單會顯示在這裡。';
    get('order-count').textContent = `共 ${data.total} 張訂單`;
    get('order-page').textContent = `${page} / ${lastPage}`;
    get('order-pagination').hidden = false;
  } catch (error) {
    if (requestRevision === revision) {
      renderDriverCounts();
      renderExceptionCounts();
      onError(error);
    }
  } finally {
    if (requestRevision === revision) {
      loading = false;
      get('orders-refresh').disabled = false;
      get('orders-refresh').textContent = '重新整理';
      get('orders-loading').hidden = true;
      get('orders').setAttribute('aria-busy', 'false');
      get('orders-previous').disabled = page <= 1;
      get('orders-next').disabled = page >= lastPage;
    }
  }
}

const forms = initOrderForms({
  onError,
  onStale: loadOrders,
  async onSaved(message, { resetSearch = false } = {}) {
    // Only a newly created order resets the filter; processing an exception
    // keeps the Admin on the same status page for the next item.
    if (resetSearch) clearSearch();
    showFeedback(feedback, message, true);
    await loadOrders();
  },
});

function updateSearchInput() {
  const status = field.value === 'status';
  queryInput.hidden = status;
  queryInput.disabled = status;
  statusInput.hidden = !status;
  statusInput.disabled = !status;
  get('order-search-label').htmlFor = status ? statusInput.id : queryInput.id;
  get('order-search-label').textContent = {
    orderId: '訂單號',
    customerId: '客戶 UID',
    driverId: '送貨員 UID',
    status: '訂單狀態',
  }[field.value];
  queryInput.inputMode = field.value === 'orderId' ? 'numeric' : 'text';
  queryInput.placeholder =
    { orderId: '輸入完整訂單號', customerId: '例如 C1', driverId: '例如 S1' }[field.value] || '';
}
function updateExceptionCardSelection() {
  const activeStatus = search.field === 'status' ? search.q : '';
  for (const button of document.querySelectorAll(
    '#admin-exception-counts button[data-exception-status]',
  )) {
    const active = activeStatus === button.dataset.exceptionStatus;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function updateStatusOptions(role) {
  const selected = statusInput.value;
  const entries = [
    ['', '全部狀態'],
    ...Object.entries(statusLabels).filter(([code]) => !(role === 2 && code === '1')),
  ];
  statusInput.replaceChildren(
    ...entries.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }),
  );
  if (entries.some(([value]) => value === selected)) {
    statusInput.value = selected;
  }
}

function clearSearch() {
  get('order-search-form').reset();
  field.value = 'orderId';
  updateSearchInput();
  search = { field: 'orderId', q: '' };
  page = 1;
  updateExceptionCardSelection();
}
field.addEventListener('change', updateSearchInput);
get('order-search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  search = {
    field: field.value,
    q: field.value === 'status' ? statusInput.value : queryInput.value.trim(),
  };
  page = 1;
  updateExceptionCardSelection();
  showFeedback(feedback, '');
  loadOrders();
});
get('order-search-clear').addEventListener('click', () => {
  clearSearch();
  showFeedback(feedback, '');
  loadOrders();
});
get('admin-exception-counts').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-exception-status]');
  if (!button || currentUser?.role !== 3) return;
  const targetStatus = button.dataset.exceptionStatus;
  if (search.field === 'status' && search.q === targetStatus) {
    clearSearch();
  } else {
    field.value = 'status';
    statusInput.value = targetStatus;
    updateSearchInput();
    search = { field: 'status', q: targetStatus };
    page = 1;
    updateExceptionCardSelection();
  }
  showFeedback(feedback, '');
  loadOrders();
});
get('orders-refresh').addEventListener('click', () => {
  showFeedback(feedback, '');
  loadOrders();
});
get('orders-previous').addEventListener('click', () => {
  if (!loading && page > 1) {
    page--;
    loadOrders();
  }
});
get('orders-next').addEventListener('click', () => {
  if (!loading && page < lastPage) {
    page++;
    loadOrders();
  }
});

get('order-table-body').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) {
    // Clicking anywhere else on a row is a shortcut for the details action.
    const row = event.target.closest('tr[data-order-id]');
    if (row && currentUser.role !== 2) {
      const order = ordersById.get(row.dataset.orderId);
      if (order) showOrderDetails(order, { onError });
    }
    return;
  }
  if (button.disabled) return;
  const order = ordersById.get(button.dataset.orderId);
  if (!order) return;
  const action = button.dataset.action;
  if (action === 'details' && currentUser.role !== 2) return showOrderDetails(order, { onError });
  if (action === 'assign' && currentUser.role === 3) return forms.showAssign(order);
  if (action === 'damage' && [2, 3].includes(currentUser.role)) return forms.showDamage(order);
  if (action === 'return-request' && currentUser.role === 1) return forms.showReturn(order);
  if (['confirm-return', 'reject-return'].includes(action)) {
    if (currentUser.role !== 3) return;
    return forms.showResolution(
      order,
      action === 'confirm-return' ? 'confirm_return' : 'reject_return',
    );
  }
  if (currentUser.role !== 2 || !['start', 'deliver'].includes(action)) return;
  button.disabled = true;
  const label = button.textContent;
  button.textContent = '更新中…';
  showFeedback(feedback, '');
  try {
    await request(`/api/orders/${order.id}/${action}`, { method: 'POST', body: {} });
    showFeedback(
      feedback,
      `訂單 ${order.id} ${action === 'start' ? '已開始配送' : '已確認送達'}。`,
      true,
    );
    await loadOrders();
  } catch (error) {
    onError(error);
    if (error.status === 409 || error.status === 404) await loadOrders();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});

// Refresh data when returning to this tab without replacing the workspace shell.
window.addEventListener('focus', () => {
  if (currentUser && !loading && !document.querySelector('dialog[open]')) loadOrders();
});

await initWorkspace('orders', {
  onUserChanged(user) {
    const changed = currentUser?.id !== user.id || currentUser?.role !== user.role;
    currentUser = user;
    forms.setRole(user.role);
    get('driver-order-counts').hidden = user.role !== 2;
    get('orders-plan-route').hidden = user.role !== 2;
    get('admin-exception-counts').hidden = user.role !== 3;
    updateStatusOptions(user.role);
    get('page-description').textContent = roleDetails[user.role].description;
    get('orders').hidden = false;
    if (changed) {
      renderDriverCounts();
      renderExceptionCounts();
      const options = [
        ['orderId', '訂單號'],
        ...(user.role === 3
          ? [
              ['customerId', '客戶 UID'],
              ['driverId', '送貨員 UID'],
            ]
          : []),
        ['status', '狀態'],
      ];
      field.replaceChildren(
        ...options.map(([value, label]) => {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = label;
          return option;
        }),
      );
      clearSearch();
      get('orders-table-wrap').hidden = true;
      get('orders-empty').hidden = true;
      get('order-pagination').hidden = true;
      ordersById.clear();
      loadOrders();
    }
  },
});
