import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { check, totalsOf } from '@/pages/lots/rules';

// B21: metal lots — list, new lot with several rate lines and shared parties, view and cancel.

const bko = { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' };
const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: bko,
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.lot.view', 'bullion.lot.manage']);
const viewer = user(['bullion.lot.view']);
const alpha = { id: 7, party_code: 'S-001', name: 'Alpha Gold', phone: '+223 70', approval_status: 'approved', is_active: true };
const beta = { id: 8, party_code: 'C-002', name: 'Beta Metals', approval_status: 'approved', is_active: true };
const lot = (over = {}) => ({
  id: 50, lot_no: 'BKO-ML-2026-00001', metal: 'gold', lot_date: '2026-12-17T09:00:00Z', currency_code: 'USD', status: 'open', remarks: null, cancel_reason: null, location: bko,
  lines: [{ id: 1, line_no: 1, weight_oz: '100', rate_per_oz: '2650', note: null }, { id: 2, line_no: 2, weight_oz: '50', rate_per_oz: '2656.5', note: 'second' }],
  parties: [{ id: 1, weight_oz: '40', weight_g: '1244.139', note: null, party: { id: 7, party_code: 'S-001', name: 'Alpha Gold', phone: null } }],
  totals: { weight_oz: '150', weight_g: '4665.522', average_rate_per_oz: '2652.1667', value: '397825', linked_oz: '40', free_oz: '110', line_count: 2, party_count: 1 },
  ...over,
});

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/metal-lots?page=1&page_size=50': () => [200, { total: 1, data: [lot()] }],
    'GET /bullion/metal-lots/50': () => [200, { data: lot() }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [alpha, beta] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', name: 'CFA franc', is_active: true }, { code: 'USD', name: 'US dollar', is_active: true }] }],
    'POST /bullion/metal-lots': (b) => (calls.push(['create', b]), [201, { data: lot({ id: 51, lot_no: 'BKO-ML-2026-00002' }) }]),
    'POST /bullion/metal-lots/50/cancel': (b) => (calls.push(['cancel', b]), [200, { data: lot({ status: 'cancelled', cancel_reason: b.reason }) }]),
    'GET /bullion/metal-lots/51': () => [200, { data: lot({ id: 51, lot_no: 'BKO-ML-2026-00002' }) }],
    ...over,
  });
  return calls;
}

describe('metal lot rules', () => {
  const t = (k, o) => `${k}${o ? JSON.stringify(o) : ''}`;
  it('works out ounces, average rate, value and what is free', () => {
    const r = totalsOf([{ weight_oz: '100', rate_per_oz: '2650' }, { weight_oz: '50', rate_per_oz: '2656.5' }], [{ weight_oz: '40.5' }]);
    expect(r.oz).toBe(150);
    expect(r.value).toBe(397825);
    expect(r.linked).toBe(40.5);
    expect(r.free).toBe(109.5);
    expect(Math.round(r.average * 10000) / 10000).toBe(2652.1667);
  });
  it('checks lines, parties and the total', () => {
    expect(check([], [], t).ok).toBe(false);
    expect(check([{ weight_oz: '0', rate_per_oz: '1' }], [], t).err.lines[0].weight_oz).toBe('lot.badOz');
    expect(check([{ weight_oz: '1', rate_per_oz: 'x' }], [], t).err.lines[0].rate_per_oz).toBe('lot.badRate');
    const ok = [{ weight_oz: '10', rate_per_oz: '2000' }];
    expect(check(ok, [{ party_id: '7', weight_oz: '10' }], t).ok).toBe(true);
    expect(check(ok, [{ party_id: '', weight_oz: '5' }], t).err.parties[0].party_id).toBe('lot.needParty');
    expect(check(ok, [{ party_id: '7', weight_oz: '5' }, { party_id: '7', weight_oz: '5' }], t).err.parties[1].party_id).toBe('lot.twice');
    expect(check(ok, [{ party_id: '7', weight_oz: '10.0001' }], t).ok).toBe(false);
  });
});

