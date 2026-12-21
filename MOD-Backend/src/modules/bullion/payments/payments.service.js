import { prisma } from '../../../config/prisma.js';
import { AREAS, isAdmin, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { lookupPartyRate } from '../party-rates/party-rates.js';
import { postSource } from '../ledger/posting.js';
import { hasExtraDecimals, placesOf } from '../../../utils/places.js';
import { allocatedToInvoice, recomputeInvoice, refreshInvoicePayment, totalKnown } from '../invoices/valuation.js';
import { metalAllocation, metalCandidates, metalFields, metalRoom, metalStatus, metalStock, metalUnallocated } from './metal.js';

/*
 * Bullion payments: money (A6.2) and metal (A8.3, see metal.js).
 * - Every payment by Accounts waits for Finance; Finance and Admin's count at once. A payment
 *   with an allocation outside an unfixed purchase's limit always goes to Finance.
 * - A payment counts (account balance, invoice paid amount) only once approved.
 * - Allocated to the party's oldest open invoices first, unless allocations are sent; what is
 *   left is an advance. Money in goes to sale invoices, money out to purchase invoices; money
 *   back on an overpaid invoice of the other kind is a refund (B4.1).
 */
const MODULE = 'bullion';
const TABLE = 'bullion_payment';
const s = (v) => (v == null ? null : v.toString());
const money = (v, places = 2) => D(v).toDecimalPlaces(places);
const ACCOUNT_FOR = { cash: 'cash', bank_transfer: 'bank', cheque: 'bank', mobile_money: 'mobile_money' };
const INVOICE_FOR = { in: 'sale', out: 'purchase' };

const isFinance = (user) => isAdmin(user) || rolesIn(user, MODULE).includes(ROLES.FINANCE_MANAGER);

async function openApproval(db, id) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, action: true, status: true } });
}

// ---------------------------------------------------------------------------------------------
// Allocations

/**
 * Payment currency → invoice currency, through the rates to the base currency: the party's own rate
 * for each currency when it has one (B23), else the company's same-day rate.
 */
async function exchangeRate(tx, from, to, at, typed, partyId) {
  if (from === to) return D(1);
  if (typed != null) return D(typed);
  const [a, b] = await Promise.all([lookupPartyRate({ party_id: partyId, currency_code: from, at }, tx), lookupPartyRate({ party_id: partyId, currency_code: to, at }, tx)]);
  if (a.rate_to_base == null || b.rate_to_base == null) {
    throw badRequest('EXCHANGE_RATE_REQUIRED', `No ${from}/${to} rate for this party or for the day; enter the exchange rate.`);
  }
  return D(a.rate_to_base).div(b.rate_to_base).toDecimalPlaces(18);
}

/** Open room on an invoice: up to its total when known, else up to its payment limit. */
function room(inv, already) {
  const cap = totalKnown(inv) ? inv.total_amount : inv.payment_limit_amount;
  return cap == null ? D(0) : D(cap).minus(already);
}

