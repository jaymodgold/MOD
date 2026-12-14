import { Router } from 'express';
import { z } from 'zod';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { currencyCode, decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import * as service from './purchases.service.js';

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');

const item = z.object({
  category_id: id,
  purity_name: z.string().trim().toUpperCase().min(1).max(20),
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.'),
  description: optionalText(500),
  design_no: optionalText(100),
  quantity: z.coerce.number().int().min(0).max(100000).optional(), // tagged: 1
  gross_weight_g: weight.nullish(),
  net_weight_g: weight,
  making_charge_type: z.enum(['per_gram', 'per_piece']).nullish(),
  making_charge_value: decimal({ places: 4 }).nullish(), // not sent → the category's; null → none
  rate_per_g: decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish(), // money: per fine gram
});
const header = {
  party_id: id,
  supplier_invoice_no: optionalText(100),
  purchase_date: z.coerce.date().optional(),
  currency_code: currencyCode.optional(), // default: the office's
  remarks: optionalText(1000),
  items: z.array(item).min(1, 'Add at least one line.').max(500),
};
const createBody = z.object({ location_id: id.optional(), metal: z.enum(['gold', 'silver']), settlement_type: z.enum(['money', 'metal', 'unfixed']), ...header });
const updateBody = z.object(header);
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['draft', 'approved', 'cancelled']).optional(),
  settlement_type: z.enum(['money', 'metal', 'unfixed']).optional(),
  party_id: id.optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  location_id: id.optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_PURCHASE_VIEW, 'jewellery');
const manage = requirePermission(PERMISSIONS.JEWELLERY_PURCHASE_MANAGE, 'jewellery');

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) }));
router.put('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/submit', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await service.resubmit(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await service.cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
