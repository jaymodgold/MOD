// Jewellery payments (A13.1: money in). Customer receipts count at once (approved on save), taken
// by Sales, the Sales Manager, Accounts, Finance and Admin of the office.
// - Method → account type: cash → cash, bank transfer / cheque → bank, mobile money → mobile
//   money, card → card. The payment's currency is its account's.
// - Allocations: invoices (final, money owed = total - old gold - paid), orders (advances; moved
//   to the order's invoice when billed) and repairs (ready or delivered). Same customer and
//   currency; never above what is owed. Without allocations a saved customer's receipt goes to
//   their oldest open invoices, then repairs; the rest is an advance. A walk-in's receipt must
//   name its documents and be fully allocated.
// - Allocations can be added or removed later. Cancelling: Finance and Admin at once; others ask
//   Finance. A cancelled payment's allocations stop counting.
// - Ledger: a saved customer is credited the amount.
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
import { refreshTarget, returnedOn } from './paid.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_payment';
const ACCOUNT_FOR = { cash: 'cash', bank_transfer: 'bank', cheque: 'bank', mobile_money: 'mobile_money', card: 'card' };
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);

// Room counts waiting payments too, so two payments cannot pay the same amount.
const counted = { jewellery_payment: { status: { in: ['approved', 'pending'] } } };
export async function allocatedTo(tx, where, exceptId) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { ...where, ...counted, ...(exceptId && { id: { not: exceptId } }) }, _sum: { amount: true } });
  return D(r._sum.amount ?? 0);
}

/** The document an allocation points at, checked against the payment; returns what is still owed. */
async function room(tx, p, a) {
  const same = (party, what) => {
    if ((party ?? null) !== (p.party_id ?? null)) throw badRequest('OTHER_CUSTOMER', `This ${what} is for another ${p.direction === 'in' ? 'customer' : 'party'}.`);
  };
  const isOut = Boolean(a.purchase_id || a.old_gold_id || a.sale_return_id);
  if (isOut !== (p.direction === 'out')) throw badRequest('WRONG_DIRECTION', p.direction === 'in' ? 'Money in pays invoices, orders and repairs.' : 'Money out pays purchases, old gold buys and refunds.');
  const ccy = (c, what) => {
    if (c !== p.currency_code) throw badRequest('OTHER_CURRENCY', `The ${what} is in ${c}.`);
  };
  if (a.purchase_id) {
    const pu = await tx.jewellery_purchase.findUnique({ where: { id: a.purchase_id } });
    if (!pu || pu.status !== 'approved') throw badRequest('BAD_REFERENCE', 'Purchase not found or not approved.');
    same(pu.party_id, 'purchase');
    ccy(pu.currency_code, 'purchase');
    return D(pu.total_amount ?? 0).minus(await allocatedTo(tx, { purchase_id: pu.id }));
  }
  if (a.old_gold_id) {
    const og = await tx.jewellery_old_gold.findUnique({ where: { id: a.old_gold_id } });
    if (!og || og.transaction_type !== 'buy' || og.status !== 'approved') throw badRequest('BAD_REFERENCE', 'Old gold buy not found or not approved.');
    same(og.party_id, 'old gold buy');
    ccy(og.currency_code, 'old gold buy');
    return D(og.total_value ?? 0).minus(await allocatedTo(tx, { old_gold_id: og.id }));
  }
  if (a.sale_return_id) {
    const r = await tx.jewellery_sale_return.findUnique({ where: { id: a.sale_return_id } });
    if (!r || !['approved', 'completed'].includes(r.status) || r.refund_type !== 'refund') throw badRequest('BAD_REFERENCE', 'Return not found, not approved or kept as credit.');
    same(r.party_id, 'return');
    ccy(r.currency_code, 'return');
    return D(r.refund_amount ?? 0).minus(await allocatedTo(tx, { sale_return_id: r.id }));
  }
  if (a.invoice_id) {
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: a.invoice_id } });
    if (!inv || inv.status !== 'final') throw badRequest('BAD_REFERENCE', 'Invoice not found or not final.');
    same(inv.party_id, 'invoice');
    if (inv.currency_code !== p.currency_code) throw badRequest('OTHER_CURRENCY', `The invoice is in ${inv.currency_code}.`);
    const viaOrder = inv.order_id ? await allocatedTo(tx, { order_id: inv.order_id }) : D(0);
    return D(inv.total_amount ?? 0).minus(inv.old_gold_amount ?? 0).minus(await returnedOn(tx, inv.id)).minus(viaOrder).minus(await allocatedTo(tx, { invoice_id: inv.id }));
  }
  if (a.order_id) {
    const o = await tx.jewellery_order.findUnique({ where: { id: a.order_id } });
    if (!o || !['ordered', 'sent', 'received'].includes(o.status)) throw badRequest('ORDER_STATUS', 'Advances are for an order not yet billed.');
    same(o.party_id, 'order');
    if (o.currency_code !== p.currency_code) throw badRequest('OTHER_CURRENCY', `The order is in ${o.currency_code}.`);
    return o.estimated_amount == null ? D('1e15') : D(o.estimated_amount).minus(await allocatedTo(tx, { order_id: o.id }));
  }
  const r = await tx.jewellery_repair.findUnique({ where: { id: a.repair_id }, include: { location: { select: { currency_code: true } } } });
  if (!r || !['ready', 'delivered'].includes(r.status)) throw badRequest('REPAIR_STATUS', 'A repair is paid once it is ready.');
  same(r.party_id, 'repair');
  if (r.location.currency_code !== p.currency_code) throw badRequest('OTHER_CURRENCY', `The repair is in ${r.location.currency_code}.`);
  return D(r.total_amount ?? 0).minus(await allocatedTo(tx, { repair_id: r.id }));
}

