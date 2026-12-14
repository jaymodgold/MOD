// Bullion reports: one definition per report drives its filters, columns, CSV and print.
// Filter values live in the URL (?from=YYYY-MM-DD…) so the print page and CSV use the same ones.

import { can } from '@/nav/menus';
import { thisMonth } from '../cash-bank/book';

export const ALL = 'all';

/**
 * kind: text | date | g (grams) | signed (grams, red when negative) | money (with `currency` key)
 * | value (translated code) | int
 */
export const REPORTS = [
  {
    key: 'positions',
    api: 'unfixed',
    perm: 'bullion.invoice.view',
    filters: ['metal', 'party', 'office'],
    columns: [
      { key: 'party', kind: 'text' },
      { key: 'metal', kind: 'value' },
      { key: 'invoices', kind: 'int' },
      { key: 'bought_g', kind: 'g' },
      { key: 'sold_g', kind: 'g' },
      { key: 'net_g', kind: 'signed' },
    ],
    totals: ['bought_g', 'sold_g', 'net_g'],
  },
  {
    key: 'purchases-sales',
    api: 'invoices',
    perm: 'bullion.invoice.view',
    filters: ['period', 'invoice_type', 'status', 'party', 'office'],
    columns: [
      { key: 'invoice_no', kind: 'text' },
      { key: 'invoice_date', kind: 'date' },
      { key: 'invoice_type', kind: 'value' },
      { key: 'party', kind: 'text' },
      { key: 'office', kind: 'text' },
      { key: 'metal', kind: 'value' },
      { key: 'fine_g', kind: 'g' },
      { key: 'amount', kind: 'money', currency: 'currency' },
      { key: 'paid', kind: 'money', currency: 'currency' },
      { key: 'open', kind: 'money', currency: 'currency' },
      { key: 'payment_status', kind: 'value' },
      { key: 'status', kind: 'value' },
    ],
    totals: ['fine_g', 'amount', 'paid', 'open'],
  },
  {
    key: 'stock',
    api: 'stock',
    perm: 'bullion.stock.view',
    filters: ['office', 'metal', 'held'],
    columns: [
      { key: 'office', kind: 'text' },
      { key: 'metal', kind: 'value' },
      { key: 'owner', kind: 'text' },
      { key: 'status', kind: 'value' },
      { key: 'items', kind: 'int' },
      { key: 'gross_g', kind: 'g' },
      { key: 'fine_g', kind: 'g' },
      { key: 'cost', kind: 'money', currency: 'cost_currency' },
    ],
    totals: ['fine_g'],
  },
  {
    key: 'cash-book',
    api: 'cash-book',
    perm: 'bullion.accounts.view',
    filters: ['account', 'period'],
    needs: 'account',
    columns: [
      { key: 'paid_at', kind: 'date' },
      { key: 'payment_no', kind: 'text' },
      { key: 'method', kind: 'value' },
      { key: 'party', kind: 'text' },
      { key: 'reference_no', kind: 'text' },
      { key: 'money_in', kind: 'money', currency: '@account' },
      { key: 'money_out', kind: 'money', currency: '@account' },
      { key: 'balance', kind: 'money', currency: '@account' },
    ],
  },
  {
    key: 'profit-loss',
    api: 'profit-loss',
    roles: ['FINANCE_MANAGER', 'ADMIN'],
    filters: ['period', 'office'],
    view: 'pl',
  },
  {
    key: 'daily-closing',
    api: 'daily-closing',
    perm: 'bullion.accounts.view',
    filters: ['office', 'date'],
    view: 'closing',
  },
  {
    key: 'audit-log',
    api: 'audit-log',
    roles: ['FINANCE_MANAGER', 'ADMIN'],
    filters: ['period', 'user', 'table', 'action'],
    view: 'audit',
    noCsv: true,
  },
];

/** The user may see this report: by role (Finance, Admin) or by permission. */
export function allowed(user, def) {
  if (!def) return false;
  if (def.roles) return (user?.access?.bullion?.roles ?? []).some((r) => def.roles.includes(r));
  return can(user, 'bullion', def.perm);
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The period of the same length just before from–to (YYYY-MM-DD). */
export function previousPeriod(from, to) {
  const f = new Date(`${from}T12:00:00`);
  const t = new Date(`${to}T12:00:00`);
  const days = Math.round((t - f) / 86400000) + 1;
  const pt = new Date(f);
  pt.setDate(pt.getDate() - 1);
  const pf = new Date(pt);
  pf.setDate(pf.getDate() - (days - 1));
  return { from: ymd(pf), to: ymd(pt) };
}

export const reportByKey = (key) => REPORTS.find((r) => r.key === key) ?? null;

/** The filter values in force: the URL's, else the defaults (this month for periods). */
export function values(def, params) {
  const v = {};
  for (const f of def.filters) {
    if (f === 'period') {
      const m = thisMonth();
      v.from = params.get('from') ?? m.from;
      v.to = params.get('to') ?? m.to;
    } else if (f === 'date') v.date = params.get('date') ?? thisMonth().to;
    else v[f] = params.get(f) ?? (f === 'account' ? '' : ALL);
  }
  return v;
}

const API_NAME = { party: 'party_id', office: 'location_id', account: 'account_id', user: 'user_id', table: 'table_name' };

/** The API query for the values (empty string when a required filter is missing). */
export function apiQuery(def, v, extra = {}) {
  if (def.needs && !v[def.needs]) return '';
  const q = new URLSearchParams();
  for (const f of def.filters) {
    if (f === 'period') {
      if (v.from) q.set('from', new Date(`${v.from}T00:00:00`).toISOString());
      if (v.to) q.set('to', new Date(`${v.to}T23:59:59.999`).toISOString());
    } else if (f === 'date') {
      if (v.date) q.set('date', new Date(`${v.date}T00:00:00`).toISOString());
    } else if (v[f] && v[f] !== ALL) q.set(API_NAME[f] ?? f, v[f]);
  }
  for (const [k, x] of Object.entries(extra)) q.set(k, x);
  return q.toString();
}

/** The currency of a money cell. */
export const currencyOf = (col, row, data) => (col.currency === '@account' ? data?.account?.currency_code : row[col.currency]);
