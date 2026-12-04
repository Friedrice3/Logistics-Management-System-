// Adapted from the user's map-tool. All providers run on the LMS server.
const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';

export function resolveOsrmBaseUrl(rawUrl = '') {
  const value = String(rawUrl || '').trim() || DEFAULT_OSRM_BASE_URL;
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('ROUTING_OSRM_URL 必須是有效的 URL。');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('ROUTING_OSRM_URL 僅支援 http 或 https 協議。');
  }
  if (url.username || url.password) {
    throw new Error('ROUTING_OSRM_URL 不可包含帳號或密碼。');
  }

  return value.replace(/\/+$/, '');
}

export const config = {
  osrm: {
    baseUrl: resolveOsrmBaseUrl(process.env.ROUTING_OSRM_URL),
    profile: 'driving',
    timeoutMs: 8000,
  },
  als: { baseUrl: 'https://www.als.gov.hk' },
  nominatim: {
    baseUrl: 'https://nominatim.openstreetmap.org',
    userAgent: 'Parcel-LMS/0.1 local-student-prototype',
    minIntervalMs: 1100,
  },
  geocoderChain: ['als', 'nominatim'],
  limits: { maxStops: 10, exactOptimizeMaxStops: 12, geocodeResultLimit: 5 },
  cache: { geocodeTtlMs: 86400000, routeTtlMs: 3600000 },
  version: 'parcel-preview-1',
};
