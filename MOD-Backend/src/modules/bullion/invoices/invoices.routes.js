import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './invoices.controller.js';
import * as v from './invoices.validation.js';

const router = Router();
router.use(signedIn);

const view = requirePermission(PERMISSIONS.BULLION_INVOICE_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_INVOICE_MANAGE, 'bullion');

router.get('/', view, validate({ query: v.listQuery }), c.list);
// Bars a new purchase can take, grouped by reception (the bar picker).
router.get('/open-bars', manage, validate({ query: v.openBarsQuery }), c.openBars);
// Company stock a new sale can take (the stock picker).
router.get('/open-stock', manage, validate({ query: v.openStockQuery }), c.openStock);
// The reception of bars read from files, made before the invoice (the bars are then picked like any received bar).
router.post('/receptions', manage, validate({ body: v.newReceptionBody }), c.createReception);
router.get('/:id', view, validate({ params: v.idParams }), c.get);
router.post('/', manage, validate({ body: v.createBody }), c.create);
// PUT replaces header and lines; send existing lines with their id so their rate stays.
router.put('/:id', manage, validate({ params: v.idParams, body: v.updateBody }), c.update);
router.get('/:id/valuations', view, validate({ params: v.idParams }), c.valuations);
router.post('/:id/revalue', manage, validate({ params: v.idParams, body: v.revalueBody }), c.revalue);
// Ledger settlement: provisional (agreed carat) vs lab per bar and the relicat; settle = switch to lab.
router.get('/:id/settlement', view, validate({ params: v.idParams }), c.settlement);
router.post('/:id/settle', manage, validate({ params: v.idParams }), c.settle);
// Report sent to the supplier (ledger rule): needed before settling; undo until settled.
router.post('/:id/report-sent', manage, validate({ params: v.idParams }), c.reportSent);
router.delete('/:id/report-sent', manage, validate({ params: v.idParams }), c.reportUnsent);
router.post('/:id/cancel', manage, validate({ params: v.idParams, body: v.cancelBody }), c.cancel);

export default router;
