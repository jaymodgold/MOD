import { prisma } from '../../../config/prisma.js';
import { AREAS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';
import { hasExtraDecimals, placesOf } from '../../../utils/places.js';
import { allocate, autoAllocateFixing, openGrams, propagateFixings, recomputeInvoice, refreshFixing } from '../invoices/valuation.js';

const INVOICE_TYPE = { buy: 'purchase', sell: 'sale' };
import { postSource } from '../ledger/posting.js';
import { lookup as lookupMetalRate } from '../rates/rates.service.js';

/*
 * Price fixing (A6.1). A fixing locks a rate for grams of a party's unfixed metal: buy fixings
 * go to purchase invoices, sell fixings to sale invoices, same party, metal and currency.
 * - Finance approves fixings made by Accounts; until then the fixing is pending and does nothing.
 * - Once open it is allocated to the oldest open invoices first; users can change allocations.
 * - Editable while pending or open with nothing allocated; otherwise cancel (Finance approval
 *   when allocated, unless Finance/Admin cancels). Cancelling releases the allocations.
 */
const MODULE = 'bullion';
const TABLE = 'bullion_fixing';
const s = (v) => (v == null ? null : v.toString());
const amountOf = (w, r, places = 2) => s(D(w).mul(r).toDecimalPlaces(places));

/** Rounds a fixing's amount saved before money followed the currency's Decimals; its invoices and the ledger follow (npm run recost). */
export async function roundFixingMoney(tx, user, fixingId) {
  const f = await tx.bullion_fixing.findUnique({ where: { id: fixingId } });
  if (!f || ['cancelled', 'rejected'].includes(f.status) || f.amount == null) return false;
  const places = await placesOf(tx, f.currency_code);
  if (!hasExtraDecimals(f.amount, places)) return false;
  const amount = amountOf(f.weight_g, f.rate_per_g, places);
  await tx.bullion_fixing.update({ where: { id: fixingId }, data: { amount, updated_at: new Date(), updated_by: user.id } });
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { fixing_id: fixingId }, select: { invoice_id: true } });
  for (const invoiceId of new Set(allocs.map((a) => a.invoice_id))) await recomputeInvoice(tx, user, invoiceId, 'fixing rounded', { check: false });
  await postSource(tx, user, 'fixing', fixingId);
  await writeAudit(tx, { userId: user.id, action: 'round_money', tableName: TABLE, recordId: fixingId, changes: { amount: { from: s(f.amount), to: amount } } });
  return true;
}

async function openApproval(db, id) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, action: true, status: true } });
}

