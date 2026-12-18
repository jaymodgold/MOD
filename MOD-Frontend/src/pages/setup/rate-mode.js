// Currency rate modes (B26). The server stores every rate as "1 unit = X base" (rate_to_base).
// A currency in "divide" mode is typed and shown the other way round: "1 base = X units".

export const isDivide = (currency) => currency?.rate_mode === 'divide';

// 6 significant digits: a stored rate has 8 decimals, so 1 / rate carries a little rounding noise.
const trim = (n) => Number(n.toPrecision(6)).toString();

/** The rate as people type it for this currency. */
export function typedRate(currency, rateToBase) {
  const n = Number(rateToBase);
  if (!isDivide(currency)) return String(rateToBase);
  return n > 0 ? trim(1 / n) : '';
}

/** Is a typed rate outside the currency's min/max range? */
export function outsideRange(currency, typed) {
  const n = Number(typed);
  if (!currency || !(n > 0)) return false;
  if (currency.min_rate != null && n < Number(currency.min_rate)) return true;
  if (currency.max_rate != null && n > Number(currency.max_rate)) return true;
  return false;
}

/** "150 – 170", "from 150", "up to 170" or null, in plain numbers. */
export function rangeText(currency, t) {
  const min = currency?.min_rate != null ? trim(Number(currency.min_rate)) : null;
  const max = currency?.max_rate != null ? trim(Number(currency.max_rate)) : null;
  if (min && max) return `${min} – ${max}`;
  if (min) return t('currencies.rangeFrom', { value: min });
  if (max) return t('currencies.rangeUpTo', { value: max });
  return null;
}
