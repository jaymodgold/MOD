import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { bookQuery, thisMonth } from '@/pages/cash-bank/book';

// B7: cash & bank — account cards with balances, the statement of the chosen account, account
// pop-up, print and CSV download.

const user = (perms, scope = 'location') => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'bullion.accounts.view', ...perms], scope: { type: scope } } },
});
const accounts = user(['bullion.accounts.manage']);
const viewer = user([]);
const bko = { id: 3, code: 'BKO', name: 'Bamako' };
const acc = (id, extra = {}) => ({ id, account_code: `BKO-CASH-0${id}`, name: `Till ${id}`, account_type: 'cash', currency_code: 'XOF', bank_name: null, account_no: null, opening_balance: '1000', is_active: true, location: bko, balance: '7000', ...extra });
const book = (rows) => ({
  account: { id: 1, account_code: 'BKO-CASH-01', name: 'Till 1', currency_code: 'XOF' },
  opening: '6000',
  rows,
  totals: { money_in: '3000', money_out: '2000' },
  closing: '7000',
});
const rows = [
  { payment_id: 70, paid_at: '2026-12-03T09:00:00Z', payment_no: 'BKO-PAY-2026-00001', method: 'cash', party: 'Ledger Supplier', reference_no: 'R-1', money_in: null, money_out: '2000', balance: '4000' },
  { payment_id: 71, paid_at: '2026-12-05T09:00:00Z', payment_no: 'BKO-PAY-2026-00002', method: 'cash', party: 'Gold Buyer', reference_no: null, money_in: '3000', money_out: null, balance: '7000' },
];

function setup(u = accounts, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/accounts?page_size=200&status=active': () => [200, { data: [acc(1), acc(2, { account_type: 'bank', name: 'Bank BOA', bank_name: 'BOA', balance: '-50' })] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', is_active: true }, { code: 'USD', is_active: true }] }],
    'POST /bullion/accounts': (b) => (calls.push(['create', b]), [201, { data: acc(3, { account_code: 'BKO-BANK-02' }) }]),
    'PATCH /bullion/accounts/2': (b) => (calls.push(['edit', b]), [200, { data: acc(2) }]),
    ...over,
  });
  return calls;
}

// The statement asks for this month, local days; any account id → the same book.
const bookRoute = (id, extra) => {
  const { from, to } = thisMonth();
  return `GET /bullion/reports/cash-book?${bookQuery(id, from, to, extra)}`;
};

describe('cash book helpers', () => {
  it('this month and the report query', () => {
    expect(thisMonth(new Date(2026, 11, 12))).toEqual({ from: '2026-12-01', to: '2026-12-12' });
    const q = new URLSearchParams(bookQuery(4, '2026-12-01', '2026-12-12', { format: 'csv' }));
    expect(q.get('account_id')).toBe('4');
    expect(q.get('format')).toBe('csv');
    expect(new Date(q.get('from')).getDate()).toBe(1);
  });
});

describe('cash and bank', () => {
  it('shows account cards and the first account statement with links', async () => {
    setup(accounts, { [bookRoute(1)]: () => [200, { data: book(rows) }], [bookRoute(2)]: () => [200, { data: book([]) }] });
    renderApp('/bullion/cash-bank');
    expect(await screen.findByText('Till 1')).toBeInTheDocument();
    expect(screen.getByText('XOF -50.00')).toBeInTheDocument();
    const statement = await screen.findByRole('region', { name: 'Till 1: statement' });
    expect(await within(statement).findByRole('link', { name: 'BKO-PAY-2026-00001' })).toHaveAttribute('href', '/bullion/payments/70');
    expect(within(statement).getAllByText('XOF 6,000.00')).toHaveLength(2); // tile and opening row
    expect(within(statement).getByRole('link', { name: /Print/ }).getAttribute('href')).toMatch(/^\/print\/bullion\/cash-book\/1\?from=/);
    expect(within(statement).getByRole('link', { name: /Excel/ }).getAttribute('href')).toContain('format=csv');
    await userEvent.click(screen.getByRole('button', { name: /^Bank BOA/ }));
    expect(await screen.findByRole('region', { name: 'Bank BOA: statement' })).toBeInTheDocument();
    expect(await screen.findByText('No payments in this period.')).toBeInTheDocument();
  });

  it('adds an account and edits another', async () => {
    const calls = setup(accounts, { [bookRoute(1)]: () => [200, { data: book([]) }], [bookRoute(3)]: () => [200, { data: book([]) }] });
    renderApp('/bullion/cash-bank');
    await userEvent.click(await screen.findByRole('button', { name: /New account/ }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bank' }));
    await userEvent.type(within(dialog).getByLabelText('Account name'), 'Ecobank XOF');
    await userEvent.type(within(dialog).getByLabelText('Bank'), 'Ecobank');
    await userEvent.type(within(dialog).getByLabelText('Opening balance'), '1500,5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['create', { account_type: 'bank', name: 'Ecobank XOF', bank_name: 'Ecobank', account_no: null, opening_balance: '1500.5' }]));

    await userEvent.click(screen.getByRole('button', { name: 'Edit Bank BOA' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Bamako · XOF (cannot change).')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('switch', { name: /Active/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['edit', { name: 'Bank BOA', bank_name: 'BOA', account_no: null, opening_balance: '1000', is_active: false }]));
  });

  it('a viewer cannot add or edit', async () => {
    setup(viewer, { [bookRoute(1)]: () => [200, { data: book([]) }] });
    renderApp('/bullion/cash-bank');
    await screen.findByText('Till 1');
    expect(screen.queryByRole('button', { name: /New account/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
  });

  it('prints the book for the period', async () => {
    setup(accounts, { [`GET /bullion/reports/cash-book?${bookQuery('1', '2026-12-01', '2026-12-31')}`]: () => [200, { data: book(rows) }] });
    window.print = () => {};
    renderApp('/print/bullion/cash-book/1?from=2026-12-01&to=2026-12-31');
    expect(await screen.findByRole('heading', { name: 'Cash and bank book' })).toBeInTheDocument();
    expect(screen.getByText('Till 1 (BKO-CASH-01)')).toBeInTheDocument();
    expect(screen.getByText('BKO-PAY-2026-00002')).toBeInTheDocument();
    expect(screen.getAllByText('XOF 7,000.00').length).toBeGreaterThan(1);
  });
});
