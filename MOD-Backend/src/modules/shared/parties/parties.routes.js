import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './parties.controller.js';
import * as v from './parties.validation.js';

// Suppliers and customers ("parties").
const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.PARTIES_VIEW);
const manage = requirePermission(PERMISSIONS.PARTIES_MANAGE);

router.get('/', view, validate({ query: v.listQuery }), c.list);
router.get('/duplicates', view, validate({ query: v.duplicatesQuery }), c.duplicates);
router.get('/:id', view, validate({ params: v.idParams }), c.get);
router.post('/', manage, validate({ body: v.createBody }), c.create);
router.patch('/:id', manage, validate({ params: v.idParams, body: v.updateBody }), c.update);

export default router;
