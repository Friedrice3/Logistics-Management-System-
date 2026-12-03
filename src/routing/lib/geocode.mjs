import { config } from '../config.mjs';
import { fetchJson } from './http.mjs';
import { TtlCache } from './cache.mjs';

const cache = new TtlCache({ ttlMs: config.cache.geocodeTtlMs, max: 1000 });

let nominatimQueue = Promise.resolve();

const isFiniteCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng);

/**
 * 地址搜尋。預設先查香港政府 ALS（地址查詢服務），不足時再補 OpenStreetMap Nominatim。
 * 回傳值已正規化，方便前端下拉選單及 API 使用者直接取用。
 */
export async function geocode(query, { limit = 5, lang = 'zh' } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return [];

  const safeLimit = Math.max(1, Math.min(Number(limit) || 5, config.limits.geocodeResultLimit));
  const key = `${q}|${safeLimit}|${lang}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const results = [];
  const errors = [];

  for (const provider of config.geocoderChain) {
    if (results.length >= safeLimit) break;
    try {
      const found =
        provider === 'als'
          ? await alsLookup(q, safeLimit)
          : provider === 'nominatim'
            ? await nominatimSearch(q, safeLimit, lang)
            : [];
      results.push(...found);
      if (found.length) break;
    } catch (error) {
      errors.push({ provider, message: error?.message ?? String(error) });
    }
  }

  const deduped = dedupe(results).slice(0, safeLimit);
  if (deduped.length) {
    cache.set(key, deduped);
    return deduped;
  }

  if (errors.length) {
    const detail = errors.map((e) => `${e.provider}: ${e.message}`).join('; ');
    throw new Error(`地址搜尋失敗（${detail}）`);
  }
  return [];
}

/** 只取最佳結果，供 API 直接輸入地址字串時使用。 */
export async function geocodeBest(query, options = {}) {
  const results = await geocode(query, { limit: 1, ...options });
  return results[0] ?? null;
}

function dedupe(results) {
  const seen = new Set();
  const out = [];
  for (const item of results) {
    const key = `${item.source}:${item.id ?? ''}:${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 香港政府地址查詢服務（ALS）                                          */
/* ------------------------------------------------------------------ */

async function alsLookup(q, limit) {
  const url = `${config.als.baseUrl}/lookup?${new URLSearchParams({ q, n: String(limit) })}`;
  const doc = await fetchJson(url, {
    timeoutMs: config.osrm.timeoutMs,
    headers: { Accept: 'application/json', 'User-Agent': config.nominatim.userAgent },
  });
  return parseAlsResponse(doc);
}

export function parseAlsResponse(doc) {
  const list = Array.isArray(doc?.SuggestedAddress) ? doc.SuggestedAddress : [];
  return list
    .map((item, index) => {
      const address = item?.Address ?? {};
      const section = address.PremisesAddress ?? address.StreetAddress ?? address;
      const chi = section?.ChiPremisesAddress ?? section?.ChiStreetAddress ?? {};
      const eng = section?.EngPremisesAddress ?? section?.EngStreetAddress ?? {};
      const geo = section?.GeospatialInformation ?? address.GeospatialInformation ?? {};

      const lat = Number(geo.Latitude);
      const lng = Number(geo.Longitude);
      if (!isFiniteCoord(lat, lng)) return null;

      const chiEstate = chi.ChiEstate?.EstateName;
      const engEstate = eng.EngEstate?.EstateName;
      const chiStreet = streetLine(chi.ChiStreet);
      const engStreet = streetLine(eng.EngStreet);
      const district = chi.ChiDistrict?.DcDistrict ?? eng.EngDistrict?.DcDistrict ?? null;

      const name =
        firstNonEmpty([
          chi.BuildingName,
          chiEstate,
          chiStreet,
          eng.BuildingName,
          engEstate,
          engStreet,
        ]) ?? '未命名地點';
      const nameEn =
        firstNonEmpty([
          eng.BuildingName,
          engEstate,
          engStreet,
          chi.BuildingName,
          chiEstate,
          chiStreet,
        ]) ?? null;

      const addressText = [
        chi.Region ?? eng.Region,
        district,
        chiStreet ?? engStreet,
        firstNonEmpty([chi.BuildingName ?? chiEstate, eng.BuildingName ?? engEstate]),
      ]
        .filter(Boolean)
        .join(' ');

      return {
        id: address.GeoAddress ?? `als-${index}`,
        name,
        nameEn,
        address: addressText,
        district,
        lat,
        lng,
        score: Number.isFinite(Number(item?.ValidationInformation?.Score))
          ? Number(item.ValidationInformation.Score)
          : null,
        source: 'als',
        sourceLabel: '香港政府地址庫',
        geoAddress: address.GeoAddress ?? null,
      };
    })
    .filter(Boolean);
}

function streetLine(street) {
  if (!street) return null;
  const from = street.BuildingNoFrom ?? street.BuildingNo ?? '';
  const to = street.BuildingNoTo && street.BuildingNoTo !== from ? `-${street.BuildingNoTo}` : '';
  const no = from ? `${from}${to}號` : '';
  return street.StreetName ? `${street.StreetName}${no}` : null;
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* OpenStreetMap Nominatim（備援，適合地標／英文查詢）                    */
/* ------------------------------------------------------------------ */

async function nominatimSearch(q, limit, lang) {
  const turn = nominatimQueue;
  nominatimQueue = turn.then(
    () => new Promise((resolve) => setTimeout(resolve, config.nominatim.minIntervalMs)),
  );
  await turn;

  const params = new URLSearchParams({
    q: /香港|hong kong/i.test(q) ? q : `${q} 香港`,
    format: 'jsonv2',
    limit: String(limit),
    addressdetails: '1',
    'accept-language': lang === 'en' ? 'en,zh-HK' : 'zh-HK,zh,en',
  });
  if (lang === 'zh') params.set('countrycodes', 'hk');

  const rows = await fetchJson(`${config.nominatim.baseUrl}/search?${params}`, {
    timeoutMs: config.osrm.timeoutMs,
    headers: { Accept: 'application/json', 'User-Agent': config.nominatim.userAgent },
  });

  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      if (!isFiniteCoord(lat, lng)) return null;
      const address = row.address ?? {};
      const district = firstNonEmpty([
        address.district,
        address.city_district,
        address.suburb,
        address.city,
        address.town,
      ]);
      return {
        id: `osm-${row.osm_type ?? 'x'}-${row.osm_id ?? row.place_id}`,
        name: firstNonEmpty([row.name, row.display_name?.split(',')[0]]) ?? '未命名地點',
        nameEn: null,
        address: row.display_name ?? '',
        district,
        lat,
        lng,
        score: null,
        source: 'nominatim',
        sourceLabel: 'OpenStreetMap',
        geoAddress: null,
        category: firstNonEmpty([row.type, row.category]) ?? null,
      };
    })
    .filter(Boolean);
}