describe('metal lots', () => {
  it('lists lots with ounces, average rate and the party', async () => {
    setup();
    renderApp('/bullion/metal-lots');
    expect(await screen.findByRole('row', { name: 'BKO-ML-2026-00001' })).toBeInTheDocument();
    expect(screen.getByText('150.00')).toBeInTheDocument();
    expect(screen.getAllByText('Alpha Gold').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /New lot/ })).toBeInTheDocument();
  });

  it('hides New lot from a viewer', async () => {
    setup(viewer);
    renderApp('/bullion/metal-lots');
    await screen.findByRole('row', { name: 'BKO-ML-2026-00001' });
    expect(screen.queryByRole('link', { name: /New lot/ })).not.toBeInTheDocument();
  });

  it('creates a lot with two rate lines and a searched party', async () => {
    const calls = setup();
    renderApp('/bullion/metal-lots/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Ounces 1'), '100');
    await user.type(screen.getByLabelText('Rate per oz 1'), '2650');
    await user.click(screen.getByRole('button', { name: /Add rate/ }));
    await user.type(screen.getByLabelText('Ounces 2'), '50');
    await user.type(screen.getByLabelText('Rate per oz 2'), '2656.5');
    await user.click(screen.getByRole('button', { name: /Add party/ }));
    await user.click(screen.getByRole('combobox', { name: 'Party 1' }));
    await user.type(screen.getByLabelText('Search…'), 'beta');
    await user.click(await screen.findByRole('option', { name: /Beta Metals/ }));
    await user.type(screen.getByLabelText('Share (oz) 1'), '60.5');
    await user.click(screen.getByRole('button', { name: 'Create lot' }));
    await waitFor(() =>
      expect(calls).toEqual([
        ['create', { metal: 'gold', remarks: null, lines: [{ weight_oz: '100', rate_per_oz: '2650', note: null }, { weight_oz: '50', rate_per_oz: '2656.5', note: null }], parties: [{ party_id: 8, weight_oz: '60.5', note: null }] }],
      ])
    );
    expect(await screen.findByRole('heading', { name: 'BKO-ML-2026-00002' })).toBeInTheDocument();
  });

  it('does not send when the parties have more than the lot', async () => {
    const calls = setup();
    renderApp('/bullion/metal-lots/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Ounces 1'), '10');
    await user.type(screen.getByLabelText('Rate per oz 1'), '2000');
    await user.click(screen.getByRole('button', { name: /Add party/ }));
    await user.click(screen.getByRole('combobox', { name: 'Party 1' }));
    await user.click(await screen.findByRole('option', { name: /Alpha Gold/ }));
    await user.type(screen.getByLabelText('Share (oz) 1'), '11');
    await user.click(screen.getByRole('button', { name: 'Create lot' }));
    expect(await screen.findByText(/The parties have 11 oz but the lot is 10 oz/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('shows a lot and cancels it with a reason', async () => {
    const calls = setup();
    renderApp('/bullion/metal-lots/50');
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'BKO-ML-2026-00001' })).toBeInTheDocument();
    expect(screen.getAllByText('USD 2,652.1667').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Cancel lot/ }));
    await user.type(await screen.findByLabelText('Reason'), 'Entered twice');
    await user.click(screen.getAllByRole('button', { name: 'Cancel lot' }).at(-1));
    await waitFor(() => expect(calls).toEqual([['cancel', { reason: 'Entered twice' }]]));
    expect((await screen.findAllByText('Cancelled')).length).toBeGreaterThan(0);
  });
});

describe('party profile Lots tab', () => {
  const profile = (over = {}) => ({
    'GET /parties/7': () => [200, { data: { ...alpha, party_type: 'supplier', entity_type: 'company', agent: null, agent_id: null, approval_request: null, city: 'Bamako', country: 'Mali' } }],
    'GET /bullion/metal-lots?party_id=7&page_size=50': () => [200, { total: 1, data: [{ ...lot(), party_weight_oz: '40' }] }],
    ...over,
  });

  it('lists the lots the party is on with its own share, and opens one', async () => {
    setup(user(['parties.view', 'bullion.lot.view']), profile());
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Lots' }));
    const row = await screen.findByRole('row', { name: 'BKO-ML-2026-00001' });
    expect(row).toHaveTextContent('40.00');
    expect(row).toHaveTextContent('USD 2,652.1667');
    await ue.click(row);
    expect(await screen.findByRole('heading', { name: 'BKO-ML-2026-00001' })).toBeInTheDocument();
  });

  it('has no Lots tab without the lot permission', async () => {
    setup(user(['parties.view']), profile());
    renderApp('/bullion/parties/7');
    await screen.findByRole('tab', { name: 'Details' });
    expect(screen.queryByRole('tab', { name: 'Lots' })).not.toBeInTheDocument();
  });
});
