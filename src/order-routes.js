import { Router } from 'express';
import {
  listOrders,
  findCustomers,
  customerAddresses,
  createOrder,
  availableDrivers,
  assignOrder,
  advanceOrder,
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
  router.post('/:id/assign', admin, async (req, res) =>
    res.json({ order: await assignOrder(database, req.params.id, req.body?.driverId) }),
  );
  router.post('/:id/start', driver, async (req, res) =>
    res.json({ order: await advanceOrder(database, req.user, req.params.id, 'start') }),
  );
  router.post('/:id/deliver', driver, async (req, res) =>
    res.json({ order: await advanceOrder(database, req.user, req.params.id, 'deliver') }),
  );
  return router;
}
