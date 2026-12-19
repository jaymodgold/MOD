// Purity report sums (B15), as the server works them out: pure g = buyer weight × purity %,
// 3 decimals rounded half up; ounces = pure g ÷ the ounce (the weight type marked as the ounce in Setup, else the troy ounce). Used for the live preview while typing.

export const OZ = 31.1034768; // when no weight type is marked as the ounce
export const W3 = /^\d+([.,]\d{1,3})?$/;
export const P3 = /^\d+([.,]\d{1,3})?$/;

const r3 = (n) => Math.round((n + 1e-9) * 1000) / 1000;
const num = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));

/** Pure grams of a bar, or null while its weight or purity is missing. */
export function pureOf(weight, purityPct) {
  const w = num(weight);
  const p = num(purityPct);
  return w == null || p == null || Number.isNaN(w) || Number.isNaN(p) ? null : r3((w * p) / 100);
}

export const ounces = (pure, oz = OZ) => (pure == null ? null : r3(pure / oz));

/** Bar rows → totals { weight, pure, ounces, complete, missing }. */
export function totalsOf(rows, oz = OZ) {
  let weight = 0;
  let pure = 0;
  let missing = 0;
  for (const r of rows) {
    const p = pureOf(r.buyer_weight_g, r.purity_pct);
    if (num(r.buyer_weight_g) != null) weight += num(r.buyer_weight_g);
    if (p == null) missing += 1;
    else pure += p;
  }
  return { weight: r3(weight), pure: r3(pure), ounces: ounces(r3(pure), oz), complete: rows.length > 0 && missing === 0, missing };
}

/** Picker bars grouped by reception; the customer's own receptions first. */
export function groupBars(bars, partyId) {
  const groups = new Map();
  for (const b of bars) {
    const g = groups.get(b.reception.id) ?? { ...b.reception, bars: [] };
    g.bars.push(b);
    groups.set(b.reception.id, g);
  }
  const own = (g) => (String(g.party.id) === String(partyId) ? 0 : 1);
  return [...groups.values()].sort((a, b) => own(a) - own(b));
}
