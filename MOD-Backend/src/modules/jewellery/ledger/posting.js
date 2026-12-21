// Posting to the jewellery party ledger. Same rules as bullion: rows belong to their source
// document and are rewritten whenever it changes. Debit = the party owes the company; credit = the
// company owes the party (money and fine grams). A11 posts purchases; more sources follow.
import { D } from '../../../utils/weights.js';

const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const moneySides = (v) => (D(v).gte(0) ? { money_debit: s(money(v)), money_credit: null } : { money_debit: null, money_credit: s(money(D(v).neg())) });
const metalSides = (g) => (D(g).gte(0) ? { metal_debit_g: s(g), metal_credit_g: null } : { metal_debit_g: null, metal_credit_g: s(D(g).neg()) });

/**
 * An approved purchase: money → we owe the total. Metal or unfixed → we owe the fine grams (as
 * metal) and the making charge (as money); fixings (A11.2) turn grams into money.
 */
function purchaseRows(p) {
  if (p.status !== 'approved') return [];
  const base = { party_id: p.party_id, location_id: p.location_id, entry_date: p.purchase_date, source_type: 'purchase', source_id: p.id, currency_code: p.currency_code, remarks: p.purchase_no };
  if (p.settlement_type === 'money') return [{ ...base, ...moneySides(D(p.total_amount ?? 0).neg()) }];
  const making = D(p.making_amount ?? 0);
  return [{ ...base, metal: p.metal, ...metalSides(D(p.total_fine_weight_g ?? 0).neg()), ...(making.eq(0) ? {} : moneySides(making.neg())) }];
}

/** A counting fixing: buy turns the party's grams into money we owe them; sell the reverse. */
function fixingRows(f) {
  if (!['open', 'partly_allocated', 'allocated'].includes(f.status)) return [];
  const sign = f.fixing_type === 'buy' ? 1 : -1;
  return [
    {
      party_id: f.party_id, location_id: f.location_id, entry_date: f.fixed_at, source_type: 'fixing', source_id: f.id, currency_code: f.currency_code,
      metal: f.metal, ...metalSides(D(f.weight_g).mul(sign)), ...moneySides(D(f.amount).mul(-sign)), remarks: f.fixing_no,
    },
  ];
}

/**
 * A final sale to a saved customer: money → they owe the total; metal / unfixed → they owe the
 * fine grams and the making (less discount) in money; sell fixings turn grams into money.
 * Walk-ins have no ledger entry. Agent commission reaches the agent when the invoice is final,
 * delivered and (unfixed) fully fixed.
 */
function invoiceRows(inv) {
  if (inv.status !== 'final') return [];
  const base = { location_id: inv.location_id, entry_date: inv.invoice_date, source_type: 'invoice', source_id: inv.id, currency_code: inv.currency_code, remarks: inv.invoice_no };
  const rows = [];
  if (inv.party_id) {
    if (inv.settlement_type === 'money') {
      rows.push({ ...base, party_id: inv.party_id, ...moneySides(inv.total_amount ?? 0) });
    } else {
      const moneyPart = D(inv.making_amount ?? 0).minus(inv.discount_amount ?? 0);
      rows.push({ ...base, party_id: inv.party_id, metal: inv.metal, ...metalSides(D(inv.total_fine_weight_g ?? 0)), ...(moneyPart.eq(0) ? {} : moneySides(moneyPart)) });
    }
  }
  const earned = inv.delivery_status === 'delivered' && (inv.settlement_type !== 'unfixed' || inv.fixing_status === 'fixed');
  if (inv.agent_id && earned && D(inv.commission_amount ?? 0).gt(0)) {
    rows.push({ ...base, party_id: null, agent_id: inv.agent_id, ...moneySides(D(inv.commission_amount).neg()), remarks: `Commission ${inv.invoice_no}` });
  }
  return rows;
}

/** Old gold from a saved customer: we owe them its value (an exchange offsets their invoice). */
function oldGoldRows(o) {
  if (!['approved', 'completed'].includes(o.status) || !o.party_id) return [];
  return [{
    party_id: o.party_id, location_id: o.location_id, entry_date: o.received_at, source_type: 'old_gold', source_id: o.id, currency_code: o.currency_code,
    ...moneySides(D(o.total_value ?? 0).neg()), remarks: o.receipt_no,
  }];
}

