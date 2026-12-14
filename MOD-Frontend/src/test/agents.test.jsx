import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ACCOUNTS', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', ...perms], scope: { type: 'all' } } },
});
const manager = user(['agents.view', 'agents.manage', 'parties.view', 'bullion.ledger.view']);
const viewer = user(['agents.view']);
const agent = (id, extra = {}) => ({
  id, agent_code: `AG-000${id}`, name: `Agent ${id}`, phone: '+971504128890', email: null, address: null,
  commission_per_gram: '0.5', commission_per_invoice: '25', commission_currency: 'USD', is_active: true, party_count: 3, ...extra,
});
const list = [agent(1, { name: 'Tariq Al-Mansoor' }), agent(2, { name: 'Emre Yilmaz', is_active: false, party_count: 0, commission_per_invoice: null })];

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /agents?status=all&page=1&page_size=50': () => [200, { total: 2, data: list }],
    'GET /bullion/ledger/balances?kind=agent&page_size=200&ids=1,2': () => [200, { data: [{ id: 1, money: { USD: '-1420.5' }, metal: {} }] }],
    'GET /currencies': () => [200, { data: [{ code: 'USD', is_active: true }, { code: 'XOF', is_active: true }] }],
    'POST /agents': (b) => (calls.push(['create', b]), [201, { data: agent(9, b) }]),
    'PATCH /agents/1': (b) => (calls.push(['update', b]), [200, { data: agent(1, b) }]),
    'GET /agents/1': () => [200, { data: list[0] }],
    'GET /bullion/ledger/statement?agent_id=1': () => [200, { data: { rows: [], closing: { money: { USD: '-1420.5' }, metal: {} } } }],
    'GET /parties?status=all&agent_id=1&page_size=200': () => [200, { data: [{ id: 4, party_code: 'P-00004', name: 'Kati Gold', party_type: 'customer', city: 'Bamako', approval_status: 'approved', is_active: true }] }],
    ...over,
  }, {
    prefix: 'GET /bullion/ledger/statement?agent_id=1&from=',
    reply: () => [200, { data: { rows: [] } }],
  });
  return calls;
}

describe('agents list', () => {
  it('shows commission rates, linked count, unpaid commission and status', async () => {
    setup();
    renderApp('/bullion/agents');
    const row = (await screen.findByText('Tariq Al-Mansoor')).closest('tr');
    expect(within(row).getByText('AG-0001')).toBeInTheDocument();
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(await within(row).findByText('USD 1,420.50')).toBeInTheDocument();
    expect(within(screen.getByText('Emre Yilmaz').closest('tr')).getByText('Inactive')).toBeInTheDocument();
  });

  it('hides unpaid commission and the New button without permission', async () => {
    setup(viewer);
    renderApp('/bullion/agents');
    await screen.findByText('Tariq Al-Mansoor');
    expect(screen.queryByText('Commission unpaid')).toBeNull();
    expect(screen.queryByRole('button', { name: /new agent/i })).toBeNull();
  });

  it('needs a currency when a commission is filled, then creates the agent', async () => {
    const calls = setup();
    renderApp('/bullion/agents');
    await screen.findByText('Tariq Al-Mansoor');
    await userEvent.click(screen.getByRole('button', { name: /new agent/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Nadia Haddad');
    await userEvent.type(within(dialog).getByLabelText('Commission per gram'), '0.45');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Choose the commission currency.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await userEvent.click(within(dialog).getByLabelText('Currency'));
    await userEvent.click(await screen.findByRole('option', { name: 'USD' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ name: 'Nadia Haddad', commission_per_gram: '0.45', commission_per_invoice: null, commission_currency: 'USD' });
  });
});

describe('agent profile', () => {
  it('edits an agent and keeps its saved currency', async () => {
    const calls = setup();
    renderApp('/bullion/agents/1');
    await screen.findByRole('heading', { name: 'Tariq Al-Mansoor' });
    await userEvent.click(screen.getByRole('button', { name: /edit/i }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText('Currency')).toHaveTextContent('USD'));
    expect(within(dialog).getByLabelText('Commission per gram')).toHaveValue('0.5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ commission_currency: 'USD', commission_per_invoice: '25', is_active: true });
  });

  it('shows unpaid commission and the linked suppliers/customers', async () => {
    setup();
    renderApp('/bullion/agents/1');
    expect(await screen.findByRole('heading', { name: 'Tariq Al-Mansoor' })).toBeInTheDocument();
    expect(await screen.findByText('USD 1,420.50')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Suppliers & customers' }));
    expect(await screen.findByText('Kati Gold')).toBeInTheDocument();
  });
});