async function unallocated(tx, p) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { payment_id: p.id }, _sum: { amount: true } });
  return D(p.amount).minus(r._sum.amount ?? 0);
}

async function addAllocation(tx, user, p, a) {
  const amount = money(a.amount);
  if (amount.lte(0)) throw badRequest('AMOUNT', 'The allocation must be more than 0.');
  if (amount.gt(await unallocated(tx, p))) throw badRequest('PAYMENT_SHORT', 'The payment has not that much left to allocate.');
  const owed = await room(tx, p, a);
  if (amount.gt(owed)) throw badRequest('ABOVE_OWED', `Only ${owed.lt(0) ? 0 : owed} is owed.`);
  const row = await tx.jewellery_payment_allocation.create({
    data: {
      payment_id: p.id, invoice_id: a.invoice_id ?? null, order_id: a.order_id ?? null, repair_id: a.repair_id ?? null,
      purchase_id: a.purchase_id ?? null, old_gold_id: a.old_gold_id ?? null, sale_return_id: a.sale_return_id ?? null,
      amount: s(amount), document_amount: s(amount), allocated_at: new Date(), created_by: user.id, updated_by: user.id,
    },
  });
  await refreshTarget(tx, row);
  return row;
}

/** A saved customer's oldest open invoices, then ready repairs, in the payment's currency. */
async function autoAllocate(tx, user, p) {
  let left = await unallocated(tx, p);
  const open = { in: ['unpaid', 'partly_paid'] };
  let targets;
  if (p.direction === 'in') {
    const invoices = await tx.jewellery_invoice.findMany({ where: { party_id: p.party_id, status: 'final', currency_code: p.currency_code, payment_status: open }, orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }] });
    const repairs = await tx.jewellery_repair.findMany({ where: { party_id: p.party_id, status: { in: ['ready', 'delivered'] }, payment_status: open }, orderBy: [{ received_at: 'asc' }, { id: 'asc' }] });
    targets = [...invoices.map((i) => ({ invoice_id: i.id })), ...repairs.map((r) => ({ repair_id: r.id }))];
  } else {
    const purchases = await tx.jewellery_purchase.findMany({ where: { party_id: p.party_id, status: 'approved', currency_code: p.currency_code, payment_status: open }, orderBy: [{ purchase_date: 'asc' }, { id: 'asc' }] });
    const golds = await tx.jewellery_old_gold.findMany({ where: { party_id: p.party_id, transaction_type: 'buy', status: 'approved', currency_code: p.currency_code, payment_status: open }, orderBy: [{ received_at: 'asc' }, { id: 'asc' }] });
    const returns = await tx.jewellery_sale_return.findMany({ where: { party_id: p.party_id, status: 'approved', refund_type: 'refund', currency_code: p.currency_code }, orderBy: [{ return_date: 'asc' }, { id: 'asc' }] });
    targets = [...purchases.map((x) => ({ purchase_id: x.id })), ...golds.map((x) => ({ old_gold_id: x.id })), ...returns.map((x) => ({ sale_return_id: x.id }))];
  }
  for (const t of targets) {
    if (left.lte(0)) break;
    let owed;
    try {
      owed = await room(tx, p, t);
    } catch {
      continue; // another currency
    }
    if (owed.lte(0)) continue;
    const amount = owed.lt(left) ? owed : left;
    await addAllocation(tx, user, p, { ...t, amount: s(amount) });
    left = left.minus(amount);
  }
}

