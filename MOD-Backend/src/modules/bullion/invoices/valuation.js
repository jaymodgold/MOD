// Valuation of an unfixed invoice and the effect of fixing on it. Used by invoices (A5) and
// fixing (A6); kept apart so neither service imports the other. Never reaches the ledger.
import { badRequest } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { postSource } from '../ledger/posting.js';
import { placesOf } from '../../../utils/places.js';

const s = (v) => (v == null ? null : v.toString());
const money = (v, places = 2) => D(v).toDecimalPlaces(places);
const max0 = (d) => (d.lt(0) ? D(0) : d);

const metalLines = (lines) => lines.filter((l) => l.line_type !== 'service');
const fees = (lines) => lines.filter((l) => l.line_type === 'service').reduce((t, l) => t.plus(l.amount), D(0));

/**
 * Money of an unfixed invoice that does not depend on the fixing rate: each bar's premium per gram x its fine
 * weight, plus the bar's own other charges (a lump). Decided 2026-12-19: before, the bar charges were ignored.
 */
export const premiumSum = (lines) => metalLines(lines).reduce((t, l) => t.plus(D(l.fine_weight_g).mul(l.premium_per_g ?? 0)).plus(l.other_charges ?? 0), D(0));

/** Total fine weight and the average premium per gram (the charges are spread over the fine grams too). */
export function finePremium(lines) {
  const fine = metalLines(lines).reduce((t, l) => t.plus(l.fine_weight_g), D(0));
  return { fine, avgPremium: fine.gt(0) ? premiumSum(lines).div(fine) : D(0) };
}

/** Grams of an invoice still open for fixing. */
export const openGrams = (inv) => max0(D(inv.total_fine_weight_g ?? 0).minus(inv.fixed_weight_g ?? 0).minus(inv.metal_settled_weight_g ?? 0));

/**
 * unfixed grams = total fine - fixed - settled in metal
 * provisional = unfixed grams x (provisional rate + average premium)
 * margin = provisional x margin % / 100
 * purchase limit (max to pay)     = fixed value + provisional - margin - swap - fees
 * sale limit     (min to collect) = fixed value + provisional + margin + swap + fees
 * Swap comes with A9.
 */
export function valuationOf(inv, lines, rate, marginPct, fixedValue = 0, places = 2) {
  const { fine, avgPremium } = finePremium(lines);
  const unfixed = max0(fine.minus(inv.fixed_weight_g ?? 0).minus(inv.metal_settled_weight_g ?? 0));
  const provisional = money(unfixed.mul(D(rate).plus(avgPremium)), places);
  const margin = money(provisional.mul(marginPct).div(100), places);
  const swap = D(inv.swap_amount ?? 0);
  const sign = inv.invoice_type === 'purchase' ? -1 : 1;
  const limit = D(fixedValue).plus(provisional).plus(margin.plus(swap).plus(fees(lines)).mul(sign));
  return {
    unfixed_weight_g: s(unfixed),
    provisional_rate_per_g: s(rate),
    margin_pct: s(marginPct),
    provisional_amount: s(provisional),
    margin_amount: s(margin),
    payment_limit_amount: s(money(limit, places)),
  };
}

/** Stores the valuation on the invoice; adds a history row when anything changed. */
export async function saveValuation(tx, user, invoiceId, { rate, metal_rate_id = null, marginPct, remarks = null }) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  const lines = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId } });
  const fixed = await tx.bullion_fixing_allocation.aggregate({ where: { invoice_id: invoiceId }, _sum: { amount: true } });
  const { unfixed_weight_g, ...v } = valuationOf(inv, lines, rate, marginPct, fixed._sum.amount ?? 0, await placesOf(tx, inv.currency_code));
  const last = await tx.bullion_invoice_valuation.findFirst({ where: { invoice_id: invoiceId }, orderBy: { id: 'desc' } });
  const same =
    last &&
    D(last.provisional_rate_per_g).eq(v.provisional_rate_per_g) &&
    D(last.margin_pct).eq(v.margin_pct) &&
    D(last.unfixed_weight_g).eq(unfixed_weight_g) &&
    D(last.payment_limit_amount ?? 0).eq(v.payment_limit_amount);
  await tx.bullion_invoice.update({ where: { id: invoiceId }, data: v });
  if (same) return;
  await tx.bullion_invoice_valuation.create({
    data: { invoice_id: invoiceId, valued_at: new Date(), metal_rate_id, ...v, unfixed_weight_g, remarks, created_by: user.id, updated_by: user.id },
  });
}

