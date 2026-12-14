// Cash & bank helpers: account types, the default period and the cash-book report URL.

export const TYPES = ['cash', 'bank', 'mobile_money'];

const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** First day of this month → today (YYYY-MM-DD). */
export function thisMonth(now = new Date()) {
  return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
}

/** Query string of the cash book for an account and a local-day period. */
export function bookQuery(accountId, from, to, extra = {}) {
  const q = new URLSearchParams({ account_id: String(accountId), ...extra });
  if (from) q.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) q.set('to', new Date(`${to}T23:59:59.999`).toISOString());
  return q.toString();
}
