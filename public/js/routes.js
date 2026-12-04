import { request } from './shared/api.js';
import { initWorkspace, notify, redirectToLogin, showFeedback } from './shared/workspace.js';
import { createRouteMap } from './routes/map.js';
import { createLocationPicker } from './routes/location.js';
import { renderSelection, renderPlan } from './routes/view.js';

const get = (id) => document.getElementById(id);
const state = {
  user: null,
  orders: [],
  selected: new Set(),
  start: null,
  locations: {},
  plan: null,
  planOrders: [],
  done: new Set(),
  active: false,
  busy: false,
};
let map;
let picker;
let loading = false;

function onError(error, feedback = get('route-feedback')) {
  if (error.status === 401) redirectToLogin({ message: error.message });
  else showFeedback(feedback, error.message);
}
function render() {
  renderSelection(state.orders, state.selected, state.locations);
  renderPlan(state);
  get('plan-route').disabled = state.busy || !state.start || !state.selected.size;
  get('plan-route').textContent = state.busy
    ? '正在計算路線…'
    : state.plan
      ? '重新計算路線 →'
      : '規劃配送路線 →';
  get('start-label').textContent = state.start?.label || '選擇出發地點';
  for (const control of document.querySelectorAll(
    '#route-settings input, #route-settings select, #route-settings button',
  ))
    control.disabled = state.busy;
  get('plan-route').disabled = state.busy || !state.start || !state.selected.size;
  get('edit-route').disabled = state.busy;
}
function redraw(fitBounds = true) {
  map?.draw(state.plan, {
    start: state.start,
    locations: state.locations,
    done: state.done,
    fitBounds,
  });
}
function invalidate() {
  state.plan = null;
  state.planOrders = [];
  state.done.clear();
  state.active = false;
  get('locations-confirmed').checked = false;
  render();
  redraw(false);
}
function ensureMap() {
  if (map) return;
  map = createRouteMap({
    onPick(point) {
      map.pick(false);
      picker.picked(point);
    },
  });
  picker = createLocationPicker({
    onError,
    onSaved(key, point) {
      if (key === 'start') state.start = point;
      else state.locations[key] = point;
      invalidate();
      redraw();
    },
    onPickMap() {
      map.pick(true);
      get('delivery-map').scrollIntoView({ block: 'center' });
    },
  });
}
async function loadOrders() {
  if (loading || state.busy) return;
  loading = true;
  try {
    const { orders } = await request('/api/delivery/orders');
    const firstLoad = !state.orders.length && !state.plan;
    const ids = new Set(orders.map((order) => order.id));
    const stale = state.planOrders.some(
      (order) =>
        !state.done.has(order.id) &&
        (!ids.has(order.id) ||
          orders.find((latest) => latest.id === order.id).address !== order.address),
    );
    state.orders = orders;
    state.selected = new Set(
      firstLoad ? orders.map((order) => order.id) : [...state.selected].filter((id) => ids.has(id)),
    );
    for (const id of Object.keys(state.locations)) if (!ids.has(id)) delete state.locations[id];
    get('route-empty').hidden = orders.length !== 0 || Boolean(state.plan);
    get('route-layout').hidden = orders.length === 0 && !state.plan;
    if (orders.length || state.plan) ensureMap();
    if (stale) {
      invalidate();
      showFeedback(get('route-feedback'), '訂單狀態已變更，請重新規劃剩餘訂單。');
    }
    render();
  } catch (error) {
    onError(error);
  } finally {
    loading = false;
    get('route-loading').hidden = true;
  }
}

get('choose-start').addEventListener('click', () =>
  picker.open({ key: 'start', point: state.start }),
);
get('order-selection').addEventListener('change', (event) => {
  const id = event.target.dataset.orderId;
  if (!id) return;
  if (event.target.checked) state.selected.add(id);
  else state.selected.delete(id);
  invalidate();
});
get('order-selection').addEventListener('click', (event) => {
  const button = event.target.closest('[data-location-id]');
  if (!button) return;
  const order = state.orders.find((order) => order.id === button.dataset.locationId);
  if (!order) return;
  picker.open({ key: order.id, address: order.address, point: state.locations[order.id] });
});
get('select-all').addEventListener('click', () => {
  state.selected = new Set(state.orders.map((order) => order.id));
  invalidate();
});
for (const id of ['route-objective', 'route-ending'])
  get(id).addEventListener('change', invalidate);
