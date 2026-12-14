// Jewellery fixing allocations (A11.2), shared by purchases and fixings so neither imports the
// other. A buy fixing goes to the supplier's unfixed purchases (same metal and currency); sell
// fixings wait for unfixed wholesale invoices (A12).
// Fixed value of a purchase = its allocations' grams x fixing rate. Purchase total = making +
// fixed value. Each change of fixed value is shared over the lines by fine weight and added to
// their stock cost.
import { badRequest } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { postSource } from '../ledger/posting.js';

const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const min = (a, b) => (a.lt(b) ? a : b);
const COUNTING = ['open', 'partly_allocated', 'allocated'];

/** Grams of a purchase still open for fixing. */
const openGrams = (p) => D(p.total_fine_weight_g ?? 0).minus(p.fixed_weight_g ?? 0).minus(p.metal_settled_weight_g ?? 0);

/** Adds `delta` money to the stock cost of a purchase's lines, by fine weight. */
async function addCost(tx, user, purchase, delta) {
  if (D(delta).eq(0)) return;
  const lines = await tx.jewellery_purchase_item.findMany({ where: { purchase_id: purchase.id, stock_id: { not: null } }, orderBy: { line_no: 'asc' } });
  const fine = lines.reduce((t, l) => t.plus(l.fine_weight_g ?? 0), D(0));
  if (fine.eq(0)) return;
  let left = D(delta);
  for (const [i, l] of lines.entries()) {
    const part = i === lines.length - 1 ? left : money(D(delta).mul(l.fine_weight_g ?? 0).div(fine));
    left = left.minus(part);
    const stock = await tx.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    await tx.jewellery_stock.update({
      where: { id: stock.id },
      data: { cost_amount: s(money(D(stock.cost_amount ?? 0).plus(part))), cost_currency_code: stock.cost_currency_code ?? purchase.currency_code, updated_at: new Date(), updated_by: user.id },
    });
  }
}

/** Brings an unfixed purchase in step with its allocations. */
export async function recomputePurchase(tx, user, purchaseId) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id: purchaseId } });
  const allocs = await tx.jewellery_fixing_allocation.findMany({ where: { purchase_id: purchaseId }, include: { jewellery_fixing: { select: { rate_per_g: true } } } });
  let fixed = D(0);
  let value = D(0);
  for (const a of allocs) {
    const amount = money(D(a.weight_g).mul(a.jewellery_fixing.rate_per_g));
    if (!D(a.amount ?? -1).eq(amount)) await tx.jewellery_fixing_allocation.update({ where: { id: a.id }, data: { amount: s(amount), updated_at: new Date() } });
    fixed = fixed.plus(a.weight_g);
    value = value.plus(amount);
  }
  const fine = D(p.total_fine_weight_g ?? 0);
  if (fixed.gt(fine)) throw badRequest('FIXED_ABOVE_FINE', `${fixed} g are fixed but purchase ${p.purchase_no} has ${fine} g.`);
  const open = fine.minus(fixed).minus(p.metal_settled_weight_g ?? 0);
  await tx.jewellery_purchase.update({
    where: { id: purchaseId },
    data: {
      fixed_weight_g: s(fixed),
      fixing_status: open.lte(0) ? 'fixed' : fixed.gt(0) ? 'partly_fixed' : 'unfixed',
      metal_amount: s(value),
      total_amount: s(money(D(p.making_amount ?? 0).plus(value))),
      updated_at: new Date(),
      updated_by: user.id,
    },
  });
  await addCost(tx, user, p, value.minus(p.metal_amount ?? 0));
}

/** A fixing's allocated grams and status follow its allocations. */
export async function refreshFixing(tx, user, fixingId) {
  const f = await tx.jewellery_fixing.findUnique({ where: { id: fixingId } });
  const sum = await tx.jewellery_fixing_allocation.aggregate({ where: { fixing_id: fixingId }, _sum: { weight_g: true } });
  const allocated = D(sum._sum.weight_g ?? 0);
  const data = { allocated_weight_g: s(allocated), updated_at: new Date(), updated_by: user.id };
  if (COUNTING.includes(f.status)) data.status = allocated.eq(0) ? 'open' : allocated.gte(f.weight_g) ? 'allocated' : 'partly_allocated';
  await tx.jewellery_fixing.update({ where: { id: fixingId }, data });
}

