// Live preview of the values the server works out for a received piece (MOD-Backend
// receptions/pieces.js and utils/weights.js). Preview only: the server recalculates on save and
// its values are the ones kept. Typed values are never replaced.

const n = (v) => (v === '' || v == null ? null : Number(v));
/** Cuts (never rounds) to 3 decimals, as the server does for lab purity. */
export const cut3 = (v) => (v == null || !Number.isFinite(v) ? null : Math.trunc(Math.round(v * 1e6) / 1e3) / 1e3);
export const purityFromPpt = (ppt) => (ppt == null ? null : cut3(ppt / 10));

const round = (v, places) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** places) / 10 ** places);

const ALLOYS = {
  gold: { main: 19.32, other: 10.49 }, // gold mixed with silver
  silver: { main: 10.49, other: 8.96 }, // silver mixed with copper
};

export const karatToPurity = (k) => (k == null ? null : round((k / 24) * 100, 3));
export const purityToKarat = (p) => (p == null ? null : round((p / 100) * 24, 3));
export const fineWeight = (net, purity) => (net == null || purity == null ? null : round((net * purity) / 100, 3));

export function densityFromWater(dry, water) {
  if (dry == null || water == null || dry - water <= 0) return null;
  return round(dry / (dry - water), 4);
}

export function purityFromDensity(metal, density) {
  if (density == null || !ALLOYS[metal]) return null;
  const { main, other } = ALLOYS[metal];
  const x = (1 / density - 1 / other) / (1 / main - 1 / other);
  return round(Math.max(0, Math.min(100, x * 100)), 3);
}

/**
 * Worked-out values for one side; only the fields left empty. The supplier-declared (agreed)
 * purity is never estimated from density; `cut` cuts a worked-out purity (lab results).
 */
export function previewTest(metal, v, prefix, { cut = false } = {}) {
  const fix = (x) => (cut ? cut3(x) : x);
  const k = (name) => `${prefix}_${name}`;
  const out = {};
  const gross = n(v[k('gross_weight_g')]);
  let net = n(v[k('net_weight_g')]);
  if (net == null && gross != null) net = out[k('net_weight_g')] = gross;
  let purity = n(v[k('purity_pct')]);
  const karat = n(v[k('karat')]);
  if (purity == null && karat != null) purity = out[k('purity_pct')] = fix(karatToPurity(karat));
  if (karat == null && purity != null) out[k('karat')] = purityToKarat(purity);
  let density = n(v[k('density')]);
  const water = n(v[k('water_weight_g')]);
  if (density == null && water != null && gross != null) {
    density = densityFromWater(gross, water);
    if (density != null) out[k('density')] = density;
  }
  if (purity == null && density != null && prefix !== 'declared') {
    purity = out[k('purity_pct')] = fix(purityFromDensity(metal, density));
    if (karat == null) out[k('karat')] = purityToKarat(purity);
  }
  if (n(v[k('fine_weight_g')]) == null && net != null && purity != null) out[k('fine_weight_g')] = fineWeight(net, purity);
  return out;
}

/** Net loss = before - after - sample, when all three are typed. */
export function netLoss(v) {
  const [b, a, s] = [n(v.weight_before_sampling_g), n(v.weight_after_sampling_g), n(v.sample_weight_g)];
  return b == null || a == null || s == null ? null : round(b - a - s, 3);
}

export function preview(metal, v) {
  return { ...previewTest(metal, v, 'declared'), ...previewTest(metal, v, 'office'), net_loss_g: netLoss(v) };
}