/** Accounts, Finance and Admin pay out (Sales only take money in). */
export const payer = (user) => rolesIn(user, MODULE).some((c) => [ROLES.ACCOUNTS, ROLES.FINANCE_MANAGER, ROLES.ADMIN].includes(c));

/** In: a customer or a walk-in. Out: a party, an agent (commission, not allocated) or a walk-in. */
export async function payee(tx, direction, h, allocations) {
  if ([h.party_id, h.agent_id, h.walk_in_name].filter(Boolean).length !== 1) throw badRequest('PAYEE', 'Choose one party, agent or walk-in name.');
  if (h.agent_id) {
    if (direction === 'in') throw badRequest('PAYEE', 'Agents are paid, not paying.');
    if (allocations?.length) throw badRequest('AGENT_NOT_ALLOCATED', 'Agent payments are not allocated.');
    const agent = await tx.agent.findUnique({ where: { id: h.agent_id } });
    if (!agent?.is_active) throw badRequest('BAD_REFERENCE', 'Agent not found or inactive.');
  } else if (h.party_id) {
    const party = await tx.party.findUnique({ where: { id: h.party_id }, select: { is_active: true, party_type: true } });
    if (!party?.is_active || (direction === 'in' && !['customer', 'both'].includes(party.party_type))) throw badRequest('BAD_REFERENCE', 'Party not found or inactive.');
  } else if (!allocations?.length) {
    throw badRequest('WALK_IN_ALLOCATE', "A walk-in's payment must name what it pays.");
  }
}

/** Money in counts at once; money out waits for Finance (Finance's and Admin's count at once). */
export async function submit(tx, user, p) {
  const request = p.direction === 'in' ? null : await requestApproval(tx, user, {
    module: MODULE, tableName: TABLE, recordId: p.id, action: 'create', proposedChanges: { payment_no: p.payment_no, amount: s(p.amount), method: p.method },
    locationId: p.location_id, area: AREAS.MONEY,
  });
  if (!request) await approveTx(tx, user, p.id);
}

const afterApprove = [];
/** Lets metal payments move their stock when approved. */
export const onApprove = (fn) => afterApprove.push(fn);

async function approveTx(tx, actor, id) {
  const p = await tx.jewellery_payment.update({ where: { id }, data: { status: 'approved', approved_by: actor.id, approved_at: new Date(), updated_at: new Date(), updated_by: actor.id }, include: { jewellery_payment_allocation: true } });
  for (const fn of afterApprove) await fn(tx, actor, p);
  for (const a of p.jewellery_payment_allocation) await refreshTarget(tx, a);
  await postSource(tx, actor, 'payment', id);
}

const afterDrop = [];
/** Lets metal payments release their stock when rejected or cancelled while waiting. */
export const onDrop = (fn) => afterDrop.push(fn);

async function dropTx(tx, actor, id, status, reason) {
  const p = await tx.jewellery_payment.update({ where: { id }, data: { status, remarks: reason ?? undefined, updated_at: new Date(), updated_by: actor.id }, include: { jewellery_payment_allocation: true } });
  for (const fn of afterDrop) await fn(tx, actor, p);
  for (const a of p.jewellery_payment_allocation) await refreshTarget(tx, a);
}

