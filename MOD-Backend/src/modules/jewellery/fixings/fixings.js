// Jewellery fixings (A11.2): validation, service and routes. Like bullion fixing:
// - Made by Accounts, Finance and Admin. Accounts' fixings wait for Finance (pending → open);
//   Finance's and Admin's count at once. Amount = grams x rate (no premium in jewellery).
// - A counting buy fixing is allocated to the supplier's oldest unfixed purchases (same metal and
//   currency); manual allocations can be added or removed. Sell fixings stay open until unfixed
//   wholesale invoices exist (A12).
// - Edit while open and unallocated. Cancel: unallocated at once; allocated with Finance approval.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { currencyCode, decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';
import { postSource } from '../ledger/posting.js';
import { allocate, allocateInvoice, autoAllocateFixing, recomputeInvoice, recomputePurchase, refreshFixing, releaseFixing } from './allocation.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_fixing';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);

// ---------------------------------------------------------------------------------------------
// Validation

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');
const rate = decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.');
const createBody = z.object({
  location_id: id.optional(),
  metal: z.enum(['gold', 'silver']),
  fixing_type: z.enum(['buy', 'sell']),
  party_id: id,
  fixed_at: z.coerce.date().optional(),
  weight_g: weight,
  rate_per_g: rate,
  currency_code: currencyCode.optional(),
  remarks: optionalText(1000),
});
const patchBody = z.object({ fixed_at: z.coerce.date(), weight_g: weight, rate_per_g: rate, remarks: optionalText(1000) }).partial();
const allocBody = z
  .object({ purchase_id: id.optional(), invoice_id: id.optional(), weight_g: weight })
  .refine((b) => Boolean(b.purchase_id) !== Boolean(b.invoice_id), { message: 'Choose a purchase (buy) or an invoice (sell).', path: ['purchase_id'] });
const listQuery = z.object({
  status: z.enum(['pending', 'open', 'partly_allocated', 'allocated', 'rejected', 'cancelled']).optional(),
  fixing_type: z.enum(['buy', 'sell']).optional(),
  party_id: id.optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  ...paging,
});

// ---------------------------------------------------------------------------------------------
// Service

async function openApproval(db, recordId) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: recordId, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true, action: true } });
}

async function fixingFor(tx, user, id) {
  const f = await tx.jewellery_fixing.findUnique({ where: { id } });
  if (!f) throw notFound('Fixing not found.');
  assertOfficeAccess(user, MODULE, f.location_id, 'Fixing');
  return f;
}

/** The fixing starts counting: allocated to the oldest purchases and posted. */
async function startCounting(tx, actor, id) {
  await tx.jewellery_fixing.update({ where: { id }, data: { status: 'open', approved_by: actor.id, approved_at: new Date(), updated_by: actor.id } });
  await autoAllocateFixing(tx, actor, id);
  await postSource(tx, actor, 'fixing', id);
}

export async function create(user, body) {
  const { location_id: requested, ...b } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    const party = await tx.party.findUnique({ where: { id: b.party_id }, select: { is_active: true, party_type: true } });
    if (!party?.is_active) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found or inactive.');
    const needed = b.fixing_type === 'buy' ? 'supplier' : 'customer';
    if (![needed, 'both'].includes(party.party_type)) throw badRequest('PARTY_TYPE', `A ${b.fixing_type} fixing needs a ${needed}.`);
    const currency_code = b.currency_code ?? office.currency_code;
    await assertCurrency(tx, currency_code);
    const fixed_at = b.fixed_at ?? new Date();
    const f = await tx.jewellery_fixing.create({
      data: {
        fixing_no: await nextDocNo(tx, { docType: 'JFX', locationId: location_id, at: fixed_at }),
        metal: b.metal, fixing_type: b.fixing_type, party_id: b.party_id, location_id, fixed_at, weight_g: b.weight_g, rate_per_g: b.rate_per_g,
        currency_code, amount: s(money(D(b.weight_g).mul(b.rate_per_g))), allocated_weight_g: '0', status: 'pending', remarks: b.remarks ?? null,
        created_by: user.id, updated_by: user.id,
      },
    });
    const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: f.id, action: 'create', proposedChanges: { fixing_no: f.fixing_no, weight_g: b.weight_g, rate_per_g: b.rate_per_g }, locationId: location_id, area: AREAS.MONEY });
    if (!request) await startCounting(tx, user, f.id);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: f.id, changes: { fixing_no: f.fixing_no, approval: request ? 'pending' : 'none' } });
    return f.id;
  });
  return get(user, id);
}

