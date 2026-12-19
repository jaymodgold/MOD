import i18n from '@/i18n';

// Numbers follow the language (English US style). Dates are written day/month/year in both languages
// ("19/12/2026", decided 2026-12-19); English long dates use the day-month-year order too (en-GB).
const locale = () => (i18n.resolvedLanguage === 'fr' ? 'fr-FR' : 'en-US');
const dateLocale = () => (i18n.resolvedLanguage === 'fr' ? 'fr-FR' : 'en-GB');
const p2 = (n) => String(n).padStart(2, '0');
const dmy = (d) => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
const hm = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

// Amounts and weights arrive as decimal strings; they are only shown, never added up here.
// How many decimals each currency shows (Setup > Currencies, "Decimals"). Filled whenever the
// currency list is loaded (see lib/query.js); a currency not in the list shows 2.
const decimalsOf = new Map();
export function setCurrencyDecimals(list) {
  decimalsOf.clear();
  for (const c of list ?? []) if (c?.code && Number.isInteger(c.decimals)) decimalsOf.set(c.code, c.decimals);
}

/**
 * A rate (per gram, per weight type): never rounded to the currency's Decimals, which are for amounts. It
 * shows at least those decimals and up to 4 (the API keeps 4), so 51,432.75 is not shown as 51,433.
 */
export function rateText(value, currency) {
  const n = Number(value ?? 0);
  const d = decimalsOf.get(currency) ?? 2;
  const text = new Intl.NumberFormat(locale(), { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 4) }).format(n);
  return currency ? `${currency} ${text}` : text;
}

/** How many decimals this currency's amounts have (Setup > Currencies); 2 when unknown. */
export const currencyPlaces = (currency) => decimalsOf.get(currency) ?? 2;

export function money(value, currency) {
  const n = Number(value ?? 0);
  const d = decimalsOf.get(currency) ?? 2;
  const text = new Intl.NumberFormat(locale(), { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
  return currency ? `${currency} ${text}` : text;
}

/** Purity is shown in per mille (‰): the stored percentage times 10, 2 decimals (91.675 % → 916.75). */
export const ppt = (pct) => (pct == null || pct === '' || !Number.isFinite(Number(pct)) ? null : Math.round(Number(pct) * 1000) / 100);
/** Typed per mille (916.75) → the percentage the server stores (91.675), up to 3 decimals. */
export const pctFromPpt = (value) => String(Math.round(Number(value) * 100) / 1000);
export const pptText = (pct) => (ppt(pct) == null ? '—' : ppt(pct).toFixed(2));

export function grams(value, digits = 3) {
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value ?? 0));
}

export function count(value) {
  return new Intl.NumberFormat(locale()).format(Number(value ?? 0));
}

export function longDate(value) {
  return new Intl.DateTimeFormat(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
}

/** Table date, one line: "19/12/2026". */
export function shortDate(value) {
  return dmy(new Date(value));
}

/** "19/12/2026 14:30". */
export function dateTime(value) {
  const d = new Date(value);
  return `${dmy(d)} ${hm(d)}`;
}

/** Value for <input type="datetime-local"> in the browser's time zone. */
export function toLocalInput(value = new Date()) {
  const d = new Date(value);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function shortDateTime(value) {
  return dateTime(value);
}

/** "Today, 10:42", "Yesterday, 17:30", else "26/10/2026, 14:22". */
export function relativeDateTime(value) {
  const d = new Date(value);
  const time = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86400000);
  if (diff === 0) return `${i18n.t('time.today')}, ${time}`;
  if (diff === 1) return `${i18n.t('time.yesterday')}, ${time}`;
  return `${dmy(d)}, ${time}`;
}
