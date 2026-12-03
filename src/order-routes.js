import { Router } from 'express';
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

export function createOrderRouter({ database, requireUser }) {
  const router = Router();
  router.use(requireUser);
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
    res.status(201).json({ order: await createOrder(database, req.body) }),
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
  router.post('/:id/assign', admin, async (req, res) =>
    res.json({ order: await assignOrder(database, req.params.id, req.body?.driverId) }),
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
  router.post('/:id/return-request', customer, async (req, res) =>
    res.json({ order: await requestOrderReturn(database, req.user, req.params.id, req.body) }),
  );
  router.post('/:id/resolve-exception', admin, async (req, res) =>
    res.json({ order: await resolveOrderException(database, req.user, req.params.id, req.body) }),
  );
  return router;
}
