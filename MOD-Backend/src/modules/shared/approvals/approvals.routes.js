import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './approvals.controller.js';
import * as v from './approvals.validation.js';

const router = Router();
router.use(signedIn, requirePermission(PERMISSIONS.APPROVALS_VIEW));

router.get('/', validate({ query: v.listQuery }), c.list);
router.get('/counts', c.counts);
router.post('/bulk-approve', validate({ body: v.bulkApproveBody }), c.bulkApprove);
router.get('/:id', validate({ params: v.idParams }), c.get);
router.post('/:id/decision', validate({ params: v.idParams, body: v.decisionBody }), c.decide);
router.post('/:id/reopen', validate({ params: v.idParams, body: v.reopenBody }), c.reopen);
router.post('/:id/resubmit', validate({ params: v.idParams, body: v.resubmitBody }), c.resubmit);
router.post('/:id/cancel', validate({ params: v.idParams, body: v.cancelBody }), c.cancel);

export default router;