// ---------------------------------------------------------------------------------------------
// Sales invoices (A12.2): sell fixings turn a wholesale customer's owed grams into money.

/** Brings an unfixed sales invoice in step with its allocations; ledger re-posted (commission). */
export async function recomputeInvoice(tx, user, invoiceId) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  const allocs = await tx.jewellery_fixing_allocation.findMany({ where: { invoice_id: invoiceId }, include: { jewellery_fixing: { select: { rate_per_g: true } } } });
  let fixed = D(0);
  let value = D(0);
  for (const a of allocs) {
    const amount = money(D(a.weight_g).mul(a.jewellery_fixing.rate_per_g));
    if (!D(a.amount ?? -1).eq(amount)) await tx.jewellery_fixing_allocation.update({ where: { id: a.id }, data: { amount: s(amount), updated_at: new Date() } });
    fixed = fixed.plus(a.weight_g);
    value = value.plus(amount);
  }
  const fine = D(inv.total_fine_weight_g ?? 0);
  if (fixed.gt(fine)) throw badRequest('FIXED_ABOVE_FINE', `${fixed} g are fixed but invoice ${inv.invoice_no} has ${fine} g.`);
  const open = fine.minus(fixed).minus(inv.metal_settled_weight_g ?? 0);
  await tx.jewellery_invoice.update({
    where: { id: invoiceId },
    data: {
      fixed_weight_g: s(fixed),
      fixing_status: open.lte(0) ? 'fixed' : fixed.gt(0) ? 'partly_fixed' : 'unfixed',
      metal_amount: s(value),
      total_amount: s(money(D(inv.making_amount ?? 0).minus(inv.discount_amount ?? 0).plus(value))),
      updated_at: new Date(),
      updated_by: user.id,
    },
  });
  await postSource(tx, user, 'invoice', invoiceId);
}

const invoiceOpenGrams = (inv) => D(inv.total_fine_weight_g ?? 0).minus(inv.fixed_weight_g ?? 0).minus(inv.metal_settled_weight_g ?? 0);

export async function invoiceRoom(tx, fixing, invoiceId) {
  if (!['open', 'partly_allocated'].includes(fixing.status)) throw badRequest('FIXING_STATUS', `This fixing is ${fixing.status}.`);
  if (fixing.fixing_type !== 'sell') throw badRequest('FIXING_MISMATCH', 'A buy fixing goes to unfixed purchases, not sales.');
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) throw badRequest('BAD_REFERENCE', 'Invoice not found.');
  if (inv.party_id !== fixing.party_id || inv.metal !== fixing.metal || inv.currency_code !== fixing.currency_code) {
    throw badRequest('FIXING_MISMATCH', `Invoice ${inv.invoice_no} is not for the same customer, metal and currency.`);
  }
  if (inv.settlement_type !== 'unfixed' || inv.status !== 'final') throw badRequest('INVOICE_NOT_OPEN', `Invoice ${inv.invoice_no} is not a final unfixed invoice.`);
  const used = await tx.jewellery_fixing_allocation.aggregate({ where: { fixing_id: fixing.id }, _sum: { weight_g: true } });
  return { inv, fixingFree: D(fixing.weight_g).minus(used._sum.weight_g ?? 0), invoiceFree: invoiceOpenGrams(inv) };
}

