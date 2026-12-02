import { request } from '../shared/api.js';
import { setFormBusy, showFeedback } from '../shared/workspace.js';
import { openDrawer } from '../shared/drawers.js';
import { deliveryLabels } from './view.js';

const get = (id) => document.getElementById(id);
function option(value, label) {
  const item = document.createElement('option');
  item.value = value;
  item.textContent = label;
  return item;
}

export function initOrderForms({ onSaved, onError }) {
  const create = get('order-create-dialog');
  const form = get('order-create-form');
  const submit = get('order-create-submit');
  const feedback = get('order-create-feedback');
  const customer = get('order-customer');
  const addressSelect = get('order-address-select');
  const addressFieldset = get('order-address-fields');
  const find = get('order-customer-find');
  const assign = get('order-assign-dialog');
  const assignForm = get('order-assign-form');
  const assignSubmit = get('order-assign-submit');
  const assignFeedback = get('order-assign-feedback');
  let allowed = false;
  let addresses = new Map();
  let customerRevision = 0;
  let addressRevision = 0;
  let addressReady = false;
  let assignId = null;
  let assignRevision = 0;
  let createBusy = false;
  let assignBusy = false;

  function setCloseBusy(dialog, busy) {
    for (const button of document.querySelectorAll(`[data-close-order-dialog="${dialog.id}"]`))
      button.disabled = busy;
  }
  for (const button of document.querySelectorAll('[data-close-order-dialog]'))
    button.addEventListener('click', () => get(button.dataset.closeOrderDialog).close());
  create.addEventListener('cancel', (event) => {
    if (createBusy) event.preventDefault();
  });
  assign.addEventListener('cancel', (event) => {
    if (assignBusy) event.preventDefault();
  });
  create.addEventListener('close', () => {
    customerRevision++;
    addressRevision++;
  });
  assign.addEventListener('close', () => {
    assignRevision++;
  });
  get('order-details-form').addEventListener('submit', (event) => event.preventDefault());

  function renderAddress() {
    const address = addresses.get(addressSelect.value);
    const fields = {
      'order-recipient': 'recipientName',
      'order-phone': 'phone',
      'order-address': 'line',
      'order-postcode': 'postalCode',
    };
    for (const [id, key] of Object.entries(fields)) {
      get(id).value = address?.[key] || '';
      get(id).readOnly = Boolean(address);
    }
    get('order-address-type').value = String(address?.type || 1);
    get('order-address-type').disabled = Boolean(address);
  }
  function resetAddresses() {
    addressRevision++;
    addressReady = false;
    addresses.clear();
    addressSelect.replaceChildren(option('', '輸入新地址'));
    addressFieldset.hidden = true;
    addressFieldset.disabled = true;
    get('order-address-feedback').textContent = '';
    renderAddress();
  }
  get('order-open-create').addEventListener('click', () => {
    if (!allowed) return;
    form.reset();
    showFeedback(feedback, '');
    customer.replaceChildren(option('', '請先查找客戶'));
    get('order-customer-feedback').textContent = '';
    find.disabled = false;
    find.textContent = '查找客戶';
    resetAddresses();
    openDrawer(create);
    get('order-customer-query').focus();
  });
  async function findCustomers() {
    if (!allowed || find.disabled) return;
    const q = get('order-customer-query').value.trim();
    if (!q) {
      showFeedback(feedback, '請輸入客戶 UID 或登入名稱。');
      return;
    }
    const revision = ++customerRevision;
    showFeedback(feedback, '');
    find.disabled = true;
    find.textContent = '查找中…';
    customer.disabled = true;
    customer.replaceChildren(option('', '請選擇客戶'));
    resetAddresses();
    try {
      const { customers } = await request('/api/orders/customers?q=' + encodeURIComponent(q));
      if (revision !== customerRevision || !create.open) return;
      customer.append(
        ...customers.map((user) =>
          option(user.id, `${user.id} · ${user.name} · ${user.familyName} ${user.givenName}`),
        ),
      );
      get('order-customer-feedback').textContent = customers.length
        ? `找到 ${customers.length} 位客戶，請選擇。`
        : '找不到客戶，請確認 UID 或登入名稱。';
    } catch (error) {
      if (revision === customerRevision) onError(error, feedback);
    } finally {
      if (revision === customerRevision) {
        find.disabled = false;
        find.textContent = '查找客戶';
        customer.disabled = false;
      }
    }
  }
  find.addEventListener('click', findCustomers);
  get('order-customer-query').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      findCustomers();
    }
  });
  customer.addEventListener('change', async () => {
    resetAddresses();
    if (!customer.value) return;
    const revision = addressRevision;
    const id = customer.value;
    get('order-address-feedback').textContent = '正在載入地址…';
    addressFieldset.hidden = false;
    try {
      const result = await request(`/api/orders/customers/${encodeURIComponent(id)}/addresses`);
      if (revision !== addressRevision || customer.value !== id || !create.open) return;
      addresses = new Map(result.addresses.map((address) => [address.id, address]));
      addressSelect.append(
        ...result.addresses.map((address) =>
          option(address.id, `${address.recipientName} · ${address.line}`),
        ),
      );
      get('order-address-feedback').textContent = result.addresses.length
        ? '可選已存地址，或輸入新地址。'
        : '此客戶還沒有地址，請輸入新地址。';
      addressReady = true;
      addressFieldset.disabled = false;
    } catch (error) {
      if (revision === addressRevision) onError(error, feedback);
    }
  });
  addressSelect.addEventListener('change', renderAddress);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!allowed || createBusy) return;
    if (!customer.value || !addressReady) {
      showFeedback(feedback, '請選擇客戶並等候收件地址載入；載入失敗時請重新選擇客戶。');
      return;
    }
    const body = {
      customerId: customer.value,
      ...(addressSelect.value
        ? { addressId: addressSelect.value }
        : {
            address: {
              recipientName: get('order-recipient').value,
              phone: get('order-phone').value,
              line: get('order-address').value,
              postalCode: get('order-postcode').value,
              type: get('order-address-type').value,
            },
          }),
      package: {
        name: get('order-package-name').value,
        type: get('order-package-type').value,
        weightKg: get('order-weight').value,
        lengthCm: get('order-length').value,
        widthCm: get('order-width').value,
        heightCm: get('order-height').value,
      },
    };
    createBusy = true;
    showFeedback(feedback, '');
    setFormBusy(form, submit, true, '建立訂單', '建立中…');
    setCloseBusy(create, true);
    try {
      const { order } = await request('/api/orders', { method: 'POST', body });
      create.close();
      form.reset();
      await onSaved(`已建立訂單 ${order.id}，可稍後指派送貨員。`);
    } catch (error) {
      onError(error, feedback);
    } finally {
      createBusy = false;
      setFormBusy(form, submit, false, '建立訂單', '建立中…');
      setCloseBusy(create, false);
      addressFieldset.disabled = !addressReady;
      get('order-address-type').disabled = Boolean(addressSelect.value);
    }
  });

  assignForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!allowed || assignBusy || assignSubmit.disabled) return;
    const driverId = get('order-driver').value;
    assignBusy = true;
    setFormBusy(assignForm, assignSubmit, true, '確認指派', '指派中…');
    setCloseBusy(assign, true);
    showFeedback(assignFeedback, '');
    try {
      await request(`/api/orders/${assignId}/assign`, { method: 'POST', body: { driverId } });
      assign.close();
      await onSaved(`已將訂單 ${assignId} 指派給 ${driverId}。`);
    } catch (error) {
      onError(error, assignFeedback);
    } finally {
      assignBusy = false;
      setFormBusy(assignForm, assignSubmit, false, '確認指派', '指派中…');
      setCloseBusy(assign, false);
    }
  });

  return {
    setRole(role) {
      allowed = role === 3;
      get('order-open-create').hidden = !allowed;
      if (!allowed) {
        create.close();
        assign.close();
      }
    },
    async showAssign(order) {
      if (!allowed) return;
      assignId = order.id;
      const revision = ++assignRevision;
      showFeedback(assignFeedback, '');
      get('order-assign-summary').textContent = `訂單 ${order.id} · ${order.address}`;
      get('order-driver').replaceChildren(option('', '正在載入…'));
      assignSubmit.disabled = true;
      openDrawer(assign);
      try {
        const { drivers } = await request('/api/orders/available-drivers');
        if (revision !== assignRevision || !assign.open) return;
        get('order-driver').replaceChildren(
          option('', drivers.length ? '請選擇送貨員' : '暫時沒有可用送貨員'),
          ...drivers.map((driver) =>
            option(
              driver.id,
              `${driver.id} · ${[driver.familyName, driver.givenName].filter(Boolean).join(' ')} · ${deliveryLabels[driver.deliveryWay]} · ${driver.activeOrderCount} / ${driver.orderLimit}`,
            ),
          ),
        );
        assignSubmit.disabled = drivers.length === 0;
        get('order-driver').focus();
      } catch (error) {
        if (revision === assignRevision) onError(error, assignFeedback);
      }
    },
  };
}
