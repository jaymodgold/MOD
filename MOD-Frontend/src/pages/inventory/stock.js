import { pptText } from '@/lib/format';

// Inventory helpers: filter options, list URL, fine-weight maths and CSV of pieces.

export const ALL = 'all';
export const METALS = ['gold', 'silver'];
export const STATUSES = ['in_stock', 'in_transit', 'in_process', 'delivered', 'sold', 'returned', 'melted', 'written_off'];
export const TYPES = ['bar', 'scrap', 'sample'];
export const OWNERSHIP = ['company', 'held'];
export const START_FILTERS = { search: '', metal: ALL, status: 'in_stock', item_type: ALL, ownership: ALL, location_id: ALL };

/** `/bullion/stock?...` for the filters (values of ALL and empty search are left out). */
export function listUrl(f, page, pageSize) {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (f.search.trim()) q.set('search', f.search.trim());
  for (const k of ['metal', 'status', 'item_type', 'ownership', 'location_id']) if (f[k] !== ALL) q.set(k, f[k]);
  return `/bullion/stock?${q}`;
}

const num = (v) => (v === '' || v == null ? null : Number(v));

/** Fine grams from net and purity (3 decimals), or null when either is missing. */
export function fine(net, purity) {
  const n = num(net);
  const p = num(purity);
  return n == null || p == null ? null : Math.round(n * p * 10) / 1000;
}

/** Fine-gram change of a correction: empty inputs keep the current values. */
export function fineChange(stock, v) {
  const net = num(v.net) ?? num(stock.net_weight_g);
  const typed = num(v.purity); // typed in per mille
  const purity = typed != null ? typed / 10 : num(stock.purity_pct);
  const after = fine(net, purity);
  return after == null ? null : Math.round((after - Number(stock.fine_weight_g ?? 0)) * 1000) / 1000;
}

/** In-stock pieces can be ticked (to transfer; held ones also to return). */
export const tickable = (r) => r.status === 'in_stock';

/** A held piece may go back to its owner. */
/** Company pieces of one office and metal may go out on a delivery (B16). */
export const deliverable = (picked) => picked.length > 0 && picked.every((r) => !r.owner && r.status === 'in_stock' && r.location.id === picked[0].location.id && r.metal === picked[0].metal);

export const returnable = (r) => r.held_for_party && r.status === 'in_stock';

const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Pieces as CSV text (opens in Excel). */
export function stockCsv(rows) {
  const head = ['Stock code', 'Metal', 'Type', 'Serial no', 'Office', 'Owner', 'Gross g', 'Net g', 'Purity ‰', 'Fine g', 'Cost', 'Currency', 'Status', 'Reception'];
  const lines = rows.map((r) => [
    r.stock_code, r.metal, r.item_type, r.serial_no, r.location?.code, r.owner?.name ?? 'MOD Gold',
    r.gross_weight_g, r.net_weight_g, r.purity_pct == null ? '' : pptText(r.purity_pct), r.fine_weight_g, r.cost_amount, r.cost_currency_code, r.status,
    r.reception ? `${r.reception.reception_no}/${r.reception.line_no}` : '',
  ]);
  return [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n');
}