/** Works out one allocation; `exceeds` = it takes an unfixed purchase above its limit. */
async function prepare(tx, payment, { invoice_id, amount, exchange_rate }) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoice_id } });
  if (!inv || inv.status === 'cancelled') throw badRequest('BAD_REFERENCE', 'Invoice not found or cancelled.');
  if (inv.party_id !== payment.party_id) throw badRequest('INVOICE_MISMATCH', `Invoice ${inv.invoice_no} is not of this supplier/customer.`);
  if (payment.currency_code && hasExtraDecimals(amount, await placesOf(tx, payment.currency_code))) {
    throw badRequest('AMOUNT_DECIMALS', `${payment.currency_code} amounts have fewer decimals: ${amount} is not a possible amount.`);
  }
  const refund = inv.invoice_type !== INVOICE_FOR[payment.direction];
  const rate = await exchangeRate(tx, payment.currency_code, inv.currency_code, payment.paid_at, exchange_rate, payment.party_id);
  const invoice_amount = money(D(amount).mul(rate), await placesOf(tx, inv.currency_code));
  const already = await allocatedToInvoice(tx, invoice_id);
  if (refund) {
    // Money back on an overpaid invoice (B4.1): e.g. the supplier repays a negative relicat.
    const over = totalKnown(inv) && inv.total_amount != null ? already.minus(inv.total_amount) : D(0);
    if (over.lte(0)) {
      throw badRequest('INVOICE_MISMATCH', `Invoice ${inv.invoice_no} is not a ${INVOICE_FOR[payment.direction]} and is not overpaid; nothing can be refunded on it.`);
    }
    if (invoice_amount.gt(over)) throw badRequest('REFUND_ABOVE_OVERPAID', `Invoice ${inv.invoice_no} is overpaid by ${over}; the refund cannot be more.`);
    return { inv, exceeds: false, data: { invoice_id, amount: s(amount), exchange_rate: s(rate), invoice_amount: s(invoice_amount), exceeds_limit: false } };
  }
  const exceeds =
    !totalKnown(inv) && inv.invoice_type === 'purchase' && inv.payment_limit_amount != null && already.plus(invoice_amount).gt(inv.payment_limit_amount);
  return { inv, exceeds, data: { invoice_id, amount: s(amount), exchange_rate: s(rate), invoice_amount: s(invoice_amount), exceeds_limit: exceeds } };
}

async function unallocated(tx, payment) {
  const sum = await tx.bullion_payment_allocation.aggregate({ where: { payment_id: payment.id }, _sum: { amount: true } });
  return D(payment.amount).minus(sum._sum.amount ?? 0);
}

async function addAllocationTx(tx, user, payment, body) {
  if (payment.method === 'metal') {
    const free = await metalUnallocated(tx, payment);
    if (body.weight_g != null && D(body.weight_g).gt(free)) throw badRequest('ALLOCATION_ABOVE_PAYMENT', `Only ${free} g of this payment are unallocated.`);
    const data = await metalAllocation(tx, payment, body);
    await tx.bullion_payment_allocation.create({ data: { payment_id: payment.id, ...data, allocated_at: new Date(), created_by: user.id, updated_by: user.id } });
    return { exceeds: false };
  }
  if (body.amount == null) throw badRequest('AMOUNT_REQUIRED', 'Enter the amount to allocate.');
  const free = await unallocated(tx, payment);
  if (D(body.amount).gt(free)) throw badRequest('ALLOCATION_ABOVE_PAYMENT', `Only ${free} of this payment is unallocated.`);
  const p = await prepare(tx, payment, body);
  await tx.bullion_payment_allocation.create({ data: { payment_id: payment.id, ...p.data, allocated_at: new Date(), created_by: user.id, updated_by: user.id } });
  return p;
}

