import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './fixings.controller.js';
import * as v from './fixings.validation.js';

const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.BULLION_FIXING_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_FIXING_MANAGE, 'bullion');

router.get('/', view, validate({ query: v.listQuery }), c.list);
router.get('/suggested-rate', view, validate({ query: v.suggestQuery }), c.suggestedRate);
router.get('/open-invoices', manage, validate({ query: v.openQuery }), c.openInvoices);
router.get('/:id', view, validate({ params: v.idParams }), c.get);
router.post('/', manage, validate({ body: v.createBody }), c.create);
router.patch('/:id', manage, validate({ params: v.idParams, body: v.updateBody }), c.update);
router.post('/:id/cancel', manage, validate({ params: v.idParams, body: v.cancelBody }), c.cancel);
router.post('/:id/allocations', manage, validate({ params: v.idParams, body: v.allocateBody }), c.addAllocation);
router.post('/:id/auto-allocate', manage, validate({ params: v.idParams }), c.autoAllocate);
router.delete('/:id/allocations/:allocId', manage, validate({ params: v.allocParams }), c.removeAllocation);

export default router;
