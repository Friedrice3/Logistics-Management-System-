const TILE_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
const TILE_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a> &middot; Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, GIS User Community';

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

export function createTrackMapPopup({ formatDate }) {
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

  let map = null;
  let layerGroup = null;
  let markersById = new Map();
  let points = [];
  let activeId = null;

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

  function renderSelectedInfo(point) {
    if (!point) return;
    activeId = point.id;
    selectedBadge.textContent = point.isLatest
      ? `節點 ${point.step} · 最新位置`
      : `節點 ${point.step}`;
    selectedTitle.textContent = point.locationName;
    selectedMeta.textContent = [formatDate(point.createdAt), point.note]
      .filter(Boolean)
      .join(' · ');
    selectedCoords.textContent = formatTrackCoords(point.lat, point.lng);
    for (const button of chipsContainer.querySelectorAll('button[data-track-id]')) {
      const selected = button.dataset.trackId === point.id;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  function focusPoint(point) {
    renderSelectedInfo(point);
    if (map && point) {
      map.setView([point.lat, point.lng], Math.max(map.getZoom(), 15), { animate: false });
      markersById.get(point.id)?.openPopup();
    }
  }

  function drawPoints(focusId) {
    tileError.hidden = true;
    const chips = points.map((point) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'order-track-chip';
      button.dataset.trackId = point.id;
      button.textContent = `${point.step}. ${point.locationName}${point.isLatest ? '（最新）' : ''}`;
      button.addEventListener('click', () => focusPoint(point));
      return button;
    });
    chipsContainer.replaceChildren(...chips);

    const initial =
      points.find((point) => point.id === focusId) || points[points.length - 1] || null;
    renderSelectedInfo(initial);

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
        .on('click', () => renderSelectedInfo(point))
        .addTo(layerGroup);
      markersById.set(point.id, marker);
    }

    requestAnimationFrame(() => {
      if (!map) return;
      map.invalidateSize();
      if (focusId && initial) {
        focusPoint(initial);
      } else {
        const bounds = layerGroup.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
        }
        if (initial) markersById.get(initial.id)?.openPopup();
      }
    });
  }

  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  return {
    open(order, tracks, focusId = null) {
      const geo = (tracks || [])
        .filter((track) => Number.isFinite(track.lat) && Number.isFinite(track.lng))
        .slice()
        .reverse();
      if (!geo.length) return;
      points = geo.map((track, index) => ({
        ...track,
        step: index + 1,
        isLatest: index === geo.length - 1,
      }));
      heading.textContent = `包裹位置地圖 · 訂單 #${order.id}`;
      if (!dialog.open) dialog.showModal();
      drawPoints(focusId);
      closeButton.focus();
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
}
