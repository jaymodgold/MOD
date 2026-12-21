// Swap (A9.1): a daily yearly-percent charge on unfixed metal.
// - Default rates (Admin) and party settings (Accounts/Finance/Admin) give each new unfixed
//   invoice its swap terms; the invoice keeps a copy that can be changed.
// - The daily job charges every open invoice-basis invoice for each day after its free days
//   (calendar days, catching up missed days). Every charge waits for Finance; on approval it
//   posts to the ledger and counts in the invoice's swap amount (and so its payment limit).
// - Net-position basis (A9.2) below. Past days are never adjusted (no back-dated charges).
import { prisma } from '../../../config/prisma.js';
import { ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';
import { dayRange, localDate } from '../../../utils/time.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { saveValuation, openGrams } from '../invoices/valuation.js';
import { postSource } from '../ledger/posting.js';
import { placesOf } from '../../../utils/places.js';
import { lookup as lookupMetalRate } from '../rates/rates.service.js';

const MODULE = 'bullion';
const TABLE = 'bullion_swap_charge';
const MAX_CATCH_UP_DAYS = 400;
const s = (v) => (v == null ? null : v.toString());
const money = (v, places = 2) => D(v).toDecimalPlaces(places);

const isAdmin = (user) => rolesIn(user, MODULE).includes(ROLES.ADMIN);

// ---------------------------------------------------------------------------------------------
// Dates: business-local days as 'YYYY-MM-DD'

const noon = (day) => new Date(`${day}T12:00:00Z`);
export const dayStart = (day) => dayRange(noon(day)).start;
export function addDays(day, n) {
  const d = noon(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const yesterday = (now = new Date()) => addDays(localDate(now), -1);

// ---------------------------------------------------------------------------------------------
// Default swap rates (Admin only)

export async function listRates({ metal, location_id } = {}) {
  return prisma.bullion_swap_rate.findMany({
    where: { ...(metal && { metal }), ...(location_id !== undefined && { location_id }) },
    orderBy: [{ effective_at: 'desc' }, { id: 'desc' }],
  });
}

export async function createRate(user, body) {
  if (!isAdmin(user)) throw forbidden('Only Admin sets the default swap rates.');
  return prisma.$transaction(async (tx) => {
    if (body.location_id) {
      const office = await tx.location.findUnique({ where: { id: body.location_id }, select: { id: true } });
      if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
    }
    const row = await tx.bullion_swap_rate.create({
      data: { metal: body.metal, location_id: body.location_id ?? null, long_pct: body.long_pct, short_pct: body.short_pct, effective_at: body.effective_at ?? new Date(), created_by: user.id, updated_by: user.id },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: 'bullion_swap_rate', recordId: row.id, changes: body });
    return row;
  });
}

/** The default rate in force at `at`: the office's own first, then the company rate. */
async function defaultRate(db, metal, location_id, at) {
  for (const place of location_id ? [location_id, null] : [null]) {
    const row = await db.bullion_swap_rate.findFirst({ where: { metal, location_id: place, effective_at: { lte: at } }, orderBy: [{ effective_at: 'desc' }, { id: 'desc' }] });
    if (row) return row;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Party settings (one active per party and metal; a change replaces it)

export async function partySettings(partyId) {
  return prisma.bullion_party_swap_setting.findMany({ where: { party_id: partyId }, orderBy: [{ is_active: 'desc' }, { id: 'desc' }] });
}

/** Every party's active setting (the Swap page's Rates tab). */
export async function activeSettings({ metal } = {}) {
  return prisma.bullion_party_swap_setting.findMany({
    where: { is_active: true, ...(metal && { metal }) },
    include: { party: { select: { id: true, party_code: true, name: true } } },
    orderBy: [{ party: { name: 'asc' } }, { metal: 'asc' }],
  });
}

export async function saveSetting(user, partyId, body) {
  return prisma.$transaction(async (tx) => {
    const party = await tx.party.findUnique({ where: { id: partyId }, select: { id: true } });
    if (!party) throw notFound('Supplier/customer not found.');
    const old = await tx.bullion_party_swap_setting.findFirst({ where: { party_id: partyId, metal: body.metal, is_active: true } });
    if (old) await tx.bullion_party_swap_setting.update({ where: { id: old.id }, data: { is_active: false, updated_at: new Date(), updated_by: user.id } });
    const row = await tx.bullion_party_swap_setting.create({
      data: {
        party_id: partyId,
        metal: body.metal,
        swap_basis: body.swap_basis,
        free_days: body.free_days ?? 0,
        rate_session: body.rate_session,
        long_pct: body.long_pct ?? null,
        short_pct: body.short_pct ?? null,
        currency_code: body.currency_code ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await writeAudit(tx, { userId: user.id, action: old ? 'update' : 'create', tableName: 'bullion_party_swap_setting', recordId: row.id, changes: { replaces: old?.id ?? null, ...body } });
    return row;
  });
}

export async function stopSetting(user, partyId, metal) {
  await prisma.$transaction(async (tx) => {
    const old = await tx.bullion_party_swap_setting.findFirst({ where: { party_id: partyId, metal, is_active: true } });
    if (!old) throw notFound('No active swap setting for this metal.');
    await tx.bullion_party_swap_setting.update({ where: { id: old.id }, data: { is_active: false, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'deactivate', tableName: 'bullion_party_swap_setting', recordId: old.id });
  });
  return partySettings(partyId);
}

// ---------------------------------------------------------------------------------------------
// Terms copied to a new unfixed invoice

/**
 * Typed values win; then the party's active setting; then the default swap rate.
 * Purchase = long (long %), sale = short (short %). No % anywhere → no swap.
 */
export async function swapTerms(tx, { party_id, metal, location_id, invoice_type, at }, typed = {}) {
  const setting = await tx.bullion_party_swap_setting.findFirst({ where: { party_id, metal, is_active: true } });
  const side = invoice_type === 'purchase' ? 'long_pct' : 'short_pct';
  let pct = typed.swap_pct;
  if (pct === undefined) {
    pct = setting?.[side] ?? (await defaultRate(tx, metal, location_id, at))?.[side] ?? null;
  }
  return {
    swap_basis: typed.swap_basis ?? setting?.swap_basis ?? 'invoice',
    swap_free_days: typed.swap_free_days ?? setting?.free_days ?? 0,
    swap_rate_session: typed.swap_rate_session ?? setting?.rate_session ?? 'pm',
    swap_pct: s(pct),
  };
}

// ---------------------------------------------------------------------------------------------
// Charges

/** The metal rate per gram for one day: office rate (office currency) or company rate. */
async function rateFor(tx, inv, day) {
  const at = new Date(dayRange(noon(day)).end.getTime() - 1);
  const office = await tx.location.findUnique({ where: { id: inv.location_id }, select: { currency_code: true } });
  const where = office.currency_code === inv.currency_code ? { location_id: inv.location_id } : { currency_code: inv.currency_code };
  const { rate } = await lookupMetalRate({ metal: inv.metal, ...where, at, rate_session: inv.swap_rate_session ?? 'pm', fallbackToLatest: true }, tx);
  if (!rate) return null;
  return { id: rate.id, perGram: D(inv.invoice_type === 'purchase' ? rate.buy_per_gram : rate.sell_per_gram).toDecimalPlaces(8) };
}

/**
 * The grams still open at the end of `day`: today's open grams plus what was fixed (a fixing dated after that day)
 * or settled in metal (a payment dated after it) later. A day missed by the daily job is charged on what was
 * open that day, not on what is open now.
 */
export async function openGramsOn(tx, inv, day) {
  const end = dayStart(addDays(day, 1));
  const [fixed, settled] = await Promise.all([
    tx.bullion_fixing_allocation.aggregate({ where: { invoice_id: inv.id, bullion_fixing: { fixed_at: { gte: end } } }, _sum: { weight_g: true } }),
    tx.bullion_payment_allocation.aggregate({ where: { invoice_id: inv.id, bullion_payment: { status: 'approved', method: 'metal', paid_at: { gte: end } } }, _sum: { weight_g: true } }),
  ]);
  return openGrams(inv).plus(fixed._sum.weight_g ?? 0).plus(settled._sum.weight_g ?? 0);
}

/** Days an invoice should be charged up to `upTo`, without a charge yet (any status). */
async function dueDays(tx, inv, upTo) {
  let first = addDays(localDate(inv.invoice_date), inv.swap_free_days ?? 0);
  const earliest = addDays(upTo, -MAX_CATCH_UP_DAYS + 1);
  if (first < earliest) first = earliest;
  if (first > upTo) return [];
  const done = new Set(
    (await tx.bullion_swap_charge.findMany({ where: { invoice_id: inv.id, charge_type: 'daily' }, select: { swap_date: true } })).map((c) => localDate(c.swap_date)),
  );
  const out = [];
  for (let d = first; d <= upTo; d = addDays(d, 1)) if (!done.has(d)) out.push(d);
  return out;
}

async function chargeDay(tx, actor, inv, day) {
  const grams = await openGramsOn(tx, inv, day);
  if (grams.lte(0)) return 'none';
  const rate = await rateFor(tx, inv, day);
  if (!rate) return 'no_rate';
  const places = await placesOf(tx, inv.currency_code);
  const value = money(grams.mul(rate.perGram), places);
  const amount = money(value.mul(inv.swap_pct).div(100).div(360), places);
  if (amount.eq(0)) return 'none';
  const charge = await tx.bullion_swap_charge.create({
    data: {
      swap_date: dayStart(day),
      metal: inv.metal,
      charge_type: 'daily',
      swap_basis: 'invoice',
      party_id: inv.party_id,
      invoice_id: inv.id,
      position: inv.invoice_type === 'purchase' ? 'long' : 'short',
      unfixed_weight_g: s(grams),
      rate_session: inv.swap_rate_session ?? 'pm',
      metal_rate_id: rate.id,
      rate_per_g: s(rate.perGram),
      value_amount: s(value),
      swap_pct: s(inv.swap_pct),
      amount: s(amount),
      currency_code: inv.currency_code,
      status: 'pending',
      created_by: actor.id,
      updated_by: actor.id,
    },
  });
  await requestApproval(tx, actor, {
    module: MODULE,
    tableName: TABLE,
    recordId: charge.id,
    action: 'create',
    proposedChanges: { invoice_no: inv.invoice_no, day, grams: s(grams), rate_per_g: s(rate.perGram), swap_pct: s(inv.swap_pct), amount: s(amount), currency_code: inv.currency_code },
    locationId: inv.location_id,
    always: ROLES.FINANCE_MANAGER,
  });
  return 'charged';
}

/** Charges every open invoice-basis unfixed invoice for each due day up to `upTo`. */
export async function chargeInvoices(actor, upTo) {
  const invoices = await prisma.bullion_invoice.findMany({
    where: { pricing_type: 'unfixed', status: { not: 'cancelled' }, swap_basis: 'invoice', fixing_status: { in: ['unfixed', 'partly_fixed'] }, swap_pct: { not: null } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const result = { charged: 0, no_rate: 0 };
  for (const { id } of invoices) {
    await prisma.$transaction(async (tx) => {
      const inv = await tx.bullion_invoice.findUnique({ where: { id } });
      if (D(inv.swap_pct).eq(0)) return;
      for (const day of await dueDays(tx, inv, upTo)) {
        const r = await chargeDay(tx, actor, inv, day);
        if (r in result) result[r] += 1;
      }
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Net position (A9.2): one charge per party, metal and day on the open grams of the party's
// net-position invoices in all offices (purchases long +, sales short -). Metal advances and
// unallocated fixings do not count. Split over offices by their open grams in the ledger.
// Past days are never re-charged or adjusted.

/** Signed open grams per office of the invoices that existed at the end of `day`. */
async function positionOn(tx, party_id, metal, day) {
  const end = dayStart(addDays(day, 1));
  const invoices = await tx.bullion_invoice.findMany({
    where: { party_id, metal, pricing_type: 'unfixed', status: { not: 'cancelled' }, swap_basis: 'net_position', fixing_status: { in: ['unfixed', 'partly_fixed'] }, invoice_date: { lt: end } },
  });
  const byOffice = new Map();
  for (const inv of invoices) {
    const g = (await openGramsOn(tx, inv, day)).mul(inv.invoice_type === 'purchase' ? 1 : -1);
    byOffice.set(inv.location_id, (byOffice.get(inv.location_id) ?? D(0)).plus(g));
  }
  const net = [...byOffice.values()].reduce((t, g) => t.plus(g), D(0));
  return { net, byOffice };
}

const sideOf = (g) => (g.gt(0) ? 'long' : g.lt(0) ? 'short' : null);

/** The day's charge for one party and metal, after the free days of the current side. */
async function chargeNetDay(tx, actor, setting, day, base) {
  const { net, byOffice } = await positionOn(tx, setting.party_id, setting.metal, day);
  const side = sideOf(net);
  if (!side) return 'none';
  // Free days restart when the position opens or changes side.
  for (let i = 1; i <= setting.free_days; i += 1) {
    if (sideOf((await positionOn(tx, setting.party_id, setting.metal, addDays(day, -i))).net) !== side) return 'none';
  }
  const field = side === 'long' ? 'long_pct' : 'short_pct';
  const pct = setting[field] ?? (await defaultRate(tx, setting.metal, null, dayStart(addDays(day, 1))))?.[field];
  if (pct == null || D(pct).eq(0)) return 'none';
  const currency = setting.currency_code ?? base;
  const at = new Date(dayStart(addDays(day, 1)).getTime() - 1);
  const { rate } = await lookupMetalRate({ metal: setting.metal, currency_code: currency, at, rate_session: setting.rate_session, fallbackToLatest: true }, tx);
  if (!rate) return 'no_rate';
  const perGram = D(side === 'long' ? rate.buy_per_gram : rate.sell_per_gram).toDecimalPlaces(8);
  const grams = net.abs();
  const places = await placesOf(tx, currency);
  const value = money(grams.mul(perGram), places);
  const amount = money(value.mul(pct).div(100).div(360), places);
  if (amount.eq(0)) return 'none';

  // Share over offices by their signed grams; the last office takes the rounding.
  const offices = [];
  let left = amount;
  const entries = [...byOffice].filter(([, g]) => !g.eq(0));
  entries.forEach(([location_id, g], i) => {
    const part = i === entries.length - 1 ? left : money(amount.mul(g).div(net), places);
    left = left.minus(part);
    offices.push({ location_id, grams: s(g.abs()), amount: s(part) });
  });

  const charge = await tx.bullion_swap_charge.create({
    data: {
      swap_date: dayStart(day), metal: setting.metal, charge_type: 'daily', swap_basis: 'net_position', party_id: setting.party_id, invoice_id: null,
      position: side, unfixed_weight_g: s(grams), rate_session: setting.rate_session, metal_rate_id: rate.id, rate_per_g: s(perGram),
      value_amount: s(value), swap_pct: s(pct), amount: s(amount), currency_code: currency, status: 'pending',
      remarks: offices.map((o) => `office ${o.location_id}: ${o.amount}`).join('; '),
      created_by: actor.id, updated_by: actor.id,
    },
  });
  await requestApproval(tx, actor, {
    module: MODULE,
    tableName: TABLE,
    recordId: charge.id,
    action: 'create',
    proposedChanges: { party_id: setting.party_id, metal: setting.metal, day, position: side, grams: s(grams), rate_per_g: s(perGram), swap_pct: s(pct), amount: s(amount), currency_code: currency, offices },
    locationId: offices.length === 1 ? offices[0].location_id : null,
    always: ROLES.FINANCE_MANAGER,
  });
  return 'charged';
}

/** Charges every party with an active net-position setting, each due day up to `upTo`. */
export async function chargeNetPositions(actor, upTo) {
  const base = (await prisma.currency.findFirst({ where: { is_base: true }, select: { code: true } }))?.code;
  const settings = await prisma.bullion_party_swap_setting.findMany({ where: { is_active: true, swap_basis: 'net_position' }, orderBy: { id: 'asc' } });
  const result = { charged: 0, no_rate: 0 };
  for (const setting of settings) {
    await prisma.$transaction(async (tx) => {
      const first = await tx.bullion_invoice.findFirst({
        where: { party_id: setting.party_id, metal: setting.metal, pricing_type: 'unfixed', status: { not: 'cancelled' }, swap_basis: 'net_position', fixing_status: { in: ['unfixed', 'partly_fixed'] } },
        orderBy: { invoice_date: 'asc' },
        select: { invoice_date: true },
      });
      if (!first) return;
      let from = localDate(first.invoice_date);
      const earliest = addDays(upTo, -MAX_CATCH_UP_DAYS + 1);
      if (from < earliest) from = earliest;
      const done = new Set(
        (await tx.bullion_swap_charge.findMany({ where: { party_id: setting.party_id, metal: setting.metal, swap_basis: 'net_position', charge_type: 'daily' }, select: { swap_date: true } })).map((c) =>
          localDate(c.swap_date),
        ),
      );
      for (let d = from; d <= upTo; d = addDays(d, 1)) {
        if (done.has(d)) continue;
        const r = await chargeNetDay(tx, actor, setting, d, base);
        if (r in result) result[r] += 1;
      }
    });
  }
  return result;
}

/** Current net positions (for the account-level limit warning), with approved swap so far. */
export async function positions(user, { party_id, metal }) {
  const today = localDate(new Date());
  const settings = await prisma.bullion_party_swap_setting.findMany({
    where: { is_active: true, swap_basis: 'net_position', ...(party_id && { party_id }), ...(metal && { metal }) },
    include: { party: { select: { id: true, name: true } } },
  });
  const out = [];
  for (const st of settings) {
    const { net, byOffice } = await positionOn(prisma, st.party_id, st.metal, today);
    const approved = await prisma.bullion_swap_charge.aggregate({ where: { party_id: st.party_id, metal: st.metal, swap_basis: 'net_position', status: 'approved' }, _sum: { amount: true } });
    const pending = await prisma.bullion_swap_charge.aggregate({ where: { party_id: st.party_id, metal: st.metal, swap_basis: 'net_position', status: 'pending' }, _sum: { amount: true } });
    out.push({
      party: st.party,
      metal: st.metal,
      position: sideOf(net),
      net_grams: s(net),
      offices: [...byOffice].map(([location_id, g]) => ({ location_id, grams: s(g) })),
      currency_code: st.currency_code,
      approved_swap_amount: s(money(approved._sum.amount ?? 0, 6)),
      pending_swap_amount: s(money(pending._sum.amount ?? 0, 6)),
    });
  }
  return out;
}

/** The invoice's swap amount = its approved charges; the payment limit follows. */
async function refreshInvoiceSwap(tx, user, invoiceId) {
  const sum = await tx.bullion_swap_charge.aggregate({ where: { invoice_id: invoiceId, status: 'approved' }, _sum: { amount: true } });
  const inv = await tx.bullion_invoice.update({ where: { id: invoiceId }, data: { swap_amount: s(money(sum._sum.amount ?? 0, 6)), updated_at: new Date() } });
  if (inv.provisional_rate_per_g != null && inv.status !== 'cancelled') {
    await saveValuation(tx, user, invoiceId, { rate: s(inv.provisional_rate_per_g), marginPct: s(inv.margin_pct), remarks: 'swap' });
  }
}

async function setChargeStatus(tx, actor, id, status) {
  const now = new Date();
  const c = await tx.bullion_swap_charge.update({
    where: { id },
    data: { status, ...(status === 'approved' && { approved_by: actor.id, approved_at: now }), ...(status === 'pending' && { approved_by: null, approved_at: null }), updated_at: now, updated_by: actor.id },
  });
  if (c.invoice_id) await refreshInvoiceSwap(tx, actor, c.invoice_id);
  await postSource(tx, actor, 'swap', id);
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => setChargeStatus(tx, actor, request.record_id, 'approved'),
  reject: (tx, request, actor) => setChargeStatus(tx, actor, request.record_id, 'rejected'),
  cancel: (tx, request, actor) => setChargeStatus(tx, actor, request.record_id, 'cancelled'),
  // an approved charge goes back to waiting: it stops counting in the invoice's swap amount and the ledger
  canReopen: async (db, request) => {
    const c = await db.bullion_swap_charge.findUnique({ where: { id: request.record_id }, select: { status: true } });
    return c?.status === (request.status === 'approved' ? 'approved' : 'rejected');
  },
  reopenApproved: async (tx, request, actor) => {
    await setChargeStatus(tx, actor, request.record_id, 'pending');
  },
  // a rejected charge waits again
  reopen: async (tx, request, actor) => {
    const c = await tx.bullion_swap_charge.findUnique({ where: { id: request.record_id }, select: { status: true } });
    if (c?.status === 'rejected') await setChargeStatus(tx, actor, request.record_id, 'pending');
  },
});

/** A cancelled invoice: its charges (waiting or approved) are cancelled with it. */
export async function cancelInvoiceSwap(tx, user, invoiceId) {
  const charges = await tx.bullion_swap_charge.findMany({ where: { invoice_id: invoiceId, status: { in: ['pending', 'approved'] } }, select: { id: true } });
  if (!charges.length) return;
  const ids = charges.map((c) => c.id);
  await tx.approval_request.updateMany({
    where: { table_name: TABLE, record_id: { in: ids }, status: { in: ['pending', 'returned'] } },
    data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: 'invoice cancelled' },
  });
  for (const id of ids) await setChargeStatus(tx, user, id, 'cancelled');
}

// ---------------------------------------------------------------------------------------------
// Reading

const chargeSelect = {
  id: true, swap_date: true, metal: true, charge_type: true, swap_basis: true, position: true, unfixed_weight_g: true,
  rate_session: true, rate_per_g: true, value_amount: true, swap_pct: true, amount: true, currency_code: true, status: true,
  approved_at: true, remarks: true,
  party: { select: { id: true, party_code: true, name: true } },
  bullion_invoice: { select: { id: true, invoice_no: true, location_id: true } },
};

export async function listCharges(user, { status, party_id, invoice_id, metal, from, to, page, page_size }) {
  const where = {
    ...(status && { status }),
    ...(metal && { metal }),
    ...(party_id && { party_id }),
    ...(invoice_id && { invoice_id }),
    ...((from || to) && { swap_date: { ...(from && { gte: dayStart(from) }), ...(to && { lt: dayStart(addDays(to, 1)) }) } }),
  };
  const scope = officeWhere(user, MODULE);
  if (Object.keys(scope).length) where.bullion_invoice = scope;
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_swap_charge.count({ where }),
    prisma.bullion_swap_charge.findMany({ where, select: chargeSelect, orderBy: [{ swap_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  const requests = await prisma.approval_request.findMany({
    where: { table_name: TABLE, record_id: { in: rows.map((r) => r.id) }, status: { in: ['pending', 'returned'] } },
    select: { id: true, record_id: true, status: true },
  });
  const byRecord = new Map(requests.map((r) => [r.record_id, { id: r.id, status: r.status }]));
  return { total, page, page_size, data: rows.map((r) => ({ ...r, approval_request: byRecord.get(r.id) ?? null })) };
}

export async function getCharge(user, id) {
  const c = await prisma.bullion_swap_charge.findUnique({ where: { id }, select: chargeSelect });
  if (!c) throw notFound('Swap charge not found.');
  if (c.bullion_invoice) assertOfficeAccess(user, MODULE, c.bullion_invoice.location_id, 'Swap charge');
  return c;
}