export async function allocateInvoice(tx, user, fixing, invoiceId, weight) {
  const { inv, fixingFree, invoiceFree } = await invoiceRoom(tx, fixing, invoiceId);
  const w = D(weight);
  if (w.lte(0)) throw badRequest('BAD_WEIGHT', 'Allocate more than 0 g.');
  if (w.gt(fixingFree)) throw badRequest('FIXING_EXCEEDED', `Only ${fixingFree} g of this fixing are free.`);
  if (w.gt(invoiceFree)) throw badRequest('INVOICE_EXCEEDED', `Invoice ${inv.invoice_no} has only ${invoiceFree} g open.`);
  const existing = await tx.jewellery_fixing_allocation.findFirst({ where: { fixing_id: fixing.id, invoice_id: invoiceId } });
  if (existing) {
    await tx.jewellery_fixing_allocation.update({ where: { id: existing.id }, data: { weight_g: s(w.plus(existing.weight_g)), updated_at: new Date(), updated_by: user.id } });
  } else {
    await tx.jewellery_fixing_allocation.create({ data: { fixing_id: fixing.id, invoice_id: invoiceId, weight_g: s(w), allocated_at: new Date(), created_by: user.id, updated_by: user.id } });
  }
  await recomputeInvoice(tx, user, invoiceId);
  await refreshFixing(tx, user, fixing.id);
}

/** A final unfixed invoice takes the customer's open sell fixings, oldest first. */
export async function autoAllocateInvoice(tx, user, invoiceId) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  if (inv.settlement_type !== 'unfixed' || inv.status !== 'final') return;
  const fixings = await tx.jewellery_fixing.findMany({
    where: { party_id: inv.party_id, metal: inv.metal, currency_code: inv.currency_code, fixing_type: 'sell', status: { in: ['open', 'partly_allocated'] } },
    orderBy: [{ fixed_at: 'asc' }, { id: 'asc' }],
  });
  for (const f of fixings) {
    const { fixingFree, invoiceFree } = await invoiceRoom(tx, f, invoiceId);
    if (invoiceFree.lte(0)) break;
    const w = min(fixingFree, invoiceFree);
    if (w.gt(0)) await allocateInvoice(tx, user, f, invoiceId, w);
  }
}

