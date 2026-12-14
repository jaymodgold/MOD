import { Router } from 'express';
import { z } from 'zod';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import * as service from './sales.service.js';

const id = z.coerce.number().int().positive();
const item = z.object({
  stock_id: id,
  weight_g: decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.').optional(), // lots: grams taken
  quantity: z.coerce.number().int().min(0).optional(), // lots: pieces (optional)
  rate_per_g: decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish(), // empty → rate sheet
  making_charge_value: decimal({ places: 4 }).nullish(), // empty → the default
});
const header = {
  party_id: id.nullish(),
  walk_in_name: optionalText(200),
  walk_in_phone: optionalText(50),
  invoice_date: z.coerce.date().optional(),
  discount_amount: decimal({ places: 2 }).nullish(),
  agent_id: id.nullish(),
  commission_type: z.enum(['per_gram', 'per_invoice']).nullish(),
  commission_value: decimal({ places: 4 }).nullish(), // empty → the agent's rate
  remarks: optionalText(1000),
  draft: z.boolean().optional(),
  items: z.array(item).min(1, 'Add at least one line.').max(300),
};
const createBody = z.object({
  location_id: id.optional(),
  sale_type: z.enum(['retail', 'wholesale']).optional(), // default retail
  settlement_type: z.enum(['money', 'metal', 'unfixed']).optional(), // default money; metal/unfixed: wholesale
  metal: z.enum(['gold', 'silver']).optional(), // required for metal / unfixed
  ...header,
});
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['draft', 'final', 'cancelled']).optional(),
  sale_type: z.enum(['retail', 'wholesale']).optional(),
  party_id: id.optional(),
  salesperson_id: id.optional(),
  delivery_status: z.enum(['pending', 'delivered']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});
const reportQuery = z.object({ salesperson_id: id.optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() });

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_SALE_VIEW, 'jewellery');
const manage = requirePermission(PERMISSIONS.JEWELLERY_SALE_MANAGE, 'jewellery');

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
router.get('/making-report', view, validate({ query: reportQuery }), async (req, res) => res.json({ data: await service.makingReport(req.user, req.valid.query) }));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) }));
router.put('/:id', manage, validate({ params: idParams, body: z.object(header) }), async (req, res) => res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/deliver', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await service.deliver(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await service.cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
