import { Router } from 'express';
import { z } from 'zod';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { currencyCode, decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import * as service from './stock.service.js';

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');
const purityPct = decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.');
const purityName = z.string().trim().toUpperCase().min(1).max(20);
const reason = z.string().trim().min(1, 'Give a reason.').max(1000);

const openingItem = z.object({
  category_id: id,
  metal: z.enum(['gold', 'silver']),
  purity_name: purityName,
  purity_pct: purityPct,
  tag_no: z.string().trim().toUpperCase().min(1).max(50).optional(), // tagged: empty → automatic
  description: optionalText(500),
  design_no: optionalText(100),
  quantity: z.coerce.number().int().min(0).max(100000).optional(), // weight lots: pieces (optional)
  gross_weight_g: weight.nullish(),
  net_weight_g: weight,
  making_charge_type: z.enum(['per_gram', 'per_piece']).nullish(), // tagged: overrides the category
  making_charge_value: decimal({ places: 4 }).nullish(),
  cost_amount: decimal({ places: 2 }).nullish(),
  cost_currency_code: currencyCode.nullish(),
});
const openingBody = z.object({ location_id: id.optional(), items: z.array(openingItem).min(1).max(500), remarks: optionalText(500) });

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  status: z.enum(['in_stock', 'reserved', 'in_transit', 'in_process', 'sold', 'used_as_payment', 'melted', 'returned', 'written_off', 'merged']).optional(),
  category_id: id.optional(),
  purity_name: purityName.optional(),
  tracking: z.enum(['tagged', 'weight']).optional(),
  // tag printing (B19): these records, any status
  ids: z.string().regex(/^\d+(,\d+){0,199}$/).transform((v) => v.split(',').map(Number)).optional(),
  location_id: id.optional(),
  ...paging,
});
const adjustBody = z.object({
  kind: z.enum(['correct', 'write_off']),
  gross_weight_g: weight.nullish(),
  net_weight_g: weight.nullish(),
  purity_pct: purityPct.nullish(), // tagged pieces only
  purity_name: purityName.nullish(),
  quantity: z.coerce.number().int().min(0).optional(), // lots: counted pieces
  reason,
});
const transferBody = z.object({
  items: z.array(z.object({ stock_id: id, weight_g: weight.optional(), quantity: z.coerce.number().int().min(0).optional() })).min(1).max(200),
  to_location_id: id,
  remarks: optionalText(500),
});
const receiveBody = z.object({ received_weight_g: weight, remarks: optionalText(500) });
const transferQuery = z.object({
  state: z.enum(['waiting_approval', 'in_transit', 'received', 'cancelled']).optional(),
  direction: z.enum(['incoming', 'outgoing']).optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_STOCK_VIEW, 'jewellery');
const manage = requirePermission(PERMISSIONS.JEWELLERY_STOCK_MANAGE, 'jewellery');

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
router.get('/summary', view, async (req, res) => res.json({ data: await service.summary(req.user) }));
router.post('/opening', manage, validate({ body: openingBody }), async (req, res) => res.status(201).json({ data: await service.enterOpening(req.user, req.valid.body) }));
router.get('/transfers', view, validate({ query: transferQuery }), async (req, res) => res.json(await service.listTransfers(req.user, req.valid.query)));
router.get('/transfers/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.getTransfer(req.user, req.valid.params.id) }));
router.post('/transfers', manage, validate({ body: transferBody }), async (req, res) => res.status(201).json({ data: await service.sendTransfer(req.user, req.valid.body) }));
router.post('/transfers/:id/receive', manage, validate({ params: idParams, body: receiveBody }), async (req, res) =>
  res.json({ data: await service.receiveTransfer(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/transfers/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason }) }), async (req, res) =>
  res.json({ data: await service.cancelTransfer(req.user, req.valid.params.id, req.valid.body) }),
);
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) }));
router.post('/:id/adjust', manage, validate({ params: idParams, body: adjustBody }), async (req, res) =>
  res.json({ data: await service.adjust(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
