// Purchase invoice lines (B3.2), same rules as the server: a bar line's fine weight comes from the
// chosen source (agreed = the reception's declared values, lab = the report that counts); amount =
// fine × (rate + premium) + charges, rounded to 2 decimals. Fixed price only; unfixed lines have
// no amount until fixing.

import { amountOf, roundTo, sumTo } from '../../lib/exact.js';

const num = (v) => (v === '' || v == null ? null : Number(v));
export const DEC4 = /^-?\d+(\.\d{1,4})?$/;
// A rate per gram keeps 8 decimals (a rate typed for a weight type is divided by its grams).
export const DEC8 = /^-?\d+(\.\d{1,8})?$/;
export const DEC2 = /^-?\d+(\.\d{1,2})?$/;

/** Fine grams of a picked bar for a source ('declared' | 'lab'). */
export function barFine(bar, source) {
  if (source === 'lab') return num(bar.lab?.fine_weight_g);
  const fine = num(bar.declared_fine_weight_g);
  if (fine != null) return fine;
  const net = num(bar.declared_net_weight_g ?? bar.declared_gross_weight_g);
  const p = num(bar.declared_purity_pct);
  return net == null || p == null ? null : Math.round(net * p * 10) / 1000;
}

/** Fine grams of a line row: a bar (purchase) or a stock record (sale, B3.3). */
export const rowFine = (row) => (row.stock ? num(row.stock.fine_weight_g) : barFine(row.bar, row.source));

/** Gross grams of a line row (a bar's declared gross, or the stock record's): what a shipping charge is worked out on. */
export const rowGross = (row) => num(row.stock ? row.stock.gross_weight_g : row.bar.declared_gross_weight_g);

/** Carat from purity %. */
export const karatOf = (pct) => (pct == null ? null : Math.round((Number(pct) / 100) * 24 * 1000) / 1000);

/** Amount of a bar line on a fixed invoice, or null when rate or weights are missing. */
export function lineAmount(row, base, places = 2) {
  const fine = rowFine(row);
  const rate = num(row.rate) ?? num(base);
  if (fine == null || rate == null) return null;
  return amountOf(fine, rate, num(row.premium) ?? 0, num(row.charges) ?? 0, places);
}

/** Totals: { fine, metal, fees, total } — fees are deducted on a purchase, added on a sale. */
export function totals(rows, fees, base, { discount, other, fixed, sale = false, places = 2 }) {
  const fine = rows.reduce((a, r) => a + (rowFine(r) ?? 0), 0);
  // Typed fees, discount and other charges are kept in the currency's decimals, like the server does.
  const feeSum = sumTo(places, ...fees.map((f) => roundTo(num(f.amount) ?? 0, places)));
  if (!fixed) return { fine, metal: null, fees: feeSum, total: null };
  const amounts = rows.map((r) => lineAmount(r, base, places));
  const metal = amounts.some((a) => a == null) ? null : sumTo(places, ...amounts);
  const total = metal == null ? null : sumTo(places, metal, sale ? feeSum : -feeSum, -roundTo(num(discount) ?? 0, places), roundTo(num(other) ?? 0, places));
  return { fine, metal, fees: feeSum, total };
}

let seq = 0;
/** A picked bar → an editable line row. */
export const barRow = (bar, reception, extra = {}) => ({ key: `b${bar.id}-${++seq}`, bar: { ...bar, reception }, source: 'declared', rate: '', premium: '', charges: '', ...extra });

/** Saved invoice line → row (keeps the line id so its rate stays). */
export function rowFromLine(line, bar, base) {
  const rate = line.rate_per_g == null ? '' : String(Number(line.rate_per_g));
  return barRow(bar, bar.reception, {
    id: line.id,
    source: line.value_source === 'lab' ? 'lab' : 'declared',
    rate: rate && rate !== base ? rate : '',
    premium: line.premium_per_g == null || Number(line.premium_per_g) === 0 ? '' : String(Number(line.premium_per_g)),
    charges: line.other_charges == null || Number(line.other_charges) === 0 ? '' : String(Number(line.other_charges)),
  });
}

/** Row → API line. */
export const toLine = (r, metal, base, fixed) => ({
  ...(r.id && { id: r.id }),
  line_type: metal,
  reception_item_id: r.bar.id,
  value_source: r.source,
  ...(fixed && { rate_per_g: r.rate || base || null }),
  premium_per_g: r.premium || null,
  other_charges: r.charges || null,
});

/** A picked stock record → an editable sale line row. */
export const stockRow = (stock, extra = {}) => ({ key: `s${stock.id}-${++seq}`, stock, rate: '', premium: '', charges: '', ...extra });

/** Saved sale line → row. */
export function stockRowFromLine(line, stock, base) {
  const rate = line.rate_per_g == null ? '' : String(Number(line.rate_per_g));
  return stockRow(stock, {
    id: line.id,
    rate: rate && rate !== base ? rate : '',
    premium: line.premium_per_g == null || Number(line.premium_per_g) === 0 ? '' : String(Number(line.premium_per_g)),
    charges: line.other_charges == null || Number(line.other_charges) === 0 ? '' : String(Number(line.other_charges)),
  });
}

/** Sale row → API line. */
export const toStockLine = (r, metal, base, fixed) => ({
  ...(r.id && { id: r.id }),
  line_type: metal,
  inventory_id: r.stock.id,
  ...(fixed && { rate_per_g: r.rate || base || null }),
  premium_per_g: r.premium || null,
  other_charges: r.charges || null,
});
