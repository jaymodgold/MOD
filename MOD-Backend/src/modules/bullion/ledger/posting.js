// Posting to the bullion party/agent ledger (A7). Rows belong to their source document and are
// rewritten whenever it changes ("overwritten when the source changes"), so posting is always:
// delete the source's rows, then write what the source says now. No service imports here.
//
// Sides: debit = the party owes the company; credit = the company owes the party. The same for
// metal in grams. A party's balance = debits - credits (positive: they owe us).
import { D } from '../../../utils/weights.js';
import { placesOf } from '../../../utils/places.js';

const s = (v) => (v == null ? null : v.toString());
const money = (v, places = 2) => D(v).toDecimalPlaces(places);

/** A signed amount (+ = debit) as the two columns. */
const moneySides = (v) => (D(v).gte(0) ? { money_debit: s(money(v)), money_credit: null } : { money_debit: null, money_credit: s(money(D(v).neg())) });
const metalSides = (g) => (D(g).gte(0) ? { metal_debit_g: s(g), metal_credit_g: null } : { metal_debit_g: null, metal_credit_g: s(D(g).neg()) });

function invoiceRows(inv, lines, places = 2) {
  if (inv.status === 'cancelled') return [];
  const base = { party_id: inv.party_id, location_id: inv.location_id, entry_date: inv.invoice_date, source_type: 'invoice', source_id: inv.id, currency_code: inv.currency_code, remarks: inv.invoice_no };
  const sign = inv.invoice_type === 'sale' ? 1 : -1; // a sale: the customer owes us
  const rows = [];
  if (inv.pricing_type === 'fixed') {
    if (inv.total_amount != null) rows.push({ ...base, ...moneySides(D(inv.total_amount).mul(sign)) });
  } else {
    // Metal now; fixings turn the grams into money. The invoice keeps the premium, fees,
    // discount and other charges, so fully fixed = the invoice total.
    const metal = lines.filter((l) => l.line_type !== 'service');
    const fees = lines.filter((l) => l.line_type === 'service').reduce((t, l) => t.plus(l.amount), D(0));
    // Premium per gram plus the bars' own other charges (a lump), the money that does not depend on the fixing rate.
    const premium = metal.reduce((t, l) => t.plus(D(l.fine_weight_g).mul(l.premium_per_g ?? 0)).plus(l.other_charges ?? 0), D(0));
    // The premium is rounded once, as the invoice does (its allocations add up to it), then the 2-decimal amounts.
    const value = money(premium, places).plus(inv.invoice_type === 'purchase' ? fees.neg() : fees).minus(inv.discount_amount ?? 0).plus(inv.other_charges ?? 0);
    const fine = metal.reduce((t, l) => t.plus(l.fine_weight_g), D(0));
    rows.push({ ...base, metal: inv.metal, ...metalSides(fine.mul(sign)), ...(money(value).eq(0) ? {} : moneySides(value.mul(sign))) });
  }
  // Agent commission reaches the agent's account when the invoice is final.
  if (inv.agent_id && inv.status === 'final' && inv.commission_amount != null && D(inv.commission_amount).gt(0)) {
    rows.push({ ...base, party_id: null, agent_id: inv.agent_id, ...moneySides(D(inv.commission_amount).neg()), remarks: `Commission ${inv.invoice_no}` });
  }
  return rows;
}

function fixingRows(f) {
  if (!['open', 'partly_allocated', 'allocated'].includes(f.status)) return [];
  const sign = f.fixing_type === 'buy' ? 1 : -1; // buy: the party's grams become money we owe them
  return [
    {
      party_id: f.party_id,
      location_id: f.location_id,
      entry_date: f.fixed_at,
      source_type: 'fixing',
      source_id: f.id,
      currency_code: f.currency_code,
      metal: f.metal,
      ...metalSides(D(f.weight_g).mul(sign)),
      ...moneySides(D(f.amount).mul(-sign)),
      remarks: f.fixing_no,
    },
  ];
}