/** Weight, rate and date change only while nothing is allocated. */
export async function update(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const f = await fixingFor(tx, user, id);
    if (!['pending', 'open'].includes(f.status) || D(f.allocated_weight_g ?? 0).gt(0)) throw badRequest('FIXING_STATUS', 'Only an unallocated fixing can be changed.');
    const next = { ...body };
    if (body.weight_g || body.rate_per_g) next.amount = s(money(D(body.weight_g ?? f.weight_g).mul(body.rate_per_g ?? f.rate_per_g)));
    await tx.jewellery_fixing.update({ where: { id }, data: { ...next, updated_at: new Date(), updated_by: user.id } });
    if (f.status === 'open') {
      await autoAllocateFixing(tx, user, id);
      await postSource(tx, user, 'fixing', id);
    }
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: diff(f, next) });
  });
  return get(user, id);
}

export async function addAllocation(user, id, { purchase_id, invoice_id, weight_g }) {
  await prisma.$transaction(async (tx) => {
    const f = await fixingFor(tx, user, id);
    if (invoice_id) await allocateInvoice(tx, user, f, invoice_id, weight_g);
    else await allocate(tx, user, f, purchase_id, weight_g);
    await writeAudit(tx, { userId: user.id, action: 'allocate', tableName: TABLE, recordId: id, changes: { purchase_id, invoice_id, weight_g } });
  });
  return get(user, id);
}

export async function removeAllocation(user, id, allocationId) {
  await prisma.$transaction(async (tx) => {
    const f = await fixingFor(tx, user, id);
    if (!['open', 'partly_allocated', 'allocated'].includes(f.status)) throw badRequest('FIXING_STATUS', `This fixing is ${f.status}.`);
    if (await openApproval(tx, id)) throw conflict('APPROVAL_OPEN', 'This fixing is waiting for approval.');
    const a = await tx.jewellery_fixing_allocation.findFirst({ where: { id: allocationId, fixing_id: id } });
    if (!a) throw notFound('Allocation not found.');
    await tx.jewellery_fixing_allocation.delete({ where: { id: a.id } });
    if (a.purchase_id) await recomputePurchase(tx, user, a.purchase_id);
    if (a.invoice_id) await recomputeInvoice(tx, user, a.invoice_id);
    await refreshFixing(tx, user, id);
    await writeAudit(tx, { userId: user.id, action: 'unallocate', tableName: TABLE, recordId: id, changes: { purchase_id: a.purchase_id, weight_g: s(a.weight_g) } });
  });
  return get(user, id);
}

export async function autoAllocate(user, id) {
  await prisma.$transaction(async (tx) => {
    const f = await fixingFor(tx, user, id);
    if (!['open', 'partly_allocated'].includes(f.status)) throw badRequest('FIXING_STATUS', `This fixing is ${f.status}.`);
    await autoAllocateFixing(tx, user, id);
  });
  return get(user, id);
}

async function cancelEffects(tx, actor, id, reason) {
  await releaseFixing(tx, actor, id);
  await tx.jewellery_fixing.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: actor.id } });
  await postSource(tx, actor, 'fixing', id);
}

