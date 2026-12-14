import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B16: delivery parties in Setup, the Deliveries tab, a new delivery from the stock picker, the
// delivery page and its cancel rule.

const me = {
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'bullion.stock.view', 'bullion.stock.manage'], scope: { type: 'location' } } },
};
const carrier = { id: 1, name: 'DHL Bamako', kind: 'carrier', phone: '+223 1', remarks: null, is_active: true };
const recipient = { id: 2, name: 'Dubai Refinery', kind: 'recipient', phone: null, remarks: null, is_active: true };
const stock = (id, extra = {}) => ({
  id, stock_code: `BKO-ST-2026-0000${id}`, serial_no: null, item_type: 'bar', status: 'in_stock', gross_weight_g: '1000', net_weight_g: '1000', purity_pct: '99', fine_weight_g: '990',
  reception: { id: 7, reception_no: 'BKO-RC-2026-00001', line_no: id, party: { id: 5, name: 'Mine Co' } }, ...extra,
});
const delivery = (extra = {}) => ({
  id: 4, delivery_no: 'BKO-DL-2026-00001', metal: 'gold', delivered_at: '2026-12-12T12:00:00Z', status: 'delivered', cancelled_at: null, cancel_reason: null, remarks: null,
  location: { id: 3, code: 'BKO', name: 'Bamako' }, delivered_by: carrier, delivered_to: recipient,
  items: [{ id: 1, line_no: 1, stock: stock(1, { status: 'delivered' }) }, { id: 2, line_no: 2, stock: stock(2, { status: 'delivered' }) }],
  totals: { pieces: 2, gross_weight_g: '2000', net_weight_g: '2000', fine_weight_g: '1980' }, ...extra,
});

function setup(over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: me }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /delivery-parties?status=all&page_size=200': () => [200, { data: [carrier, recipient] }],
    'POST /delivery-parties': (b) => (calls.push(['party', b]), [201, { data: { id: 3, ...b, is_active: true } }]),
    'GET /delivery-parties?kind=carrier&status=active&page_size=200': () => [200, { data: [carrier] }],
    'GET /delivery-parties?kind=recipient&status=active&page_size=200': () => [200, { data: [recipient] }],
    'GET /bullion/deliveries/available?metal=gold&location_id=3': () => [200, { data: [stock(1), stock(2), stock(3, { reception: null })] }],
    'POST /bullion/deliveries': (b) => (calls.push(['create', b]), [201, { data: delivery() }]),
    'GET /bullion/deliveries/4': () => [200, { data: delivery() }],
    'GET /bullion/deliveries?page=1&page_size=50': () => [200, { total: 1, data: [{ ...delivery(), items: undefined, piece_count: 2, gross_weight_g: '2000', fine_weight_g: '1980' }] }],
    'GET /bullion/stock/summary': () => [200, { data: [] }],
    ...over,
  });
  return calls;
}

describe('delivery parties', () => {
  it('lists and adds a carrier in a pop-up', async () => {
    const calls = setup();
    renderApp('/bullion/delivery-parties');
    expect(await screen.findByText('DHL Bamako')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New delivery party' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Moussa');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['party', { name: 'Moussa', kind: 'carrier', phone: null, remarks: null }]));
  });
});

describe('deliveries', () => {
  it('lists deliveries on the Inventory tab', async () => {
    setup();
    renderApp('/bullion/inventory?tab=deliveries');
    const row = (await screen.findByText('BKO-DL-2026-00001')).closest('tr');
    expect(within(row).getByText('Dubai Refinery')).toBeInTheDocument();
    expect(within(row).getByText('Delivered')).toBeInTheDocument();
  });

  it('creates a delivery: parties, pieces picked by reception', async () => {
    const calls = setup();
    renderApp('/bullion/deliveries/new');
    await screen.findByRole('heading', { name: 'New delivery' });
    await userEvent.click(screen.getByRole('button', { name: 'Create delivery' }));
    expect(await screen.findByText('Add at least one piece.')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Delivered by'));
    await userEvent.click(await screen.findByRole('option', { name: 'DHL Bamako · +223 1' }));
    await userEvent.click(screen.getByLabelText('Delivered to'));
    await userEvent.click(await screen.findByRole('option', { name: 'Dubai Refinery' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add pieces' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Tick all of BKO-RC-2026-00001 · Mine Co' }));
    expect(within(dialog).getByText('Other stock')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 pieces' }));
    expect(screen.getByText('2 pieces')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create delivery' }));
    await waitFor(() => expect(calls).toContainEqual(['create', { metal: 'gold', delivered_by_id: 1, delivered_to_id: 2, remarks: null, inventory_ids: [1, 2] }]));
    expect(await screen.findByRole('heading', { name: 'BKO-DL-2026-00001' })).toBeInTheDocument();
  });

  it('cannot cancel once a piece is sold', async () => {
    setup({ 'GET /bullion/deliveries/4': () => [200, { data: delivery({ items: [{ id: 1, line_no: 1, stock: stock(1, { status: 'sold' }) }, { id: 2, line_no: 2, stock: stock(2, { status: 'delivered' }) }] }) }] });
    renderApp('/bullion/deliveries/4');
    await screen.findByRole('heading', { name: 'BKO-DL-2026-00001' });
    expect(screen.getByRole('button', { name: 'Cancel delivery' })).toBeDisabled();
    expect(screen.getByText(/1 piece was sold since/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Delivery note/ })).toHaveAttribute('href', '/print/bullion/delivery-note/4');
  });
});
