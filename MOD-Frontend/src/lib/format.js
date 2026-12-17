import i18n from '@/i18n';

// English follows the Stitch designs (US style: "Monday, October 28, 2024", "Oct 28, 2024").
const locale = () => (i18n.resolvedLanguage === 'fr' ? 'fr-FR' : 'en-US');

// Amounts and weights arrive as decimal strings; they are only shown, never added up here.
export function money(value, currency) {
  const n = Number(value ?? 0);
  const text = new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return currency ? `${currency} ${text}` : text;
}

export function grams(value, digits = 3) {
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value ?? 0));
}

/** Troy ounces: at least 2, at most 4 decimals ("100.00", "40.5" shows as "40.50", "0.3333"). */
export function ounces(value) {
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(value ?? 0));
}

/** A rate per ounce keeps up to 4 decimals ("USD 2,652.1667"); money() would cut it to 2. */
export function rate(value, currency) {
  const text = ounces(value);
  return currency ? `${currency} ${text}` : text;
}

export function count(value) {
  return new Intl.NumberFormat(locale()).format(Number(value ?? 0));
}

export function longDate(value) {
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
}

/** Table date, one line: "Oct 28, 2024" (fr: "28 oct. 2024"). */
export function shortDate(value) {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

export function dateTime(value) {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

/** Value for <input type="datetime-local"> in the browser's time zone. */
export function toLocalInput(value = new Date()) {
  const d = new Date(value);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function shortDateTime(value) {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

/** "Today, 10:42", "Yesterday, 17:30", else "Oct 26, 14:22" (Stitch approvals). */
export function relativeDateTime(value) {
  const d = new Date(value);
  const time = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86400000);
  if (diff === 0) return `${i18n.t('time.today')}, ${time}`;
  if (diff === 1) return `${i18n.t('time.yesterday')}, ${time}`;
  return `${new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(d)}, ${time}`;
}
