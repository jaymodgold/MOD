// Jewellery repairs (A12.6b). The customer's piece is not company stock. Sales, the Sales Manager
// and Admin of the office do every step:
//   received → in_progress (in-house) or sent (outside supplier) → ready → delivered; cancelled
//   any time before delivery.
// - Ready: weight after, added metal (g) x the sheet's retail rate (or typed) + repair charge =
//   total. The supplier's charge (outside) is noted only; it posts with payments (A13). Added
//   metal is charged, not taken from a lot.
// - A saved customer owes the total from `ready` (ledger); walk-ins: no ledger.
// - Delivery: paid (paid_amount ≥ total) or the Sales Manager approves (theirs and Admin's at once).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { postSource } from '../ledger/posting.js';
import { freeAllocations, refreshRepairPaid } from '../payments/paid.js';
import { rateFor } from '../rates/rates.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_repair';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);

const isSales = (user) => rolesIn(user, MODULE).some((c) => [ROLES.SALES, ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c));

function scopeWhere(user) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  return { ...officeWhere(user, MODULE), ...(onlySales && { salesperson_id: user.id }) };
}

const openApproval = (db, id) => db.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true } });

async function load(tx, user, id, ...allowed) {
  if (!isSales(user)) throw forbidden('Sales staff handle repairs.');
  const r = await tx.jewellery_repair.findUnique({ where: { id } });
  if (!r) throw notFound('Repair not found.');
  assertOfficeAccess(user, MODULE, r.location_id, 'Repair');
  if (allowed.length && !allowed.includes(r.status)) throw badRequest('REPAIR_STATUS', `This repair is ${r.status}.`);
  return r;
}

async function step(tx, user, id, data, action) {
  await tx.jewellery_repair.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: user.id } });
  await writeAudit(tx, { userId: user.id, action, tableName: TABLE, recordId: id, changes: data });
}

export async function create(user, body) {
  const { location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    if (!isSales(user)) throw forbidden('Sales staff handle repairs.');
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    let who;
    if (h.party_id) {
      const party = await tx.party.findUnique({ where: { id: h.party_id }, select: { is_active: true, party_type: true } });
      if (!party?.is_active || !['customer', 'both'].includes(party.party_type)) throw badRequest('BAD_REFERENCE', 'Customer not found or inactive.');
      who = { party_id: h.party_id, walk_in_name: null, walk_in_phone: null };
    } else {
      if (!h.walk_in_name) throw badRequest('CUSTOMER_REQUIRED', 'Choose a customer or enter the walk-in name.');
      who = { party_id: null, walk_in_name: h.walk_in_name, walk_in_phone: h.walk_in_phone ?? null };
    }
    const received_at = h.received_at ?? new Date();
    const r = await tx.jewellery_repair.create({
      data: {
        repair_no: await nextDocNo(tx, { docType: 'JRP', locationId: location_id, at: received_at }),
        location_id, ...who, salesperson_id: user.id, received_at,
        item_description: h.item_description ?? null, metal: h.metal ?? null, purity_name: h.purity_name ?? null, purity_pct: h.purity_pct ?? null,
        image_url: h.image_url ?? null, problem: h.problem ?? null, weight_before_g: h.weight_before_g ?? null,
        repair_type: h.repair_type ?? 'in_house', repair_charge: h.repair_charge ?? null, due_date: h.due_date ?? null,
        status: 'received', remarks: h.remarks ?? null, created_by: user.id, updated_by: user.id,
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: r.id, changes: { repair_no: r.repair_no } });
    return r.id;
  });
  return get(user, id);
}

export async function start(user, id) {
  await prisma.$transaction(async (tx) => {
    const r = await load(tx, user, id, 'received');
    if (r.repair_type !== 'in_house') throw badRequest('REPAIR_TYPE', 'An outside repair is sent to the supplier.');
    await step(tx, user, id, { status: 'in_progress' }, 'start');
  });
  return get(user, id);
}

