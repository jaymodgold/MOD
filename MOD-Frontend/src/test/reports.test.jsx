import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { can } from '@/nav/menus';
import { thisMonth } from '@/pages/cash-bank/book';
import { apiQuery, reportByKey, values } from '@/pages/reports/defs';

// B12: reports — centre, positions, purchases & sales, stock valuation, cash book; CSV, print.

const bko = { id: 3, code: 'BKO', name: 'Bamako' };
const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: bko,
  roles: [{ code: 'FINANCE_MANAGER', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['FINANCE_MANAGER'], permissions: ['dashboard.view', ...perms], scope: { type: 'location' } } },
});
const finance = user(['bullion.invoice.view', 'bullion.accounts.view', 'bullion.ledger.view']);
const stockOnly = user(['bullion.stock.view']);
const iso = (d, end) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString();
const month = thisMonth();
const period = `from=${encodeURIComponent(iso(month.from))}&to=${encodeURIComponent(iso(month.to, true))}`;

function setup(u = finance, over = {}) {
  const seen = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [{ id: 5, party_code: 'P-5', name: 'Gold Supplier' }] }],
    'GET /bullion/accounts?page_size=200&status=active': () => [200, { data: [{ id: 2, account_code: 'BKO-CASH', name: 'Main cash', currency_code: 'XOF' }] }],
    'GET /bullion/reports/unfixed?': () => [200, { data: { rows: [{ party: 'Gold Supplier', party_id: 5, metal: 'gold', invoices: 2, bought_g: '100', sold_g: '150', net_g: '-50' }], totals: { gold: { bought_g: '100', sold_g: '150', net_g: '-50' } } } }],
    'GET /bullion/reports/unfixed?metal=gold': () => (seen.push('gold'), [200, { data: { rows: [], totals: {} } }]),
    [`GET /bullion/reports/invoices?${period}`]: () => [200, { data: { rows: [{ invoice_no: 'BKO-PI-2026-00001', invoice_date: '2026-12-05T10:00:00Z', invoice_type: 'purchase', party: 'Gold Supplier', office: 'BKO', metal: 'gold', fine_g: '100', currency: 'XOF', amount: '4925000', paid: '0', open: '4925000', payment_status: 'unpaid', status: 'final' }], totals: { 'purchase XOF': { fine_g: '100', amount: '4925000', paid: '0', open: '4925000' } } } }],
    'GET /bullion/reports/stock?': () => [200, { data: { rows: [{ office: 'BKO', metal: 'gold', status: 'in_stock', owner: 'Company', items: 3, gross_g: '300', fine_g: '298.5', cost: '14000000', cost_currency: 'XOF' }], totals: { 'gold company': { fine_g: '298.5' }, 'gold held for others': { fine_g: '10' } } } }],
    [`GET /bullion/reports/cash-book?account_id=2&${period}`]: () => [200, { data: { account: { id: 2, account_code: 'BKO-CASH', name: 'Main cash', currency_code: 'XOF' }, opening: '1000', rows: [{ payment_id: 9, paid_at: '2026-12-06T09:00:00Z', payment_no: 'BKO-PV-2026-00001', method: 'cash', party: 'Gold Supplier', reference_no: null, money_in: null, money_out: '500', balance: '500' }], totals: { money_in: '0', money_out: '500' }, closing: '500' } }],
    ...over,
  });
  return seen;
}

describe('report helpers', () => {
  it('menu items accept any of several permissions', () => {
    expect(can(stockOnly, 'bullion', ['bullion.invoice.view', 'bullion.stock.view'])).toBe(true);
    expect(can(stockOnly, 'bullion', ['bullion.invoice.view'])).toBe(false);
  });

  it('builds API queries from the URL values', () => {
    const def = reportByKey('cash-book');
    expect(apiQuery(def, values(def, new URLSearchParams()))).toBe(''); // account needed
    const v = values(def, new URLSearchParams('account=2&from=2026-12-01&to=2026-12-31'));
    expect(apiQuery(def, v, { format: 'csv' })).toBe(`account_id=2&from=${encodeURIComponent(iso('2026-12-01'))}&to=${encodeURIComponent(iso('2026-12-31', true))}&format=csv`);
    const pos = reportByKey('positions');
    expect(apiQuery(pos, values(pos, new URLSearchParams('metal=gold&party=all')))).toBe('metal=gold');
  });
});

