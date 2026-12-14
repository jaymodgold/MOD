import { Router } from 'express';
import { z } from 'zod';
import { runDaily } from '../../../jobs/daily.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { forbidden } from '../../../utils/errors.js';
import { currencyCode, decimal, idParams, paging } from '../../../utils/validation.js';
import * as service from './swap.service.js';

const id = z.coerce.number().int().positive();
const metal = z.enum(['gold', 'silver']);
const pct = decimal({ places: 4, min: null }).refine((v) => Math.abs(Number(v)) <= 100, 'Between -100 and 100.');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

const rateBody = z.object({ metal, location_id: id.nullish(), long_pct: pct, short_pct: pct, effective_at: z.coerce.date().optional() });
const settingBody = z.object({
  metal,
  swap_basis: z.enum(['invoice', 'net_position']),
  free_days: z.coerce.number().int().min(0).max(3650).optional(),
  rate_session: z.enum(['am', 'pm']),
  long_pct: pct.nullish(), // empty → the default swap rate
  short_pct: pct.nullish(),
  currency_code: currencyCode.nullish(), // net position: the currency it is charged in
});
const chargeQuery = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  party_id: id.optional(),
  invoice_id: id.optional(),
  metal: metal.optional(),
  from: day.optional(),
  to: day.optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_SWAP_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_SWAP_MANAGE, 'bullion');
const adminOnly = (req, _res, next) => next(rolesIn(req.user, 'bullion').includes(ROLES.ADMIN) ? undefined : forbidden('Admin only.'));

router.get('/rates', view, validate({ query: z.object({ metal: metal.optional() }) }), async (req, res) => res.json({ data: await service.listRates(req.valid.query) }));
router.post('/rates', adminOnly, validate({ body: rateBody }), async (req, res) => res.status(201).json({ data: await service.createRate(req.user, req.valid.body) }));

router.get('/settings', view, validate({ query: z.object({ metal: metal.optional() }) }), async (req, res) => res.json({ data: await service.activeSettings(req.valid.query) }));
router.get('/parties/:id/settings', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.partySettings(req.valid.params.id) }));
router.put('/parties/:id/settings', manage, validate({ params: idParams, body: settingBody }), async (req, res) =>
  res.json({ data: await service.saveSetting(req.user, req.valid.params.id, req.valid.body) }),
);
router.delete('/parties/:id/settings/:metal', manage, validate({ params: z.object({ id, metal }) }), async (req, res) =>
  res.json({ data: await service.stopSetting(req.user, req.valid.params.id, req.valid.params.metal) }),
);

router.get('/positions', view, validate({ query: z.object({ party_id: id.optional(), metal: metal.optional() }) }), async (req, res) =>
  res.json({ data: await service.positions(req.user, req.valid.query) }),
);
router.get('/charges', view, validate({ query: chargeQuery }), async (req, res) => res.json(await service.listCharges(req.user, req.valid.query)));
router.get('/charges/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await service.getCharge(req.user, req.valid.params.id) }));

// Runs the daily job now (Admin): e.g. after entering a missed rate. Already charged days are skipped.
router.post('/run', adminOnly, validate({ body: z.object({ day: day.optional() }) }), async (req, res) => res.json({ data: await runDaily(req.valid.body) }));

export default router;
