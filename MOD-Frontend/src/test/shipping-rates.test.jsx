import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B33: shipping charge per gram — office defaults and supplier/customer rates, in the office's currency.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'bullion.rates.view', 'parties.view', ...perms], scope: { type: 'all' } } },
});
const manager = user(['bullion.party_rate.view', 'bullion.party_rate.manage']);
const viewer = user(['bullion.party_rate.view']);
const bko = { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' };
const kys = { id: 4, code: 'KYS', name: 'Kayes', currency_code: 'XOF' };
const aed = { id: 5, code: 'DXB', name: 'Dubai', currency_code: 'AED' };
const alpha = { id: 7, party_code: 'S-001', party_type: 'supplier', entity_type: 'company', name: 'Alpha Gold', phone: null, email: null, address: null, city: 'Bamako', country: 'Mali', agent_id: null, agent: null, approval_status: 'approved', is_active: true, approval_request: null };
const def = { id: 1, location_id: 3, party_id: null, rate_per_g: '12.5', is_active: true, currency_code: 'XOF', location: bko, party: null };
const own = { id: 2, location_id: 3, party_id: 7, rate_per_g: '10', is_active: true, currency_code: 'XOF', location: bko, party: { id: 7, party_code: 'S-001', name: 'Alpha Gold' } };

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /locations?status=active': () => [200, { data: [bko, kys, aed] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [alpha] }],
    'GET /parties/7': () => [200, { data: alpha }],
    'GET /bullion/shipping-rates?scope=default&page_size=200': () => [200, { total: 1, data: [def] }],
    'GET /bullion/shipping-rates?scope=party&page_size=200': () => [200, { total: 1, data: [own] }],
    'GET /bullion/shipping-rates?party_id=7&page_size=200': () => [200, { total: 1, data: [own] }],
    'POST /bullion/shipping-rates': (b) => (calls.push(['create', b]), [201, { data: { id: 9, ...b } }]),
    'PATCH /bullion/shipping-rates/1': (b) => (calls.push(['edit', b]), [200, { data: { ...def, ...b } }]),
    'DELETE /bullion/shipping-rates/2': () => (calls.push(['delete']), [204, null]),
    ...over,
  });
  return calls;
}

describe('shipping rates in Setup', () => {
  it('lists the office defaults and the supplier/customer rates, each in its office currency', async () => {
    setup();
    renderApp('/bullion/shipping-rates');
    expect(await screen.findByRole('heading', { name: 'Shipping rates' })).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: 'BKO 12.5 XOF' })).toHaveTextContent('Bamako');
    expect(screen.getByRole('row', { name: 'Alpha Gold BKO 10 XOF' })).toBeInTheDocument();
    expect(screen.getByText('Office defaults')).toBeInTheDocument();
  });

  it('adds an office default: only offices without one are offered, the currency is the office’s', async () => {
    const calls = setup();
    renderApp('/bullion/shipping-rates');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /New office default/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Office' }));
    expect(screen.queryByRole('option', { name: /BKO/ })).not.toBeInTheDocument();
    await ue.click(await screen.findByRole('option', { name: /DXB/ }));
    expect(await screen.findByText('In the office’s currency: AED.')).toBeInTheDocument();
    await ue.type(screen.getByLabelText('Rate per gram'), '3,25');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual(['create', { location_id: 5, rate_per_g: '3.25' }]);
  });

  it('adds a supplier/customer rate for an office', async () => {
    const calls = setup();
    renderApp('/bullion/shipping-rates');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /New supplier\/customer rate/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Supplier/customer' }));
    await ue.click(await screen.findByRole('option', { name: /Alpha Gold/ }));
    await ue.click(screen.getByRole('combobox', { name: 'Office' }));
    await ue.click(await screen.findByRole('option', { name: /KYS/ }));
    await ue.type(screen.getByLabelText('Rate per gram'), '8');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual(['create', { location_id: 4, rate_per_g: '8', party_id: 7 }]);
  });

  it('refuses a rate that is not above zero', async () => {
    const calls = setup();
    renderApp('/bullion/shipping-rates');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /New office default/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Office' }));
    await ue.click(await screen.findByRole('option', { name: /KYS/ }));
    await ue.type(screen.getByLabelText('Rate per gram'), '0');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Enter a rate above zero/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('switches a rate off and deletes another', async () => {
    const calls = setup();
    renderApp('/bullion/shipping-rates');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('row', { name: 'BKO 12.5 XOF' }));
    await ue.click(await screen.findByRole('switch', { name: 'Active' }));
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([['edit', { rate_per_g: '12.5', is_active: false }]]));
    await ue.click(await screen.findByRole('row', { name: 'Alpha Gold BKO 10 XOF' }));
    await ue.click(await screen.findByRole('button', { name: /Delete/ }));
    await ue.click(await screen.findByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(calls).toContainEqual(['delete']));
  });

  it('is read-only without the manage right', async () => {
    setup(viewer);
    renderApp('/bullion/shipping-rates');
    expect(await screen.findByRole('row', { name: 'BKO 12.5 XOF' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New office default/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New supplier\/customer rate/ })).not.toBeInTheDocument();
  });
});

describe('the Shipping tab of a supplier/customer', () => {
  it('lists its own rates and the office defaults that apply otherwise', async () => {
    setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Shipping' }));
    expect(await screen.findByRole('row', { name: 'BKO 10 XOF' })).toBeInTheDocument();
    expect(await screen.findByText('BKO: 12.5 XOF per gram')).toBeInTheDocument();
  });

  it('adds an own rate: the offices that already have one are not offered', async () => {
    const calls = setup();
    renderApp('/bullion/parties/7');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('tab', { name: 'Shipping' }));
    await ue.click(await screen.findByRole('button', { name: /Add rate/ }));
    const dialog = await screen.findByRole('dialog');
    await ue.click(within(dialog).getByRole('combobox', { name: 'Office' }));
    expect(screen.queryByRole('option', { name: /BKO/ })).not.toBeInTheDocument();
    await ue.click(await screen.findByRole('option', { name: /KYS/ }));
    await ue.type(within(dialog).getByLabelText('Rate per gram'), '7.5');
    await ue.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual(['create', { location_id: 4, rate_per_g: '7.5', party_id: 7 }]);
  });
});