// ---------------------------------------------------------------------------------------------
// Fixing allocations

/**
 * Brings an unfixed invoice in step with its allocations: each allocation's amount is
 * grams x (fixing rate + the invoice's average premium); fixed grams and fixing status follow;
 * the money so far = fixed value -/+ fees - discount + other charges; fully fixed → final.
 */
export async function recomputeInvoice(tx, user, invoiceId, remarks = 'fixing', { propagate = true, check = true } = {}) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (inv.pricing_type !== 'unfixed' || inv.status === 'cancelled') return;
  const lines = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId } });
  const places = await placesOf(tx, inv.currency_code);
  const { fine, avgPremium } = finePremium(lines);
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { invoice_id: invoiceId }, orderBy: { id: 'asc' }, include: { bullion_fixing: { select: { rate_per_g: true } } } });
  // Grams settled in metal: approved metal payments allocated to this invoice.
  const metal = await tx.bullion_payment_allocation.aggregate({
    where: { invoice_id: invoiceId, bullion_payment: { status: 'approved', method: 'metal' } },
    _sum: { weight_g: true },
  });
  const settled = D(metal._sum.weight_g ?? 0);
  const fixed = allocs.reduce((t, a) => t.plus(a.weight_g), D(0));
  if (fixed.plus(settled).gt(fine)) {
    throw badRequest('FIXED_ABOVE_FINE', `${fixed.plus(settled)} g are fixed or settled in metal but the invoice has ${fine} g; reduce the allocations first.`);
  }
  const open = fine.minus(fixed).minus(settled);
  // Fully covered by fixing and metal → fixed (final).
  const fixing_status = open.lte(0) ? 'fixed' : fixed.plus(settled).gt(0) ? 'partly_fixed' : 'unfixed';

  // Each allocation's money = its share of the fixing's money (the fixing's allocations add up to the fixing's
  // amount) + its share of the invoice's premium (the invoice's parts add up to the premium, rounded once). So
  // the invoice total and the ledger (fixing amounts + the invoice's premium row) agree to the cent.
  const parts = await fixingParts(tx, [...new Set(allocs.map((a) => a.fixing_id))]);
  const premiumTotal = money(premiumSum(lines), places);
  const premiumOf = allocs.map((a) => money(D(a.weight_g).mul(avgPremium), places));
  let premiumSettled = money(settled.mul(avgPremium), places);
  if (open.lte(0)) {
    // Fully covered: the last part takes the rounding.
    const others = premiumOf.reduce((t, x) => t.plus(x), D(0));
    if (settled.gt(0)) premiumSettled = premiumTotal.minus(others);
    else if (allocs.length) premiumOf[allocs.length - 1] = premiumTotal.minus(others.minus(premiumOf[allocs.length - 1]));
  }
  let value = D(0);
  for (const [i, a] of allocs.entries()) {
    const amount = parts.get(a.id).plus(premiumOf[i]);
    if (!D(a.amount ?? -1).eq(amount)) await tx.bullion_fixing_allocation.update({ where: { id: a.id }, data: { amount: s(amount), updated_at: new Date() } });
    value = value.plus(amount);
  }
  // Grams settled in metal still carry the invoice's premium in money.
  value = value.plus(premiumSettled);
  const sub = value.plus(inv.invoice_type === 'purchase' ? fees(lines).neg() : fees(lines));
  const total = sub.minus(inv.discount_amount ?? 0).plus(inv.other_charges ?? 0);
  // A fully fixed invoice's total is final, like a fixed invoice's: it cannot be below zero (the last fixing is refused).
  if (check && open.lte(0) && total.lt(0)) throw badRequest('TOTAL_NEGATIVE', 'The invoice total cannot be below zero: the fees, discount and charges are more than the fixed metal.');
  await tx.bullion_invoice.update({
    where: { id: invoiceId },
    data: {
      fixed_weight_g: s(fixed),
      metal_settled_weight_g: s(settled),
      fixing_status,
      status: fixing_status === 'fixed' ? 'final' : 'provisional',
      sub_total: fixed.gt(0) || open.lte(0) ? s(money(sub, places)) : null,
      total_amount: fixed.gt(0) || open.lte(0) ? s(money(total, places)) : null,
      updated_at: new Date(),
      updated_by: user.id,
    },
  });
  if (inv.provisional_rate_per_g != null) {
    await saveValuation(tx, user, invoiceId, { rate: s(inv.provisional_rate_per_g), marginPct: s(inv.margin_pct), remarks });
  }
  await setPieceCosts(tx, inv, lines, allocs, { complete: fixing_status === 'fixed' && settled.eq(0), value, places });
  await refreshInvoicePayment(tx, invoiceId); // the total may now be known
  await postSource(tx, user, 'invoice', invoiceId); // final → agent commission
  // The last allocation of a fixing takes its rounding, so the other invoices sharing a fixing follow.
  if (propagate) await propagateFixings(tx, user, allocs.map((a) => a.fixing_id), invoiceId, remarks);
}

