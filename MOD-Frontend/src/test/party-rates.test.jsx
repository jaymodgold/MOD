import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B23: currency rates of a bullion supplier/customer — a tab on the party profile.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'parties.view', ...perms], scope: { type: 'all' } } },
});
const manager = user(['bullion.party_rate.view', 'bullion.party_rate.manage']);
const party = { id: 7, party_code: 'S-001', party_type: 'supplier', entity_type: 'company', name: 'Alpha Gold', phone: null, email: null, address: null, city: 'Bamako', country: 'Mali', agent_id: null, agent: null, approval_status: 'approved', is_active: true, approval_request: null };
const xof = { id: 1, code: 'XOF', name: 'CFA franc', is_base: true, is_active: true };
const usd = { id: 2, code: 'USD', name: 'US dollar', is_base: false, is_active: true };
const own = { id: 11, party_id: 7, currency_code: 'USD', rate_to_base: '600', effective_at: '2026-12-01T00:00:00Z' };
const older = { id: 10, party_id: 7, currency_code: 'USD', rate_to_base: '590', effective_at: '2026-11-01T00:00:00Z' };

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /parties/7': () => [200, { data: party }],
    'GET /currencies': () => [200, { data: [xof, usd] }],
    'GET /bullion/party-exchange-rates?party_id=7&page_size=200': () => [200, { total: 2, data: [own, older] }],
    'GET /bullion/party-exchange-rates/lookup?currency_code=USD': () => [200, { data: { rate_to_base: '550', source: 'company' } }],
    'POST /bullion/party-exchange-rates': (b) => (calls.push(['create', b]), [201, { data: { id: 12, ...b } }]),
    'PATCH /bullion/party-exchange-rates/11': (b) => (calls.push(['edit', b]), [200, { data: { ...own, ...b } }]),
    'DELETE /bullion/party-exchange-rates/11': () => (calls.push(['delete']), [204, null]),
    ...over,
  });
  return calls;
}

describe('party currency rates tab', () => {
  it('lists the rates and marks the one in force', async () => {
    setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Currency rates' }));
    const row = await screen.findByRole('row', { name: 'USD 600' });
    expect(row).toHaveTextContent('In force');
    expect(screen.getByRole('row', { name: 'USD 590' })).toHaveTextContent('Replaced');
    expect(screen.getByText(/A currency with no rate here uses the company rate/)).toBeInTheDocument();
  });

  it('adds a rate and shows the company rate for comparison', async () => {
    const calls = setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Currency rates' }));
    await ue.click(await screen.findByRole('button', { name: /Add rate/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Currency' }));
    await ue.click(await screen.findByRole('option', { name: /USD/ }));
    expect(await screen.findByText(/Company rate today: 1 unit = 550 XOF/)).toBeInTheDocument();
    await ue.type(screen.getByLabelText('Rate to base'), '595.5');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toEqual(expect.objectContaining({ party_id: 7, currency_code: 'USD', rate_to_base: '595.5' }));
    expect(typeof calls[0][1].effective_at).toBe('string');
  });

  it('refuses a rate that is not a number above 0', async () => {
    const calls = setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Currency rates' }));
    await ue.click(await screen.findByRole('button', { name: /Add rate/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Currency' }));
    await ue.click(await screen.findByRole('option', { name: /USD/ }));
    await ue.type(screen.getByLabelText('Rate to base'), '0');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Use a number above 0/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('edits and deletes a rate', async () => {
    const calls = setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Currency rates' }));
    await ue.click(await screen.findByRole('row', { name: 'USD 600' }));
    const rate = await screen.findByLabelText('Rate to base');
    await ue.clear(rate);
    await ue.type(rate, '605');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls[0]?.[0]).toBe('edit'));
    expect(calls[0][1].rate_to_base).toBe('605');
    await ue.click(await screen.findByRole('row', { name: 'USD 600' }));
    await ue.click(await screen.findByRole('button', { name: 'Delete' }));
    await ue.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(calls.at(-1)).toEqual(['delete']));
  });

  it('is read-only with only the view permission', async () => {
    setup(user(['bullion.party_rate.view']));
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Currency rates' }));
    await screen.findByRole('row', { name: 'USD 600' });
    expect(screen.queryByRole('button', { name: /Add rate/ })).not.toBeInTheDocument();
  });

  it('has no tab without the permission', async () => {
    setup(user([]));
    renderApp('/bullion/parties/7');
    await screen.findByRole('tab', { name: 'Details' });
    expect(screen.queryByRole('tab', { name: 'Currency rates' })).not.toBeInTheDocument();
  });
});
