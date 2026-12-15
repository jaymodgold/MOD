import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const user = (roles, perms, modules = ['bullion']) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: roles.map((code) => ({ code, module: 'all' })), modules,
  access: Object.fromEntries(modules.map((m) => [m, { roles, permissions: ['dashboard.view', ...perms], scope: { type: 'all' } }])),
});
const admin = user(['ADMIN'], ['parties.view', 'parties.manage', 'agents.view', 'bullion.ledger.view']);
const agent = { id: 2, agent_code: 'AG-1', name: 'Tariq Broker' };
const party = (id, extra = {}) => ({
  id, party_code: `PRT-${id}`, party_type: 'supplier', entity_type: 'company', name: `Party ${id}`, contact_person: null, phone: '+22370000000',
  email: null, address: null, city: 'Bamako', country: 'Mali', agent_id: 2, agent, approval_status: 'approved', is_active: true, ...extra,
});
const list = [party(1, { name: 'Emirates Bullion' }), party(2, { name: 'Kati Gold', party_type: 'customer', approval_status: 'pending', agent: null, agent_id: null })];

function setup(u = admin, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /agents?page_size=200': () => [200, { data: [agent] }],
    'GET /agents?status=active&page_size=200': () => [200, { data: [agent] }],
    'GET /parties?status=all&page=1&page_size=50': () => [200, { total: 2, data: list }],
    'GET /parties?status=all&page=1&page_size=50&party_type=supplier': () => [200, { total: 1, data: [list[0]] }],
    'GET /bullion/ledger/balances?kind=party&page_size=200&ids=1,2': () => [200, { data: [{ id: 1, money: { USD: '-142500' }, metal: { gold: '1250.4' } }] }],
    'GET /parties/duplicates?name=Kati+Gold': () => [200, { data: [{ id: 2, party_code: 'PRT-2', name: 'Kati Gold', phone: null, is_active: true }] }],
    'POST /parties': (b) => (calls.push(['create', b]), [201, { data: party(9, { ...b, approval_status: 'pending' }) }]),
    'GET /parties/9': () => [200, { data: party(9) }],
    'GET /parties/1': () => [200, { data: { ...list[0], approval_request: null } }],
    'GET /bullion/ledger/statement?party_id=1': () => [200, { data: { opening: {}, rows: [], closing: { money: { USD: '-142500' }, metal: { gold: '1250.4' } } } }],
    ...over,
  }, {
    prefix: 'GET /bullion/ledger/statement?party_id=1&from=',
    reply: () => [200, { data: { rows: [{ id: 5, entry_date: '2026-12-05T00:00:00Z', source_type: 'invoice', source_id: 3, remarks: 'INV-0003', currency_code: 'USD', money_debit: null, money_credit: '142500', metal: null, balance: { money: { USD: '-142500' }, metal: {} } }] } }],
  });
  return calls;
}

describe('suppliers & customers list', () => {
  it('shows balances per currency, the agent and approval status', async () => {
    setup();
    renderApp('/bullion/parties');
    const row = (await screen.findByText('Emirates Bullion')).closest('tr');
    expect(within(row).getByText('Tariq Broker')).toBeInTheDocument();
    expect(await within(row).findByText('USD -142,500.00')).toBeInTheDocument();
    expect(within(row).getByText('1,250.400 g')).toBeInTheDocument();
    const pending = screen.getByText('Kati Gold').closest('tr');
    expect(within(pending).getByText('Pending approval')).toBeInTheDocument();
    expect(within(pending).getByText('—', { selector: 'td' })).toBeInTheDocument();
  });

  it('filters suppliers', async () => {
    setup();
    renderApp('/bullion/parties');
    await screen.findByText('Kati Gold');
    await userEvent.click(screen.getByRole('tab', { name: 'Suppliers' }));
    await waitFor(() => expect(screen.queryByText('Kati Gold')).toBeNull());
    expect(screen.getByText('Emirates Bullion')).toBeInTheDocument();
  });

  it('warns about a duplicate name while typing and still saves', async () => {
    const calls = setup();
    renderApp('/bullion/parties');
    await screen.findByText('Kati Gold');
    await userEvent.click(screen.getByRole('button', { name: 'New' }));
    const panel = (await screen.findByRole('heading', { name: 'New supplier / customer' })).closest('form');
    await userEvent.click(within(panel).getByRole('button', { name: 'Supplier' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Individual' }));
    await userEvent.type(within(panel).getByLabelText('Name'), 'Kati Gold');
    expect(await within(panel).findByText(/PRT-2 — Kati Gold/, {}, { timeout: 2000 })).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls[0]?.[0]).toBe('create'));
    expect(calls[0][1]).toMatchObject({ party_type: 'supplier', entity_type: 'individual', name: 'Kati Gold', agent_id: null });
    expect(calls[0][1]).not.toHaveProperty('is_active');
    expect(await screen.findByRole('heading', { name: 'Party 9' })).toBeInTheDocument(); // opens the profile
  });

  it('sales see customers only', async () => {
    setup(user(['SALES'], ['parties.view', 'parties.manage'], ['jewellery']), {
      'GET /parties?status=all&page=1&page_size=50': () => [200, { total: 1, data: [list[1]] }],
    });
    renderApp('/jewellery/parties');
    await screen.findByText('Kati Gold');
    expect(screen.queryByRole('button', { name: 'Suppliers' })).toBeNull();
    expect(screen.queryByText('Money balance')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'New' }));
    const panel = (await screen.findByRole('heading', { name: 'New supplier / customer' })).closest('form');
    expect(within(panel).queryByRole('button', { name: 'Supplier' })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Customer' })).toBeInTheDocument();
  });
});

describe('party profile', () => {
  it('shows balance cards and the ledger', async () => {
    setup();
    renderApp('/bullion/parties/1');
    expect(await screen.findByRole('heading', { name: 'Emirates Bullion' })).toBeInTheDocument();
    const card = (await screen.findByText('We owe')).parentElement;
    expect(within(card).getByText('USD 142,500.00')).toBeInTheDocument();
    const row = (await screen.findByText('INV-0003')).closest('tr');
    expect(within(row).getByText('USD 142,500.00')).toBeInTheDocument();
    expect(within(row).getByText('USD -142,500.00')).toBeInTheDocument();
    expect(screen.getByText('Invoice')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(await screen.findByText('Mali')).toBeInTheDocument();
  });
});

describe('phone layout', () => {
  const realMM = window.matchMedia;
  const phoneMM = (q) => ({ matches: q.includes('max-width: 639px'), media: q, addEventListener() {}, removeEventListener() {} });

  it('shows the list as cards instead of a table', async () => {
    window.matchMedia = phoneMM;
    try {
      setup();
      renderApp('/bullion/parties');
      const card = (await screen.findByText('Emirates Bullion')).closest('article');
      expect(card).not.toBeNull();
      expect(screen.queryByRole('table')).toBeNull();
      expect(await within(card).findByText('USD -142,500.00')).toBeInTheDocument();
    } finally {
      window.matchMedia = realMM;
    }
  });
});