/**
 * The money of each allocation of these fixings: grams × rate to the cent; when a fixing is fully allocated
 * the last allocation (highest id) takes the rounding, so its allocations add up to the fixing's amount.
 * Returns a Map of allocation id → Decimal.
 */
async function fixingParts(tx, fixingIds) {
  const out = new Map();
  for (const id of fixingIds) {
    const f = await tx.bullion_fixing.findUnique({ where: { id }, select: { weight_g: true, rate_per_g: true, amount: true, currency_code: true } });
    const places = await placesOf(tx, f.currency_code);
    const rows = await tx.bullion_fixing_allocation.findMany({ where: { fixing_id: id }, orderBy: { id: 'asc' }, select: { id: true, weight_g: true } });
    const parts = rows.map((a) => money(D(a.weight_g).mul(f.rate_per_g), places));
    const grams = rows.reduce((t, a) => t.plus(a.weight_g), D(0));
    if (rows.length && grams.eq(f.weight_g)) {
      const before = parts.slice(0, -1).reduce((t, x) => t.plus(x), D(0));
      parts[parts.length - 1] = D(f.amount).minus(before);
    }
    rows.forEach((a, i) => out.set(a.id, parts[i]));
  }
  return out;
}

/** Brings the other invoices that share these fixings up to date (one level, no further). */
export async function propagateFixings(tx, user, fixingIds, exceptInvoiceId, remarks = 'fixing') {
  const others = await tx.bullion_fixing_allocation.findMany({ where: { fixing_id: { in: [...new Set(fixingIds)] }, invoice_id: { not: exceptInvoiceId } }, select: { invoice_id: true } });
  for (const id of new Set(others.map((o) => o.invoice_id))) await recomputeInvoice(tx, user, id, remarks, { propagate: false });
}

/**
 * What the invoice's header adds to what we really pay for the metal: other charges (+) and the discount (-),
 * spread over the pieces in proportion to their cost (the last piece takes the rounding). Fees are not part of
 * it: they are the party's charges to us (income). Decided 2026-12-19; before, only the line amounts were cost.
 * `costs` are Decimals in the order of the pieces; unchanged when any is unknown or there is nothing to spread.
 */