/**
 * An approved sales return: a saved customer is owed the refund (or keeps it as credit); the agent's commission on the
 * returned goods goes back (the opposite of the commission row of the invoice).
 */
async function saleReturnRows(tx, r) {
  if (!['approved', 'completed'].includes(r.status)) return [];
  const base = { location_id: r.location_id, entry_date: r.return_date, source_type: 'sale_return', source_id: r.id, currency_code: r.currency_code };
  const rows = [];
  if (r.party_id) rows.push({ ...base, party_id: r.party_id, ...moneySides(D(r.refund_amount ?? 0).neg()), remarks: r.return_no });
  if (D(r.commission_reversed_amount ?? 0).gt(0)) {
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: r.invoice_id }, select: { agent_id: true, invoice_no: true } });
    if (inv?.agent_id) rows.push({ ...base, party_id: null, agent_id: inv.agent_id, ...moneySides(D(r.commission_reversed_amount)), remarks: `Commission back ${inv.invoice_no} (${r.return_no})` });
  }
  return rows;
}

/** A repair ready or delivered for a saved customer: they owe its total (office currency). */
async function repairRows(tx, r) {
  if (!['ready', 'delivered'].includes(r.status) || !r.party_id || D(r.total_amount ?? 0).eq(0)) return [];
  const office = await tx.location.findUnique({ where: { id: r.location_id }, select: { currency_code: true } });
  return [{
    party_id: r.party_id, location_id: r.location_id, entry_date: r.updated_at, source_type: 'repair', source_id: r.id, currency_code: office.currency_code,
    ...moneySides(r.total_amount), remarks: r.repair_no,
  }];
}

/** An approved money payment: in credits the payer; out debits the payee. Walk-ins: no ledger. */
function paymentRows(p) {
  if (p.status !== 'approved' || (!p.party_id && !p.agent_id)) return [];
  const sign = p.direction === 'in' ? -1 : 1;
  const base = { party_id: p.party_id, agent_id: p.agent_id, location_id: p.location_id, entry_date: p.paid_at, source_type: 'payment', source_id: p.id, currency_code: p.currency_code, remarks: p.payment_no };
  // Metal: fine grams (in = credit, out = debit).
  if (p.method === 'metal') return [{ ...base, metal: p.metal, ...metalSides(D(p.metal_fine_weight_g ?? 0).mul(sign)) }];
  return [{ ...base, ...moneySides(D(p.amount ?? 0).mul(sign)) }];
}

export async function postSource(tx, user, sourceType, sourceId) {
  let rows;
  if (sourceType === 'payment') rows = paymentRows(await tx.jewellery_payment.findUnique({ where: { id: sourceId } }));
  else if (sourceType === 'repair') rows = await repairRows(tx, await tx.jewellery_repair.findUnique({ where: { id: sourceId } }));
  else if (sourceType === 'sale_return') rows = await saleReturnRows(tx, await tx.jewellery_sale_return.findUnique({ where: { id: sourceId } }));
  else if (sourceType === 'old_gold') rows = oldGoldRows(await tx.jewellery_old_gold.findUnique({ where: { id: sourceId } }));
  else
  if (sourceType === 'invoice') rows = invoiceRows(await tx.jewellery_invoice.findUnique({ where: { id: sourceId } }));
  else if (sourceType === 'purchase') rows = purchaseRows(await tx.jewellery_purchase.findUnique({ where: { id: sourceId } }));
  else if (sourceType === 'fixing') rows = fixingRows(await tx.jewellery_fixing.findUnique({ where: { id: sourceId } }));
  else throw new Error(`Unknown jewellery ledger source: ${sourceType}`);
  await tx.jewellery_party_ledger.deleteMany({ where: { source_type: sourceType, source_id: sourceId } });
  if (rows.length) await tx.jewellery_party_ledger.createMany({ data: rows.map((r) => ({ ...r, created_by: user.id, updated_by: user.id })) });
}