export async function create(user, body) {
  const { allocations, location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const account = await tx.jewellery_account.findUnique({ where: { id: h.account_id } });
    if (!account?.is_active || account.location_id !== location_id) throw badRequest('BAD_REFERENCE', 'Account not found in this office.');
    if (account.account_type !== ACCOUNT_FOR[h.method]) throw badRequest('ACCOUNT_TYPE', `A ${h.method.replace('_', ' ')} payment goes to a ${ACCOUNT_FOR[h.method].replace('_', ' ')} account.`);
    const direction = h.direction ?? 'in';
    if (direction === 'out' && !payer(user)) throw forbidden('Accounts, Finance and Admin pay out.');
    await payee(tx, direction, h, allocations);
    const paid_at = h.paid_at ?? new Date();
    const p = await tx.jewellery_payment.create({
      data: {
        payment_no: await nextDocNo(tx, { docType: direction === 'in' ? 'JRV' : 'JPV', locationId: location_id, at: paid_at }),
        direction, method: h.method, party_id: h.party_id ?? null, agent_id: h.agent_id ?? null, walk_in_name: h.party_id || h.agent_id ? null : h.walk_in_name,
        location_id, account_id: account.id, currency_code: account.currency_code, amount: h.amount, bank_name: h.bank_name ?? null, reference_no: h.reference_no ?? null,
        paid_at, status: 'pending', remarks: h.remarks ?? null, created_by: user.id, updated_by: user.id,
      },
    });
    if (!h.agent_id) {
      if (allocations?.length) for (const a of allocations) await addAllocation(tx, user, p, a);
      else await autoAllocate(tx, user, p);
      if (!h.party_id && (await unallocated(tx, p)).gt(0)) throw badRequest('WALK_IN_ALLOCATE', "A walk-in's payment must be fully allocated.");
    }
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: p.id, changes: { payment_no: p.payment_no, direction, amount: h.amount, method: h.method } });
    await submit(tx, user, p);
    return p.id;
  });
  return get(user, id);
}

async function loadLive(tx, user, id) {
  const p = await tx.jewellery_payment.findUnique({ where: { id } });
  if (!p) throw notFound('Payment not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Payment');
  if (p.status !== 'approved') throw badRequest('PAYMENT_STATUS', `This payment is ${p.status}.`);
  return p;
}

export async function allocate(user, id, body) {
  await prisma.$transaction(async (tx) => addAllocation(tx, user, await loadLive(tx, user, id), body));
  return get(user, id);
}

export async function removeAllocation(user, id, allocationId) {
  await prisma.$transaction(async (tx) => {
    const p = await loadLive(tx, user, id);
    const a = await tx.jewellery_payment_allocation.findUnique({ where: { id: allocationId } });
    if (!a || a.payment_id !== p.id) throw notFound('Allocation not found.');
    if (!p.party_id) throw badRequest('WALK_IN_ALLOCATE', "A walk-in's payment stays allocated; cancel it instead.");
    await tx.jewellery_payment_allocation.delete({ where: { id: a.id } });
    await refreshTarget(tx, a);
  });
  return get(user, id);
}

async function cancelTx(tx, actor, id, reason) {
  const p = await tx.jewellery_payment.findUnique({ where: { id }, include: { jewellery_payment_allocation: true } });
  if (p.status !== 'approved') throw badRequest('PAYMENT_STATUS', `This payment is ${p.status}.`);
  if (p.method === 'metal') throw badRequest('METAL_FINAL', 'An approved metal payment is not cancelled; make a metal payment the other way.');
  await tx.jewellery_payment.update({ where: { id }, data: { status: 'cancelled', remarks: reason ?? p.remarks, updated_at: new Date(), updated_by: actor.id } });
  for (const a of p.jewellery_payment_allocation) await refreshTarget(tx, a);
  await postSource(tx, actor, 'payment', id);
  await writeAudit(tx, { userId: actor.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => (request.action === 'cancel' ? cancelTx(tx, actor, request.record_id, request.proposed_changes?.reason) : approveTx(tx, actor, request.record_id)),
  reject: (tx, request, actor) => (request.action === 'cancel' ? null : dropTx(tx, actor, request.record_id, 'rejected')),
  cancel: (tx, request, actor) => (request.action === 'cancel' ? null : dropTx(tx, actor, request.record_id, 'cancelled')),
});

/** Waiting: cancelled at once. Approved: Finance and Admin at once; anyone else asks Finance. */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const waiting = await tx.jewellery_payment.findUnique({ where: { id } });
    if (waiting?.status === 'pending') {
      assertOfficeAccess(user, MODULE, waiting.location_id, 'Payment');
      await tx.approval_request.updateMany({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
      await dropTx(tx, user, id, 'cancelled', reason);
      return false;
    }
    const p = await loadLive(tx, user, id);
    if (await tx.approval_request.count({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } } })) throw conflict('APPROVAL_OPEN', 'This payment is already waiting for Finance.');
    const request = await requestApproval(tx, user, {
      module: MODULE, tableName: TABLE, recordId: id, action: 'cancel', proposedChanges: { payment_no: p.payment_no, amount: s(p.amount), reason },
      locationId: p.location_id, area: AREAS.MONEY,
    });
    if (!request) await cancelTx(tx, user, id, reason);
    return Boolean(request);
  });
  return { payment: await get(user, id), pending };
}

