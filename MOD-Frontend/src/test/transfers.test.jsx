import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { canCancel, canReceive, difference } from '@/pages/transfers/rules';

// B10: stock transfers — list with tabs, new transfer (page or from Inventory ticks), confirm
// arrival with the reweighed weight, stop, delivery note.

const bko = { id: 3, code: 'BKO', name: 'Bamako' };
const kys = { id: 4, code: 'KYS', name: 'Kayes' };
const user = (roles, location = bko) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location,
  roles: roles.map((code) => ({ code, module: 'bullion' })), modules: ['bullion'],
  access: { bullion: { roles, permissions: ['dashboard.view', 'bullion.stock.view', 'bullion.stock.manage'], scope: { type: 'location' } } },
});
const bkoManager = user(['INVENTORY_MANAGER']);
const kysManager = user(['INVENTORY_MANAGER'], kys);
const kysAssistant = user(['INVENTORY_ASSISTANT'], kys);
const piece = { id: 11, stock_code: 'BKO-AU-0001', metal: 'gold', item_type: 'bar', serial_no: 'SN-1', gross_weight_g: '100.500', net_weight_g: '100.000', purity_pct: '99.5', fine_weight_g: '99.500' };
const tr = (over = {}) => ({ id: 70, weight_g: '100.000', received_weight_g: null, moved_at: '2026-12-10T09:00:00Z', approved_at: '2026-12-10T09:00:00Z', received_at: null, status: 'pending', remarks: 'Weekly', state: 'in_transit', stock: piece, from: bko, to: kys, carrier: { id: 9, name: 'Moussa (convoyeur)', phone: '+223 70 00 00 01' }, approval_request: null, ...over });

function setup(u = bkoManager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/stock/transfers?page=1&page_size=50&direction=incoming': () => [200, { total: 1, data: [tr()] }],
    'GET /bullion/stock/transfers?page=1&page_size=50&direction=outgoing': () => [200, { total: 1, data: [tr({ id: 71, received_weight_g: '99.800', state: 'received', status: 'completed' })] }],
    'GET /bullion/stock/transfers/70': () => [200, { data: tr() }],
    'GET /locations?status=active': () => [200, { data: [bko, kys] }],
    'GET /delivery-parties?kind=carrier&status=active&page_size=200': () => [200, { data: [{ id: 9, name: 'Moussa (convoyeur)', kind: 'carrier', phone: '+223 70 00 00 01' }] }],
    'GET /bullion/stock?page=1&page_size=200&status=in_stock&location_id=3': () => [200, { total: 1, data: [{ ...piece, status: 'in_stock', location: bko }] }],
    'POST /bullion/stock/transfers': (b) => (calls.push(['send', b]), [201, { data: [tr({ id: 72 })] }]),
    'POST /bullion/stock/transfers/70/receive': (b) => (calls.push(['receive', b]), [200, { data: tr({ state: 'received' }) }]),
    'POST /bullion/stock/transfers/70/cancel': (b) => (calls.push(['cancel', b]), [200, { data: tr({ state: 'cancelled' }) }]),
    ...over,
  });
  return calls;
}

describe('transfer rules', () => {
  it('only the receiving manager receives; only the sender stops', () => {
    expect(canReceive(kysManager, tr())).toBe(true);
    expect(canReceive(kysAssistant, tr())).toBe(false);
    expect(canReceive(bkoManager, tr())).toBe(false);
    expect(canReceive(kysManager, tr({ state: 'waiting_approval' }))).toBe(false);
    expect(canCancel(bkoManager, tr())).toBe(true);
    expect(canCancel(kysManager, tr())).toBe(false);
    expect(difference(tr({ received_weight_g: '99.800' }))).toBe(-0.2);
  });
});

describe('transfers', () => {
  it('lists incoming and outgoing transfers', async () => {
    setup();
    renderApp('/bullion/transfers');
    expect(await screen.findByRole('row', { name: 'BKO-AU-0001 BKO KYS' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Outgoing' }));
    expect(await screen.findByText('-0.200')).toBeInTheDocument();
  });

  it('sends a new transfer and offers the delivery note', async () => {
    const calls = setup();
    renderApp('/bullion/transfers/new');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Add BKO-AU-0001' }));
    await userEvent.click(screen.getByLabelText('To office'));
    await userEvent.click(await screen.findByRole('option', { name: 'Kayes (KYS)' }));
    await userEvent.click(screen.getByLabelText('Shipping party'));
    await userEvent.click(await screen.findByRole('option', { name: /Moussa/ }));
    expect(screen.getByRole('link', { name: 'Manage shipping parties' })).toHaveAttribute('href', '/bullion/delivery-parties');
    await userEvent.click(screen.getByRole('button', { name: /Send transfer/ }));
    await waitFor(() => expect(calls).toEqual([['send', { inventory_ids: [11], to_location_id: 4, carrier_id: 9, remarks: null }]]));
    expect(await screen.findByRole('link', { name: /Print delivery note/ })).toHaveAttribute('href', '/print/bullion/transfer-note?ids=72');
  });

  it('refuses to send without a shipping party', async () => {
    const calls = setup();
    renderApp('/bullion/transfers/new');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Add BKO-AU-0001' }));
    await userEvent.click(screen.getByLabelText('To office'));
    await userEvent.click(await screen.findByRole('option', { name: 'Kayes (KYS)' }));
    await userEvent.click(screen.getByRole('button', { name: /Send transfer/ }));
    expect((await screen.findAllByText('Required')).length).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  it('refuses to send without pieces', async () => {
    const calls = setup();
    renderApp('/bullion/transfers/new');
    await screen.findByRole('checkbox', { name: 'Add BKO-AU-0001' });
    await userEvent.click(screen.getByRole('button', { name: /Send transfer/ }));
    expect(await screen.findByText('Add at least one piece.')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('the receiving manager confirms arrival with a different weight', async () => {
    const calls = setup(kysManager);
    renderApp('/bullion/transfers/70');
    expect(await screen.findByText('Moussa (convoyeur) · +223 70 00 00 01')).toBeInTheDocument(); // the shipping party is on the transfer page
    await userEvent.click(await screen.findByRole('button', { name: /Confirm arrival/ }));
    const dialog = await screen.findByRole('dialog');
    const w = within(dialog).getByLabelText('Received net g');
    await userEvent.clear(w);
    await userEvent.type(w, '99.85');
    expect(within(dialog).getByRole('status', { name: 'Difference' })).toHaveTextContent('-0.150 g');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm arrival' }));
    await waitFor(() => expect(calls).toEqual([['receive', { received_weight_g: '99.85', remarks: null }]]));
  });

  it('the sender stops a transfer', async () => {
    const calls = setup();
    renderApp('/bullion/transfers/70');
    expect(screen.queryByRole('button', { name: /Confirm arrival/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: /Stop transfer/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Wrong office');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop transfer' }));
    await waitFor(() => expect(calls).toEqual([['cancel', { reason: 'Wrong office' }]]));
  });

  it('prints the delivery note', async () => {
    setup();
    window.print = () => {};
    renderApp('/print/bullion/transfer-note?ids=70');
    expect(await screen.findByRole('heading', { name: 'Delivery note' })).toBeInTheDocument();
    expect(screen.getByText('Bamako (BKO)')).toBeInTheDocument();
    expect(screen.getByText('SN-1')).toBeInTheDocument();
    expect(screen.getByText('Carried by')).toBeInTheDocument();
  });
});
