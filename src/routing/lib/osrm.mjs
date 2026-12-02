import { config } from '../config.mjs';
import { HttpError, fetchJson } from './http.mjs';
import { TtlCache } from './cache.mjs';

const cache = new TtlCache({ ttlMs: config.cache.routeTtlMs, max: 200 });

const OSRM_MESSAGES = {
  NoRoute: '找不到可通行的路線，可能有點位位於無道路連接的位置。',
  NoSegment: '有點位距離最近的道路太遠（例如在海面或禁區），請改用較近的地址或在該處加設停靠點。',
  InvalidQuery: '路徑計算參數有誤。',
  InvalidValue: '路徑計算參數值不合法。',
  TooBig: '點數超出服務上限，請減少停靠點或改用自架的 OSRM。',
};

function coordsParam(points) {
  return points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
}

function friendlyOsrmError(data, url) {
  const code = data?.code ?? 'Error';
  const message = OSRM_MESSAGES[code] ?? data?.message ?? '路徑計算失敗。';
  return new HttpError(`${code}: ${message}`, {
    status: 502,
    url,
    body: JSON.stringify(data).slice(0, 300),
  });
}

async function osrmRequest(service, points, params = {}, { profile = config.osrm.profile } = {}) {
  const url = `${config.osrm.baseUrl}/${service}/v1/${profile}/${coordsParam(points)}?${new URLSearchParams(params)}`;
  try {
    const data = await fetchJson(url, {
      timeoutMs: config.osrm.timeoutMs,
      headers: { Accept: 'application/json', 'User-Agent': config.nominatim.userAgent },
    });
    if (data?.code && data.code !== 'Ok') throw friendlyOsrmError(data, url);
    return data;
  } catch (error) {
    if (error instanceof HttpError && error.body) {
      try {
        const parsed = JSON.parse(error.body);
        if (parsed?.code) throw friendlyOsrmError(parsed, url);
      } catch (parseOrRethrow) {
        if (parseOrRethrow instanceof HttpError) throw parseOrRethrow;
        if (!(parseOrRethrow instanceof SyntaxError)) throw parseOrRethrow;
      }
    }
    throw error;
  }
}

/** 距離矩陣：一次取得所有點對點的行車時間／距離，用於最佳化排序。 */
export async function getTable(points, { annotations = ['duration', 'distance'], profile } = {}) {
  const key = `table|${profile ?? ''}|${annotations.join(',')}|${coordsParam(points)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const data = await osrmRequest(
    'table',
    points,
    { annotations: annotations.join(',') },
    { profile },
  );
  const result = {
    durations: data?.durations ?? [],
    distances: data?.distances ?? [],
    snapped: (data?.destinations ?? []).map((d) => ({
      lat: d.location?.[1],
      lng: d.location?.[0],
      name: d.name ?? null,
    })),
  };
  return cache.set(key, result);
}

/** 依指定順序計算路線（含轉向指示與完整幾何）。 */
export async function getRoute(
  points,
  { steps = true, overview = 'full', geometries = 'geojson', profile, annotations = false } = {},
) {
  const key = `route|${profile ?? ''}|${steps}|${overview}|${geometries}|${annotations}|${coordsParam(points)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const data = await osrmRequest(
    'route',
    points,
    {
      steps: steps ? 'true' : 'false',
      overview,
      geometries,
      annotations: String(Boolean(annotations)),
      alternatives: 'false',
    },
    { profile },
  );

  const route = data?.routes?.[0];
  if (!route) throw new HttpError('OSRM 沒有回傳任何路線。', { status: 502 });

  const geometry =
    geometries === 'geojson'
      ? route.geometry
      : {
          type: 'LineString',
          coordinates: decodePolyline(route.geometry).map(([lat, lng]) => [lng, lat]),
        };

  const result = {
    distance: route.distance,
    duration: route.duration,
    weightName: route.weight_name ?? null,
    geometry,
    waypoints: (data.waypoints ?? []).map((w) => ({
      name: w.name ?? null,
      lat: w.location?.[1] ?? null,
      lng: w.location?.[0] ?? null,
      snapDistanceM: w.distance ?? null,
    })),
    legs: (route.legs ?? []).map((leg) => {
      const coordinates = (leg.steps ?? []).flatMap((step) =>
        stepGeometryToCoordinates(step.geometry),
      );
      return {
        distance: leg.distance,
        duration: leg.duration,
        summary: leg.summary ?? '',
        geometry: coordinates.length ? { type: 'LineString', coordinates } : null,
        steps: (leg.steps ?? []).map((step) => ({
          distance: step.distance,
          duration: step.duration,
          name: step.name ?? '',
          mode: step.mode ?? null,
          maneuver: {
            type: step.maneuver?.type ?? null,
            modifier: step.maneuver?.modifier ?? null,
            exit: step.maneuver?.exit ?? null,
            bearingBefore: step.maneuver?.bearing_before ?? null,
            bearingAfter: step.maneuver?.bearing_after ?? null,
            location: step.maneuver?.location ?? null,
          },
        })),
      };
    }),
  };
  return cache.set(key, result);
}

/* -------------------------- polyline 編碼 -------------------------- */

/**
 * OSRM 的 step.geometry 會隨 `geometries` 參數改變格式：
 * - geometries=polyline → 編碼字串
 * - geometries=geojson  → { type: "LineString", coordinates: [[lng, lat], …] }
 * 兩種都要能處理，這裡統一回傳 [[lng, lat], …]。
 */
export function stepGeometryToCoordinates(geometry) {
  if (!geometry) return [];
  if (typeof geometry === 'string') {
    return decodePolyline(geometry).map(([lat, lng]) => [lng, lat]);
  }
  if (Array.isArray(geometry)) {
    return geometry.map(([lng, lat]) => [lng, lat]);
  }
  if (Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.map(([lng, lat]) => [lng, lat]);
  }
  return [];
}

export function decodePolyline(encoded, precision = 5) {
  const factor = 10 ** precision;
  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 1;
    let shift = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63 - 1;
      result += byte << shift;
      shift += 5;
    } while (byte >= 0x1f);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 1;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63 - 1;
      result += byte << shift;
      shift += 5;
    } while (byte >= 0x1f);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coordinates.push([lat / factor, lng / factor]);
  }
  return coordinates;
}

export function encodePolyline(coordinates, precision = 5) {
  const factor = 10 ** precision;
  let output = '';
  let prevLat = 0;
  let prevLng = 0;

  for (const [lat, lng] of coordinates) {
    const roundedLat = Math.round(lat * factor);
    const roundedLng = Math.round(lng * factor);
    output += encodeValue(roundedLat - prevLat) + encodeValue(roundedLng - prevLng);
    prevLat = roundedLat;
    prevLng = roundedLng;
  }
  return output;
}

function encodeValue(value) {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let output = '';
  while (v >= 0x20) {
    output += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  output += String.fromCharCode(v + 63);
  return output;
}