/** Checks a fixing may go to a purchase; grams free on each side. */
export async function allocationRoom(tx, fixing, purchaseId) {
  if (!['open', 'partly_allocated'].includes(fixing.status)) throw badRequest('FIXING_STATUS', `This fixing is ${fixing.status}.`);
  if (fixing.fixing_type !== 'buy') throw badRequest('FIXING_MISMATCH', 'A sell fixing goes to unfixed sales invoices, not purchases.');
  const p = await tx.jewellery_purchase.findUnique({ where: { id: purchaseId } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Purchase not found.');
  if (p.party_id !== fixing.party_id || p.metal !== fixing.metal || p.currency_code !== fixing.currency_code) {
    throw badRequest('FIXING_MISMATCH', `Purchase ${p.purchase_no} is not from the same supplier, metal and currency.`);
  }
  if (p.settlement_type !== 'unfixed' || p.status !== 'approved') throw badRequest('PURCHASE_NOT_OPEN', `Purchase ${p.purchase_no} is not an approved unfixed purchase.`);
  const used = await tx.jewellery_fixing_allocation.aggregate({ where: { fixing_id: fixing.id }, _sum: { weight_g: true } });
  return { p, fixingFree: D(fixing.weight_g).minus(used._sum.weight_g ?? 0), purchaseFree: openGrams(p) };
}

export async function allocate(tx, user, fixing, purchaseId, weight) {
  const { p, fixingFree, purchaseFree } = await allocationRoom(tx, fixing, purchaseId);
  const w = D(weight);
  if (w.lte(0)) throw badRequest('BAD_WEIGHT', 'Allocate more than 0 g.');
  if (w.gt(fixingFree)) throw badRequest('FIXING_EXCEEDED', `Only ${fixingFree} g of this fixing are free.`);
  if (w.gt(purchaseFree)) throw badRequest('PURCHASE_EXCEEDED', `Purchase ${p.purchase_no} has only ${purchaseFree} g open.`);
  const existing = await tx.jewellery_fixing_allocation.findFirst({ where: { fixing_id: fixing.id, purchase_id: purchaseId } });
  if (existing) {
    await tx.jewellery_fixing_allocation.update({ where: { id: existing.id }, data: { weight_g: s(w.plus(existing.weight_g)), updated_at: new Date(), updated_by: user.id } });
  } else {
    await tx.jewellery_fixing_allocation.create({ data: { fixing_id: fixing.id, purchase_id: purchaseId, weight_g: s(w), allocated_at: new Date(), created_by: user.id, updated_by: user.id } });
  }
  await recomputePurchase(tx, user, purchaseId);
  await refreshFixing(tx, user, fixing.id);
}

/** Oldest open purchases first until the fixing's grams are used. */
export async function autoAllocateFixing(tx, user, fixingId) {
  let fixing = await tx.jewellery_fixing.findUnique({ where: { id: fixingId } });
  if (fixing.fixing_type === 'sell') return autoAllocateSell(tx, user, fixing);
  const purchases = await tx.jewellery_purchase.findMany({
    where: { party_id: fixing.party_id, metal: fixing.metal, currency_code: fixing.currency_code, settlement_type: 'unfixed', status: 'approved', fixing_status: { in: ['unfixed', 'partly_fixed'] } },
    orderBy: [{ purchase_date: 'asc' }, { id: 'asc' }],
  });
  let done = D(0);
  for (const p of purchases) {
    if (!['open', 'partly_allocated'].includes(fixing.status)) break;
    const { fixingFree, purchaseFree } = await allocationRoom(tx, fixing, p.id);
    const w = min(fixingFree, purchaseFree);
    if (w.lte(0)) continue;
    await allocate(tx, user, fixing, p.id, w);
    done = done.plus(w);
    fixing = await tx.jewellery_fixing.findUnique({ where: { id: fixingId } });
  }
  return done;
}

/** A newly approved unfixed purchase takes the supplier's open buy fixings, oldest first. */
export async function autoAllocatePurchase(tx, user, purchaseId) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id: purchaseId } });
  if (p.settlement_type !== 'unfixed') return;
  const fixings = await tx.jewellery_fixing.findMany({
    where: { party_id: p.party_id, metal: p.metal, currency_code: p.currency_code, fixing_type: 'buy', status: { in: ['open', 'partly_allocated'] } },
    orderBy: [{ fixed_at: 'asc' }, { id: 'asc' }],
  });
  for (const f of fixings) {
    const { fixingFree, purchaseFree } = await allocationRoom(tx, f, purchaseId);
    if (purchaseFree.lte(0)) break;
    const w = min(fixingFree, purchaseFree);
    if (w.gt(0)) await allocate(tx, user, f, purchaseId, w);
  }
}

/** Oldest final unfixed invoices of the customer first. */
async function autoAllocateSell(tx, user, fixing) {
  const invoices = await tx.jewellery_invoice.findMany({
    where: { party_id: fixing.party_id, metal: fixing.metal, currency_code: fixing.currency_code, settlement_type: 'unfixed', status: 'final', fixing_status: { in: ['unfixed', 'partly_fixed'] } },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  let done = D(0);
  let f = fixing;
  for (const inv of invoices) {
    if (!['open', 'partly_allocated'].includes(f.status)) break;
    const { fixingFree, invoiceFree } = await invoiceRoom(tx, f, inv.id);
    const w = min(fixingFree, invoiceFree);
    if (w.lte(0)) continue;
    await allocateInvoice(tx, user, f, inv.id, w);
    done = done.plus(w);
    f = await tx.jewellery_fixing.findUnique({ where: { id: f.id } });
  }
  return done;
}

/** Removes a fixing's allocations (cancel); its purchases and invoices are recomputed. */
export async function releaseFixing(tx, user, fixingId) {
  const allocs = await tx.jewellery_fixing_allocation.findMany({ where: { fixing_id: fixingId }, select: { purchase_id: true, invoice_id: true } });
  await tx.jewellery_fixing_allocation.deleteMany({ where: { fixing_id: fixingId } });
  for (const id of new Set(allocs.map((a) => a.purchase_id).filter(Boolean))) await recomputePurchase(tx, user, id);
  for (const id of new Set(allocs.map((a) => a.invoice_id).filter(Boolean))) await recomputeInvoice(tx, user, id);
  await refreshFixing(tx, user, fixingId);
}
