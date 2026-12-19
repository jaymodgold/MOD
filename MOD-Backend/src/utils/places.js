import { D } from './weights.js';

// How many decimals amounts of a currency are saved with (Setup > Currencies, "Decimals": XOF 0, AED 2, BHD 3).
// Every amount worked out on the server is rounded to them, so a total in a no-decimal currency is a whole number
// the user can actually pay, and the screens and the saved figures agree.
export async function placesOf(db, code) {
  if (!code) return 2;
  const c = await db.currency.findUnique({ where: { code }, select: { decimals: true } });
  return c?.decimals ?? 2;
}

/** Rounds a value to `places` decimals, half away from zero. */
export const roundMoney = (v, places = 2) => D(v).toDecimalPlaces(places);

/** True when a typed amount has more decimals than the currency keeps. */
export const hasExtraDecimals = (v, places) => !D(v).toDecimalPlaces(places).eq(v);
