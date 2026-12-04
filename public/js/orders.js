import { request } from './shared/api.js';
import { createPhotoPicker, uploadOrderPhotoFile } from './shared/photos.js';
import {
  initWorkspace,
  notify,
  redirectToLogin,
  roleDetails,
  showFeedback,
} from './shared/workspace.js';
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
const statusTabs = get('order-status-tabs');
const totalPill = get('order-total-pill');
const driverOrdersGrid = get('driver-orders-grid');
const emptyAction = get('orders-empty-action');
const deliverDialog = get('order-deliver-dialog');
const deliverForm = get('order-deliver-form');
const deliverFeedback = get('order-deliver-feedback');
const deliverConfirm = get('order-deliver-confirm');
const deliverCancel = get('order-deliver-cancel');
const trackDialog = get('order-track-dialog');
const trackForm = get('order-track-form');
const trackFeedback = get('order-track-feedback');
const trackSubmit = get('order-track-submit');
const trackCancel = get('order-track-cancel');
const trackGps = get('order-track-gps');
const trackGpsStatus = get('order-track-gps-status');
const trackLocation = get('order-track-location');
const trackNote = get('order-track-note');
const trackLat = get('order-track-lat');
const trackLng = get('order-track-lng');
let currentUser;
let revision = 0;
let loading = false;
let search = { field: 'orderId', q: '' };
let page = 1;
let lastPage = 1;
let ordersById = new Map();
let deliverOrder = null;
let deliverBusy = false;
let trackOrder = null;
let trackBusy = false;
const deliverPhotoPicker = createPhotoPicker({
  input: get('order-deliver-photo'),
  previewWrap: get('order-deliver-photo-preview'),
  previewImg: get('order-deliver-photo-img'),
  previewMeta: get('order-deliver-photo-meta'),
  clearButton: get('order-deliver-photo-clear'),
  onError: (message) => showFeedback(deliverFeedback, message),
});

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
    const hasOrders = data.orders.length > 0;
    const isDriver = currentUser.role === 2;
    get('orders-table-wrap').hidden = !hasOrders || isDriver;
    driverOrdersGrid.hidden = !hasOrders || !isDriver;
    get('orders-empty').hidden = hasOrders;
    totalPill.textContent = `共 ${data.total} 張`;
    totalPill.hidden = false;
    const filtered = Boolean(search.q);
    get('orders-empty-heading').textContent = filtered ? '沒有符合的訂單' : '還沒有訂單';
    get('orders-empty-description').textContent = filtered
      ? '請修改搜尋條件或清除篩選。'
      : currentUser.role === 3
        ? '按「新增訂單」建立第一張訂單。'
        : currentUser.role === 2
          ? '獲指派的訂單會顯示在這裡。'
          : '屬於你的訂單會顯示在這裡。';
    updateEmptyState();
    get('order-count').textContent = `共 ${data.total} 張訂單`;
    get('order-page').textContent = `${page} / ${lastPage}`;
    get('order-pagination').hidden = false;
  } catch (error) {
    if (requestRevision === revision) {
      totalPill.hidden = true;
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
    showFeedback(feedback, '');
    notify(message);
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
function updateStatusTabs() {
  const activeStatus = search.field === 'status' ? search.q : '';
  for (const tab of statusTabs.querySelectorAll('[data-status-filter]')) {
    const active = tab.dataset.statusFilter === activeStatus;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-pressed', String(active));
  }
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
  for (const button of document.querySelectorAll(
    '#driver-order-counts button[data-driver-status]',
  )) {
    const active = activeStatus === button.dataset.driverStatus;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  updateStatusTabs();
}

function updateEmptyState() {
  const filtered = Boolean(search.q);
  const canCreate = currentUser?.role === 3;
  emptyAction.hidden = !filtered && !canCreate;
  emptyAction.textContent = filtered ? '清除篩選條件' : '新增第一張訂單';
  emptyAction.dataset.emptyAction = filtered ? 'clear' : 'create';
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
statusTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('button[data-status-filter]');
  if (!tab) return;
  const targetStatus = tab.dataset.statusFilter;
  if (!targetStatus) {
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
emptyAction.addEventListener('click', () => {
  if (emptyAction.dataset.emptyAction === 'create') {
    get('order-open-create').click();
    return;
  }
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
get('driver-order-counts').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-driver-status]');
  if (!button || currentUser?.role !== 2) return;
  const targetStatus = button.dataset.driverStatus;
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

function openDetails(order) {
  showOrderDetails(order, {
    onError,
    role: currentUser.role,
    onAction: runDetailAction,
  });
}

function runDetailAction(action, order) {
  get('order-details-dialog').close();
  if (action === 'assign') return forms.showAssign(order);
  if (action === 'damage') return forms.showDamage(order);
  if (action === 'return-request') return forms.showReturn(order);
  if (action === 'confirm-return') return forms.showResolution(order, 'confirm_return');
  if (action === 'reject-return') return forms.showResolution(order, 'reject_return');
}

async function handleOrderListClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) {
    // Clicking anywhere else on a row is a shortcut for the details action.
    const row = event.target.closest('tr[data-order-id]');
    if (row && currentUser.role !== 2) {
      const order = ordersById.get(row.dataset.orderId);
      if (order) openDetails(order);
    }
    return;
  }
  if (button.disabled) return;
  const order = ordersById.get(button.dataset.orderId);
  if (!order) return;
  const action = button.dataset.action;
  if (action === 'details' && currentUser.role !== 2) return openDetails(order);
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
  if (currentUser.role !== 2 || !['start', 'deliver', 'track'].includes(action)) return;
  if (action === 'deliver') return openDeliverConfirmation(order);
  if (action === 'track') return openTrackDialog(order);
  button.disabled = true;
  const label = button.textContent;
  button.textContent = '更新中…';
  showFeedback(feedback, '');
  try {
    await request(`/api/orders/${order.id}/start`, { method: 'POST', body: {} });
    notify(`訂單 #${order.id} 已開始配送。`);
    await loadOrders();
  } catch (error) {
    onError(error);
    if (error.status === 409 || error.status === 404) await loadOrders();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

get('order-table-body').addEventListener('click', handleOrderListClick);
driverOrdersGrid.addEventListener('click', handleOrderListClick);

function openDeliverConfirmation(order) {
  deliverOrder = order;
  get('order-deliver-id').textContent = `#${order.id}`;
  get('order-deliver-address').textContent = order.address;
  deliverPhotoPicker.reset();
  showFeedback(deliverFeedback, '');
  document.documentElement.classList.add('drawer-open');
  deliverDialog.showModal();
  deliverConfirm.focus();
}

deliverDialog.addEventListener('cancel', (event) => {
  if (deliverBusy) event.preventDefault();
});
deliverDialog.addEventListener('close', () => {
  if (!document.querySelector('dialog.drawer[open]')) {
    document.documentElement.classList.remove('drawer-open');
  }
  if (!deliverBusy) {
    deliverOrder = null;
    deliverPhotoPicker.reset();
  }
});
deliverCancel.addEventListener('click', () => deliverDialog.close());
deliverForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (deliverBusy || !deliverOrder) return;
  const order = deliverOrder;
  const photoFile = deliverPhotoPicker.getFile();
  deliverBusy = true;
  deliverForm.setAttribute('aria-busy', 'true');
  deliverConfirm.disabled = true;
  deliverCancel.disabled = true;
  deliverPhotoPicker.setDisabled(true);
  deliverConfirm.textContent = photoFile ? '更新並上傳照片中…' : '更新中…';
  showFeedback(deliverFeedback, '');
  try {
    await request(`/api/orders/${order.id}/deliver`, { method: 'POST', body: {} });
    let message = `訂單 ${order.id} 已確認送達。`;
    if (photoFile) {
      try {
        await uploadOrderPhotoFile(order.id, 'delivery', photoFile);
        message = `訂單 ${order.id} 已確認送達並上傳簽收照片。`;
      } catch (photoError) {
        if (photoError.status === 401) {
          onError(photoError);
          return;
        }
        message = `訂單 ${order.id} 已確認送達，但照片上傳失敗：${photoError.message}`;
      }
    }
    deliverPhotoPicker.reset();
    deliverDialog.close();
    notify(message);
    await loadOrders();
  } catch (error) {
    if (error.status === 401) {
      onError(error);
    } else {
      showFeedback(deliverFeedback, error.message);
      if (error.status === 409 || error.status === 404) await loadOrders();
    }
  } finally {
    deliverBusy = false;
    deliverForm.setAttribute('aria-busy', 'false');
    deliverConfirm.disabled = false;
    deliverCancel.disabled = false;
    deliverPhotoPicker.setDisabled(false);
    deliverConfirm.textContent = '確認已送達';
    if (!deliverDialog.open) deliverOrder = null;
  }
});

function openTrackDialog(order) {
  if (currentUser?.role !== 2 || order.status !== 3) return;
  trackOrder = order;
  trackForm.reset();
  get('order-track-id').textContent = `#${order.id}`;
  get('order-track-address').textContent = order.address;
  trackGpsStatus.textContent = '';
  showFeedback(trackFeedback, '');
  document.documentElement.classList.add('drawer-open');
  trackDialog.showModal();
  trackLocation.focus();
}

trackDialog.addEventListener('cancel', (event) => {
  if (trackBusy) event.preventDefault();
});
trackDialog.addEventListener('close', () => {
  if (!document.querySelector('dialog.drawer[open]')) {
    document.documentElement.classList.remove('drawer-open');
  }
  if (!trackBusy) trackOrder = null;
});
trackCancel.addEventListener('click', () => trackDialog.close());

trackGps.addEventListener('click', () => {
  if (trackBusy) return;
  if (!navigator.geolocation) {
    trackGpsStatus.textContent = '此瀏覽器不支援 GPS 定位。';
    return;
  }
  trackGps.disabled = true;
  trackGpsStatus.textContent = '定位中…';
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const lat = position.coords.latitude.toFixed(6);
      const lng = position.coords.longitude.toFixed(6);
      trackLat.value = lat;
      trackLng.value = lng;
      trackGpsStatus.textContent = `已取得座標 (${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`;
      trackGps.disabled = false;
    },
    () => {
      trackGpsStatus.textContent = '無法讀取定位，請手動輸入目前位置。';
      trackGps.disabled = false;
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
  );
});

trackForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (trackBusy || !trackOrder || currentUser?.role !== 2) return;
  const order = trackOrder;
  const locationName = trackLocation.value.trim();
  const note = trackNote.value.trim();
  const lat = trackLat.value.trim();
  const lng = trackLng.value.trim();
  if (!locationName) {
    showFeedback(trackFeedback, '請填寫目前位置。');
    trackLocation.focus();
    return;
  }
  if (Boolean(lat) !== Boolean(lng)) {
    showFeedback(trackFeedback, '請同時填寫緯度與經度，或兩欄皆留空。');
    return;
  }
  trackBusy = true;
  trackForm.setAttribute('aria-busy', 'true');
  trackSubmit.disabled = true;
  trackCancel.disabled = true;
  trackGps.disabled = true;
  trackSubmit.textContent = '儲存中…';
  showFeedback(trackFeedback, '');
  try {
    await request(`/api/orders/${order.id}/tracks`, {
      method: 'POST',
      body: {
        locationName,
        note,
        ...(lat && lng ? { lat: Number(lat), lng: Number(lng) } : {}),
      },
    });
    trackDialog.close();
    notify(`已更新訂單 #${order.id} 的包裹位置。`);
  } catch (error) {
    if (error.status === 401) {
      onError(error);
    } else {
      showFeedback(trackFeedback, error.message);
      if (error.status === 409 || error.status === 404) await loadOrders();
    }
  } finally {
    trackBusy = false;
    trackForm.setAttribute('aria-busy', 'false');
    trackSubmit.disabled = false;
    trackCancel.disabled = false;
    trackGps.disabled = false;
    trackSubmit.textContent = '儲存位置';
    if (!trackDialog.open) trackOrder = null;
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
    for (const tab of statusTabs.querySelectorAll('[data-status-filter]')) {
      tab.hidden = user.role === 2 && tab.dataset.statusFilter === '1';
    }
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
      totalPill.hidden = true;
      get('orders-table-wrap').hidden = true;
      driverOrdersGrid.hidden = true;
      get('orders-empty').hidden = true;
      get('order-pagination').hidden = true;
      ordersById.clear();
      loadOrders();
    }
  },
});
