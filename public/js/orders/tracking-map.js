const TILE_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
const TILE_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a> &middot; Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, GIS User Community';
const DESTINATION_ID = '__destination__';
const MAX_DESTINATION_CACHE = 50;

export function formatTrackCoords(lat, lng) {
  if (
    lat === null ||
    lat === undefined ||
    lat === '' ||
    lng === null ||
    lng === undefined ||
    lng === ''
  ) {
    return '';
  }
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return '';
  return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
}

export function createTrackMapPopup({ formatDate, request } = {}) {
  const dialog = document.getElementById('order-track-map-dialog');
  const heading = document.getElementById('order-track-map-heading');
  const closeButton = document.getElementById('order-track-map-close');
  const mapEl = document.getElementById('order-track-map');
  const tileError = document.getElementById('order-track-map-tile-error');
  const selectedBadge = document.getElementById('order-track-map-badge');
  const selectedTitle = document.getElementById('order-track-map-title');
  const selectedMeta = document.getElementById('order-track-map-meta');
  const selectedCoords = document.getElementById('order-track-map-coords');
  const chipsContainer = document.getElementById('order-track-map-chips');
  const destNote = document.getElementById('order-track-map-dest-note');

  const destinationCache = new Map();
  let map = null;
  let layerGroup = null;
  let markersById = new Map();
  let currentOrder = null;
  let points = [];
  let destination = null;
  let activeId = null;
  let openSeq = 0;
  let userInteracted = false;

  function cacheDestination(key, value) {
    if (destinationCache.has(key)) destinationCache.delete(key);
    destinationCache.set(key, value);
    while (destinationCache.size > MAX_DESTINATION_CACHE) {
      const oldest = destinationCache.keys().next().value;
      destinationCache.delete(oldest);
    }
  }

  function buildDestinationPoint(order, dest) {
    if (!dest || !Number.isFinite(dest.lat) || !Number.isFinite(dest.lng)) return null;
    return {
      id: DESTINATION_ID,
      isDestination: true,
      locationName: dest.address || order.address || '收件位置',
      matchedName: dest.matchedName || null,
      addressTypeLabel:
        order.addressType === 2 ? '驛站地址' : order.addressType === 1 ? '住宅地址' : '',
      lat: dest.lat,
      lng: dest.lng,
    };
  }

  function ensureMap() {
    if (map) return true;
    if (!window.L) return false;
    const L = window.L;
    map = L.map(mapEl, { scrollWheelZoom: true }).setView([22.315, 114.17], 12);
    map.attributionControl.setPrefix(false);
    let failures = 0;
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION })
      .on('tileerror', () => {
        if (++failures >= 3) tileError.hidden = false;
      })
      .addTo(map);
    layerGroup = L.featureGroup().addTo(map);
    return true;
  }

  function renderSelectedInfo(item) {
    if (!item) {
      activeId = null;
      selectedBadge.textContent = '終點 · 收件位置';
      selectedBadge.className = 'status-label order-track-badge-destination';
      selectedTitle.textContent = currentOrder?.address || '收件地址';
      selectedMeta.textContent = '正在定位收件地址…';
      selectedCoords.textContent = '';
      return;
    }
    activeId = item.id;
    if (item.isDestination) {
      selectedBadge.textContent = '終點 · 收件位置';
      selectedBadge.className = 'status-label order-track-badge-destination';
      selectedTitle.textContent = item.locationName;
      selectedMeta.textContent = [
        item.addressTypeLabel,
        item.matchedName && !item.locationName.includes(item.matchedName)
          ? `定位參考：${item.matchedName}`
          : '',
      ]
        .filter(Boolean)
        .join(' · ');
      selectedCoords.textContent = formatTrackCoords(item.lat, item.lng);
    } else {
      selectedBadge.textContent = item.isLatest
        ? `節點 ${item.step} · 最新位置`
        : `節點 ${item.step}`;
      selectedBadge.className = 'status-label driver-available';
      selectedTitle.textContent = item.locationName;
      selectedMeta.textContent = [formatDate(item.createdAt), item.note]
        .filter(Boolean)
        .join(' · ');
      selectedCoords.textContent = formatTrackCoords(item.lat, item.lng);
    }
    for (const button of chipsContainer.querySelectorAll('button[data-track-id]')) {
      const selected = button.dataset.trackId === item.id;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  function focusItem(item) {
    renderSelectedInfo(item);
    if (map && item) {
      map.setView([item.lat, item.lng], Math.max(map.getZoom(), 15), { animate: false });
      markersById.get(item.id)?.openPopup();
    }
  }

  function findInitialItem(focusId) {
    if (focusId === DESTINATION_ID && destination) return destination;
    if (focusId) {
      const match = points.find((point) => point.id === focusId);
      if (match) return match;
    }
    if (points.length) return points[points.length - 1];
    return destination || null;
  }

  function drawScene({ focusId = null, fitAll = true, refocus = true, openPopup = true } = {}) {
    tileError.hidden = true;
    const chips = points.map((point) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'order-track-chip';
      button.dataset.trackId = point.id;
      button.textContent = `${point.step}. ${point.locationName}${point.isLatest ? '（最新）' : ''}`;
      button.addEventListener('click', () => {
        userInteracted = true;
        focusItem(point);
      });
      return button;
    });
    if (destination) {
      const destButton = document.createElement('button');
      destButton.type = 'button';
      destButton.className = 'order-track-chip is-destination';
      destButton.dataset.trackId = DESTINATION_ID;
      destButton.textContent = '終點 · 收件位置';
      destButton.addEventListener('click', () => {
        userInteracted = true;
        focusItem(destination);
      });
      chips.push(destButton);
    }
    chipsContainer.replaceChildren(...chips);

    const selected = findInitialItem(focusId);
    renderSelectedInfo(selected);

    if (!ensureMap()) {
      tileError.hidden = false;
      tileError.textContent = '地圖元件尚未載入，請重新整理後再試。';
      return;
    }

    const L = window.L;
    layerGroup.clearLayers();
    markersById = new Map();

    if (points.length >= 2) {
      L.polyline(
        points.map((point) => [point.lat, point.lng]),
        { color: '#176b52', weight: 4, opacity: 0.85, dashArray: '8 6' },
      ).addTo(layerGroup);
    }

    if (points.length >= 1 && destination) {
      const latest = points[points.length - 1];
      L.polyline(
        [
          [latest.lat, latest.lng],
          [destination.lat, destination.lng],
        ],
        { color: '#c0392b', weight: 2.5, opacity: 0.65, dashArray: '4 8' },
      ).addTo(layerGroup);
    }

    for (const point of points) {
      const icon = L.divIcon({
        className: 'order-track-pin-wrap',
        html: `<span class="order-track-pin${point.isLatest ? ' is-latest' : ''}">${point.step}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      const popup = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = point.locationName;
      popup.append(strong);
      if (point.note) {
        const line = document.createElement('div');
        line.textContent = point.note;
        popup.append(line);
      }
      const marker = L.marker([point.lat, point.lng], {
        icon,
        title: point.locationName,
        keyboard: true,
      })
        .bindPopup(popup)
        .on('click', () => {
          userInteracted = true;
          renderSelectedInfo(point);
        })
        .addTo(layerGroup);
      markersById.set(point.id, marker);
    }

    if (destination) {
      const destIcon = L.divIcon({
        className: 'order-track-pin-wrap',
        html: '<span class="order-track-pin is-destination">終</span>',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      const destPopup = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = '終點 · 收件位置';
      const addressLine = document.createElement('div');
      addressLine.textContent = destination.locationName;
      destPopup.append(strong, addressLine);
      const destMarker = L.marker([destination.lat, destination.lng], {
        icon: destIcon,
        title: `終點：${destination.locationName}`,
        keyboard: true,
        zIndexOffset: 200,
      })
        .bindPopup(destPopup)
        .on('click', () => {
          userInteracted = true;
          renderSelectedInfo(destination);
        })
        .addTo(layerGroup);
      markersById.set(DESTINATION_ID, destMarker);
    }

    requestAnimationFrame(() => {
      if (!map) return;
      map.invalidateSize();
      if (!refocus) return;
      if (focusId && selected) {
        focusItem(selected);
      } else if (fitAll) {
        const bounds = layerGroup.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15, animate: false });
        }
        if (openPopup && selected) markersById.get(selected.id)?.openPopup();
      }
    });
  }

  async function resolveDestination(order, seq, focusId) {
    if (!request || !order?.id || !order?.address) return;
    const cacheKey = `${order.id}|${order.address}`;
    if (destinationCache.has(cacheKey)) {
      destination = buildDestinationPoint(order, destinationCache.get(cacheKey));
      destNote.hidden = true;
      drawScene({ focusId, fitAll: !focusId, openPopup: true });
      return;
    }

    if (!points.length) {
      destNote.textContent = '正在定位收件地址…';
      destNote.hidden = false;
    } else {
      destNote.hidden = true;
    }

    try {
      const data = await request(`/api/orders/${encodeURIComponent(order.id)}/destination`);
      if (seq !== openSeq || !dialog.open) return;
      const resolved = buildDestinationPoint(order, data?.destination);
      if (resolved) {
        cacheDestination(cacheKey, data.destination);
        destination = resolved;
        destNote.hidden = true;
        drawScene({
          focusId: userInteracted ? activeId : focusId,
          fitAll: !focusId && !userInteracted,
          refocus: !userInteracted,
          openPopup: !userInteracted,
        });
      } else {
        destNote.textContent = points.length
          ? '未能自動定位收件地址座標，目前僅顯示包裹追蹤節點。'
          : '未能自動定位此收件地址座標，待送貨員更新 GPS 後即可於地圖檢視。';
        destNote.hidden = false;
        if (!points.length) selectedMeta.textContent = '未能自動定位座標';
      }
    } catch {
      if (seq !== openSeq || !dialog.open) return;
      destNote.textContent = points.length
        ? '暫無法載入收件終點定位，目前僅顯示包裹追蹤節點。'
        : '暫無法定位此收件地址，請稍後再試。';
      destNote.hidden = false;
      if (!points.length) selectedMeta.textContent = '暫無法定位座標';
    }
  }

  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    openSeq++;
  });

  return {
    open(order, tracks, focusId = null) {
      const geo = (tracks || [])
        .filter((track) => Number.isFinite(track.lat) && Number.isFinite(track.lng))
        .slice()
        .reverse();
      if (!geo.length && !order?.address) return;
      const seq = ++openSeq;
      currentOrder = order;
      userInteracted = false;
      activeId = null;
      points = geo.map((track, index) => ({
        ...track,
        step: index + 1,
        isLatest: index === geo.length - 1,
      }));
      const cacheKey = order?.id && order?.address ? `${order.id}|${order.address}` : null;
      destination =
        cacheKey && destinationCache.has(cacheKey)
          ? buildDestinationPoint(order, destinationCache.get(cacheKey))
          : null;
      destNote.hidden = true;
      heading.textContent = `包裹位置地圖 · 訂單 #${order.id}`;
      if (!dialog.open) dialog.showModal();
      drawScene({ focusId, fitAll: !focusId, openPopup: true });
      closeButton.focus();
      if (!destination && order?.address) {
        resolveDestination(order, seq, focusId);
      }
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
}
