// Jewellery stock helpers: list filters, today's price of a piece, totals of weight stock.

export const ALL = 'all';
export const METALS = ['gold', 'silver'];
export const STATUSES = ['in_stock', 'reserved', 'in_transit', 'in_process', 'sold', 'used_as_payment', 'melted', 'returned', 'written_off', 'merged'];
export const START = { search: '', category_id: ALL, purity_name: ALL, metal: ALL, location_id: ALL, status: 'in_stock' };

/** API url of one page of the stock list; tracking = tagged | weight. */
export function listUrl(tracking, f, page, pageSize) {
  const p = new URLSearchParams({ tracking, page: String(page), page_size: String(pageSize) });
  for (const k of ['search', 'category_id', 'purity_name', 'metal', 'location_id', 'status']) if (f[k] && f[k] !== ALL) p.set(k, f[k]);
  return `/jewellery/stock?${p}`;
}

const num = (v) => (v == null || v === '' ? null : Number(v));

/**
 * Today's retail price of a tagged piece, as a sale would start it: net g × the office's sell
 * rate for its karat, plus the making charge (the piece's own, else its category's when in the
 * same currency; per gram × net g, or per piece). Null when there is no rate for its karat.
 * rates: the office's current sheet { currency_code, data: [{ metal, purity_name, sell_rate_per_g }] }.
 */
export function todaysPrice(piece, rates, category) {
  const rate = rates?.data?.find((r) => r.metal === piece.metal && r.purity_name === piece.purity_name);
  const sell = num(rate?.sell_rate_per_g);
  const net = num(piece.net_weight_g);
  if (sell == null || net == null) return null;
  let type = piece.making_charge_type;
  let value = num(piece.making_charge_value);
  if (value == null && category?.making_charge_value != null && category.currency_code === rates.currency_code) {
    type = category.making_charge_type;
    value = num(category.making_charge_value);
  }
  const making = value == null ? 0 : type === 'per_piece' ? value * Math.max(1, piece.quantity || 1) : value * net;
  return { amount: Math.round((net * sell + making) * 100) / 100, currency: rates.currency_code };
}

/** Totals of weight-stock rows: quantity, gross, net, reserved g and cost per currency. */
export function weightTotals(rows) {
  const t = { quantity: 0, gross: 0, net: 0, reserved: 0, cost: {} };
  for (const r of rows) {
    t.quantity += r.quantity || 0;
    t.gross += num(r.gross_weight_g) ?? 0;
    t.net += num(r.net_weight_g) ?? 0;
    t.reserved += num(r.reserved_weight_g) ?? 0;
    if (r.cost_amount != null) t.cost[r.cost_currency_code] = (t.cost[r.cost_currency_code] ?? 0) + Number(r.cost_amount);
  }
  return t;
}

/** Average cost per net gram of a lot, or null. */
export const avgCost = (r) => (r.cost_amount != null && num(r.net_weight_g) > 0 ? Number(r.cost_amount) / Number(r.net_weight_g) : null);

// ---- adding stock and tags (B19) ------------------------------------------------------------

export const GRAMS = /^\d+(\.\d{1,3})?$/;
export const PCT = /^\d{1,3}(\.\d{1,3})?$/;
export const MONEY = /^\d+(\.\d{1,2})?$/;
export const INT = /^\d+$/;
export const clean = (v) => String(v ?? '').replace(/\s/g, '').replace(',', '.');

/** A4 tag sheets (Stitch "Print jewellery tags"): dumbbell tag sizes, two columns. */
export const TAG_SIZES = {
  '70x12': { w: 70, h: 12, label: '70 × 12 mm' },
  '65x10': { w: 65, h: 10, label: '65 × 10 mm' },
  '80x15': { w: 80, h: 15, label: '80 × 15 mm' },
};

/**
 * Checks one row of new stock; returns { field: message key } (empty when fine).
 * tagged rows need a net weight; weight rows a net weight and an optional whole piece count.
 */
export function rowErrors(r, tagged) {
  const e = {};
  const net = clean(r.net);
  const gross = clean(r.gross);
  if (!net) e.net = 'required';
  else if (!GRAMS.test(net) || Number(net) <= 0) e.net = 'badGrams';
  if (gross && (!GRAMS.test(gross) || Number(gross) <= 0)) e.gross = 'badGrams';
  if (!e.net && !e.gross && gross && Number(net) > Number(gross)) e.net = 'netAboveGross';
  if (clean(r.cost) && !MONEY.test(clean(r.cost))) e.cost = 'badMoney';
  if (!tagged && clean(r.quantity) && !INT.test(clean(r.quantity))) e.quantity = 'badQuantity';
  if (tagged && r.tag && !/^[A-Za-z0-9_-]{1,50}$/.test(r.tag.trim())) e.tag = 'badTag';
  return e;
}

/** The opening-stock line the API takes for one row; batch = category, metal, karat, making. */
export function openingItem(batch, r, tagged) {
  const val = (v) => (clean(v) ? clean(v) : undefined);
  return {
    category_id: Number(batch.category_id),
    metal: batch.metal,
    purity_name: batch.purity_name.trim().toUpperCase(),
    purity_pct: clean(batch.purity_pct),
    net_weight_g: clean(r.net),
    ...(val(r.gross) && { gross_weight_g: val(r.gross) }),
    ...(val(r.cost) && { cost_amount: val(r.cost) }),
    ...(tagged
      ? {
          ...(r.tag?.trim() && { tag_no: r.tag.trim().toUpperCase() }),
          ...(r.design?.trim() && { design_no: r.design.trim() }),
          ...(r.description?.trim() && { description: r.description.trim() }),
          ...(batch.making_type !== 'category' && val(batch.making_value) && { making_charge_type: batch.making_type, making_charge_value: val(batch.making_value) }),
        }
      : { ...(val(r.quantity) && { quantity: Number(clean(r.quantity)) }) }),
  };
}

/** Batch checks: category, karat name and purity %, making value. */
export function batchErrors(b) {
  const e = {};
  if (!b.category_id) e.category_id = 'required';
  if (!b.purity_name?.trim()) e.purity_name = 'required';
  const p = clean(b.purity_pct);
  if (!p) e.purity_pct = 'required';
  else if (!PCT.test(p) || Number(p) <= 0 || Number(p) > 100) e.purity_pct = 'badPct';
  if (b.making_type !== 'category' && clean(b.making_value) && !/^\d+(\.\d{1,4})?$/.test(clean(b.making_value))) e.making_value = 'badMoney';
  return e;
}

/** Print-tags url for these stock ids. */
export const tagsUrl = (ids) => `/print/jewellery/tags?ids=${ids.join(',')}`;
