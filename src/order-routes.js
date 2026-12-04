import express, { Router } from 'express';
import {
  listOrders,
  getOrderDetails,
  findCustomers,
  customerAddresses,
  createOrder,
  availableDrivers,
  assignOrder,
  advanceOrder,
  reportOrderDamage,
  requestOrderReturn,
  resolveOrderException,
} from './orders.js';
import { getOrderPhotoBinary, uploadOrderPhoto } from './order-photos.js';
import { addDriverTrackUpdate, getOrderDestination } from './order-tracking.js';
import { createFixedWindowLimiter } from './rate-limit.js';
import { MAX_PHOTO_BYTES } from './storage.js';

export function createOrderRouter({
  database,
  requireUser,
  photoStorage = null,
  geocoder,
  now = Date.now,
  maxEntries,
}) {
  const router = Router();
  router.use(requireUser);

  const photoUploadLimiter = createFixedWindowLimiter({
    maximum: 30,
    windowMs: 15 * 60 * 1000,
    keyGenerator: (request) => request.user.uid,
    message: '上傳照片過於頻繁，請稍後再試。',
    now,
    maxEntries,
  });
  const trackUpdateLimiter = createFixedWindowLimiter({
    maximum: 30,
    windowMs: 15 * 60 * 1000,
    keyGenerator: (request) => request.user.uid,
    message: '更新位置過於頻繁，請稍後再試。',
    now,
    maxEntries,
  });
  const destinationLimiter = createFixedWindowLimiter({
    maximum: 30,
    windowMs: 60 * 1000,
    keyGenerator: (request) => request.user.uid,
    message: '查詢位置過於頻繁，請稍後再試。',
    now,
    maxEntries,
  });
  const returnRequestLimiter = createFixedWindowLimiter({
    maximum: 15,
    windowMs: 15 * 60 * 1000,
    keyGenerator: (request) => request.user.uid,
    message: '提交退件申請過於頻繁，請稍後再試。',
    now,
    maxEntries,
  });
  const rawPhotoBody = express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp'],
    limit: MAX_PHOTO_BYTES,
  });

  const requireRole = (role) => (request, response, next) => {
    if (request.user.role !== role)
      return response.status(403).json({
        error: role === 3 ? '只有管理員可以執行此操作。' : '只有送貨員可以更新配送狀態。',
      });
    next();
  };
  const admin = requireRole(3);
  const driver = requireRole(2);
  const customer = (request, response, next) => {
    if (request.user.role !== 1) {
      return response.status(403).json({ error: '只有客戶可以申請退件。' });
    }
    next();
  };
  const damageReporter = (request, response, next) => {
    if (![2, 3].includes(request.user.role)) {
      return response.status(403).json({ error: '只有送貨員或管理員可以回報包裹損壞。' });
    }
    next();
  };

  router.get('/', async (req, res) => res.json(await listOrders(database, req.user, req.query)));
  router.post('/', admin, async (req, res) =>
    res.status(201).json({ order: await createOrder(database, req.body, req.user.uid) }),
  );
  router.get('/customers', admin, async (req, res) =>
    res.json({ customers: await findCustomers(database, req.query.q) }),
  );
  router.get('/customers/:id/addresses', admin, async (req, res) =>
    res.json({ addresses: await customerAddresses(database, req.params.id) }),
  );
  router.get('/available-drivers', admin, async (req, res) =>
    res.json({ drivers: await availableDrivers(database) }),
  );
  // Keep this after the literal /customers and /available-drivers routes so
  // those paths are not interpreted as order IDs.
  router.get('/:id', async (req, res) =>
    res.json(await getOrderDetails(database, req.user, req.params.id)),
  );
  router.get('/:id/destination', destinationLimiter, async (req, res) =>
    res.json(await getOrderDestination(database, req.user, req.params.id, { geocoder })),
  );
  router.get('/:id/photos/:photoId', async (req, res) => {
    const { buffer, mimeType } = await getOrderPhotoBinary(
      database,
      photoStorage,
      req.user,
      req.params.id,
      req.params.photoId,
    );
    res.set({
      'Content-Type': mimeType,
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=300',
    });
    res.send(buffer);
  });
  router.post('/:id/photos', photoUploadLimiter, rawPhotoBody, async (req, res) => {
    const photo = await uploadOrderPhoto(
      database,
      photoStorage,
      req.user,
      req.params.id,
      req.query.kind,
      req.body,
      req.get('content-type'),
    );
    res.status(201).json({ photo });
  });
  router.post('/:id/tracks', trackUpdateLimiter, async (req, res) => {
    const track = await addDriverTrackUpdate(database, req.user, req.params.id, req.body);
    res.status(201).json({ track });
  });
  router.post('/:id/assign', admin, async (req, res) =>
    res.json({
      order: await assignOrder(database, req.params.id, req.body?.driverId, req.user.uid),
    }),
  );
  router.post('/:id/start', driver, async (req, res) =>
    res.json({ order: await advanceOrder(database, req.user, req.params.id, 'start') }),
  );
  router.post('/:id/deliver', driver, async (req, res) =>
    res.json({ order: await advanceOrder(database, req.user, req.params.id, 'deliver') }),
  );
  router.post('/:id/damage', damageReporter, async (req, res) =>
    res.json({ order: await reportOrderDamage(database, req.user, req.params.id, req.body) }),
  );
  router.post('/:id/return-request', customer, returnRequestLimiter, async (req, res) =>
    res.json({ order: await requestOrderReturn(database, req.user, req.params.id, req.body) }),
  );
  router.post('/:id/resolve-exception', admin, async (req, res) =>
    res.json({ order: await resolveOrderException(database, req.user, req.params.id, req.body) }),
  );
  return router;
}
