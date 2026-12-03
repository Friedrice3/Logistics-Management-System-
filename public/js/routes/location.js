import { request } from '../shared/api.js';
import { showFeedback } from '../shared/workspace.js';

export function createLocationPicker({ onSaved, onPickMap, onError }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('location-dialog');
  let target;
  let selected;
  let generation = 0;
  let candidates = [];

  function fill(point) {
    selected = point;
    get('location-lat').value = point?.lat ?? '';
    get('location-lng').value = point?.lng ?? '';
  }
  function open(context) {
    generation++;
    target = context;
    get('location-heading').textContent =
      context.key === 'start' ? '選擇出發地點' : `訂單 #${context.key} 的位置`;
    get('location-original').textContent =
      context.address || '搜尋地點、使用目前位置，或直接在地圖點選。';
    get('location-query').value = context.address || '';
    get('location-results').replaceChildren();
    get('use-current-location').hidden = context.key !== 'start';
    showFeedback(get('location-feedback'), '');
    fill(context.point);
    dialog.showModal();
    get('location-query').focus();
  }
  get('location-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => generation++);
  get('location-search').addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = ++generation;
    const button = get('location-search-button');
    button.disabled = true;
    button.textContent = '搜尋中…';
    showFeedback(get('location-feedback'), '');
    get('location-results').replaceChildren();
    try {
      const result = await request(
        '/api/delivery/locations?q=' + encodeURIComponent(get('location-query').value.trim()),
        { timeoutMs: 45000 },
      );
      if (current !== generation) return;
      candidates = result.locations;
      if (!candidates.length)
        return showFeedback(
          get('location-feedback'),
          '找不到符合的地點，可改用建築物名稱或地圖點選。',
        );
      get('location-results').replaceChildren(
        ...candidates.map((point, index) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'location-result';
          button.dataset.index = index;
          button.setAttribute('aria-pressed', 'false');
          const title = document.createElement('strong');
          title.textContent = point.name;
          const address = document.createElement('small');
          address.textContent = point.address;
          button.append(title, address);
          return button;
        }),
      );
    } catch (error) {
      if (current === generation) onError(error, get('location-feedback'));
    } finally {
      button.disabled = false;
      button.textContent = '搜尋';
    }
  });
  get('location-results').addEventListener('click', (event) => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    fill({ ...candidates[button.dataset.index], label: candidates[button.dataset.index].name });
    for (const candidate of get('location-results').children)
      candidate.setAttribute('aria-pressed', String(candidate === button));
  });
  get('use-current-location').addEventListener('click', () => {
    if (!navigator.geolocation)
      return showFeedback(get('location-feedback'), '瀏覽器不支援定位，請搜尋地址或在地圖點選。');
    const current = ++generation;
    const button = get('use-current-location');
    button.disabled = true;
    button.textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(
      (position) => {
        button.disabled = false;
        button.textContent = '使用目前位置';
        if (current !== generation) return;
        fill({ lat: position.coords.latitude, lng: position.coords.longitude, label: '目前位置' });
        showFeedback(get('location-feedback'), '已取得位置，按「使用這個位置」確認。', true);
      },
      () => {
        button.disabled = false;
        button.textContent = '使用目前位置';
        if (current === generation)
          showFeedback(get('location-feedback'), '無法取得目前位置，請允許定位或改用地圖點選。');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  });
  get('pick-location').addEventListener('click', () => {
    dialog.close();
    onPickMap();
  });
  get('location-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const lat = Number(get('location-lat').value);
    const lng = Number(get('location-lng').value);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
      return;
    const label = selected?.lat === lat && selected?.lng === lng ? selected.label : '地圖所選位置';
    dialog.close();
    onSaved(target.key, { lat, lng, label: label || '地圖所選位置' });
  });
  return {
    open,
    picked(point) {
      open({ ...target, point: { lat: point.lat, lng: point.lng, label: '地圖所選位置' } });
    },
    cancelPick() {
      if (target) open({ ...target, point: selected });
    },
  };
}
