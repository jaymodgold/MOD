import i18n from '@/i18n';

const locale = () => (i18n.resolvedLanguage === 'fr' ? 'fr-FR' : 'en-GB');

// Amounts and weights arrive as decimal strings; they are only shown, never added up here.
export function money(value, currency) {
  const n = Number(value ?? 0);
  const text = new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return currency ? `${currency} ${text}` : text;
}

export function grams(value, digits = 3) {
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value ?? 0));
}

export function count(value) {
  return new Intl.NumberFormat(locale()).format(Number(value ?? 0));
}

export function longDate(value) {
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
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
