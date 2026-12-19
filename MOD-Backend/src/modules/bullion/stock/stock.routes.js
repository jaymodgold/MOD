import { Router } from 'express';
import { z } from 'zod';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import * as service from './stock.service.js';

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');
const reason = z.string().trim().min(1, 'Give a reason.').max(1000);

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  status: z.enum(['in_stock', 'in_transit', 'in_process', 'delivered', 'sold', 'returned', 'melted', 'written_off']).optional(),
  item_type: z.enum(['bar', 'scrap', 'sample']).optional(),
  ownership: z.enum(['company', 'held']).optional(), // held = inventory-only stock of a supplier/customer
  location_id: id.optional(),
  ...paging,
});

const adjustBody = z
  .object({
    kind: z.enum(['correct', 'write_off']),
    gross_weight_g: weight.nullish(),
    net_weight_g: weight.nullish(),
    purity_pct: decimal({ places: 3 })
      .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.')
      .nullish(),
    reason,
  })
  .superRefine((b, ctx) => {
    if (b.kind === 'correct' && b.gross_weight_g == null && b.net_weight_g == null && b.purity_pct == null) {
      ctx.addIssue({ code: 'custom', path: ['net_weight_g'], message: 'Enter the corrected weight or purity.' });
    }
  });

const transferBody = z.object({
  inventory_ids: z.array(id).min(1).max(200),
  to_location_id: id,
  carrier_id: id, // the shipping party that carries it (Setup > Delivery parties); required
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
const view = requirePermission(PERMISSIONS.BULLION_STOCK_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_STOCK_MANAGE, 'bullion');

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await service.list(req.user, req.valid.query)));
router.get('/summary', view, async (req, res) => res.json({ data: await service.summary(req.user) }));
router.get('/transfers', view, validate({ query: transferQuery }), async (req, res) => res.json(await service.listTransfers(req.user, req.valid.query)));
router.get('/transfers/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.getTransfer(req.user, req.valid.params.id) }));
router.post('/transfers', manage, validate({ body: transferBody }), async (req, res) => res.status(201).json({ data: await service.sendTransfer(req.user, req.valid.body) }));
router.post('/transfers/:id/receive', manage, validate({ params: idParams, body: receiveBody }), async (req, res) =>
  res.json({ data: await service.receiveTransfer(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/transfers/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason }) }), async (req, res) =>
  res.json({ data: await service.cancelTransfer(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/returns', manage, validate({ body: z.object({ inventory_ids: z.array(id).min(1).max(200), reason }) }), async (req, res) =>
  res.status(201).json({ data: await service.returnStock(req.user, req.valid.body) }),
);
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) }));
router.post('/:id/adjust', manage, validate({ params: idParams, body: adjustBody }), async (req, res) =>
  res.json({ data: await service.adjust(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