export function spreadHeaderCost(costs, inv, places = 2) {
  const adjust = D(inv.other_charges ?? 0).minus(inv.discount_amount ?? 0);
  if (adjust.eq(0) || !costs.length || costs.some((c) => c == null)) return costs;
  const total = costs.reduce((t, c) => t.plus(c), D(0));
  if (total.lte(0)) return costs;
  let left = adjust;
  return costs.map((c, i) => {
    if (i === costs.length - 1) return c.plus(left);
    const part = adjust.mul(c).div(total).toDecimalPlaces(places);
    left = left.minus(part);
    return c.plus(part);
  });
}

/**
 * Stock cost of an unfixed purchase (working assumption 3: the cost comes from the purchase invoice or the
 * fixing). Once the invoice is fully fixed in money, each piece takes its share: the money at the fixing
 * rates shared by fine weight, plus its own premium. The pieces' costs add up to the invoice's metal value
 * (the last piece takes the rounding). Until then, or when grams were settled in metal (no money value),
 * the pieces have no cost.
 */
async function setPieceCosts(tx, inv, lines, allocs, fixed) {
  if (inv.invoice_type !== 'purchase') return;
  const metal = lines.filter((l) => l.line_type !== 'service' && l.reception_item_id);
  if (!metal.length) return;
  const complete = fixed.complete && allocs.length > 0;
  const fine = metal.reduce((t, l) => t.plus(l.fine_weight_g), D(0));
  // Money at the fixing rates; the premium is added line by line below.
  const atRates = allocs.reduce((t, a) => t.plus(D(a.weight_g).mul(a.bullion_fixing.rate_per_g)), D(0));
  let left = money(fixed.value, fixed.places); // the invoice's metal value: the pieces' costs add up to it
  let costs = metal.map(() => null);
  if (complete && fine.gt(0)) {
    costs = metal.map((l, i) => {
      if (i === metal.length - 1) return left;
      const c = money(atRates.mul(l.fine_weight_g).div(fine).plus(D(l.fine_weight_g).mul(l.premium_per_g ?? 0)).plus(l.other_charges ?? 0), fixed.places);
      left = left.minus(c);
      return c;
    });
    costs = spreadHeaderCost(costs, inv, fixed.places);
  }
  for (const [i, l] of metal.entries()) {
    await tx.bullion_inventory.updateMany({
      where: { reception_item_id: l.reception_item_id, item_type: { not: 'sample' } },
      data: { cost_amount: costs[i] == null ? null : s(costs[i]), cost_currency_code: costs[i] == null ? null : inv.currency_code },
    });
  }
}

/** A fixing's allocated grams and status follow its allocations. */
export async function refreshFixing(tx, user, fixingId) {
  const f = await tx.bullion_fixing.findUnique({ where: { id: fixingId } });
  const sum = await tx.bullion_fixing_allocation.aggregate({ where: { fixing_id: fixingId }, _sum: { weight_g: true } });
  const allocated = D(sum._sum.weight_g ?? 0);
  const data = { allocated_weight_g: s(allocated), updated_at: new Date(), updated_by: user.id };
  if (['open', 'partly_allocated', 'allocated'].includes(f.status)) {
    data.status = allocated.eq(0) ? 'open' : allocated.gte(f.weight_g) ? 'allocated' : 'partly_allocated';
  }
  await tx.bullion_fixing.update({ where: { id: fixingId }, data });
}

const INVOICE_TYPE = { buy: 'purchase', sell: 'sale' };

