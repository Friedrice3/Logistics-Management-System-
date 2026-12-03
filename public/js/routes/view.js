const get = (id) => document.getElementById(id);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export function renderSelection(orders, selected, locations) {
  get('selection-count').textContent = `${selected.size} / ${orders.length} 張`;
  get('order-selection').replaceChildren(
    ...orders.map((order) => {
      const row = element('div', 'selection-row');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.id = `route-order-${order.id}`;
      checkbox.dataset.orderId = order.id;
      checkbox.checked = selected.has(order.id);
      const label = element('label', '', `訂單 #${order.id}`);
      label.htmlFor = checkbox.id;
      label.append(element('small', '', order.address));
      if (locations[order.id]) label.append(element('small', '', '已指定地圖位置'));
      const edit = element('button', 'location-edit', '定位');
      edit.type = 'button';
      edit.dataset.locationId = order.id;
      edit.setAttribute('aria-label', `調整訂單 ${order.id} 的地圖位置`);
      row.append(checkbox, label, edit);
      return row;
    }),
  );
}

export function renderPlan(state) {
  const { plan, done, active, busy } = state;
  const stops = plan?.sequence.filter((point) => point.role === 'stop') || [];
  const next = stops.find((point) => !done.has(point.referenceId));
  get('summary-stops').textContent = plan
    ? `${done.size} / ${stops.length}`
    : `${state.selected.size} 站`;
  get('summary-distance').textContent = plan?.summary.distanceText || '—';
  get('summary-duration').textContent = plan?.summary.durationText || '—';
  get('map-placeholder').hidden = Boolean(plan);
  get('map-title').textContent = plan
    ? plan.summary.roundTrip
      ? '配送路線 · 含回程'
      : '配送路線 · 最後一站結束'
    : '本次配送地圖';
  get('route-next').hidden = !plan;
  get('itinerary-panel').hidden = !plan;
  get('route-review').hidden = active || !next;
  get('route-action').disabled = busy || (!active && !get('locations-confirmed').checked);
  if (!plan) {
    get('route-directions').hidden = true;
    get('route-warnings').hidden = true;
    return;
  }
  const order = state.planOrders.find((order) => order.id === next?.referenceId);
  get('next-kicker').textContent = !next ? 'ALL DELIVERED' : active ? 'NEXT STOP' : 'ROUTE PREVIEW';
  get('next-progress').textContent = `${done.size} / ${stops.length} 已送達`;
  get('next-heading').textContent = !next
    ? '本次配送已完成'
    : active
      ? `下一站 · 訂單 #${next.referenceId}`
      : '路線已準備好';
  get('next-address').textContent = !next
    ? plan.summary.roundTrip
      ? '全部訂單已送達，地圖保留返回出發地點的路線。'
      : '全部訂單已送達，可以安排下一次配送。'
    : active
      ? order.address
      : '核對地圖上的收件位置後，即可依照建議順序配送。';
  get('next-recipient').textContent =
    active && next ? `${order.customerFamilyName} · 電話尾四位 ${order.phoneLastFour}` : '';
  get('route-action').textContent = busy
    ? '更新中…'
    : !next
      ? '安排下一次配送'
      : active
        ? `確認訂單 #${next.referenceId} 已送達`
        : '採用此路線';
  if (!next) get('route-action').disabled = busy;

  get('route-itinerary').replaceChildren(
    ...stops.map((point, index) => {
      const delivered = done.has(point.referenceId);
      const row = element(
        'li',
        `route-stop${delivered ? ' is-done' : ''}${point === next && active ? ' is-next' : ''}`,
      );
      row.append(element('span', 'stop-number', delivered ? '✓' : String(index + 1)));
      const body = element('div');
      const button = element('button', '', `訂單 #${point.referenceId}`);
      button.type = 'button';
      button.dataset.stopId = point.referenceId;
      const ownOrder = state.planOrders.find((order) => order.id === point.referenceId);
      body.append(button, element('p', '', ownOrder.address));
      if (!delivered) {
        body.append(
          element('small', '', point.address ? `地圖配對：${point.address}` : '已手動指定地圖位置'),
        );
        const adjust = element('button', 'route-text-button', '修正地圖位置');
        adjust.type = 'button';
        adjust.dataset.locationId = point.referenceId;
        body.append(adjust);
      }
      const leg = plan.legs.find((leg) => leg.to.id === point.id);
      body.append(
        element(
          'small',
          '',
          delivered
            ? '已送達'
            : `前往此站約 ${leg?.durationText || '—'} · ${leg?.distanceText || '—'}`,
        ),
      );
      row.append(body);
      return row;
    }),
  );
  const warnings = plan.warnings.filter((warning) => warning.code !== 'already-optimal');
  get('route-warnings').hidden = !warnings.length;
  get('route-warnings').textContent = warnings.map((warning) => warning.message).join(' ');
  const leg =
    plan.legs.find((leg) => leg.to.id === next?.id) ||
    (!next && plan.summary.roundTrip ? plan.legs.at(-1) : null);
  get('route-directions').hidden = !leg?.steps?.length;
  get('directions-list').replaceChildren(
    ...(leg?.steps || []).map((step) =>
      element('li', '', `${step.instruction} · ${step.distanceText}`),
    ),
  );
}
