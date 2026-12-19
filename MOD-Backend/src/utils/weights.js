import { Prisma } from '@prisma/client';

// Exact decimal maths (never floating point). Prisma.Decimal is decimal.js.
export const D = (v) => new Prisma.Decimal(v ?? 0);

export const GRAMS_PER_UNIT = Object.freeze({
  gram: D('1'),
  ounce: D('31.1034768'), // troy ounce
  tola: D('11.6638'),
  kg: D('1000'),
});

/** The ounce when no weight type is marked as the ounce (Setup > Weight types): the troy ounce. */
export const DEFAULT_OUNCE_G = D('31.1034768');

/** Grams in one ounce: the weight type marked as the ounce (active), else the troy ounce. */
export async function ounceGrams(db) {
  const row = await db.weight_type.findFirst({ where: { is_ounce: true, is_active: true }, select: { weight_g: true } });
  return row ? D(row.weight_g) : DEFAULT_OUNCE_G;
}

/** Converts a rate per unit into a rate per gram (kept to 8 places for calculations). */
export function ratePerGram(rate, unit) {
  const grams = GRAMS_PER_UNIT[unit];
  if (!grams) throw new Error(`Unknown unit: ${unit}`);
  return D(rate).div(grams).toDecimalPlaces(8);
}

/** A rate quoted for a weight of `grams` (a weight type), as a rate per gram. */
export const ratePerGramOfWeight = (rate, grams) => D(rate).div(grams).toDecimalPlaces(8);

/** Fine weight = net weight x purity % / 100, rounded to 3 places. */
export const fineWeight = (net, purityPct) =>
  net == null || purityPct == null ? null : D(net).mul(purityPct).div(100).toDecimalPlaces(3);

export const karatToPurity = (karat) => (karat == null ? null : D(karat).div(24).mul(100).toDecimalPlaces(3));
/** Cuts (never rounds) to 3 decimal places, e.g. 916.79 ppt → 91.679 %, 91.6799 → 91.679. */
export const cut3 = (v) => (v == null ? null : D(v).toDecimalPlaces(3, Prisma.Decimal.ROUND_DOWN));

/** Lab purity in parts per thousand → %, cut to 3 decimals (decided 2026-12-11). */
export const purityFromPpt = (ppt) => (ppt == null ? null : cut3(D(ppt).div(10)));

export const purityToKarat = (purity) => (purity == null ? null : D(purity).div(100).mul(24).toDecimalPlaces(3));

/**
 * Density from a hydrostatic test: dry weight / (dry weight - weight in water).
 * `waterWeight` is the piece's weight while hanging in water.
 */
export function densityFromWater(dryWeight, waterWeight) {
  if (dryWeight == null || waterWeight == null) return null;
  const lost = D(dryWeight).minus(waterWeight);
  if (lost.lte(0)) return null;
  return D(dryWeight).div(lost).toDecimalPlaces(4);
}

// Densities in g/cm3 of the main metal and the metal it is assumed to be mixed with.
const ALLOYS = {
  gold: { main: D('19.32'), other: D('10.49') }, // gold mixed with silver
  silver: { main: D('10.49'), other: D('8.96') }, // silver mixed with copper
};

/**
 * Estimated purity % from density, assuming a two-metal mix (mass fractions add their volumes):
 *   1/density = x/main + (1-x)/other   =>   x = (1/density - 1/other) / (1/main - 1/other)
 * Kept between 0 and 100. An estimate only: the user may overwrite it.
 */
export function purityFromDensity(metal, density) {
  if (density == null) return null;
  const { main, other } = ALLOYS[metal];
  const inv = D(1).div(density);
  const x = inv.minus(D(1).div(other)).div(D(1).div(main).minus(D(1).div(other)));
  const pct = Prisma.Decimal.max(0, Prisma.Decimal.min(100, x.mul(100)));
  return pct.toDecimalPlaces(3);
}