/** Oldest open invoices of the party in the payment's currency, never above their room. */
async function autoAllocate(tx, user, payment) {
  if (payment.method === 'metal') {
    let grams = await metalUnallocated(tx, payment);
    for (const inv of await metalCandidates(tx, payment)) {
      if (grams.lte(0)) break;
      const r = await metalRoom(tx, inv);
      const w = r.lt(grams) ? r : grams;
      if (w.lte(0)) continue;
      await addAllocationTx(tx, user, payment, { invoice_id: inv.id, weight_g: s(w) });
      grams = grams.minus(w);
    }
    return;
  }
  let free = await unallocated(tx, payment);
  const invoices = await tx.bullion_invoice.findMany({
    where: {
      party_id: payment.party_id,
      invoice_type: INVOICE_FOR[payment.direction],
      currency_code: payment.currency_code,
      status: { not: 'cancelled' },
      payment_status: { in: ['unpaid', 'partly_paid'] },
    },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  for (const inv of invoices) {
    if (free.lte(0)) break;
    const r = room(inv, await allocatedToInvoice(tx, inv.id));
    const amount = r.lt(free) ? r : free;
    if (amount.lte(0)) continue;
    await addAllocationTx(tx, user, payment, { invoice_id: inv.id, amount: s(amount) });
    free = free.minus(amount);
  }
  // Then refunds: overpaid invoices of the other kind (money back), oldest first.
  const overpaid = await tx.bullion_invoice.findMany({
    where: { party_id: payment.party_id, invoice_type: { not: INVOICE_FOR[payment.direction] }, currency_code: payment.currency_code, status: { not: 'cancelled' }, payment_status: 'overpaid' },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  for (const inv of overpaid) {
    if (free.lte(0)) break;
    const over = (await allocatedToInvoice(tx, inv.id)).minus(inv.total_amount);
    const amount = over.lt(free) ? over : free;
    if (amount.lte(0)) continue;
    await addAllocationTx(tx, user, payment, { invoice_id: inv.id, amount: s(amount) });
    free = free.minus(amount);
  }
}

/**
 * Invoices a new payment can be allocated to (B4.2 allocation table), oldest first: the
 * party's open invoices of the paying kind (room = up to the total, or the payment limit when
 * unfixed) and overpaid invoices of the other kind (refund = the overpaid part).
 */
export async function openInvoices(user, { party_id, direction, location_id }) {
  const scope = officeWhere(user, MODULE);
  const rows = await prisma.bullion_invoice.findMany({
    where: {
      ...scope,
      ...(location_id && { location_id }),
      party_id,
      status: { not: 'cancelled' },
      OR: [
        { invoice_type: INVOICE_FOR[direction], payment_status: { in: ['unpaid', 'partly_paid'] } },
        { invoice_type: { not: INVOICE_FOR[direction] }, payment_status: 'overpaid' },
      ],
    },
    select: { id: true, invoice_no: true, invoice_type: true, pricing_type: true, invoice_date: true, currency_code: true, total_amount: true, payment_limit_amount: true, paid_amount: true, fixing_status: true, status: true },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  const out = [];
  for (const inv of rows) {
    const already = await allocatedToInvoice(prisma, inv.id);
    const refund = inv.invoice_type !== INVOICE_FOR[direction];
    const open = refund ? already.minus(inv.total_amount) : room(inv, already);
    out.push({ ...inv, total_amount: s(inv.total_amount), payment_limit_amount: s(inv.payment_limit_amount), paid_amount: s(inv.paid_amount), allocated: s(already), open_amount: s(money(open)), refund, over_limit_needs_finance: !refund && !totalKnown(inv) });
  }
  return out;
}

/** Money: paid amount and status. Metal: settled grams, fixing status, valuation, ledger. */
async function refreshInvoice(tx, user, payment, invoiceId) {
  if (payment.method === 'metal') await recomputeInvoice(tx, user, invoiceId, 'metal payment');
  else await refreshInvoicePayment(tx, invoiceId);
}

async function refreshInvoices(tx, user, payment) {
  const allocs = await tx.bullion_payment_allocation.findMany({ where: { payment_id: payment.id }, select: { invoice_id: true } });
  for (const id of new Set(allocs.map((a) => a.invoice_id).filter(Boolean))) await refreshInvoice(tx, user, payment, id);
}

async function setStatus(tx, user, id, status, note) {
  const now = new Date();
  const before = await tx.bullion_payment.findUnique({ where: { id } });
  const payment = await tx.bullion_payment.update({
    where: { id },
    data: { status, ...(status === 'approved' && { approved_by: user.id, approved_at: now }), ...(status === 'pending' && { approved_by: null, approved_at: null }), updated_at: now, updated_by: user.id },
  });
  if (payment.method === 'metal') await metalStatus(tx, user, payment, before.status, status);
  await refreshInvoices(tx, user, payment);
  await postSource(tx, user, 'payment', id);
  if (status !== 'approved') await writeAudit(tx, { userId: user.id, action: status, tableName: TABLE, recordId: id, changes: { note } });
}

// ---------------------------------------------------------------------------------------------
// Writing

async function checkPayer(tx, { party_id, agent_id }) {
  if (party_id) {
    const p = await tx.party.findUnique({ where: { id: party_id }, select: { is_active: true, approval_status: true } });
    if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
    if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', 'This supplier/customer is not active.');
  } else {
    const a = await tx.agent.findUnique({ where: { id: agent_id }, select: { is_active: true } });
    if (!a) throw badRequest('BAD_REFERENCE', 'Agent not found.');
    if (!a.is_active) throw badRequest('AGENT_INACTIVE', 'This agent is not active.');
  }
}

export async function create(user, body) {
  const { location_id: requested, auto_allocate, allocations, inventory_ids, item_type, serial_no, ...data } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    let currency_code = null;
    let metal = { stocks: [], fields: {} };
    if (data.method === 'metal') {
      metal = await metalFields(tx, user, location_id, { ...data, inventory_ids });
    } else {
      const account = await tx.bullion_account.findUnique({ where: { id: data.account_id } });
      if (!account || account.location_id !== location_id) throw badRequest('BAD_REFERENCE', 'Account not found in this office.');
      if (!account.is_active) throw badRequest('ACCOUNT_INACTIVE', 'This account is not active.');
      if (account.account_type !== ACCOUNT_FOR[data.method]) {
        throw badRequest('ACCOUNT_TYPE', `A ${data.method.replace('_', ' ')} payment uses a ${ACCOUNT_FOR[data.method].replace('_', ' ')} account.`);
      }
      currency_code = account.currency_code;
      // Money is kept in the currency's own decimals: a no-decimal currency (XOF) has no cents to pay.
      const places = await placesOf(tx, currency_code);
      if (data.amount != null && hasExtraDecimals(data.amount, places)) {
        throw badRequest('AMOUNT_DECIMALS', `${currency_code} amounts have ${places} decimal${places === 1 ? '' : 's'} at most.`);
      }
    }
    await checkPayer(tx, data);
    const paid_at = data.paid_at ?? new Date();
    const payment = await tx.bullion_payment.create({
      data: {
        ...data,
        ...metal.fields,
        party_id: data.party_id ?? null,
        agent_id: data.agent_id ?? null,
        paid_at,
        location_id,
        currency_code,
        payment_no: await nextDocNo(tx, { docType: data.direction === 'in' ? 'RV' : 'PV', locationId: location_id, at: paid_at }),
        status: 'pending',
        created_by: user.id,
        updated_by: user.id,
      },
    });
    if (data.method === 'metal') await metalStock(tx, user, payment, metal.stocks, { item_type, serial_no });
    let exceeds = false;
    if (allocations?.length) {
      for (const a of allocations) exceeds = (await addAllocationTx(tx, user, payment, a)).exceeds || exceeds;
    } else if (auto_allocate && payment.party_id) {
      await autoAllocate(tx, user, payment);
    }
    const request = await requestApproval(tx, user, {
      module: MODULE,
      tableName: TABLE,
      recordId: payment.id,
      action: 'create',
      proposedChanges: { payment_no: payment.payment_no, amount: data.amount, exceeds_limit: exceeds },
      locationId: location_id,
      ...(exceeds ? { always: ROLES.FINANCE_MANAGER } : { area: AREAS.MONEY }),
    });
    if (!request) await setStatus(tx, user, payment.id, 'approved');
    await writeAudit(tx, {
      userId: user.id,
      action: 'create',
      tableName: TABLE,
      recordId: payment.id,
      changes: { payment_no: payment.payment_no, ...data, exceeds_limit: exceeds, approval: request ? 'pending' : 'none' },
    });
    return payment.id;
  });
  return get(user, id);
}

async function load(tx, user, id) {
  const p = await tx.bullion_payment.findUnique({ where: { id } });
  if (!p) throw notFound('Payment not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Payment');
  return p;
}

export async function addAllocation(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, id);
    if (!['pending', 'approved'].includes(p.status)) throw badRequest('PAYMENT_STATUS', `This payment is ${p.status}.`);
    if (!p.party_id) throw badRequest('AGENT_PAYMENT', 'Agent payments are not allocated to invoices.');
    if ((await openApproval(tx, id))?.action === 'cancel') throw conflict('APPROVAL_OPEN', 'This payment is waiting for cancel approval.');
    const { exceeds } = await addAllocationTx(tx, user, p, body);
    // An approved payment counts already: going above a limit needs Finance itself.
    if (exceeds && p.status === 'approved' && !isFinance(user)) {
      throw badRequest('LIMIT_NEEDS_FINANCE', 'This allocation goes above the invoice limit; only Finance can make it.');
    }
    await refreshInvoice(tx, user, p, body.invoice_id);
    await postSource(tx, user, 'payment', id);
    await writeAudit(tx, { userId: user.id, action: 'allocate', tableName: TABLE, recordId: id, changes: { ...body, exceeds_limit: exceeds } });
  });
  return get(user, id);
}

export async function removeAllocation(user, id, allocId) {
  await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, id);
    if (!['pending', 'approved'].includes(p.status)) throw badRequest('PAYMENT_STATUS', `This payment is ${p.status}.`);
    const a = await tx.bullion_payment_allocation.findFirst({ where: { id: allocId, payment_id: id } });
    if (!a) throw notFound('Allocation not found.');
    await tx.bullion_payment_allocation.delete({ where: { id: allocId } });
    if (a.invoice_id) await refreshInvoice(tx, user, p, a.invoice_id);
    await postSource(tx, user, 'payment', id);
    await writeAudit(tx, { userId: user.id, action: 'remove_allocation', tableName: TABLE, recordId: id, changes: { invoice_id: a.invoice_id, amount: s(a.amount) } });
  });
  return get(user, id);
}

