import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { thisMonth } from '@/pages/cash-bank/book';
import { previousPeriod } from '@/pages/reports/defs';

// B13: profit and losses, daily closing, audit log.

const bko = { id: 3, code: 'BKO', name: 'Bamako' };
const user = (roles, perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: bko,
  roles: roles.map((code) => ({ code, module: 'bullion' })), modules: ['bullion'],
  access: { bullion: { roles, permissions: ['dashboard.view', ...perms], scope: { type: 'location' } } },
});
const finance = user(['FINANCE_MANAGER'], ['bullion.invoice.view', 'bullion.accounts.view']);
const accounts = user(['ACCOUNTS'], ['bullion.invoice.view', 'bullion.accounts.view']);
const iso = (d, end) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString();
const q = (p) => new URLSearchParams({ from: iso(p.from), to: iso(p.to, true) }).toString();
const month = thisMonth();
const lines = (o) => ({ trading: '0', fees: '0', swap: '0', commission: '0', refining_fees: '0', weight_loss: '0', net: '0', ...o });

function setup(u = finance) {
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    [`GET /bullion/reports/profit-loss?${q(month)}`]: () => [200, { data: { currencies: [{ currency: 'XOF', lines: lines({ trading: '200', fees: '50', swap: '25', commission: '-30', refining_fees: '-40', weight_loss: '-60', net: '145' }), months: [{ month: '2026-12', ...lines({ net: '145' }) }], unvalued: { invoices: 1, fine_g: '10' } }], rows: [] } }],
    [`GET /bullion/reports/profit-loss?${q(previousPeriod(month.from, month.to))}`]: () => [200, { data: { currencies: [{ currency: 'XOF', lines: lines({ trading: '100', net: '100' }), months: [], unvalued: { invoices: 0, fine_g: '0' } }], rows: [] } }],
    [`GET /bullion/reports/daily-closing?date=${encodeURIComponent(iso(month.to))}`]: () => [200, { data: {
      office: bko, date: iso(month.to), waiting_approvals: 2,
      cash: [{ account_id: 2, account: 'Main cash', account_type: 'cash', currency: 'XOF', opening: '1500', money_in: '200', money_out: '100', closing: '1600' }],
      invoices: [{ invoice_type: 'sale', currency: 'XOF', invoices: 2, provisional: 1, fine_g: '20', amount: '1950', paid: '0' }],
      metals: [{ metal: 'gold', in_g: '0', out_g: '10', adjust_g: '0', pieces_now: 1, fine_now_g: '10' }],
      rows: [],
    } }],
    'GET /bullion/reports/audit-log/facets': () => [200, { data: { tables: ['bullion_account', 'party'], actions: ['create', 'update'], users: [{ id: 7, name: 'Test User' }] } }],
    [`GET /bullion/reports/audit-log?${q(month)}&page=1&page_size=50`]: () => [200, { total: 2, page: 1, page_size: 50, data: [{ id: '10', action: 'update', table_name: 'bullion_account', record_id: 2, number: null, created_at: '2026-12-06T10:00:00Z', changes: { opening_balance: { from: '1000', to: '1200' } }, user: { id: 7, name: 'Test User', office: 'BKO' } }, { id: '9', action: 'create', table_name: 'bullion_account', record_id: 2, number: null, created_at: '2026-12-05T10:00:00Z', changes: { name: 'BKO cash', opening_balance: '1000' }, user: { id: 7, name: 'Test User', office: 'BKO' } }] }],
    [`GET /bullion/reports/audit-log?${q(month)}&action=update&page=1&page_size=50`]: () => [200, { total: 0, page: 1, page_size: 50, data: [] }],
  });
}

describe('finance reports', () => {
  it('the previous period has the same length', () => {
    expect(previousPeriod('2026-12-01', '2026-12-31')).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(previousPeriod('2026-12-05', '2026-12-05')).toEqual({ from: '2026-12-04', to: '2026-12-04' });
  });

  it('Accounts sees the daily closing but not P&L or the audit log', async () => {
    setup(accounts);
    renderApp('/bullion/reports');
    expect(await screen.findByRole('link', { name: /Daily closing/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Profit and losses/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Audit log/ })).toBeNull();
  });

  it('P&L: lines against the period before, months, unvalued sales', async () => {
    setup();
    renderApp('/bullion/reports/profit-loss');
    const sec = await screen.findByRole('region', { name: 'Profit and losses XOF' });
    const net = within(sec).getAllByRole('row').find((r) => r.textContent.startsWith('Net result'));
    await waitFor(() => expect(net).toHaveTextContent('XOF 145.00XOF 100.00XOF 45.00+45%'));
    expect(within(sec).getByText(/1 sale \(10.000 g fine\) not yet valued/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Excel/ }).getAttribute('href')).toMatch(/^\/api\/bullion\/reports\/profit-loss\?from=.*&format=csv$/);
  });

  it('daily closing: cash, invoices, metal and waiting approvals', async () => {
    setup(accounts);
    renderApp('/bullion/reports/daily-closing');
    expect(await screen.findByText('2 approvals still waiting for this office.')).toBeInTheDocument();
    const cash = screen.getByRole('region', { name: 'Cash and bank' });
    expect(within(cash).getByText('XOF 1,600.00')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Invoices of the day' })).getByText('(1 provisional)')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Metal' })).getByText('10.000', { selector: 'td.text-right:last-child' })).toBeInTheDocument();
  });

  it('audit log: entries open to show changes; filters', async () => {
    setup();
    renderApp('/bullion/reports/audit-log');
    expect((await screen.findAllByRole('cell', { name: 'Cash/bank account' })).length).toBe(2);
    expect(screen.queryByRole('link', { name: /Excel/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show changes of entry 9' }));
    expect(screen.getAllByText('Opening balance').length).toBeGreaterThan(0);
    expect(screen.getByRole('columnheader', { name: 'Value' })).toBeInTheDocument();
    // A change shows the old value struck through next to the new one.
    await userEvent.click(screen.getByRole('button', { name: 'Show changes of entry 10' }));
    expect(screen.getByRole('columnheader', { name: 'Old value' })).toBeInTheDocument();
    expect(screen.getAllByText('1000').some((e) => e.classList.contains('line-through'))).toBe(true);
    expect(screen.getByText('1200')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Action'));
    await userEvent.click(await screen.findByRole('option', { name: 'Changed' }));
    expect(await screen.findByText('Nothing for these filters.')).toBeInTheDocument();
  });

  it('prints the daily closing with its office and date', async () => {
    setup(accounts);
    window.print = () => {};
    renderApp(`/print/bullion/report/daily-closing?office=all&date=${month.to}`);
    expect(await screen.findByRole('heading', { name: 'Daily closing' })).toBeInTheDocument();
    expect(screen.getAllByText('Bamako (BKO)')).toHaveLength(2); // the user's office and the closing's
  });
});
