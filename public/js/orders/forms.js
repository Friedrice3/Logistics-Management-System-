import { request } from '../shared/api.js';
import { createPhotoPicker, uploadOrderPhotoFile } from '../shared/photos.js';
import { setFormBusy, showFeedback } from '../shared/workspace.js';
import { openDrawer } from '../shared/drawers.js';
import { deliveryLabels, exceptionActorLabel, formatDate, statusLabels } from './view.js';

const get = (id) => document.getElementById(id);
function option(value, label) {
  const item = document.createElement('option');
  item.value = value;
  item.textContent = label;
  return item;
}

export function initOrderForms({ onSaved, onError, onStale }) {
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
  const driverList = get('order-driver-list');
  const driverStatus = get('order-driver-status');
  const exception = get('order-exception-dialog');
  const exceptionForm = get('order-exception-form');
  const exceptionSubmit = get('order-exception-submit');
  const exceptionFeedback = get('order-exception-feedback');
  const exceptionText = get('order-exception-text');
  const exceptionCount = get('order-exception-count');
  const exceptionHint = get('order-exception-hint');
  const exceptionLabel = get('order-exception-label');
  const exceptionLegend = get('order-exception-legend');
  const exceptionHeading = get('order-exception-heading');
  const exceptionDescription = get('order-exception-description');
  const exceptionSummary = get('order-exception-summary');
  const exceptionContext = get('order-exception-context');
  const exceptionContextLabel = get('order-exception-context-label');
  const exceptionContextBody = get('order-exception-context-body');
  const exceptionPhotoGroup = get('order-exception-photo-group');
  const exceptionPhotoLabel = get('order-exception-photo-label');
  const exceptionPhotoPicker = createPhotoPicker({
    input: get('order-exception-photo'),
    previewWrap: get('order-exception-photo-preview'),
    previewImg: get('order-exception-photo-img'),
    previewMeta: get('order-exception-photo-meta'),
    clearButton: get('order-exception-photo-clear'),
    onError: (message) => showFeedback(exceptionFeedback, message),
  });
  let allowed = false;
  let role = null;
  let addresses = new Map();
  let customerRevision = 0;
  let addressRevision = 0;
  let addressReady = false;
  let assignId = null;
  let assignRevision = 0;
  let assignDrivers = new Map();
  let createBusy = false;
  let assignBusy = false;
  let exceptionMode = null;
  let exceptionId = null;
  let exceptionRequired = false;
  let exceptionMinLength = 0;
  let exceptionSubmitLabel = '確認';
  let exceptionBusy = false;

  const packagePresets = {
    small: { weight: '0.5', length: '15', width: '10', height: '8' },
    medium: { weight: '2', length: '30', width: '25', height: '15' },
    large: { weight: '5', length: '50', width: '40', height: '30' },
  };
  const presetButtons = document.querySelectorAll('[data-package-preset]');
  function clearPresetSelection() {
    for (const button of presetButtons) {
      button.classList.remove('is-active');
      button.setAttribute('aria-pressed', 'false');
    }
  }
  for (const button of presetButtons) {
    button.addEventListener('click', () => {
      const preset = packagePresets[button.dataset.packagePreset];
      if (!preset) return;
      get('order-weight').value = preset.weight;
      get('order-length').value = preset.length;
      get('order-width').value = preset.width;
      get('order-height').value = preset.height;
      for (const item of presetButtons) {
        const active = item === button;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-pressed', String(active));
      }
    });
  }
  for (const id of ['order-weight', 'order-length', 'order-width', 'order-height']) {
    get(id).addEventListener('input', clearPresetSelection);
  }
  form.addEventListener('reset', clearPresetSelection);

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
  exception.addEventListener('cancel', (event) => {
    if (exceptionBusy) event.preventDefault();
  });
  create.addEventListener('close', () => {
    customerRevision++;
    addressRevision++;
  });
  assign.addEventListener('close', () => {
    assignRevision++;
  });
  exception.addEventListener('close', () => {
    exceptionMode = null;
    exceptionId = null;
  });
  exceptionText.addEventListener('input', () => {
    const trimmed = exceptionText.value.trim();
    exceptionCount.textContent = String([...trimmed].length);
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
      await onSaved(`已建立訂單 ${order.id}，可稍後指派送貨員。`, { resetSearch: true });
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

  function syncDriverCardSelection() {
    for (const card of driverList.querySelectorAll('.driver-pick-card')) {
      const radio = card.querySelector('input[type="radio"]');
      card.classList.toggle('is-selected', Boolean(radio?.checked));
    }
  }
  driverList.addEventListener('change', syncDriverCardSelection);

  assignForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!allowed || assignBusy || assignSubmit.disabled) return;
    const picked = assignForm.querySelector('input[name="driverId"]:checked');
    const driverId = picked?.value || '';
    if (!driverId) {
      showFeedback(assignFeedback, '請選擇可用送貨員。');
      return;
    }
    const driver = assignDrivers.get(driverId);
    const driverName = driver
      ? [driver.familyName, driver.givenName].filter(Boolean).join(' ')
      : '';
    const assignedTarget = driverName ? `${driverName} (${driverId})` : driverId;
    assignBusy = true;
    setFormBusy(assignForm, assignSubmit, true, '確認指派', '指派中…');
    setCloseBusy(assign, true);
    showFeedback(assignFeedback, '');
    try {
      await request(`/api/orders/${assignId}/assign`, { method: 'POST', body: { driverId } });
      assign.close();
      await onSaved(`已將訂單 #${assignId} 指派給 ${assignedTarget}。`);
    } catch (error) {
      onError(error, assignFeedback);
      if ((error.status === 409 || error.status === 404) && onStale) await onStale();
    } finally {
      assignBusy = false;
      setFormBusy(assignForm, assignSubmit, false, '確認指派', '指派中…');
      setCloseBusy(assign, false);
    }
  });

  function withinReturnWindow(order) {
    if (typeof order.withinReturnWindow === 'boolean') return order.withinReturnWindow;
    const reference = order.deliveredAt || order.updatedAt || order.createdAt;
    if (!reference) return false;
    return Date.now() - new Date(reference).getTime() <= 7 * 24 * 60 * 60 * 1000;
  }

  function openException({
    order,
    mode,
    heading,
    legend,
    label,
    hint,
    required,
    minLength,
    submitLabel,
    placeholder,
    contextLabel = '',
    contextBody = '',
  }) {
    exceptionMode = mode;
    exceptionId = order.id;
    exceptionRequired = required;
    exceptionMinLength = minLength;
    exceptionSubmitLabel = submitLabel;
    exceptionHeading.textContent = heading;
    exceptionDescription.textContent = `訂單 #${order.id} · ${order.address}`;
    const summary = [`目前狀態：${statusLabels[order.status] || '未知狀態'}`];
    if (order.deliveredAt) summary.push(`送達時間：${formatDate(order.deliveredAt)}`);
    exceptionSummary.textContent = summary.join(' · ');
    const hasContext = Boolean(contextBody?.trim());
    exceptionContext.hidden = !hasContext;
    exceptionContextLabel.textContent = hasContext ? contextLabel : '';
    exceptionContextBody.textContent = hasContext ? contextBody : '';
    exceptionLegend.textContent = legend;
    exceptionLabel.textContent = label;
    exceptionHint.textContent = hint;
    exceptionText.value = '';
    exceptionText.placeholder = placeholder;
    exceptionText.required = required;
    exceptionText.minLength = minLength;
    exceptionCount.textContent = '0';
    exceptionSubmit.textContent = submitLabel;
    const supportsPhoto = mode === 'damage' || mode === 'return-request';
    exceptionPhotoGroup.hidden = !supportsPhoto;
    if (supportsPhoto) {
      exceptionPhotoLabel.innerHTML =
        (mode === 'damage' ? '損壞照片' : '退件照片') + ' <span class="optional">選填</span>';
    }
    exceptionPhotoPicker.reset();
    showFeedback(exceptionFeedback, '');
    openDrawer(exception);
    exceptionText.focus();
  }

  exception.addEventListener('close', () => {
    if (!exceptionBusy) exceptionPhotoPicker.reset();
  });

  exceptionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (![1, 2, 3].includes(role) || exceptionBusy || !exceptionId || !exceptionMode) return;
    const message = exceptionText.value.trim();
    const length = [...message].length;
    if (exceptionRequired && !message) {
      showFeedback(
        exceptionFeedback,
        exceptionMode === 'return-request'
          ? '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。'
          : '請填寫原因。',
      );
      exceptionText.focus();
      return;
    }
    if (length > 300) {
      const label =
        exceptionMode === 'return-request'
          ? '退件原因'
          : exceptionMode === 'damage'
            ? '損壞原因'
            : exceptionMode === 'reject_return'
              ? '拒絕原因'
              : '處理備註';
      showFeedback(exceptionFeedback, `${label}最多 300 字。`);
      exceptionText.focus();
      return;
    }
    if (length < exceptionMinLength) {
      showFeedback(
        exceptionFeedback,
        exceptionMode === 'return-request'
          ? '送達超過 7 天申請退件，請提供至少 10 字的詳細原因。'
          : `請至少輸入 ${exceptionMinLength} 字。`,
      );
      exceptionText.focus();
      return;
    }
    const photoFile =
      exceptionMode === 'damage' || exceptionMode === 'return-request'
        ? exceptionPhotoPicker.getFile()
        : null;
    exceptionBusy = true;
    setFormBusy(
      exceptionForm,
      exceptionSubmit,
      true,
      exceptionSubmitLabel,
      photoFile ? '提交並上傳照片中…' : '提交中…',
    );
    setCloseBusy(exception, true);
    exceptionPhotoPicker.setDisabled(true);
    showFeedback(exceptionFeedback, '');
    try {
      if (exceptionMode === 'damage') {
        await request(`/api/orders/${exceptionId}/damage`, {
          method: 'POST',
          body: { reason: message },
        });
        let savedMessage = `已回報訂單 ${exceptionId} 的包裹損壞。`;
        if (photoFile) {
          try {
            await uploadOrderPhotoFile(exceptionId, 'damage', photoFile);
            savedMessage = `已回報訂單 ${exceptionId} 的包裹損壞並上傳舉證照片。`;
          } catch (photoError) {
            if (photoError.status === 401) {
              onError(photoError, exceptionFeedback);
              return;
            }
            savedMessage = `已回報訂單 ${exceptionId} 的包裹損壞，但照片上傳失敗：${photoError.message}`;
          }
        }
        exceptionPhotoPicker.reset();
        exception.close();
        await onSaved(savedMessage);
      } else if (exceptionMode === 'return-request') {
        await request(`/api/orders/${exceptionId}/return-request`, {
          method: 'POST',
          body: { reason: message },
        });
        let savedMessage = `已為訂單 ${exceptionId} 提交退件申請。`;
        if (photoFile) {
          try {
            await uploadOrderPhotoFile(exceptionId, 'return', photoFile);
            savedMessage = `已為訂單 ${exceptionId} 提交退件申請並上傳舉證照片。`;
          } catch (photoError) {
            if (photoError.status === 401) {
              onError(photoError, exceptionFeedback);
              return;
            }
            savedMessage = `已為訂單 ${exceptionId} 提交退件申請，但照片上傳失敗：${photoError.message}`;
          }
        }
        exceptionPhotoPicker.reset();
        exception.close();
        await onSaved(savedMessage);
      } else if (exceptionMode === 'confirm_return') {
        await request(`/api/orders/${exceptionId}/resolve-exception`, {
          method: 'POST',
          body: { action: 'confirm_return', note: message },
        });
        exception.close();
        await onSaved(`訂單 ${exceptionId} 已完成退貨。`);
      } else {
        await request(`/api/orders/${exceptionId}/resolve-exception`, {
          method: 'POST',
          body: { action: 'reject_return', note: message },
        });
        exception.close();
        await onSaved(`已拒絕訂單 ${exceptionId} 的退件申請，訂單回復為已送達。`);
      }
    } catch (error) {
      onError(error, exceptionFeedback);
      if ((error.status === 409 || error.status === 404) && onStale) await onStale();
    } finally {
      exceptionBusy = false;
      setFormBusy(exceptionForm, exceptionSubmit, false, exceptionSubmitLabel, '提交中…');
      setCloseBusy(exception, false);
      exceptionPhotoPicker.setDisabled(false);
    }
  });

  return {
    setRole(nextRole) {
      role = nextRole;
      allowed = role === 3;
      get('order-open-create').hidden = !allowed;
      if (!allowed) {
        create.close();
        assign.close();
      }
      if (![1, 2, 3].includes(role)) exception.close();
    },
    async showAssign(order) {
      if (!allowed) return;
      assignId = order.id;
      const revision = ++assignRevision;
      assignDrivers.clear();
      showFeedback(assignFeedback, '');
      const summaryParts = [`訂單 #${order.id}`];
      if (order.package?.name) summaryParts.push(order.package.name);
      summaryParts.push(order.address);
      get('order-assign-summary').textContent = summaryParts.join(' · ');
      driverStatus.textContent = '正在載入可用送貨員…';
      driverList.replaceChildren();
      assignSubmit.disabled = true;
      openDrawer(assign);
      try {
        const { drivers } = await request('/api/orders/available-drivers');
        if (revision !== assignRevision || !assign.open) return;
        assignDrivers = new Map(drivers.map((driver) => [driver.id, driver]));
        if (!drivers.length) {
          driverStatus.textContent = '暫時沒有可用送貨員（可能均已達接單上限）。';
          driverList.replaceChildren();
          assignSubmit.disabled = true;
          return;
        }
        driverStatus.textContent = '選擇目前有空餘名額的送貨員：';
        const fragment = document.createDocumentFragment();
        drivers.forEach((driver, index) => {
          const card = document.createElement('label');
          card.className = 'driver-pick-card';

          const main = document.createElement('span');
          main.className = 'driver-pick-main';

          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'driverId';
          radio.value = driver.id;
          radio.required = true;
          if (index === 0) radio.checked = true;

          const info = document.createElement('span');
          info.className = 'driver-pick-info';
          const name = [driver.familyName, driver.givenName].filter(Boolean).join(' ');
          const title = document.createElement('strong');
          title.textContent = name ? `${name} (${driver.id})` : driver.id;
          const way = document.createElement('span');
          way.className = 'driver-pick-way';
          way.textContent = deliveryLabels[driver.deliveryWay] || '送貨員';
          info.append(title, way);
          main.append(radio, info);

          const capacity = document.createElement('span');
          capacity.className = 'driver-pick-capacity';
          capacity.textContent = `${driver.activeOrderCount} / ${driver.orderLimit}`;

          card.append(main, capacity);
          fragment.append(card);
        });
        driverList.replaceChildren(fragment);
        syncDriverCardSelection();
        assignSubmit.disabled = false;
        driverList.querySelector('input[type="radio"]')?.focus();
      } catch (error) {
        if (revision === assignRevision) {
          driverStatus.textContent = '無法載入送貨員名單。';
          onError(error, assignFeedback);
        }
      }
    },
    showDamage(order) {
      if (![2, 3].includes(role)) return;
      const admin = role === 3;
      openException({
        order,
        mode: 'damage',
        heading: admin ? '標記損壞退貨' : '回報損壞',
        legend: '損壞原因',
        label: '損壞原因（必填）',
        hint: '送出後訂單會轉為「包裹損壞準備退貨」。',
        required: true,
        minLength: 1,
        submitLabel: admin ? '確認標記' : '確認回報',
        placeholder: '例如：外箱嚴重凹陷，內容物破損。',
      });
    },
    showReturn(order) {
      if (role !== 1) return;
      const within = withinReturnWindow(order);
      const used = Number(order.returnRequestCount || 0);
      const maximum = Number(order.maxReturnRequests || 3);
      const attemptHint = used > 0 ? `目前為第 ${used + 1} / ${maximum} 次退件申請。` : '';
      openException({
        order,
        mode: 'return-request',
        heading: '申請退件',
        legend: '退件原因',
        label: within ? '退件原因（選填）' : '退件原因（必填，至少 10 字）',
        hint: [
          within
            ? '此訂單送達未超過 7 天，可無理由申請退件。'
            : '此訂單送達已超過 7 天，請填寫至少 10 字的詳細原因。',
          attemptHint,
        ]
          .filter(Boolean)
          .join(' '),
        required: !within,
        minLength: within ? 0 : 10,
        submitLabel: '送出申請',
        placeholder: within
          ? '可留空，系統會記錄為 7 天無理由退件。'
          : '請說明退件原因（至少 10 字）。',
        contextLabel: order.exceptionNote ? '上次退件審核備註' : '',
        contextBody: order.exceptionNote || '',
      });
    },
    showResolution(order, action) {
      if (role !== 3) return;
      const reasonTitle = order.status === 5 ? '回報損壞原因' : '客戶申請退件原因';
      const actor = exceptionActorLabel(order);
      const contextLabel = actor ? `${reasonTitle} · ${actor}` : reasonTitle;
      const contextBody = order.exceptionReason || '';
      if (action === 'reject_return') {
        openException({
          order,
          mode: 'reject_return',
          heading: '拒絕退件',
          legend: '拒絕原因',
          label: '拒絕原因（必填）',
          hint: '拒絕後訂單會恢復為「已送達」，原送達時間不會改變。',
          required: true,
          minLength: 1,
          submitLabel: '確認拒絕',
          placeholder: '請說明拒絕退件的原因。',
          contextLabel,
          contextBody,
        });
      } else {
        openException({
          order,
          mode: 'confirm_return',
          heading: '確認完成退貨',
          legend: '處理備註',
          label: '處理備註（選填）',
          hint: '確認後訂單會標記為「已退件」。',
          required: false,
          minLength: 0,
          submitLabel: '確認完成退貨',
          placeholder: '可選填退貨處理備註。',
          contextLabel,
          contextBody,
        });
      }
    },
  };
}