get('cancel-pick').addEventListener('click', () => {
  map.pick(false);
  picker.cancelPick();
});
get('fit-map').addEventListener('click', () => map?.fit());
get('edit-route').addEventListener('click', () => {
  invalidate();
  get('route-settings').open = true;
  get('route-settings').scrollIntoView({ block: 'nearest' });
});
get('locations-confirmed').addEventListener('change', () => renderPlan(state));
get('route-itinerary').addEventListener('click', (event) => {
  const adjust = event.target.closest('[data-location-id]');
  if (adjust && !state.busy) {
    const order = state.planOrders.find((order) => order.id === adjust.dataset.locationId);
    if (!order) return;
    const point = state.plan.sequence.find((point) => point.referenceId === order.id);
    picker.open({ key: order.id, address: order.address, point });
    return;
  }
  const button = event.target.closest('[data-stop-id]');
  const point = state.plan?.sequence.find((point) => point.referenceId === button?.dataset.stopId);
  if (point) {
    map.focus(point);
    get('delivery-map').scrollIntoView({ block: 'nearest' });
  }
});
get('plan-route').addEventListener('click', async () => {
  if (state.busy || !state.start || !state.selected.size) return;
  state.busy = true;
  showFeedback(get('route-feedback'), '');
  render();
  try {
    const { plan, orders } = await request('/api/delivery/plan', {
      method: 'POST',
      timeoutMs: 90000,
      body: {
        orderIds: [...state.selected],
        start: { lat: state.start.lat, lng: state.start.lng },
        locations: Object.fromEntries(
          Object.entries(state.locations).filter(([id]) => state.selected.has(id)),
        ),
        objective: get('route-objective').value,
        returnToStart: get('route-ending').value === 'return',
      },
    });
    state.plan = plan;
    state.planOrders = orders;
    state.done.clear();
    state.active = false;
    get('locations-confirmed').checked = false;
    get('route-settings').open = false;
    redraw();
  } catch (error) {
    onError(error);
  } finally {
    state.busy = false;
    render();
  }
});
get('route-action').addEventListener('click', async () => {
  if (!state.plan || state.busy) return;
  const next = state.plan.sequence.find(
    (point) => point.role === 'stop' && !state.done.has(point.referenceId),
  );
  if (!next) {
    invalidate();
    get('route-settings').open = true;
    await loadOrders();
    return;
  }
  if (!state.active) {
    if (!get('locations-confirmed').checked) return;
    state.active = true;
    render();
    return;
  }
  let reloadOrders = false;
  state.busy = true;
  render();
  try {
    await request(`/api/orders/${next.referenceId}/deliver`, { method: 'POST', body: {} });
    state.done.add(next.referenceId);
    state.selected.delete(next.referenceId);
    state.orders = state.orders.filter((order) => order.id !== next.referenceId);
    showFeedback(get('route-feedback'), '');
    notify(`訂單 #${next.referenceId} 已確認送達。`);
    redraw(false);
  } catch (error) {
    onError(error);
    if ([404, 409].includes(error.status)) {
      invalidate();
      reloadOrders = true;
    }
  } finally {
    state.busy = false;
    render();
  }
  if (reloadOrders) await loadOrders();
});
window.addEventListener('focus', () => {
  if (state.user?.role === 2 && !document.querySelector('dialog[open]')) loadOrders();
});
await initWorkspace('routes', {
  onUserChanged(user) {
    if (user.role !== 2) {
      location.replace('/orders');
      return;
    }
    if (state.user?.id !== user.id) {
      state.user = user;
      loadOrders();
    }
  },
});
