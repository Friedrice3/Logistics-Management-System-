export function createRouteMap({ onPick }) {
  if (!window.L) throw new Error('地圖元件未能載入，請重新整理。');
  const L = window.L;
  const map = L.map('delivery-map', { scrollWheelZoom: false }).setView([22.315, 114.17], 12);
  map.attributionControl.setPrefix(false);
  let tileFailures = 0;
  L.tileLayer(
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    {
      maxZoom: 19,
      attribution:
        'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a> &middot; Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, GIS User Community',
    },
  )
    .on('tileerror', () => {
      if (++tileFailures >= 3) document.getElementById('map-tile-error').hidden = false;
    })
    .addTo(map);
  const layers = L.featureGroup().addTo(map);
  let bounds = null;
  let picking = false;
  map.on('click', (event) => {
    if (picking) onPick(event.latlng);
  });

  function marker(point, number, { start = false, done = false } = {}) {
    const label = start ? '起' : done ? '✓' : String(number);
    const icon = L.divIcon({
      className: 'route-map-marker',
      html: `<span class="route-pin${start ? ' is-start' : ''}${done ? ' is-done' : ''}">${label}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    const popup = document.createElement('span');
    popup.textContent = [point.label, point.address].filter(Boolean).join(' · ') || '所選位置';
    L.marker([point.lat, point.lng], { icon, title: popup.textContent, keyboard: true })
      .bindPopup(popup)
      .addTo(layers);
  }
  function fit() {
    map.invalidateSize();
    if (bounds?.isValid())
      map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16, animate: false });
  }
  map.on('resize', () => {
    if (bounds?.isValid())
      map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16, animate: false });
  });
  return {
    draw(plan, { start, locations = {}, done = new Set(), fitBounds = true } = {}) {
      layers.clearLayers();
      if (plan) {
        L.geoJSON(plan.geometry, { style: { color: '#176b52', weight: 5, opacity: 0.85 } }).addTo(
          layers,
        );
        plan.sequence.forEach((point) => {
          if (point.role === 'end') return;
          marker(point, point.position, {
            start: point.role === 'start',
            done: done.has(point.referenceId),
          });
        });
      } else {
        if (start) marker(start, 0, { start: true });
        Object.entries(locations).forEach(([id, point], index) =>
          marker({ ...point, label: `訂單 #${id}` }, index + 1),
        );
      }
      bounds = layers.getBounds();
      if (fitBounds) fit();
    },
    fit,
    focus(point) {
      map.setView([point.lat, point.lng], 16, { animate: false });
    },
    pick(value) {
      picking = value;
      document.getElementById('delivery-map').style.cursor = value ? 'crosshair' : '';
      document.getElementById('map-pick-hint').hidden = !value;
    },
  };
}
