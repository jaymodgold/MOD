import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './rates.controller.js';
import * as v from './rates.validation.js';

// Rates are never edited or deleted, so there is no PATCH or DELETE.
const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.BULLION_RATES_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_RATES_MANAGE, 'bullion');

router.get('/', view, validate({ query: v.listQuery }), c.list);
router.get('/current', view, validate({ query: v.currentQuery }), c.current);
router.get('/lookup', view, validate({ query: v.lookupQuery }), c.lookup);
router.post('/', manage, validate({ body: v.rateBody }), c.create);
router.post('/batch', manage, validate({ body: v.batchBody }), c.createBatch);

export default router;
