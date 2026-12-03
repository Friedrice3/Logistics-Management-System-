import { config } from '../config.mjs';
import { geocode } from './geocode.mjs';
import { encodePolyline, getRoute, getTable } from './osrm.mjs';
import { optimizeStopOrder } from './optimize.mjs';
import { stepsToChinese } from './maneuver-zh.mjs';
import { formatDistance, formatDuration, round } from './format.mjs';

const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$/;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

/**
 * 把使用者輸入轉為標準點位。可接受：
 *  - 地址字串："中環皇后大道中1號"
 *  - 座標字串："22.28009,114.15948"（緯度, 經度）
 *  - 座標陣列：[22.28009, 114.15948]
 *  - 物件：{ lat, lng } 或 { query: "..." } 或 { address: "..." }
 */
export async function resolvePoint(input, { role, index }) {
  const base = {
    id: `${role}-${index}`,
    role,
    index,
    referenceId: typeof input?.id === 'string' ? input.id : null,
  };

  if (input === null || input === undefined || input === '') {
    throw new ValidationError(`缺少${roleLabel(role)}（${role} ${index}）。`);
  }

  if (typeof input === 'string') {
    const coord = input.match(COORD_PATTERN);
    if (coord) {
      return coordinatePoint(base, Number(coord[1]), Number(coord[2]), { input });
    }
    return geocodedPoint(base, input);
  }

  if (Array.isArray(input)) {
    if (input.length !== 2)
      throw new ValidationError(`${roleLabel(role)}的座標陣列格式應為 [緯度, 經度]。`);
    return coordinatePoint(base, Number(input[0]), Number(input[1]), { input: input.join(',') });
  }

  if (typeof input === 'object') {
    const lat = Number(input.lat ?? input.latitude);
    const lng = Number(input.lng ?? input.lon ?? input.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return coordinatePoint(base, lat, lng, {
        input: input.label ?? `${lat},${lng}`,
        label: input.label ?? input.name ?? null,
        address: input.address ?? null,
      });
    }
    const query = input.query ?? input.address ?? input.name;
    if (typeof query === 'string' && query.trim()) {
      return geocodedPoint(base, query, { labelOverride: input.label ?? null });
    }
  }

  throw new ValidationError(`${roleLabel(role)}的格式無法辨識，請提供地址字串或 { lat, lng }。`);
}

function roleLabel(role) {
  if (role === 'start') return '起點';
  if (role === 'end') return '終點';
  return '中途點';
}

function coordinatePoint(base, lat, lng, { input, label, address } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new ValidationError(`${roleLabel(base.role)}的座標不是有效數字。`);
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new ValidationError(`${roleLabel(base.role)}的座標超出有效範圍。`);
  }
  return {
    ...base,
    label: label ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    address: address ?? null,
    district: null,
    lat,
    lng,
    source: 'coordinates',
    sourceLabel: '手動座標',
    score: null,
    geocoded: false,
    input: input ?? null,
  };
}

async function geocodedPoint(base, query, { labelOverride = null } = {}) {
  const results = await geocode(query, { limit: 5 });
  if (!results.length) {
    throw new ValidationError(
      `找不到符合「${query}」的${roleLabel(base.role)}，請嘗試更完整的地址或直接輸入座標。`,
    );
  }
  const best = results.find((r) => Number.isFinite(r.score)) ?? results[0];
  return {
    ...base,
    label: labelOverride ?? best.name,
    address: best.address,
    district: best.district ?? null,
    lat: best.lat,
    lng: best.lng,
    source: best.source,
    sourceLabel: best.sourceLabel ?? best.source,
    score: best.score ?? null,
    geocoded: true,
    geoAddress: best.geoAddress ?? null,
    input: query,
    candidates: results.map((r) => ({
      name: r.name,
      address: r.address,
      district: r.district ?? null,
      lat: r.lat,
      lng: r.lng,
      score: r.score ?? null,
      source: r.source,
      sourceLabel: r.sourceLabel ?? r.source,
    })),
  };
}

/* ------------------------------------------------------------------ */

export function normalizeOptions(raw = {}) {
  const profile =
    typeof raw.profile === 'string' && raw.profile.trim()
      ? raw.profile.trim()
      : config.osrm.profile;
  const objective = raw.objective === 'distance' ? 'distance' : 'duration';
  return {
    profile,
    objective,
    optimize:
      raw.optimize !== false &&
      raw.optimize !== 'false' &&
      raw.optimize !== 0 &&
      raw.optimize !== '0',
    includeSteps:
      raw.steps !== false && raw.steps !== 'false' && raw.steps !== 0 && raw.steps !== '0',
    departAt: parseDepartAt(raw.departAt ?? raw.depart_at),
  };
}