/** Checks that a fixing may go to an invoice and how many grams are free on each side. */
export async function allocationRoom(tx, fixing, invoiceId) {
  if (!['open', 'partly_allocated'].includes(fixing.status)) throw badRequest('FIXING_STATUS', `This fixing is ${fixing.status}.`);
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) throw badRequest('BAD_REFERENCE', 'Invoice not found.');
  const match =
    inv.party_id === fixing.party_id && inv.metal === fixing.metal && inv.currency_code === fixing.currency_code && inv.invoice_type === INVOICE_TYPE[fixing.fixing_type];
  if (!match) throw badRequest('FIXING_MISMATCH', `Invoice ${inv.invoice_no} is not a ${INVOICE_TYPE[fixing.fixing_type]} of the same supplier/customer, metal and currency.`);
  if (inv.pricing_type !== 'unfixed' || inv.status === 'cancelled') throw badRequest('INVOICE_NOT_OPEN', `Invoice ${inv.invoice_no} is not an open unfixed invoice.`);
  const used = await tx.bullion_fixing_allocation.aggregate({ where: { fixing_id: fixing.id }, _sum: { weight_g: true } });
  return { inv, fixingFree: D(fixing.weight_g).minus(used._sum.weight_g ?? 0), invoiceFree: openGrams(inv) };
}

/** Adds grams of a fixing to an invoice (adds to an existing allocation between the two). */
export async function allocate(tx, user, fixing, invoiceId, weight) {
  const { inv, fixingFree, invoiceFree } = await allocationRoom(tx, fixing, invoiceId);
  const w = D(weight);
  if (w.lte(0)) throw badRequest('BAD_WEIGHT', 'Allocate more than 0 g.');
  if (w.gt(fixingFree)) throw badRequest('FIXING_EXCEEDED', `Only ${fixingFree} g of this fixing are free.`);
  if (w.gt(invoiceFree)) throw badRequest('INVOICE_EXCEEDED', `Invoice ${inv.invoice_no} has only ${invoiceFree} g open.`);
  const existing = await tx.bullion_fixing_allocation.findFirst({ where: { fixing_id: fixing.id, invoice_id: invoiceId } });
  if (existing) {
    await tx.bullion_fixing_allocation.update({ where: { id: existing.id }, data: { weight_g: s(w.plus(existing.weight_g)), updated_at: new Date(), updated_by: user.id } });
  } else {
    await tx.bullion_fixing_allocation.create({
      data: { fixing_id: fixing.id, invoice_id: invoiceId, weight_g: s(w), allocated_at: new Date(), created_by: user.id, updated_by: user.id },
    });
  }
  await recomputeInvoice(tx, user, invoiceId);
  await refreshFixing(tx, user, fixing.id);
}

/** Oldest open invoices first, until the fixing's grams are used. Returns grams allocated. */
export async function autoAllocateFixing(tx, user, fixingId) {
  let fixing = await tx.bullion_fixing.findUnique({ where: { id: fixingId } });
  const invoices = await tx.bullion_invoice.findMany({
    where: {
      party_id: fixing.party_id,
      metal: fixing.metal,
      currency_code: fixing.currency_code,
      invoice_type: INVOICE_TYPE[fixing.fixing_type],
      pricing_type: 'unfixed',
      status: { not: 'cancelled' },
      fixing_status: { in: ['unfixed', 'partly_fixed'] },
    },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  let done = D(0);
  for (const inv of invoices) {
    if (!['open', 'partly_allocated'].includes(fixing.status)) break;
    const { fixingFree, invoiceFree } = await allocationRoom(tx, fixing, inv.id);
    const w = min(fixingFree, invoiceFree);
    if (w.lte(0)) continue;
    await allocate(tx, user, fixing, inv.id, w);
    done = done.plus(w);
    fixing = await tx.bullion_fixing.findUnique({ where: { id: fixingId } });
  }
  return done;
}

/** A new unfixed invoice takes the party's open fixings, oldest first. */
export async function autoAllocateInvoice(tx, user, invoiceId) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (inv.pricing_type !== 'unfixed') return;
  const type = inv.invoice_type === 'purchase' ? 'buy' : 'sell';
  const fixings = await tx.bullion_fixing.findMany({
    where: { party_id: inv.party_id, metal: inv.metal, currency_code: inv.currency_code, fixing_type: type, status: { in: ['open', 'partly_allocated'] } },
    orderBy: [{ fixed_at: 'asc' }, { id: 'asc' }],
  });
  for (const f of fixings) {
    const { fixingFree, invoiceFree } = await allocationRoom(tx, f, invoiceId);
    const w = min(fixingFree, invoiceFree);
    if (invoiceFree.lte(0)) break;
    if (w.gt(0)) await allocate(tx, user, f, invoiceId, w);
  }
}

/** Cancelling an invoice releases its allocations; the fixings become free again. */
export async function releaseInvoice(tx, user, invoiceId) {
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { invoice_id: invoiceId }, select: { fixing_id: true } });
  await tx.bullion_fixing_allocation.deleteMany({ where: { invoice_id: invoiceId } });
  for (const id of new Set(allocs.map((a) => a.fixing_id))) await refreshFixing(tx, user, id);
  await propagateFixings(tx, user, allocs.map((a) => a.fixing_id), invoiceId, 'invoice cancelled');
}