export async function send(user, id, { supplier_party_id, sent_at }) {
  await prisma.$transaction(async (tx) => {
    await load(tx, user, id, 'received', 'in_progress');
    const supplier = await tx.party.findUnique({ where: { id: supplier_party_id }, select: { is_active: true, party_type: true } });
    if (!supplier?.is_active || !['supplier', 'both'].includes(supplier.party_type)) throw badRequest('BAD_REFERENCE', 'Supplier not found or inactive.');
    await step(tx, user, id, { status: 'sent', repair_type: 'outside', supplier_party_id, sent_to_supplier_at: sent_at ?? new Date() }, 'send');
  });
  return get(user, id);
}

/** Finished: the charge is worked out; a saved customer owes it from now. */
export async function ready(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const r = await load(tx, user, id, 'received', 'in_progress', 'sent');
    const added = D(body.added_metal_g ?? 0);
    let rate = body.rate_per_g ?? null;
    let rateId = null;
    if (added.gt(0) && rate == null) {
      if (!r.metal || !r.purity_name) throw badRequest('RATE_REQUIRED', 'Enter the metal rate (the piece has no metal and karat).');
      const sheet = await rateFor({ location_id: r.location_id, metal: r.metal, purity_name: r.purity_name }, tx);
      if (!sheet?.sell_rate_per_g) throw badRequest('RATE_REQUIRED', `No retail rate for ${r.metal} ${r.purity_name}; enter the rate.`);
      rate = s(sheet.sell_rate_per_g);
      rateId = sheet.id;
    }
    const metalAmount = added.gt(0) ? money(added.mul(rate)) : D(0);
    const charge = D(body.repair_charge ?? r.repair_charge ?? 0);
    if (r.repair_type === 'outside' && body.supplier_charge == null) throw badRequest('SUPPLIER_CHARGE', "Enter the supplier's charge (0 if none).");
    await step(tx, user, id, {
      status: 'ready',
      weight_after_g: body.weight_after_g ?? null,
      added_metal_g: added.gt(0) ? s(added) : null,
      metal_rate_id: rateId,
      rate_per_g: added.gt(0) ? rate : null,
      added_metal_amount: s(metalAmount),
      repair_charge: s(money(charge)),
      total_amount: s(money(metalAmount.plus(charge))),
      ...(r.repair_type === 'outside' && { supplier_charge: body.supplier_charge, received_from_supplier_at: new Date() }),
    }, 'ready');
    await refreshRepairPaid(tx, id);
    await postSource(tx, user, 'repair', id);
  });
  return get(user, id);
}

async function deliverTx(tx, actor, id, early) {
  const r = await tx.jewellery_repair.findUnique({ where: { id } });
  if (r.status !== 'ready') throw badRequest('REPAIR_STATUS', `This repair is ${r.status}.`);
  await step(tx, actor, id, { status: 'delivered', delivered_by: actor.id, delivered_at: new Date() }, early ? 'deliver_early' : 'deliver');
  await postSource(tx, actor, 'repair', id);
}

export async function deliver(user, id) {
  const pending = await prisma.$transaction(async (tx) => {
    const r = await load(tx, user, id, 'ready');
    if (await openApproval(tx, id)) throw conflict('APPROVAL_OPEN', 'This repair is waiting for the Sales Manager.');
    if (D(r.paid_amount ?? 0).gte(r.total_amount ?? 0)) {
      await deliverTx(tx, user, id, false);
      return false;
    }
    const request = await requestApproval(tx, user, {
      module: MODULE, tableName: TABLE, recordId: id, action: 'other',
      proposedChanges: { kind: 'early_delivery', repair_no: r.repair_no, total_amount: s(r.total_amount), paid_amount: s(r.paid_amount) },
      locationId: r.location_id, area: AREAS.SALES,
    });
    if (!request) await deliverTx(tx, user, id, true);
    return Boolean(request);
  });
  return { repair: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => deliverTx(tx, actor, request.record_id, true),
  reject: async () => {},
  cancel: async () => {},
  // Taking a decision back. Rejected: nothing was changed. Approved: the early delivery is taken back, the repair is ready again.
  canReopen: async (db, request) => {
    const r = await db.jewellery_repair.findUnique({ where: { id: request.record_id }, select: { status: true } });
    return r?.status === (request.status === 'approved' ? 'delivered' : 'ready');
  },
  reopen: async () => {},
  reopenApproved: async (tx, request, actor) => {
    await step(tx, actor, request.record_id, { status: 'ready', delivered_by: null, delivered_at: null }, 'reopen_delivery');
    await postSource(tx, actor, 'repair', request.record_id);
  },
});

