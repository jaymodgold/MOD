// Jewellery stock count helpers (B20).

import { grams } from '@/lib/format';

export const ALL = 'all';
export const STATUSES = ['open', 'submitted', 'approved', 'cancelled'];
export const GRAMS = /^\d+(\.\d{1,3})?$/;
export const INT = /^\d+$/;
export const clean = (v) => String(v ?? '').replace(/\s/g, '').replace(',', '.');

export function listUrl(f, page, pageSize) {
  const p = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (f.search) p.set('search', f.search);
  if (f.status !== ALL) p.set('status', f.status);
  if (f.location_id !== ALL) p.set('location_id', f.location_id);
  return `/jewellery/stock-counts?${p}`;
}

export const isTagged = (l) => Boolean(l.jewellery_stock.tag_no);
/** A tagged piece is ticked when found (counted 1). */
export const ticked = (l) => isTagged(l) && (l.counted_quantity ?? 0) > 0;

/** Tagged lines grouped by category (in line order) and the lots apart. */
export function groupLines(lines) {
  const groups = new Map();
  const lots = [];
  for (const l of lines) {
    if (!isTagged(l)) {
      lots.push(l);
      continue;
    }
    const c = l.jewellery_stock.jewellery_category;
    if (!groups.has(c.id)) groups.set(c.id, { id: c.id, name: c.name, lines: [] });
    groups.get(c.id).lines.push(l);
  }
  return { groups: [...groups.values()], lots };
}

/** Ticked / total tagged pieces, and the share in %. */
export function progress(lines) {
  const tagged = lines.filter(isTagged);
  const done = tagged.filter(ticked).length;
  return { done, total: tagged.length, pct: tagged.length ? Math.round((done / tagged.length) * 100) : 100 };
}

/** Difference in grams of a line as counted (null until counted). */
export const lineDiff = (l) => (l.counted_weight_g == null ? null : Number(l.counted_weight_g) - Number(l.expected_weight_g ?? 0));

/** Lots with no counted weight yet (submit is refused until all are weighed). */
export const unweighedLots = (lines) => lines.filter((l) => !isTagged(l) && l.counted_weight_g == null);

/** Grams with a sign: +2.100 g, -0.600 g. */
export function signedGrams(v) {
  const n = Number(v ?? 0);
  return `${n > 0 ? '+' : ''}${grams(n)} g`;
}
