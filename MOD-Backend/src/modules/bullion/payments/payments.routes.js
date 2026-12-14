import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as service from './payments.service.js';
import * as v from './payments.validation.js';

const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.BULLION_PAYMENT_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_PAYMENT_MANAGE, 'bullion');

router.get('/', view, validate({ query: v.listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
// Invoices a new payment can be allocated to (open ones, and overpaid ones for a refund).
router.get('/open-invoices', manage, validate({ query: v.openInvoicesQuery }), async (req, res) => res.json({ data: await service.openInvoices(req.user, req.valid.query) }));
router.get('/:id', view, validate({ params: v.idParams }), async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: v.createBody }), async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) }));
router.post('/:id/allocations', manage, validate({ params: v.idParams, body: v.allocationBody }), async (req, res) =>
  res.status(201).json({ data: await service.addAllocation(req.user, req.valid.params.id, req.valid.body) }),
);
router.delete('/:id/allocations/:allocId', manage, validate({ params: v.allocParams }), async (req, res) =>
  res.json({ data: await service.removeAllocation(req.user, req.valid.params.id, req.valid.params.allocId) }),
);
// 202 when the cancel waits for Finance approval.
router.post('/:id/cancel', manage, validate({ params: v.idParams, body: v.cancelBody }), async (req, res) => {
  const { payment, pending } = await service.cancel(req.user, req.valid.params.id, req.valid.body);
  res.status(pending ? 202 : 200).json({ data: payment, pending_approval: pending });
});

export default router;
