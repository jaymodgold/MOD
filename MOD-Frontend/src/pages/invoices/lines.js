// Purchase invoice lines (B3.2), same rules as the server: a bar line's fine weight comes from the
// chosen source (agreed = the reception's declared values, lab = the report that counts); amount =
// fine × (rate + premium) + charges, rounded to 2 decimals. Fixed price only; unfixed lines have
// no amount until fixing.

const num = (v) => (v === '' || v == null ? null : Number(v));
const round2 = (v) => Math.round(v * 100) / 100;
export const DEC4 = /^-?\d+(\.\d{1,4})?$/;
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

/** Carat from purity %. */
export const karatOf = (pct) => (pct == null ? null : Math.round((Number(pct) / 100) * 24 * 1000) / 1000);

/** Amount of a bar line on a fixed invoice, or null when rate or weights are missing. */
export function lineAmount(row, base) {
  const fine = rowFine(row);
  const rate = num(row.rate) ?? num(base);
  if (fine == null || rate == null) return null;
  return round2(fine * (rate + (num(row.premium) ?? 0)) + (num(row.charges) ?? 0));
}

/** Totals: { fine, metal, fees, total } — fees are deducted on a purchase, added on a sale. */
export function totals(rows, fees, base, { discount, other, fixed, sale = false }) {
  const fine = rows.reduce((a, r) => a + (rowFine(r) ?? 0), 0);
  const feeSum = fees.reduce((a, f) => a + (num(f.amount) ?? 0), 0);
  if (!fixed) return { fine, metal: null, fees: feeSum, total: null };
  const amounts = rows.map((r) => lineAmount(r, base));
  const metal = amounts.some((a) => a == null) ? null : amounts.reduce((a, b) => a + b, 0);
  const total = metal == null ? null : round2(metal + (sale ? feeSum : -feeSum) - (num(discount) ?? 0) + (num(other) ?? 0));
  return { fine, metal, fees: feeSum, total };
}

let seq = 0;
/** A picked bar → an editable line row. */
export const barRow = (bar, reception, extra = {}) => ({ key: `b${bar.id}-${++seq}`, bar: { ...bar, reception }, source: 'declared', rate: '', premium: '', charges: '', ...extra });

/**
 * A bar typed on the invoice itself (purchase, new invoice only): its reception is made when the invoice
 * is saved. `w` and `k` are what is typed (grams, carat); `bar` is rebuilt from them so the usual
 * fine-weight and amount maths apply.
 */
export function withNewBar(row, patch = {}) {
  const r = { ...row, ...patch };
  const w = num(r.w);
  const k = num(r.k);
  r.bar = { id: null, line_no: null, declared_gross_weight_g: w == null ? null : r.w, declared_karat: k == null ? null : r.k, declared_purity_pct: k == null ? null : Math.round((k / 24) * 100 * 1000) / 1000, reception: null };
  return r;
}
export const newBarRow = (extra = {}) => withNewBar({ key: `n${++seq}`, newBar: true, w: '', k: '', source: 'declared', rate: '', premium: '', charges: '', ...extra });

/** Typed bar rows that are not usable yet: weight above 0 (3 decimals) and a carat above 0 up to 24 are needed. */
export const badNewBars = (rows) =>
  rows.some((r) => r.newBar && (!/^\d+(\.\d{1,3})?$/.test(r.w) || Number(r.w) <= 0 || !/^\d+(\.\d{1,3})?$/.test(r.k) || Number(r.k) <= 0 || Number(r.k) > 24));

/** Typed bar row → the invoice's `new_bars` entry. */
export const toNewBar = (r, base, fixed) => ({
  weight_g: r.w,
  karat: r.k,
  value_source: 'declared',
  ...(fixed && { rate_per_g: r.rate || base || null }),
  premium_per_g: r.premium || null,
  other_charges: r.charges || null,
});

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
