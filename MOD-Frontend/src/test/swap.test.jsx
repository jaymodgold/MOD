import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B6: swap — waiting charges approved/rejected in bulk, positions, history, rates and party
// settings, the statement, and the Swap tab of a party.

const user = (roles, perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: roles.map((code) => ({ code, module: 'bullion' })), modules: ['bullion'],
  access: { bullion: { roles, permissions: ['dashboard.view', 'parties.view', 'bullion.swap.view', ...perms], scope: { type: 'all' } } },
});
const finance = user(['FINANCE_MANAGER'], ['bullion.swap.manage']);
const accounts = user(['ACCOUNTS'], ['bullion.swap.manage']);
const party = { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', party_type: 'supplier', entity_type: 'company', approval_status: 'approved' };
const other = { id: 6, party_code: 'P-00006', name: 'Gold Buyer', party_type: 'customer', entity_type: 'company', approval_status: 'approved' };
const charge = (id, p, extra = {}) => ({
  id, swap_date: `2026-12-0${id}T00:00:00Z`, metal: 'gold', charge_type: 'daily', swap_basis: 'invoice', position: 'long', unfixed_weight_g: '1000', rate_session: 'pm', rate_per_g: '50000',
  value_amount: '50000000', swap_pct: '6', amount: '8333.33', currency_code: 'XOF', status: 'pending', party: p, bullion_invoice: { id: 20, invoice_no: 'BKO-PI-2026-00001', location_id: 3 },
  approval_request: { id: 100 + id, status: 'pending' }, ...extra,
});
const pending = [charge(1, party), charge(2, party), charge(3, other, { swap_basis: 'net_position', position: 'short', bullion_invoice: null, amount: '-100' })];
const setting = { id: 9, party_id: 5, metal: 'gold', swap_basis: 'invoice', free_days: 2, rate_session: 'pm', long_pct: '24', short_pct: null, currency_code: null, is_active: true, party };

function setup(u = finance, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/swap/charges?status=pending&page_size=200': () => [200, { total: 3, data: pending }],
    'POST /approvals/bulk-approve': (b) => (calls.push(['approve', b.ids]), [200, { data: b.ids.map((id) => ({ id, ok: true })) }]),
    'POST /approvals/101/decision': (b) => (calls.push(['reject', 101, b]), [200, { data: {} }]),
    'POST /approvals/102/decision': (b) => (calls.push(['reject', 102, b]), [200, { data: {} }]),
    'GET /bullion/swap/positions': () => [200, { data: [{ party: other, metal: 'gold', position: 'short', net_grams: '-1100', offices: [], currency_code: 'XOF', approved_swap_amount: '-500', pending_swap_amount: '-100' }] }],
    'GET /bullion/swap/rates': () => [200, { data: [{ id: 1, metal: 'gold', location_id: null, long_pct: '6', short_pct: '-2', effective_at: '2026-01-01T00:00:00Z' }] }],
    'GET /locations?status=active': () => [200, { data: [{ id: 3, code: 'BKO', name: 'Bamako' }] }],
    'GET /bullion/swap/settings': () => [200, { data: [setting] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [party, other] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', is_active: true }] }],
    'PUT /bullion/swap/parties/5/settings': (b) => (calls.push(['save', b]), [200, { data: setting }]),
    'DELETE /bullion/swap/parties/5/settings/gold': () => (calls.push(['stop']), [200, { data: [] }]),
    'GET /bullion/swap/charges?page=1&page_size=100': () => [200, { total: 1, data: [charge(1, party, { status: 'approved', approval_request: null })] }],
    'GET /parties/5': () => [200, { data: party }],
    'GET /bullion/swap/charges?party_id=5&metal=gold&from=2026-12-01&to=2026-12-31&status=approved&page=1&page_size=200': () => [200, { total: 2, data: [charge(2, party, { status: 'approved', amount: '8000' }), charge(1, party, { status: 'approved' })] }],
    'GET /bullion/swap/parties/5/settings': () => [200, { data: [setting] }],
    ...over,
  });
  return calls;
}

describe('bullion swap', () => {
  it('Finance approves a party group and rejects another with a reason', async () => {
    const calls = setup();
    renderApp('/bullion/swap');
    expect(await screen.findByText('3 charges waiting for Finance.')).toBeInTheDocument();
    expect(screen.getByText('XOF 16,666.66')).toBeInTheDocument(); // two days of Ledger Supplier
    expect(screen.getByText('Per invoice · 2 days')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show days of Ledger Supplier' }));
    expect(screen.getAllByText('BKO-PI-2026-00001')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Approve swap of Gold Buyer' }));
    await waitFor(() => expect(calls).toContainEqual(['approve', [103]]));
    await userEvent.click(screen.getByRole('button', { name: 'Reject swap of Ledger Supplier' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Rate missing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls.filter((c) => c[0] === 'reject')).toEqual([['reject', 101, { decision: 'reject', note: 'Rate missing' }], ['reject', 102, { decision: 'reject', note: 'Rate missing' }]]));
    await userEvent.click(screen.getByRole('button', { name: /Approve all/ }));
    await waitFor(() => expect(calls).toContainEqual(['approve', [101, 102, 103]]));
  });

  it('Accounts sees waiting charges but cannot decide', async () => {
    setup(accounts);
    renderApp('/bullion/swap');
    await userEvent.click(await screen.findByRole('tab', { name: 'Waiting' }));
    expect(await screen.findByText('3 charges waiting for Finance.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Run today/ })).toBeNull();
  });

  it('shows positions and history', async () => {
    setup();
    renderApp('/bullion/swap');
    await userEvent.click(await screen.findByRole('tab', { name: 'Positions' }));
    expect(await screen.findByText('Gold Buyer')).toBeInTheDocument();
    expect(screen.getAllByText('1,100.000 g').length).toBeGreaterThan(0);
    expect(screen.getByText('XOF -500.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findByText('Approved total:', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('+6%')).toBeInTheDocument();
  });

  it('edits and stops a party setting on the Rates tab', async () => {
    const calls = setup();
    renderApp('/bullion/swap');
    await userEvent.click(await screen.findByRole('tab', { name: 'Rates' }));
    expect(await screen.findByText('In force')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New default rate/ })).toBeNull(); // Admin only
    await userEvent.click(await screen.findByRole('button', { name: 'Edit swap of Ledger Supplier Gold' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Own long % (optional)')).toHaveValue('24');
    await userEvent.clear(within(dialog).getByLabelText('Free days'));
    await userEvent.type(within(dialog).getByLabelText('Free days'), '5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['save', { metal: 'gold', swap_basis: 'invoice', free_days: 5, rate_session: 'pm', long_pct: '24', short_pct: null, currency_code: null }]));
    await userEvent.click(screen.getByRole('button', { name: 'Stop swap of Ledger Supplier Gold' }));
    await waitFor(() => expect(calls).toContainEqual(['stop']));
  });

  it('prints a party statement for a period, oldest first, with the total', async () => {
    setup();
    window.print = () => {};
    renderApp('/print/bullion/swap-statement?party=5&metal=gold&from=2026-12-01&to=2026-12-31');
    expect(await screen.findByRole('heading', { name: 'Swap statement' })).toBeInTheDocument();
    expect(screen.getByText('Ledger Supplier (P-00005)')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('XOF 8,333.33')).toBeInTheDocument(); // 1 Dec first
    expect(within(rows[2]).getByText('XOF 8,000.00')).toBeInTheDocument();
    expect(screen.getByText('2,000.000 g')).toBeInTheDocument();
    expect(screen.getByText('XOF 16,333.33')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Rate per g' })).toBeInTheDocument(); // not the waiting table's "AM/PM rate per g"
  });

  it('a party profile has a Swap tab with its terms', async () => {
    setup(accounts, { 'GET /parties/5': () => [200, { data: { ...party, phone: null, email: null } }] });
    renderApp('/bullion/parties/5');
    await userEvent.click(await screen.findByRole('tab', { name: 'Swap settings' }));
    expect(await screen.findByText('Per invoice')).toBeInTheDocument();
    expect(screen.getByText('+24%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Set swap terms/ })).toBeInTheDocument();
  });
});
