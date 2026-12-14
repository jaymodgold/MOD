import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { thisMonth } from '@/pages/cash-bank/book';
import { balancesCsv } from '@/pages/ledger/csv';

// B8: party ledger — balances list, statement with linked documents, opening balances, print, CSV.

const user = (roles, perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: roles.map((code) => ({ code, module: 'bullion' })), modules: ['bullion'],
  access: { bullion: { roles, permissions: ['dashboard.view', 'parties.view', 'bullion.ledger.view', ...perms], scope: { type: 'location' } } },
});
const accounts = user(['ACCOUNTS'], ['bullion.ledger.manage']);
const finance = user(['FINANCE_MANAGER'], ['bullion.ledger.manage']);
const party = { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', money: { XOF: '-19250000' }, metal: { gold: '985' } };
const snap = (m, g) => ({ money: { XOF: m }, metal: g ? { gold: g } : {} });
const statement = {
  opening: snap('0'),
  rows: [
    { id: 1, entry_date: '2026-12-02T10:00:00Z', source_type: 'opening', source_id: 1, currency_code: 'XOF', money_debit: '1000', money_credit: null, metal: null, metal_debit_g: null, metal_credit_g: null, remarks: 'Opening balance', number: null, link: null, balance: snap('1000') },
    { id: 2, entry_date: '2026-12-05T10:00:00Z', source_type: 'invoice', source_id: 20, currency_code: 'XOF', money_debit: null, money_credit: '49250000', metal: null, metal_debit_g: null, metal_credit_g: null, remarks: 'BKO-PI-2026-00001', number: 'BKO-PI-2026-00001', link: { type: 'invoice', id: 20 }, balance: snap('-49249000') },
    { id: 3, entry_date: '2026-12-06T09:00:00Z', source_type: 'payment', source_id: 70, currency_code: 'XOF', money_debit: '30000000', money_credit: null, metal: null, metal_debit_g: null, metal_credit_g: null, remarks: 'BKO-PV-2026-00001', number: 'BKO-PV-2026-00001', link: { type: 'payment', id: 70 }, balance: snap('-19249000') },
  ],
  closing: snap('-19249000'),
};
const iso = (d, end) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString();
const periodUrl = (id) => {
  const { from, to } = thisMonth();
  return `GET /bullion/ledger/statement?${new URLSearchParams({ party_id: String(id), from: iso(from), to: iso(to, true) })}`;
};

function setup(u = accounts, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/ledger/balances?kind=party&page=1&page_size=50': () => [200, { total: 1, data: [party] }],
    'GET /bullion/ledger/statement?party_id=5': () => [200, { data: statement }],
    [periodUrl(5)]: () => [200, { data: statement }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [{ id: 5, party_code: 'P-00005', name: 'Ledger Supplier' }] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', is_active: true }] }],
    'POST /bullion/ledger/openings': (b) => (calls.push(['opening', b]), [202, { data: { pending: true } }]),
    'DELETE /bullion/ledger/openings/1': () => (calls.push(['delete']), [204, null]),
    ...over,
  });
  return calls;
}

describe('balances CSV', () => {
  it('one column per currency, metal for parties only', () => {
    const csv = balancesCsv([party, { id: 6, party_code: 'P-6', name: 'A, "B"', money: { USD: '5' }, metal: {} }]);
    expect(csv.split('\r\n')).toEqual([
      'Code,Name,Money USD (+ they owe),Money XOF (+ they owe),Gold g (+ they owe),Silver g (+ they owe)',
      'P-00005,Ledger Supplier,0,-19250000,985,0',
      'P-6,"A, ""B""",5,0,0,0',
    ]);
    expect(balancesCsv([{ agent_code: 'AG-1', name: 'Agent', money: { XOF: '10' } }], { metal: false }).split('\r\n')[1]).toBe('AG-1,Agent,10');
  });
});

describe('party ledger', () => {
  it('lists balances and opens a statement with linked documents', async () => {
    setup();
    renderApp('/bullion/ledger');
    await userEvent.click(await screen.findByRole('button', { name: 'Ledger Supplier' }));
    const st = await screen.findByRole('region', { name: 'Statement of Ledger Supplier' });
    expect(await within(st).findByRole('link', { name: 'BKO-PI-2026-00001' })).toHaveAttribute('href', '/bullion/invoices/20');
    expect(within(st).getByRole('link', { name: 'BKO-PV-2026-00001' })).toHaveAttribute('href', '/bullion/payments/70');
    expect(within(st).getByRole('link', { name: /Print statement/ }).getAttribute('href')).toMatch(/^\/print\/bullion\/ledger\/party\/5\?from=/);
    expect(within(st).queryByRole('button', { name: 'Remove opening balance' })).toBeNull(); // Accounts
  });

  it('Accounts enters an opening balance that waits for Finance', async () => {
    const calls = setup();
    renderApp('/bullion/ledger');
    await userEvent.click(await screen.findByRole('button', { name: /Opening balance/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Supplier/customer'));
    await userEvent.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    await userEvent.type(within(dialog).getByLabelText('As of'), '2026-11-30');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'We owe them' })[0]);
    await userEvent.type(within(dialog).getByLabelText('Amount'), '2500');
    await userEvent.type(within(dialog).getByLabelText('Fine g'), '10.5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toEqual({ party_id: 5, entry_date: iso('2026-11-30'), money_credit: '2500', metal: 'gold', metal_debit_g: '10.5', remarks: null });
  });

  it('Finance removes an opening balance from the statement', async () => {
    const calls = setup(finance);
    renderApp('/bullion/ledger');
    await userEvent.click(await screen.findByRole('button', { name: 'Ledger Supplier' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove opening balance' }));
    await waitFor(() => expect(calls).toContainEqual(['delete']));
  });

  it('prints the statement', async () => {
    setup(accounts, {
      'GET /parties/5': () => [200, { data: { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', address: 'Rue 1', city: 'Bamako', country: 'Mali' } }],
      [`GET /bullion/ledger/statement?${new URLSearchParams({ party_id: '5', from: iso('2026-12-01'), to: iso('2026-12-31', true) })}`]: () => [200, { data: statement }],
    });
    window.print = () => {};
    renderApp('/print/bullion/ledger/party/5?from=2026-12-01&to=2026-12-31');
    expect(await screen.findByRole('heading', { name: 'Account statement' })).toBeInTheDocument();
    expect(screen.getByText('Ledger Supplier (P-00005)')).toBeInTheDocument();
    expect(screen.getByText(/BKO-PV-2026-00001/)).toBeInTheDocument();
    expect(screen.getAllByText('We owe').length).toBeGreaterThan(0);
  });
});
