// Metal lot rules shared by the form: ounce and rate checks, totals while typing. The server
// repeats every check and works out the saved figures.

export const OZ_RE = /^\d+(\.\d{1,4})?$/;
export const isPositive = (v) => OZ_RE.test(String(v ?? '').trim()) && Number(v) > 0;

const n = (v) => (isPositive(v) ? Number(v) : 0);
const r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Totals of the rate lines and parties as typed. */
export function totalsOf(lines, parties) {
  const oz = lines.reduce((t, l) => t + n(l.weight_oz), 0);
  const value = lines.reduce((t, l) => t + n(l.weight_oz) * n(l.rate_per_oz), 0);
  const linked = parties.reduce((t, p) => t + n(p.weight_oz), 0);
  return { oz: r4(oz), value, average: oz ? value / oz : 0, linked: r4(linked), free: r4(oz - linked) };
}

/** Errors by field: { lines: {i: {weight_oz, rate_per_oz}}, parties: {i: {party_id, weight_oz}}, form }. */
export function check(lines, parties, t) {
  const err = { lines: {}, parties: {}, form: null };
  if (!lines.length) err.form = t('lot.needRate');
  lines.forEach((l, i) => {
    const e = {};
    if (!isPositive(l.weight_oz)) e.weight_oz = t('lot.badOz');
    if (!isPositive(l.rate_per_oz)) e.rate_per_oz = t('lot.badRate');
    if (Object.keys(e).length) err.lines[i] = e;
  });
  const seen = new Set();
  parties.forEach((p, i) => {
    const e = {};
    if (!p.party_id) e.party_id = t('lot.needParty');
    else if (seen.has(p.party_id)) e.party_id = t('lot.twice');
    seen.add(p.party_id);
    if (!isPositive(p.weight_oz)) e.weight_oz = t('lot.badOz');
    if (Object.keys(e).length) err.parties[i] = e;
  });
  const tot = totalsOf(lines, parties);
  if (!err.form && tot.free < 0) err.form = t('lot.overLot', { linked: tot.linked, total: tot.oz });
  const bad = err.form || Object.keys(err.lines).length || Object.keys(err.parties).length;
  return { err, ok: !bad };
}
