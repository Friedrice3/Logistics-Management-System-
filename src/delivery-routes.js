import { Router } from 'express';
import { DRIVER_ORDER_LIMIT, orderId, orderError } from './order-validation.js';
import { planRoute, ValidationError } from './routing/lib/planner.mjs';
import { geocode } from './routing/lib/geocode.mjs';

// Fetch all eligible orders, independently of the order table's search/pagination.
async function deliveryOrders(database, uid) {
  const result = await database.query(
    `SELECT o.oid, a.adreen, c.fname AS customer_family_name,
       right(regexp_replace(a.tel, '[^0-9]', '', 'g'), 4) AS phone_last_four
     FROM lms2.orders o
     JOIN lms2.addresses a ON a.uuid = o.auuid
     JOIN lms2.customers c ON c.uid = o.cuid
     WHERE o.duid = $1 AND o.status = 3
     ORDER BY o.oid`,
    [uid],
  );
  return result.rows.map((row) => ({
    id: String(row.oid),
    address: row.adreen,
    customerFamilyName: row.customer_family_name,
    phoneLastFour: row.phone_last_four,
  }));
}

function coordinates(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.lat !== 'number' ||
    typeof value.lng !== 'number' ||
    !Number.isFinite(value.lat) ||
    !Number.isFinite(value.lng) ||
    Math.abs(value.lat) > 90 ||
    Math.abs(value.lng) > 180
  )
    throw orderError('請選擇有效的地圖位置。');
  return { lat: value.lat, lng: value.lng };
}

export function createDeliveryRouter({
  database,
  requireUser,
  planner = planRoute,
  geocoder = geocode,
}) {
  const router = Router();
  const planning = new Set();
  const attempts = new Map();
  router.use(requireUser, (req, res, next) => {
    if (req.user.role !== 2) return res.status(403).json({ error: '只有送貨員可以使用配送路線。' });
    next();
  });
  function limit(req, res, next) {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const entry = attempts.get(req.user.uid) || { count: 0, until: now + 60000 };
    if (entry.count >= 30) return res.status(429).json({ error: '操作太頻繁，請稍後再試。' });
    entry.count++;
    attempts.set(req.user.uid, entry);
    next();
  }

  router.get('/orders', async (req, res) => {
    res.json({ orders: await deliveryOrders(database, req.user.uid), profile: 'driving' });
  });

  router.get('/locations', limit, async (req, res) => {
    const query = req.query.q;
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 150)
      throw orderError('請輸入 2 至 150 字的地址或地點名稱。');
    try {
      const results = await geocoder(query.trim(), { limit: 5 });
      res.json({
        locations: results.map(({ name, address, lat, lng, score, source }) => ({
          name,
          address,
          lat,
          lng,
          score,
          source,
        })),
      });
    } catch {
      res.status(502).json({ error: '地址查詢暫時無法使用，可改用地圖點選位置。' });
    }
  });

  router.post('/plan', limit, async (req, res) => {
    const body = req.body || {};
    if (
      !Array.isArray(body.orderIds) ||
      body.orderIds.length < 1 ||
      body.orderIds.length > DRIVER_ORDER_LIMIT
    )
      throw orderError(`請選擇 1 至 ${DRIVER_ORDER_LIMIT} 張配送中的訂單。`);
    const ids = body.orderIds.map(orderId);
    if (new Set(ids).size !== ids.length) throw orderError('同一張訂單不能重複選擇。');
    const start = coordinates(body.start);
    const locations = body.locations ?? {};
    if (!locations || typeof locations !== 'object' || Array.isArray(locations))
      throw orderError('地點資料格式不正確。');
    for (const id of Object.keys(locations)) {
      if (!ids.includes(id)) throw orderError('地點必須對應所選訂單。');
      coordinates(locations[id]);
    }
    if (body.objective !== undefined && !['duration', 'distance'].includes(body.objective))
      throw orderError('請選擇有效的規劃方式。');
    if (body.returnToStart !== undefined && typeof body.returnToStart !== 'boolean')
      throw orderError('回程選項格式不正確。');
    if (planning.has(req.user.uid))
      return res.status(409).json({ error: '路線正在計算中，請稍候。' });

    planning.add(req.user.uid);
    try {
      const orders = await deliveryOrders(database, req.user.uid);
      const ownOrders = new Map(orders.map((order) => [order.id, order]));
      if (ids.some((id) => !ownOrders.has(id)))
        throw orderError('所選訂單已變更，請重新整理配送名單。', 409);
      const plan = await planner({
        start: { ...start, label: '出發點' },
        stops: ids.map((id) => ({
          id,
          label: `訂單 #${id}`,
          ...(locations[id] ? coordinates(locations[id]) : { query: ownOrders.get(id).address }),
        })),
        options: {
          optimize: true,
          objective: body.objective || 'duration',
          steps: true,
          returnToStart: body.returnToStart === true,
        },
      });
      // A delivery may finish in another tab while the external provider is working.
      const latest = new Map(
        (await deliveryOrders(database, req.user.uid)).map((order) => [order.id, order]),
      );
      if (ids.some((id) => !latest.has(id) || latest.get(id).address !== ownOrders.get(id).address))
        throw orderError('訂單資料已變更，請重新整理後再規劃。', 409);
      const { routingBaseUrl, ...publicMeta } = plan.meta || {};
      res.json({ plan: { ...plan, meta: publicMeta }, orders: ids.map((id) => latest.get(id)) });
    } catch (error) {
      if (error.publicMessage) throw error;
      if (error instanceof ValidationError) return res.status(422).json({ error: error.message });
      res.status(502).json({ error: '路線服務暫時無法完成計算，請確認地點或稍後再試。' });
    } finally {
      planning.delete(req.user.uid);
    }
  });
  return router;
}