const min = (a, b) => (a.lt(b) ? a : b);

// ---------------------------------------------------------------------------------------------
// Payments on an invoice (A6.2)

/** The invoice's final money is known: fixed price, or unfixed and fully fixed. */
export const totalKnown = (inv) => inv.pricing_type === 'fixed' || inv.fixing_status === 'fixed';

/** Paid = approved payments' allocations (in the invoice's currency); status follows. */
/** The payment direction that pays an invoice: out for a purchase, in for a sale. */
export const payingDirection = (inv) => (inv.invoice_type === 'purchase' ? 'out' : 'in');

/**
 * Net allocated to an invoice by payments with these statuses: payments in its paying direction
 * minus refunds (money back the other way, B4.1, e.g. a negative relicat after "Settle on lab").
 */
async function netAllocated(tx, inv, statuses, exceptAllocationId) {
  const where = (direction) => ({
    invoice_id: inv.id,
    bullion_payment: { status: { in: statuses }, direction },
    ...(exceptAllocationId && { id: { not: exceptAllocationId } }),
  });
  const pay = payingDirection(inv);
  const [paid, back] = await Promise.all([
    tx.bullion_payment_allocation.aggregate({ where: where(pay), _sum: { invoice_amount: true } }),
    tx.bullion_payment_allocation.aggregate({ where: where(pay === 'out' ? 'in' : 'out'), _sum: { invoice_amount: true } }),
  ]);
  return D(paid._sum.invoice_amount ?? 0).minus(back._sum.invoice_amount ?? 0);
}

export async function refreshInvoicePayment(tx, invoiceId) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  const paid = await netAllocated(tx, inv, ['approved']);
  let payment_status = 'unpaid';
  if (paid.gt(0)) {
    payment_status = 'partly_paid';
    // An unfixed invoice cannot be paid or overpaid until fully fixed.
    if (totalKnown(inv) && inv.total_amount != null) {
      if (paid.eq(inv.total_amount)) payment_status = 'paid';
      else if (paid.gt(inv.total_amount)) payment_status = 'overpaid';
    }
  }
  await tx.bullion_invoice.update({ where: { id: invoiceId }, data: { paid_amount: s(paid), payment_status } });
}

/** Net amount allocated to an invoice by payments that still count or wait (refunds deducted). */
export async function allocatedToInvoice(tx, invoiceId, exceptAllocationId) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId }, select: { id: true, invoice_type: true } });
  return netAllocated(tx, inv, ['pending', 'approved'], exceptAllocationId);
}

/** Cancelling an invoice releases its payment allocations; the money becomes an advance. */
export async function releaseInvoicePayments(tx, user, invoiceId) {
  const allocs = await tx.bullion_payment_allocation.findMany({ where: { invoice_id: invoiceId }, select: { payment_id: true } });
  await tx.bullion_payment_allocation.deleteMany({ where: { invoice_id: invoiceId } });
  await refreshInvoicePayment(tx, invoiceId);
  for (const id of new Set(allocs.map((a) => a.payment_id))) await postSource(tx, user, 'payment', id);
}