export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const r = await load(tx, user, id, 'received', 'in_progress', 'sent', 'ready');
    await freeAllocations(tx, { repair_id: id }); // payments stay as the customer's advance
    await tx.jewellery_repair.update({ where: { id: r.id }, data: { paid_amount: '0', payment_status: 'unpaid' } });
    await tx.approval_request.updateMany({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
    await step(tx, user, id, { status: 'cancelled', remarks: reason }, 'cancel');
    await postSource(tx, user, 'repair', id);
  });
  return get(user, id);
}

export async function get(user, id) {
  const r = await prisma.jewellery_repair.findUnique({ where: { id } });
  const where = scopeWhere(user);
  if (!r || ('location_id' in where && where.location_id !== r.location_id) || (where.salesperson_id && where.salesperson_id !== r.salesperson_id)) throw notFound('Repair not found.');
  return { ...r, approval_request: await openApproval(prisma, id) };
}

export async function list(user, { search, status, repair_type, party_id, due_before, page, page_size }) {
  const where = {
    ...scopeWhere(user),
    ...(status && { status }),
    ...(repair_type && { repair_type }),
    ...(party_id && { party_id }),
    ...(due_before && { due_date: { lte: due_before } }),
    ...(search && { OR: [{ repair_no: { contains: search, mode: 'insensitive' } }, { walk_in_name: { contains: search, mode: 'insensitive' } }, { walk_in_phone: { contains: search } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_repair.count({ where }),
    prisma.jewellery_repair.findMany({ where, orderBy: [{ received_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const id = z.coerce.number().int().positive();
const grams = decimal({ places: 3 }).refine((v) => Number(v) >= 0, '0 or more.');
const amount = decimal({ places: 2 }).refine((v) => Number(v) >= 0, '0 or more.');
const createBody = z.object({
  location_id: id.optional(),
  party_id: id.nullish(),
  walk_in_name: optionalText(200),
  walk_in_phone: optionalText(50),
  received_at: z.coerce.date().optional(),
  item_description: optionalText(500),
  metal: z.enum(['gold', 'silver']).nullish(),
  purity_name: optionalText(20),
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, '0-100.').nullish(),
  image_url: optionalText(1000),
  problem: optionalText(1000),
  weight_before_g: grams.nullish(),
  repair_type: z.enum(['in_house', 'outside']).optional(),
  repair_charge: amount.nullish(), // the estimate; final at ready
  due_date: z.coerce.date().nullish(),
  remarks: optionalText(1000),
});
const readyBody = z.object({
  weight_after_g: grams.nullish(),
  added_metal_g: grams.nullish(),
  rate_per_g: decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish(), // empty → the sheet's retail rate
  repair_charge: amount.nullish(),
  supplier_charge: amount.nullish(), // outside repairs
});
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['received', 'in_progress', 'sent', 'ready', 'delivered', 'cancelled']).optional(),
  repair_type: z.enum(['in_house', 'outside']).optional(),
  party_id: id.optional(),
  due_before: z.coerce.date().optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_SALE_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_SALE_MANAGE, MODULE);
const run = (fn) => async (req, res) => res.json({ data: await fn(req.user, req.valid.params.id, req.valid.body) });

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/start', manage, validate({ params: idParams }), run(start));
router.post('/:id/send', manage, validate({ params: idParams, body: z.object({ supplier_party_id: id, sent_at: z.coerce.date().optional() }) }), run(send));
router.post('/:id/ready', manage, validate({ params: idParams, body: readyBody }), run(ready));
router.post('/:id/deliver', manage, validate({ params: idParams }), run(deliver));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), run(cancel));

export default router;
