import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './receptions.controller.js';
import * as v from './receptions.validation.js';

const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.BULLION_RECEPTION_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_RECEPTION_MANAGE, 'bullion');

router.get('/', view, validate({ query: v.listQuery }), c.list);
router.get('/:id', view, validate({ params: v.idParams }), c.get);
router.post('/', manage, validate({ body: v.createBody }), c.create);
router.patch('/:id', manage, validate({ params: v.idParams, body: v.updateBody }), c.update);
router.post('/:id/cancel', manage, validate({ params: v.idParams, body: v.cancelBody }), c.cancel);
router.post('/:id/items', manage, validate({ params: v.idParams, body: v.itemBody }), c.addItem);
// PUT replaces the whole piece: send every value the user typed.
router.put('/:id/items/:itemId', manage, validate({ params: v.itemParams, body: v.itemBody }), c.updateItem);
router.delete('/:id/items/:itemId', manage, validate({ params: v.itemParams }), c.removeItem);
router.put('/:id/items/:itemId/counting-report', manage, validate({ params: v.itemParams, body: v.countingBody }), c.setCountingReport);
router.post('/:id/send-to-lab', manage, validate({ params: v.idParams, body: v.sendToLabBody }), c.sendToLab);

export default router;