/** Returns { payment, pending }. A waiting payment is withdrawn; an approved one needs Finance. */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, id);
    if (!['pending', 'approved'].includes(p.status)) throw badRequest('PAYMENT_STATUS', `This payment is ${p.status}.`);
    const approval = await openApproval(tx, id);
    if (approval?.action === 'cancel') throw conflict('APPROVAL_OPEN', 'This payment is already waiting for cancel approval.');
    if (approval) {
      await tx.approval_request.update({ where: { id: approval.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
      await setStatus(tx, user, id, 'cancelled', reason);
      return false;
    }
    const request = await requestApproval(tx, user, {
      module: MODULE,
      tableName: TABLE,
      recordId: id,
      action: 'cancel',
      proposedChanges: { reason },
      locationId: p.location_id,
      area: AREAS.MONEY,
    });
    if (!request) await setStatus(tx, user, id, 'cancelled', reason);
    return Boolean(request);
  });
  return { payment: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: async (tx, request, actor) => {
    if (request.action === 'create') return setStatus(tx, actor, request.record_id, 'approved');
    if (request.action === 'cancel') return setStatus(tx, actor, request.record_id, 'cancelled', request.proposed_changes?.reason);
  },
  reject: async (tx, request, actor) => {
    if (request.action === 'create') await setStatus(tx, actor, request.record_id, 'rejected', request.decision_note);
  },
  cancel: async (tx, request, actor) => {
    if (request.action === 'create') await setStatus(tx, actor, request.record_id, 'cancelled', request.decision_note);
  },
  // Taking a decision back (money payments only: a metal payment also moves stock and grams on invoices, not undone yet).
  // A rejected payment waits again; an approved one stops counting (paid amount and status of its invoices, the party ledger,
  // the cash book) until it is approved again. A rejected request to cancel changed nothing; an approved one is not undone yet.
  canReopen: async (db, request) => {
    const p = await db.bullion_payment.findUnique({ where: { id: request.record_id }, select: { status: true, method: true } });
    if (!p) return false;
    if (request.action === 'cancel') return request.status === 'rejected';
    return p.method !== 'metal' && p.status === (request.status === 'approved' ? 'approved' : 'rejected');
  },
  reopen: async (tx, request, actor) => {
    if (request.action === 'create') await setStatus(tx, actor, request.record_id, 'pending');
  },
  reopenApproved: async (tx, request, actor) => {
    if (request.action === 'create') await setStatus(tx, actor, request.record_id, 'pending');
  },
});