async function checkParty(db, partyId, type) {
  const p = await db.party.findUnique({ where: { id: partyId }, select: { is_active: true, approval_status: true, party_type: true } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
  if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', 'This supplier/customer is not active.');
  const needs = type === 'buy' ? 'supplier' : 'customer';
  if (p.party_type !== 'both' && p.party_type !== needs) throw badRequest('PARTY_TYPE', `A ${type} fixing needs a ${needs}.`);
}

/** The day's rate to pre-fill: buy rate for a buy fixing, sell rate for a sell fixing. */
export async function suggestedRate({ metal, fixing_type, location_id, currency_code: wanted, rate_session }) {
  // A currency other than the office's has no office rate: use the company sheet in that currency.
  const office = wanted ? await prisma.location.findUnique({ where: { id: location_id }, select: { currency_code: true } }) : null;
  const other = wanted && office && wanted !== office.currency_code;
  const { rate, currency_code } = await lookupMetalRate(other ? { metal, currency_code: wanted, rate_session } : { metal, location_id, rate_session });
  if (!rate) return { currency_code, rate_per_g: null, metal_rate_id: null };
  const perGram = fixing_type === 'buy' ? rate.buy_per_gram : rate.sell_per_gram;
  return { currency_code, rate_per_g: s(D(perGram).toDecimalPlaces(8)), metal_rate_id: rate.id, rate_session: rate.rate_session, effective_at: rate.effective_at };
}

/** Makes an approved (or directly created) fixing count. */
async function open(tx, user, id, autoAllocate, allocations) {
  const fixing = await tx.bullion_fixing.update({ where: { id }, data: { status: 'open', approved_by: user.id, approved_at: new Date(), updated_by: user.id } });
  if (allocations?.length) {
    for (const a of allocations) await allocate(tx, user, await tx.bullion_fixing.findUnique({ where: { id: fixing.id } }), a.invoice_id, a.weight_g);
  } else if (autoAllocate) await autoAllocateFixing(tx, user, id);
  await refreshFixing(tx, user, id);
  await postSource(tx, user, 'fixing', id);
}

export async function create(user, body) {
  const { location_id: requested, auto_allocate, allocations, ...data } = body;
  if (!data.weight_type_id) Object.assign(data, { weight_type_id: null, rate_typed: null });
  const typed = allocations?.reduce((a, x) => a.plus(x.weight_g), D(0)) ?? D(0);
  if (typed.gt(data.weight_g)) throw badRequest('FIXING_EXCEEDED', `Allocations (${typed} g) are more than the fixing (${data.weight_g} g).`);
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    await checkParty(tx, data.party_id, data.fixing_type);
    if (data.weight_type_id) {
      // The rate was typed for a weight type: keep its grams and typed rate, and work the per-gram rate out of them.
      if (data.rate_typed == null) throw badRequest('RATE_TYPED_REQUIRED', 'Enter the rate for the weight type.');
      const w = await tx.weight_type.findUnique({ where: { id: data.weight_type_id } });
      if (!w) throw badRequest('BAD_REFERENCE', 'Weight type not found.');
      if (!w.is_active) throw badRequest('WEIGHT_TYPE_INACTIVE', `Weight type ${w.name} is not active.`);
      data.rate_weight_g = w.weight_g;
      data.rate_per_g = s(D(data.rate_typed).div(w.weight_g).toDecimalPlaces(8));
      if (!D(data.rate_per_g).gt(0)) throw badRequest('RATE_TOO_SMALL', 'The rate per gram is too small.');
    }
    const currency_code = data.currency_code ?? office.currency_code;
    await assertCurrency(tx, currency_code);
    const fixed_at = data.fixed_at ?? new Date();
    const fixing = await tx.bullion_fixing.create({
      data: {
        ...data,
        fixed_at,
        currency_code,
        location_id,
        fixing_no: await nextDocNo(tx, { docType: 'FX', locationId: location_id, at: fixed_at }),
        amount: amountOf(data.weight_g, data.rate_per_g, await placesOf(tx, currency_code)),
        allocated_weight_g: '0',
        status: 'pending',
        remarks: data.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });
    const request = await requestApproval(tx, user, {
      module: MODULE,
      tableName: TABLE,
      recordId: fixing.id,
      action: 'create',
      proposedChanges: { fixing_no: fixing.fixing_no, weight_g: data.weight_g, rate_per_g: data.rate_per_g, auto_allocate, ...(allocations?.length && { allocations }) },
      locationId: location_id,
      area: AREAS.MONEY,
    });
    if (!request) await open(tx, user, fixing.id, auto_allocate, allocations);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: fixing.id, changes: { fixing_no: fixing.fixing_no, ...data, approval: request ? 'pending' : 'none' } });
    return fixing.id;
  });
  return get(user, id);
}

async function load(db, user, id) {
  const f = await db.bullion_fixing.findUnique({ where: { id } });
  if (!f) throw notFound('Fixing not found.');
  assertOfficeAccess(user, MODULE, f.location_id, 'Fixing');
  return f;
}

export async function update(user, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await load(tx, user, id);
    const free = before.status === 'pending' || (before.status === 'open' && D(before.allocated_weight_g ?? 0).eq(0));
    if (!free) throw badRequest('FIXING_LOCKED', `This fixing is ${before.status}; remove its allocations or cancel it.`);
    const approval = await openApproval(tx, id);
    if (approval?.status === 'pending' && approval.action === 'cancel') throw conflict('APPROVAL_OPEN', 'This fixing is waiting for cancel approval.');
    if (data.party_id && data.party_id !== before.party_id) await checkParty(tx, data.party_id, before.fixing_type);
    const next = { ...data };
    // A new rate per gram typed by hand no longer belongs to a weight type.
    if (data.rate_per_g && before.weight_type_id && !D(data.rate_per_g).eq(before.rate_per_g)) Object.assign(next, { weight_type_id: null, rate_weight_g: null, rate_typed: null });
    if (data.weight_g || data.rate_per_g) next.amount = amountOf(data.weight_g ?? before.weight_g, data.rate_per_g ?? before.rate_per_g, await placesOf(tx, before.currency_code));
    const changes = diff(before, next);
    if (!Object.keys(changes).length) return;
    await tx.bullion_fixing.update({ where: { id }, data: { ...next, updated_at: new Date(), updated_by: user.id } });
    await postSource(tx, user, 'fixing', id);
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
  });
  return get(user, id);
}

export async function addAllocation(user, id, { invoice_id, weight_g }) {
  await prisma.$transaction(async (tx) => {
    const f = await load(tx, user, id);
    await allocate(tx, user, f, invoice_id, weight_g);
    await writeAudit(tx, { userId: user.id, action: 'allocate', tableName: TABLE, recordId: id, changes: { invoice_id, weight_g } });
  });
  return get(user, id);
}

