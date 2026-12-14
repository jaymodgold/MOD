// Pure calculations for a received piece (no database). Kept apart so they are easy to test.
import { badRequest } from '../../../utils/errors.js';
import {
  cut3,
  D,
  densityFromWater,
  fineWeight,
  karatToPurity,
  purityFromDensity,
  purityToKarat,
} from '../../../utils/weights.js';

const s = (v) => (v == null ? null : v.toString());

/**
 * Fills what can be worked out for one set of values (declared or office), never overwriting
 * a typed value: net = gross when empty; purity from karat (or karat from purity); density from
 * the water weight; purity estimated from density; fine = net x purity / 100.
 * The supplier-declared (agreed) purity is what was agreed: never estimated from density.
 * `cut`: a worked-out purity is cut (not rounded) to 3 decimals, as for lab results.
 */
export function fillTest(metal, item, prefix, { cut = false } = {}) {
  const fix = (v) => (cut && v != null ? cut3(v) : v);
  const k = (name) => `${prefix}_${name}`;
  const out = {};
  const gross = item[k('gross_weight_g')];
  let net = item[k('net_weight_g')];
  if (net == null && gross != null) net = out[k('net_weight_g')] = s(gross);
  if (gross != null && net != null && D(net).gt(gross)) {
    throw badRequest('NET_ABOVE_GROSS', `${prefix}: net weight cannot be more than gross weight.`);
  }

  let purity = item[k('purity_pct')];
  const karat = item[k('karat')];
  if (purity == null && karat != null) purity = out[k('purity_pct')] = s(fix(karatToPurity(karat)));
  if (karat == null && purity != null) out[k('karat')] = s(purityToKarat(purity));

  let density = item[k('density')];
  const water = item[k('water_weight_g')];
  if (density == null && water != null) {
    if (gross == null) throw badRequest('DENSITY_NEEDS_GROSS', `${prefix}: enter the dry (gross) weight for a density test.`);
    density = densityFromWater(gross, water);
    if (density == null) throw badRequest('BAD_WATER_WEIGHT', `${prefix}: weight in water must be less than the dry weight.`);
    out[k('density')] = s(density);
  }
  if (purity == null && density != null && prefix !== 'declared') {
    purity = out[k('purity_pct')] = s(fix(purityFromDensity(metal, density)));
    if (karat == null) out[k('karat')] = s(purityToKarat(purity));
  }
  if (item[k('fine_weight_g')] == null && net != null && purity != null) {
    out[k('fine_weight_g')] = s(fineWeight(net, purity));
  }
  return out;
}

/** Checks the sampling weights and works out net loss = before - after - sample. */
function fillSampling(item) {
  const { weight_before_sampling_g: before, weight_after_sampling_g: after, sample_weight_g: sample } = item;
  const out = {};
  if (sample != null && D(sample).gt(0) && !item.sample_disposition) {
    throw badRequest('SAMPLE_DISPOSITION', 'Say what happens to the sample: returned, kept or consumed.');
  }
  if (before != null && after != null && sample != null) {
    const loss = D(before).minus(after).minus(sample);
    if (loss.lt(0)) throw badRequest('SAMPLING_WEIGHTS', 'Before sampling must be at least after sampling plus the sample.');
    out.net_loss_g = loss.toString();
  } else if (item.net_loss_g != null && (before == null || after == null || sample == null)) {
    out.net_loss_g = null;
  }
  return out;
}

/** Returns the item with all worked-out values filled. */
export function completeItem(metal, item) {
  const merged = { ...item };
  Object.assign(merged, fillTest(metal, merged, 'declared'));
  Object.assign(merged, fillTest(metal, merged, 'office'));
  Object.assign(merged, fillSampling(merged));
  return merged;
}

/**
 * The weights the stock record carries: the best known source (lab > office > declared), then
 * reduced by sampling (sample + loss) when sampling was recorded.
 */
export function stockWeights(item, lab) {
  const pick = (prefix) => ({
    gross: item[`${prefix}_gross_weight_g`],
    net: item[`${prefix}_net_weight_g`],
    fine: item[`${prefix}_fine_weight_g`],
    purity: item[`${prefix}_purity_pct`],
  });
  let src;
  let source;
  if (lab && (lab.net_weight_g != null || lab.purity_pct != null)) {
    src = { gross: lab.gross_weight_g, net: lab.net_weight_g, fine: lab.fine_weight_g, purity: lab.purity_pct };
    source = 'lab';
    // A lab report may give only purity: weights come from the office or declared values.
    const fallback = item.office_net_weight_g != null ? pick('office') : pick('declared');
    src.gross ??= fallback.gross;
    src.net ??= fallback.net;
  } else if (item.office_net_weight_g != null || item.office_purity_pct != null) {
    src = pick('office');
    source = 'office';
    const d = pick('declared');
    src.gross ??= d.gross;
    src.net ??= d.net;
    src.purity ??= d.purity;
  } else {
    src = pick('declared');
    source = 'declared';
  }

  let { gross, net, purity } = src;
  const { weight_before_sampling_g: before, weight_after_sampling_g: after } = item;
  if (before != null && after != null) {
    const reduction = D(before).minus(after);
    if (gross != null) gross = D(gross).minus(reduction);
    if (net != null) net = D(net).minus(reduction);
  }
  const fine = net != null && purity != null ? fineWeight(net, purity) : (src.fine ?? null);
  return { source, gross_weight_g: s(gross), net_weight_g: s(net), fine_weight_g: s(fine), purity_pct: s(purity) };
}

/** Weights of a kept sample (its own `sample` stock record), or null. */
export function sampleWeights(item, purity) {
  if (item.sample_disposition !== 'kept' || item.sample_weight_g == null || D(item.sample_weight_g).lte(0)) return null;
  const w = item.sample_weight_g.toString();
  return { gross_weight_g: w, net_weight_g: w, purity_pct: s(purity), fine_weight_g: s(fineWeight(w, purity)) };
}