// ---------------------------------------------------------------------------------------------
// Reading

const select = {
  id: true,
  payment_no: true,
  ledger_ref: true,
  direction: true,
  method: true,
  currency_code: true,
  amount: true,
  metal: true,
  metal_weight_g: true,
  purity_pct: true,
  metal_fine_weight_g: true,
  paid_at: true,
  bank_name: true,
  reference_no: true,
  status: true,
  approved_at: true,
  remarks: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true, address: true, city: true, country: true, phone: true } },
  party: { select: { id: true, party_code: true, name: true } },
  agent: { select: { id: true, agent_code: true, name: true } },
  bullion_account: { select: { id: true, account_code: true, name: true, account_type: true, bank_name: true } },
  user_bullion_payment_created_byTouser: { select: { first_name: true, last_name: true } },
};

function present({ bullion_account: account, bullion_payment_allocation: allocs, user_bullion_payment_created_byTouser: created_by, ...p }) {
  const out = { ...p, account, created_by };
  if (allocs) {
    out.allocations = allocs.map(({ bullion_invoice: invoice, ...a }) => ({ ...a, invoice }));
    if (p.method === 'metal') out.unallocated_weight_g = s(allocs.reduce((t, a) => t.minus(a.weight_g ?? 0), D(p.metal_fine_weight_g ?? 0)));
    else out.unallocated_amount = s(allocs.reduce((t, a) => t.minus(a.amount ?? 0), D(p.amount)));
    out.exceeds_limit = allocs.some((a) => a.exceeds_limit);
  }
  return out;
}

