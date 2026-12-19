// Exact decimal maths for the amounts shown before saving. The server works in decimals; a float product such
// as 3131 × 63914.795 can come out a cent away (200117223.14 instead of .15), so screens use these instead.
// Values are scaled by 1e8 as BigInt; results are rounded half away from zero, like the server's decimals.

const SCALE = 8;
const ONE = 10n ** BigInt(SCALE);
const big = (v) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return 0n;
  const s = n.toFixed(SCALE);
  const neg = s.startsWith('-');
  const [i, f] = (neg ? s.slice(1) : s).split('.');
  const b = BigInt(i + f);
  return neg ? -b : b;
};

/** A number from a value scaled by 1e8, rounded to `places` decimals (half away from zero). */
function round(scaled, places) {
  const unit = 10n ** BigInt(SCALE - places);
  const sign = scaled < 0n ? -1n : 1n;
  const abs = scaled < 0n ? -scaled : scaled;
  const rounded = ((abs + unit / 2n) / unit) * sign;
  return Number(rounded) / 10 ** places;
}

/** a × b rounded to `places` decimals (2 by default). */
export const mulRound = (a, b, places = 2) => round((big(a) * big(b)) / ONE, places);

/** fine × (rate + premium) + charges, rounded to the currency's decimals (2 by default): the amount of a priced bar. */
export const amountOf = (fine, rate, premium = 0, charges = 0, places = 2) => round((big(fine) * (big(rate) + big(premium))) / ONE + big(charges), places);

/** A value rounded to `places` decimals (a typed fee, discount or other charge in a currency with fewer decimals). */
export const roundTo = (value, places = 2) => round(big(value), places);

/** A sum of numbers rounded to 2 decimals, exactly. */
export const sumRound = (...values) => round(values.reduce((a, v) => a + big(v), 0n), 2);

/** The same, to `places` decimals. */
export const sumTo = (places, ...values) => round(values.reduce((a, v) => a + big(v), 0n), places);
