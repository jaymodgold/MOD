import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './users.controller.js';
import * as v from './users.validation.js';

const router = Router();
router.use(signedIn, requirePermission(PERMISSIONS.USERS_MANAGE));

router.get('/', validate({ query: v.listQuery }), c.list);
router.post('/', validate({ body: v.createBody }), c.create);
router.get('/:id', validate({ params: v.idParams }), c.get);
router.patch('/:id', validate({ params: v.idParams, body: v.updateBody }), c.update);
router.put('/:id/roles', validate({ params: v.idParams, body: v.rolesBody }), c.setRoles);
router.post('/:id/reset-password', validate({ params: v.idParams, body: v.resetPasswordBody }), c.resetPassword);

export const rolesRouter = Router();
rolesRouter.get('/', signedIn, requirePermission(PERMISSIONS.USERS_MANAGE), c.roles);

export default router;