export async function autoAllocate(user, id) {
  await prisma.$transaction(async (tx) => {
    await load(tx, user, id);
    const done = await autoAllocateFixing(tx, user, id);
    await writeAudit(tx, { userId: user.id, action: 'auto_allocate', tableName: TABLE, recordId: id, changes: { weight_g: s(done) } });
  });
  return get(user, id);
}

export async function removeAllocation(user, id, allocId) {
  await prisma.$transaction(async (tx) => {
    const f = await load(tx, user, id);
    if (!['open', 'partly_allocated', 'allocated'].includes(f.status)) throw badRequest('FIXING_STATUS', `This fixing is ${f.status}.`);
    if (await openApproval(tx, id)) throw conflict('APPROVAL_OPEN', 'This fixing is waiting for approval.');
    const a = await tx.bullion_fixing_allocation.findFirst({ where: { id: allocId, fixing_id: id } });
    if (!a) throw notFound('Allocation not found.');
    await tx.bullion_fixing_allocation.delete({ where: { id: allocId } });
    await recomputeInvoice(tx, user, a.invoice_id);
    await refreshFixing(tx, user, id);
    await propagateFixings(tx, user, [id], a.invoice_id); // the grams left on this fixing may now be its last allocation
    await writeAudit(tx, { userId: user.id, action: 'remove_allocation', tableName: TABLE, recordId: id, changes: { invoice_id: a.invoice_id, weight_g: s(a.weight_g) } });
  });
  return get(user, id);
}

async function cancelEffects(tx, user, id, status, reason) {
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { fixing_id: id } });
  await tx.bullion_fixing_allocation.deleteMany({ where: { fixing_id: id } });
  for (const invoiceId of new Set(allocs.map((a) => a.invoice_id))) await recomputeInvoice(tx, user, invoiceId);
  await tx.bullion_fixing.update({ where: { id }, data: { status, allocated_weight_g: '0', updated_at: new Date(), updated_by: user.id } });
  await postSource(tx, user, 'fixing', id);
  await writeAudit(tx, { userId: user.id, action: status === 'rejected' ? 'reject' : 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
}

/** An approved fixing goes back to waiting: its allocations are released (the invoices are worked out again) and it stops counting. */
async function unopen(tx, user, id) {
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { fixing_id: id } });
  await tx.bullion_fixing_allocation.deleteMany({ where: { fixing_id: id } });
  for (const invoiceId of new Set(allocs.map((a) => a.invoice_id))) await recomputeInvoice(tx, user, invoiceId);
  await tx.bullion_fixing.update({ where: { id }, data: { status: 'pending', allocated_weight_g: '0', approved_by: null, approved_at: null, updated_at: new Date(), updated_by: user.id } });
  await postSource(tx, user, 'fixing', id);
}

/** Returns { fixing, pending }. */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const f = await load(tx, user, id);
    if (['cancelled', 'rejected'].includes(f.status)) throw badRequest('FIXING_STATUS', `This fixing is ${f.status}.`);
    const approval = await openApproval(tx, id);
    if (approval?.action === 'cancel') throw conflict('APPROVAL_OPEN', 'This fixing is already waiting for cancel approval.');
    if (approval) {
      // Still waiting to be approved: withdraw the request and cancel.
      await tx.approval_request.update({ where: { id: approval.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
      await cancelEffects(tx, user, id, 'cancelled', reason);
      return false;
    }
    if (D(f.allocated_weight_g ?? 0).gt(0)) {
      const request = await requestApproval(tx, user, {
        module: MODULE,
        tableName: TABLE,
        recordId: id,
        action: 'cancel',
        proposedChanges: { reason },
        locationId: f.location_id,
        area: AREAS.MONEY,
      });
      if (request) return true;
    }
    await cancelEffects(tx, user, id, 'cancelled', reason);
    return false;
  });
  return { fixing: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: async (tx, request, actor) => {
    if (request.action === 'create') return open(tx, actor, request.record_id, request.proposed_changes?.auto_allocate !== false, request.proposed_changes?.allocations);
    if (request.action === 'cancel') return cancelEffects(tx, actor, request.record_id, 'cancelled', request.proposed_changes?.reason);
  },
  reject: async (tx, request, actor) => {
    if (request.action === 'create') await cancelEffects(tx, actor, request.record_id, 'rejected', request.decision_note);
  },
  cancel: async (tx, request, actor) => {
    if (request.action === 'create') await cancelEffects(tx, actor, request.record_id, 'cancelled', request.decision_note);
  },
  // Taking a decision back. Rejected: the fixing waits again (a rejected cancel request changed nothing). Approved: the fixing
  // goes back to waiting and its allocations are released (it is allocated again when approved); an approved cancellation is
  // undone by opening the fixing again (allocated oldest invoices first, as a new one).
  canReopen: async (db, request) => {
    const f = await db.bullion_fixing.findUnique({ where: { id: request.record_id }, select: { status: true } });
    if (!f) return false;
    const counting = ['open', 'partly_allocated', 'allocated'].includes(f.status);
    if (request.status === 'approved') return request.action === 'create' ? counting : request.action === 'cancel' && f.status === 'cancelled';
    return request.action === 'cancel' ? counting : f.status === 'rejected';
  },
  reopen: async (tx, request, actor) => {
    if (request.action === 'create') await tx.bullion_fixing.updateMany({ where: { id: request.record_id, status: 'rejected' }, data: { status: 'pending', updated_by: actor.id } });
  },
  reopenApproved: async (tx, request, actor) => {
    if (request.action === 'create') return unopen(tx, actor, request.record_id);
    if (request.action === 'cancel') return open(tx, actor, request.record_id, true);
  },
});