export async function get(user, id) {
  const row = await prisma.bullion_payment.findUnique({
    where: { id },
    select: {
      ...select,
      bullion_payment_allocation: {
        orderBy: { id: 'asc' },
        select: {
          id: true,
          amount: true,
          exchange_rate: true,
          invoice_amount: true,
          weight_g: true,
          exceeds_limit: true,
          allocated_at: true,
          bullion_invoice: { select: { id: true, invoice_no: true, invoice_type: true, invoice_date: true, currency_code: true, total_amount: true, paid_amount: true, payment_status: true } },
        },
      },
    },
  });
  if (!row) throw notFound('Payment not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Payment');
  return { ...present(row), approval_request: await openApproval(prisma, id) };
}

export async function list(user, q) {
  const { search, from, to, page, page_size, ...filters } = q;
  const where = {
    AND: [
      officeWhere(user, MODULE),
      ...Object.entries(filters)
        .filter(([k, v]) => v != null && k !== 'invoice_id')
        .map(([k, v]) => ({ [k]: v })),
      // Payments allocated to one invoice (the invoice page, B4.2).
      filters.invoice_id ? { bullion_payment_allocation: { some: { invoice_id: filters.invoice_id } } } : {},
      from || to ? { paid_at: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
      search
        ? {
            OR: [
              { payment_no: { contains: search, mode: 'insensitive' } },
              { ledger_ref: { contains: search, mode: 'insensitive' } },
              { reference_no: { contains: search, mode: 'insensitive' } },
              { party: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_payment.count({ where }),
    prisma.bullion_payment.findMany({ where, select, orderBy: [{ paid_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}