export async function get(user, id) {
  const p = await prisma.jewellery_payment.findUnique({
    where: { id },
    include: { jewellery_payment_allocation: { orderBy: { id: 'asc' } }, party: { select: { id: true, name: true } }, jewellery_account: { select: { id: true, account_code: true, name: true } } },
  });
  if (!p) throw notFound('Payment not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Payment');
  const { jewellery_payment_allocation: allocations, jewellery_account: account, ...rest } = p;
  const used = allocations.reduce((t, a) => t.plus(a.amount ?? 0), D(0));
  if (p.method === 'metal') rest.unallocated_g = s(D(p.metal_fine_weight_g ?? 0).minus(allocations.reduce((t, a) => t.plus(a.weight_g ?? 0), D(0))));
  const approval = await prisma.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true, action: true } });
  return { ...rest, account, allocations, unallocated: s(D(p.amount ?? 0).minus(used)), approval_request: approval };
}

export async function list(user, { search, status, direction, method, party_id, account_id, from, to, page, page_size }) {
  const where = {
    ...officeWhere(user, MODULE),
    ...(status && { status }),
    ...(direction && { direction }),
    ...(method && { method }),
    ...(party_id && { party_id }),
    ...(account_id && { account_id }),
    ...((from || to) && { paid_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { OR: [{ payment_no: { contains: search, mode: 'insensitive' } }, { walk_in_name: { contains: search, mode: 'insensitive' } }, { reference_no: { contains: search } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_payment.count({ where }),
    prisma.jewellery_payment.findMany({ where, include: { party: { select: { id: true, name: true } } }, orderBy: [{ paid_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const id = z.coerce.number().int().positive();
const positive = decimal({ places: 2 }).refine((v) => Number(v) > 0, 'More than 0.');
const TARGETS = ['invoice_id', 'order_id', 'repair_id', 'purchase_id', 'old_gold_id', 'sale_return_id'];
const target = z
  .object({ ...Object.fromEntries(TARGETS.map((k) => [k, id.optional()])), amount: positive })
  .refine((a) => TARGETS.filter((k) => a[k]).length === 1, 'Choose one document.');
const createBody = z.object({
  location_id: id.optional(),
  direction: z.enum(['in', 'out']).optional(), // default in
  agent_id: id.nullish(), // out: agent commission
  method: z.enum(['cash', 'bank_transfer', 'cheque', 'mobile_money', 'card']),
  account_id: id,
  party_id: id.nullish(),
  walk_in_name: optionalText(200),
  amount: positive,
  paid_at: z.coerce.date().optional(),
  bank_name: optionalText(200),
  reference_no: optionalText(100),
  remarks: optionalText(1000),
  allocations: z.array(target).max(100).optional(), // empty → oldest open first
});
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  direction: z.enum(['in', 'out']).optional(),
  method: z.enum(['cash', 'bank_transfer', 'cheque', 'mobile_money', 'card', 'metal']).optional(),
  party_id: id.optional(),
  account_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_PAYMENT_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_PAYMENT_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/allocations', manage, validate({ params: idParams, body: target }), async (req, res) => res.json({ data: await allocate(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/:id/allocations/:allocationId', manage, validate({ params: z.object({ id, allocationId: id }) }), async (req, res) =>
  res.json({ data: await removeAllocation(req.user, req.valid.params.id, req.valid.params.allocationId) }),
);
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