// ---------------------------------------------------------------------------------------------
// Reading

const select = {
  id: true,
  fixing_no: true,
  metal: true,
  fixing_type: true,
  fixed_at: true,
  weight_g: true,
  rate_per_g: true,
  weight_type_id: true,
  rate_weight_g: true,
  rate_typed: true,
  weight_type: { select: { id: true, name: true } },
  metal_rate_id: true,
  currency_code: true,
  amount: true,
  allocated_weight_g: true,
  status: true,
  approved_at: true,
  remarks: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true, address: true, city: true, country: true, phone: true } },
  party: { select: { id: true, party_code: true, name: true } },
  user_bullion_fixing_created_byTouser: { select: { first_name: true, last_name: true } },
};

const present = ({ user_bullion_fixing_created_byTouser: created_by, ...f }) => ({ ...f, rate_weight_g: s(f.rate_weight_g), rate_typed: s(f.rate_typed), created_by, free_weight_g: s(D(f.weight_g).minus(f.allocated_weight_g ?? 0)) });

/** The party's open unfixed invoices a fixing can go to, oldest first, with their open grams. */
export async function openInvoices(user, { party_id, metal, fixing_type, location_id, currency_code }) {
  const rows = await prisma.bullion_invoice.findMany({
    where: {
      ...officeWhere(user, MODULE),
      ...(location_id && { location_id }),
      ...(currency_code && { currency_code }),
      party_id,
      metal,
      invoice_type: INVOICE_TYPE[fixing_type],
      pricing_type: 'unfixed',
      status: { not: 'cancelled' },
      fixing_status: { in: ['unfixed', 'partly_fixed'] },
    },
    select: { id: true, invoice_no: true, invoice_date: true, currency_code: true, total_fine_weight_g: true, fixed_weight_g: true, metal_settled_weight_g: true, fixing_status: true },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  return rows
    .map((inv) => ({ ...inv, total_fine_weight_g: s(inv.total_fine_weight_g), fixed_weight_g: s(inv.fixed_weight_g ?? 0), metal_settled_weight_g: s(inv.metal_settled_weight_g ?? 0), open_g: s(openGrams(inv)) }))
    .filter((inv) => Number(inv.open_g) > 0);
}

export async function get(user, id) {
  const row = await prisma.bullion_fixing.findUnique({
    where: { id },
    select: {
      ...select,
      bullion_fixing_allocation: {
        orderBy: { id: 'asc' },
        select: { id: true, weight_g: true, amount: true, allocated_at: true, bullion_invoice: { select: { id: true, invoice_no: true, invoice_date: true, fixing_status: true, currency_code: true, total_fine_weight_g: true, fixed_weight_g: true } } },
      },
    },
  });
  if (!row) throw notFound('Fixing not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Fixing');
  const { bullion_fixing_allocation: allocs, ...f } = row;
  return {
    ...present(f),
    allocations: allocs.map(({ bullion_invoice: invoice, ...a }) => ({ ...a, invoice })),
    approval_request: await openApproval(prisma, id),
  };
}

export async function list(user, q) {
  const { search, from, to, page, page_size, invoice_id, ...filters } = q;
  const where = {
    AND: [
      officeWhere(user, MODULE),
      invoice_id ? { bullion_fixing_allocation: { some: { invoice_id } } } : {},
      ...Object.entries(filters)
        .filter(([, v]) => v != null)
        .map(([k, v]) => ({ [k]: v })),
      from || to ? { fixed_at: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
      search ? { OR: [{ fixing_no: { contains: search, mode: 'insensitive' } }, { party: { name: { contains: search, mode: 'insensitive' } } }] } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_fixing.count({ where }),
    prisma.bullion_fixing.findMany({ where, select, orderBy: [{ fixed_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}