describe('reports', () => {
  it('the centre shows only the reports the user may see', async () => {
    setup(stockOnly);
    renderApp('/bullion/reports');
    expect(await screen.findByRole('link', { name: /Stock and valuation/ })).toHaveAttribute('href', '/bullion/reports/stock');
    expect(screen.queryByRole('link', { name: /Positions/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Party balances/ })).toBeNull();
  });

  it('positions: rows, totals, filter, CSV and print links', async () => {
    const seen = setup();
    renderApp('/bullion/reports/positions');
    expect(await screen.findByRole('cell', { name: 'Gold Supplier' })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Totals')).getByText('-50.000 g')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Excel/ })).toHaveAttribute('href', '/api/bullion/reports/unfixed?format=csv');
    await userEvent.click(screen.getByLabelText('Metal'));
    await userEvent.click(await screen.findByRole('option', { name: 'Gold' }));
    await waitFor(() => expect(seen).toContain('gold'));
    expect(screen.getByRole('link', { name: /Print/ })).toHaveAttribute('href', '/print/bullion/report/positions?metal=gold&party=all&office=all');
  });

  it('purchases and sales for this month with totals per type and currency', async () => {
    setup();
    renderApp('/bullion/reports/purchases-sales');
    expect(await screen.findByRole('cell', { name: 'BKO-PI-2026-00001' })).toBeInTheDocument();
    expect(screen.getByText('Purchase · XOF')).toBeInTheDocument();
    expect(screen.getAllByText('XOF 4,925,000.00').length).toBeGreaterThan(0);
  });

  it('stock valuation names company and held stock', async () => {
    setup(stockOnly);
    renderApp('/bullion/reports/stock');
    expect(await screen.findByText('Gold · Company')).toBeInTheDocument();
    expect(screen.getByText('Gold · Held for others')).toBeInTheDocument();
  });

  it('cash book waits for an account', async () => {
    setup();
    renderApp('/bullion/reports/cash-book');
    expect(await screen.findByText('Choose an account to see its book.')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Account'));
    await userEvent.click(await screen.findByRole('option', { name: 'Main cash (XOF)' }));
    expect(await screen.findByRole('cell', { name: 'BKO-PV-2026-00001' })).toBeInTheDocument();
    expect(screen.getByText('XOF 1,000.00')).toBeInTheDocument(); // opening
  });

  it('a report the user may not see goes back to the centre', async () => {
    setup(stockOnly);
    renderApp('/bullion/reports/positions');
    expect(await screen.findByRole('link', { name: /Stock and valuation/ })).toBeInTheDocument();
  });

  it('prints a report', async () => {
    setup();
    window.print = () => {};
    renderApp('/print/bullion/report/positions');
    expect(await screen.findByRole('heading', { name: 'Positions' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Gold Supplier' })).toBeInTheDocument();
  });
});

describe('report wording as Stitch (B24 follow-up)', () => {
  it('positions: Stitch title, subtitle, columns, buttons and filter wording', async () => {
    setup();
    renderApp('/bullion/reports/positions');
    expect(await screen.findByRole('heading', { name: 'Bullion positions' })).toBeInTheDocument();
    expect(screen.getByText(/Net physical & unallocated bullion exposure by counterparty as of/)).toBeInTheDocument();
    for (const h of ['Party', 'Metal', 'Long g', 'Short g', 'Net g']) expect(await screen.findByRole('columnheader', { name: h })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Print \/ PDF/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Excel$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Report centre/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Party' }));
    expect(await screen.findByRole('option', { name: 'All parties' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('combobox', { name: 'Metal' }));
    expect(await screen.findByRole('option', { name: 'All metals' })).toBeInTheDocument();
  });

  it('a period report has one Date range control, not two date boxes', async () => {
    setup();
    renderApp('/bullion/reports/purchases-sales');
    await screen.findByRole('heading', { name: 'Purchases and sales' });
    expect(screen.getByRole('button', { name: 'Date range' })).toBeInTheDocument();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
  });

  it('the centre and the other report pages carry the Stitch titles', async () => {
    setup();
    renderApp('/bullion/reports');
    expect(await screen.findByRole('heading', { name: 'Report centre' })).toBeInTheDocument();
    expect(screen.getByText(/Generate and export operational, inventory, and financial reports/)).toBeInTheDocument();
  });
});