/** Pending or unallocated: at once. Allocated: Finance approval (Finance/Admin at once). */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const f = await fixingFor(tx, user, id);
    if (['cancelled', 'rejected'].includes(f.status)) throw badRequest('FIXING_STATUS', `This fixing is ${f.status}.`);
    const open = await openApproval(tx, id);
    if (f.status === 'pending') {
      if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
      await tx.jewellery_fixing.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: user.id } });
      return false;
    }
    if (open) throw conflict('APPROVAL_OPEN', 'This fixing already has a request waiting.');
    const allocated = D(f.allocated_weight_g ?? 0).gt(0);
    const request = allocated ? await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: id, action: 'cancel', proposedChanges: { reason }, locationId: f.location_id, area: AREAS.MONEY }) : null;
    if (!request) await cancelEffects(tx, user, id, reason);
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason, approval: request ? 'pending' : 'none' } });
    return Boolean(request);
  });
  return { fixing: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => (request.action === 'cancel' ? cancelEffects(tx, actor, request.record_id, request.proposed_changes?.reason) : startCounting(tx, actor, request.record_id)),
  reject: async (tx, request, actor) => {
    if (request.action !== 'cancel') await tx.jewellery_fixing.update({ where: { id: request.record_id }, data: { status: 'rejected', updated_by: actor.id } });
  },
  cancel: async (tx, request, actor) => {
    if (request.action !== 'cancel') await tx.jewellery_fixing.update({ where: { id: request.record_id }, data: { status: 'cancelled', updated_by: actor.id } });
  },
  // Taking a decision back. Rejected: the fixing waits again (a rejected cancel request changed nothing). Approved: it goes back
  // to waiting and its allocations are released; an approved cancellation is undone by opening the fixing again.
  canReopen: async (db, request) => {
    const f = await db.jewellery_fixing.findUnique({ where: { id: request.record_id }, select: { status: true } });
    if (!f) return false;
    const counting = ['open', 'partly_allocated', 'allocated'].includes(f.status);
    if (request.status === 'approved') return request.action === 'cancel' ? f.status === 'cancelled' : counting;
    return request.action === 'cancel' ? counting : f.status === 'rejected';
  },
  reopen: async (tx, request, actor) => {
    if (request.action !== 'cancel') await tx.jewellery_fixing.updateMany({ where: { id: request.record_id, status: 'rejected' }, data: { status: 'pending', updated_by: actor.id } });
  },
  reopenApproved: async (tx, request, actor) => {
    if (request.action === 'cancel') return startCounting(tx, actor, request.record_id);
    await releaseFixing(tx, actor, request.record_id);
    await tx.jewellery_fixing.update({ where: { id: request.record_id }, data: { status: 'pending', allocated_weight_g: '0', approved_by: null, approved_at: null, updated_at: new Date(), updated_by: actor.id } });
    await postSource(tx, actor, 'fixing', request.record_id);
  },
});

export async function get(user, id) {
  const f = await prisma.jewellery_fixing.findUnique({
    where: { id },
    include: {
      party: { select: { id: true, name: true } },
      jewellery_fixing_allocation: {
        include: { jewellery_purchase: { select: { id: true, purchase_no: true } }, jewellery_invoice: { select: { id: true, invoice_no: true } } },
        orderBy: { id: 'asc' },
      },
    },
  });
  if (!f) throw notFound('Fixing not found.');
  assertOfficeAccess(user, MODULE, f.location_id, 'Fixing');
  const { jewellery_fixing_allocation: allocations, ...rest } = f;
  return { ...rest, allocations, approval_request: await openApproval(prisma, id) };
}

export async function list(user, { status, fixing_type, party_id, metal, page, page_size }) {
  const where = { ...officeWhere(user, MODULE), ...(status && { status }), ...(fixing_type && { fixing_type }), ...(party_id && { party_id }), ...(metal && { metal }) };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_fixing.count({ where }),
    prisma.jewellery_fixing.findMany({ where, include: { party: { select: { id: true, name: true } } }, orderBy: [{ fixed_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_FIXING_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_FIXING_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: patchBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/allocations', manage, validate({ params: idParams, body: allocBody }), async (req, res) => res.json({ data: await addAllocation(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/:id/allocations/:allocationId', manage, validate({ params: z.object({ id, allocationId: id }) }), async (req, res) =>
  res.json({ data: await removeAllocation(req.user, req.valid.params.id, req.valid.params.allocationId) }),
);
router.post('/:id/auto-allocate', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await autoAllocate(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
