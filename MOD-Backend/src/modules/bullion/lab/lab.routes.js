import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import lotsRoutes from './lots.js';
import purityRoutes from './purity.js';
import * as service from './lab.service.js';
import * as v from './lab.validation.js';

// Lab work uses the reception permissions (Inventory roles test; Accounts/Finance read).
const view = requirePermission(PERMISSIONS.BULLION_RECEPTION_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_RECEPTION_MANAGE, 'bullion');

const router = Router();
router.use(signedIn);
router.use('/lots', lotsRoutes);
router.use('/purity-reports', purityRoutes);

router.get('/queue', view, validate({ query: v.queueQuery }), async (req, res) => res.json(await service.queue(req.user, req.valid.query)));
router.get('/reports', view, validate({ query: v.listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
router.get('/reports/:id', view, validate({ params: v.idParams }), async (req, res) =>
  res.json({ data: await service.get(req.user, req.valid.params.id) }),
);
// No edit or delete: a retest or correction is a new report.
router.post('/reports', manage, validate({ body: v.createBody }), async (req, res) =>
  res.status(201).json({ data: await service.create(req.user, req.valid.body) }),
);

export default router;
