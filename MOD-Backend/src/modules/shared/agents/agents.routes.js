import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './agents.controller.js';
import * as v from './agents.validation.js';

const router = Router();
router.use(signedIn);

router.get('/', requirePermission(PERMISSIONS.AGENTS_VIEW), validate({ query: v.listQuery }), c.list);
router.get('/:id', requirePermission(PERMISSIONS.AGENTS_VIEW), validate({ params: v.idParams }), c.get);
router.post('/', requirePermission(PERMISSIONS.AGENTS_MANAGE), validate({ body: v.createBody }), c.create);
router.patch(
  '/:id',
  requirePermission(PERMISSIONS.AGENTS_MANAGE),
  validate({ params: v.idParams, body: v.updateBody }),
  c.update,
);

export default router;