function parseDepartAt(value) {
  if (!value) return new Date();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

export async function planRoute(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new ValidationError('請提供路線 JSON 物件。');
  const startedAt = Date.now();
  const options = normalizeOptions(payload.options ?? payload);
  const stopsInput = payload.stops ?? payload.waypoints ?? [];

  if (!Array.isArray(stopsInput)) {
    throw new ValidationError('stops 必須是陣列，例如 ["尖沙咀海港城", "旺角新世紀廣場"]。');
  }
  if (stopsInput.length > config.limits.maxStops) {
    throw new ValidationError(
      `中途點最多 ${config.limits.maxStops} 個，目前有 ${stopsInput.length} 個。`,
    );
  }

  const openEnded = payload.options?.returnToStart === false;
  const returnToStart = openEnded || payload.end == null || payload.end === '';
  const [start, stops, explicitEnd] = await Promise.all([
    resolvePoint(payload.start, { role: 'start', index: 0 }),
    Promise.all(stopsInput.map((stop, i) => resolvePoint(stop, { role: 'stop', index: i + 1 }))),
    returnToStart ? null : resolvePoint(payload.end, { role: 'end', index: stopsInput.length + 1 }),
  ]);

  const end = explicitEnd ?? {
    ...start,
    id: `end-${stops.length + 1}`,
    role: 'end',
    index: stops.length + 1,
  };
  const roundTrip = !openEnded && start.lat === end.lat && start.lng === end.lng;
  const points = [start, ...stops, end];
  const warnings = [];

  for (const point of points) {
    if (point.geocoded && Number.isFinite(point.score) && point.score < 60) {
      warnings.push({
        code: 'low-geocode-score',
        message: `「${point.input ?? point.label}」的地址配對分數偏低（${round(point.score, 1)}），建議確認地點或改用地圖點選。`,
        pointId: point.id,
      });
    }
  }

  const table = await getTable(
    points.map(({ lat, lng }) => ({ lat, lng })),
    {
      profile: options.profile,
      annotations: ['duration', 'distance'],
    },
  );

  const rawMatrix = options.objective === 'distance' ? table.distances : table.durations;
  if (
    !rawMatrix?.length ||
    rawMatrix.length !== points.length ||
    rawMatrix.some((row) => !Array.isArray(row) || row.length !== points.length)
  ) {
    throw new ValidationError('路徑服務未能提供所選目標的完整矩陣，請稍後重試。');
  }
  const cost = toCostMatrix(rawMatrix);
  // A virtual end with zero incoming cost optimizes an open route: the last
  // delivery is free to be any stop, without charging a return journey.
  if (openEnded) for (const row of cost) row[points.length - 1] = 0;

  const identityOrder = stops.map((_, i) => i);
  const identityCost = orderCost(cost, identityOrder, points.length);
  const optimization =
    options.optimize && stops.length > 1
      ? optimizeStopOrder(cost, {
          stopCount: stops.length,
          objective: options.objective,
          exactMax: config.limits.exactOptimizeMaxStops,
        })
      : { order: identityOrder, strategy: 'input-order', exact: true, cost: identityCost };

  if (options.optimize && stops.length > 1 && !optimization.exact) {
    warnings.push({
      code: 'heuristic-order',
      message: `中途點較多（${stops.length} 個），已改用啟發式演算法排序：結果通常接近最佳，但不保證最短。`,
    });
  }
  if (
    options.optimize &&
    stops.length > 1 &&
    Number.isFinite(identityCost) &&
    Number.isFinite(optimization.cost)
  ) {
    const savings = identityCost - optimization.cost;
    if (savings <= 1) {
      warnings.push({
        code: 'already-optimal',
        message: '原本輸入的中途點順序已相當接近最佳，系統未大幅改動。',
      });
    }
  }
  if (!Number.isFinite(optimization.cost)) {
    throw new ValidationError('無法以行車路線連接所有停靠點，請檢查點位或移除無法到達的地點。');
  }

  const orderedStops = optimization.order.map((i) => stops[i]);
  const orderedPoints = [start, ...orderedStops, ...(openEnded ? [] : [end])];

  const route = await getRoute(
    orderedPoints.map(({ lat, lng }) => ({ lat, lng })),
    { profile: options.profile, steps: options.includeSteps, geometries: 'geojson' },
  );

  route.waypoints.forEach((waypoint, i) => {
    const point = orderedPoints[i];
    if (waypoint.snapDistanceM > 150) {
      warnings.push({
        code: 'far-snap',
        message: `「${point.label}」距離最近的道路約 ${Math.round(waypoint.snapDistanceM)} 米，實際路線可能與該地址有偏差。`,
        pointId: point.id,
      });
    }
  });

  const legs = route.legs.map((leg, i) => {
    const from = orderedPoints[i];
    const to = orderedPoints[i + 1];
    const steps = options.includeSteps ? stepsToChinese(leg.steps) : [];
    return {
      index: i,
      from: { id: from.id, role: from.role, label: from.label, lat: from.lat, lng: from.lng },
      to: { id: to.id, role: to.role, label: to.label, lat: to.lat, lng: to.lng },
      distanceM: round(leg.distance, 1),
      durationS: round(leg.duration, 1),
      distanceText: formatDistance(leg.distance),
      durationText: formatDuration(leg.duration),
      summary: leg.summary || null,
      geometry: leg.geometry ?? null,
      steps: steps.map((step) => ({
        instruction: step.instruction,
        distanceM: round(step.distanceM, 1),
        distanceText: step.distanceText,
        road: step.road,
        maneuver: step.maneuver,
        modifier: step.modifier,
        location: step.location,
      })),
    };
  });

  const arriveAt = new Date(options.departAt.getTime() + route.duration * 1000);
  const savings =
    Number.isFinite(identityCost) && Number.isFinite(optimization.cost)
      ? Math.max(0, identityCost - optimization.cost)
      : null;

  return {
    ok: true,
    summary: {
      distanceM: round(route.distance, 1),
      distanceText: formatDistance(route.distance),
      durationS: round(route.duration, 1),
      durationText: formatDuration(route.duration),
      roundTrip,
      stopCount: stops.length,
      legCount: legs.length,
    },
    points: [start, ...stops, ...(openEnded ? [] : [end])].map(publicPoint),
    sequence: orderedPoints.map((point, i) => ({
      position: i,
      id: point.id,
      referenceId: point.referenceId,
      role: point.role,
      label: point.label,
      address: point.address,
      lat: point.lat,
      lng: point.lng,
      originalIndex: point.role === 'stop' ? point.index : null,
    })),
    legs,
    geometry: route.geometry,
    polyline: encodePolyline(route.geometry.coordinates.map(([lng, lat]) => [lat, lng])),
    optimization: {
      applied: Boolean(options.optimize && stops.length > 1),
      strategy: optimization.strategy,
      exact: Boolean(optimization.exact),
      objective: options.objective,
      order: optimization.order,
      costUnit: options.objective === 'distance' ? 'meters' : 'seconds',
      originalCost: Number.isFinite(identityCost) ? round(identityCost, 1) : null,
      optimizedCost: round(optimization.cost, 1),
      savings: savings === null ? null : round(savings, 1),
      originalCostS:
        options.objective === 'duration' && Number.isFinite(identityCost)
          ? round(identityCost, 1)
          : null,
      optimizedCostS: options.objective === 'duration' ? round(optimization.cost, 1) : null,
      savingsS: options.objective === 'duration' && savings !== null ? round(savings, 1) : null,
      savingsText:
        savings === null || savings <= 1
          ? null
          : options.objective === 'distance'
            ? formatDistance(savings)
            : formatDuration(savings),
    },
    eta: {
      departAt: options.departAt.toISOString(),
      arriveAt: arriveAt.toISOString(),
      durationText: formatDuration(route.duration),
    },
    warnings,
    meta: {
      profile: options.profile,
      objective: options.objective,
      geocoder: [...new Set(points.filter((p) => p.geocoded).map((p) => p.source))],
      routing: 'osrm',
      routingBaseUrl: config.osrm.baseUrl,
      generatedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      version: config.version,
    },
  };
}

function toCostMatrix(matrix) {
  return matrix.map((row) =>
    row.map((value) => (Number.isFinite(value) && value >= 0 ? value : Infinity)),
  );
}

function orderCost(cost, order, pointCount) {
  const path = [0, ...order.map((i) => i + 1), pointCount - 1];
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const leg = cost[path[i]]?.[path[i + 1]];
    if (!Number.isFinite(leg)) return Infinity;
    total += leg;
  }
  return total;
}

function publicPoint(point) {
  return {
    id: point.id,
    referenceId: point.referenceId,
    role: point.role,
    index: point.index,
    label: point.label,
    address: point.address,
    district: point.district,
    lat: point.lat,
    lng: point.lng,
    source: point.source,
    sourceLabel: point.sourceLabel,
    score: point.score,
    geocoded: point.geocoded,
    input: point.input,
  };
}