function paymentRows(p, allocs) {
  if (p.status !== 'approved') return [];
  const sign = p.direction === 'out' ? 1 : -1; // paid out: they owe us that much more
  const base = { party_id: p.party_id, agent_id: p.agent_id, location_id: p.location_id, entry_date: p.paid_at, source_type: 'payment', source_id: p.id, remarks: p.payment_no };
  // Metal payment: fine grams (metal out = debit, like money out).
  if (p.method === 'metal') return [{ ...base, metal: p.metal, ...metalSides(D(p.metal_fine_weight_g ?? 0).mul(sign)) }];
  // Allocated parts in the invoice's currency; the rest (advance) in the payment's currency.
  const byCurrency = new Map();
  let allocated = D(0);
  for (const a of allocs) {
    const ccy = a.bullion_invoice?.currency_code ?? p.currency_code;
    byCurrency.set(ccy, (byCurrency.get(ccy) ?? D(0)).plus(a.invoice_amount ?? a.amount));
    allocated = allocated.plus(a.amount);
  }
  const rest = D(p.amount).minus(allocated);
  if (rest.gt(0)) byCurrency.set(p.currency_code, (byCurrency.get(p.currency_code) ?? D(0)).plus(rest));
  return [...byCurrency].map(([currency_code, v]) => ({ ...base, currency_code, ...moneySides(v.mul(sign)) }));
}

// Swap: an approved charge; positive = the party owes the company.
// Net position: one row per office, as split when the charge was made.
function swapRows(c, inv, offices) {
  if (c.status !== 'approved') return [];
  if (!inv && offices?.length) {
    return offices.map((o) => ({
      party_id: c.party_id, location_id: o.location_id, entry_date: c.swap_date, source_type: 'swap', source_id: c.id,
      currency_code: c.currency_code, ...moneySides(o.amount), remarks: `Swap net position ${c.metal}`,
    }));
  }
  return [
    {
      party_id: c.party_id,
      location_id: inv?.location_id ?? null,
      entry_date: c.swap_date,
      source_type: 'swap',
      source_id: c.id,
      currency_code: c.currency_code,
      ...moneySides(c.amount),
      remarks: inv ? `Swap ${inv.invoice_no}` : 'Swap',
    },
  ];
}

/** Rewrites the ledger rows of one source document. */
export async function postSource(tx, user, sourceType, sourceId) {
  let rows = [];
  if (sourceType === 'invoice') {
    const inv = await tx.bullion_invoice.findUnique({ where: { id: sourceId } });
    rows = invoiceRows(inv, await tx.bullion_invoice_item.findMany({ where: { invoice_id: sourceId } }), await placesOf(tx, inv.currency_code));
  } else if (sourceType === 'fixing') {
    rows = fixingRows(await tx.bullion_fixing.findUnique({ where: { id: sourceId } }));
  } else if (sourceType === 'payment') {
    const p = await tx.bullion_payment.findUnique({ where: { id: sourceId } });
    const allocs = await tx.bullion_payment_allocation.findMany({ where: { payment_id: sourceId }, include: { bullion_invoice: { select: { currency_code: true } } } });
    rows = paymentRows(p, allocs);
  } else if (sourceType === 'swap') {
    const c = await tx.bullion_swap_charge.findUnique({ where: { id: sourceId } });
    const inv = c.invoice_id ? await tx.bullion_invoice.findUnique({ where: { id: c.invoice_id }, select: { location_id: true, invoice_no: true } }) : null;
    const request = inv
      ? null
      : await tx.approval_request.findFirst({ where: { table_name: 'bullion_swap_charge', record_id: sourceId }, orderBy: { id: 'desc' }, select: { proposed_changes: true } });
    rows = swapRows(c, inv, request?.proposed_changes?.offices);
  } else {
    throw new Error(`Unknown ledger source: ${sourceType}`);
  }
  await tx.bullion_party_ledger.deleteMany({ where: { source_type: sourceType, source_id: sourceId } });
  if (rows.length) {
    await tx.bullion_party_ledger.createMany({ data: rows.map((r) => ({ ...r, created_by: user.id, updated_by: user.id })) });
  }
}
