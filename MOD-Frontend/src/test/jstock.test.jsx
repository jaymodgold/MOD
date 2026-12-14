import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { listUrl, START, todaysPrice, weightTotals } from '@/pages/jstock/rules';

// Jewellery stock: tagged pieces (photo grid / table, today's price), weight stock with totals,
// the record page with pictures and Adjust.

const me = {
  id: 1, username: 'u', firstName: 'Ina', lastName: 'Manager', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'jewellery' }], modules: ['jewellery'],
  access: { jewellery: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'jewellery.stock.view', 'jewellery.stock.manage'], scope: { type: 'location' } } },
};
const ring = { id: 1, code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2000', currency_code: 'XOF' };
const chain = { id: 2, code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: null, making_charge_value: null, currency_code: null };
const office = { id: 3, code: 'BKO', name: 'Bamako' };
const rates = { location_id: 3, currency_code: 'XOF', data: [{ metal: 'gold', purity_name: '18K', sell_rate_per_g: '40000' }, { metal: 'gold', purity_name: '22K', sell_rate_per_g: '48000' }] };
const piece = (extra) => ({
  id: 5, tag_no: 'RING-0001', metal: 'gold', purity_name: '18K', purity_pct: '75', description: 'Signet ring', design_no: 'D-12', quantity: 1, gross_weight_g: '5.2', net_weight_g: '5', reserved_quantity: 0, reserved_weight_g: '0',
  making_charge_type: null, making_charge_value: null, cost_amount: '200000', cost_currency_code: 'XOF', status: 'in_stock', location_id: 3, created_at: '2026-12-10T10:00:00Z',
  jewellery_category: { id: 1, code: 'RING', name: 'Rings', tracking_type: 'tagged' }, location: office, tracking: 'tagged', photo_id: 77, ...extra,
});
const lot = { ...piece({ id: 6, tag_no: null, purity_name: '22K', purity_pct: '91.6', quantity: 4, gross_weight_g: '150', net_weight_g: '150', reserved_weight_g: '10', cost_amount: '6000000', jewellery_category: { id: 2, code: 'CHAIN', name: 'Chains', tracking_type: 'weight' }, tracking: 'weight', photo_id: null }) };

function setup() {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: me }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /jewellery/categories?page_size=200': () => [200, { data: [ring, chain] }],
    'GET /jewellery/rates/current': () => [200, { data: rates }],
    'GET /jewellery/rates/current?location_id=3': () => [200, { data: rates }],
    'GET /locations?status=all': () => [200, { data: [office] }],
    [`GET ${listUrl('tagged', START, 1, 48)}`]: () => [200, { total: 1, data: [piece()] }],
    [`GET ${listUrl('weight', START, 1, 48)}`]: () => [200, { total: 1, data: [lot] }],
    'GET /jewellery/stock/5': () => [200, { data: { ...piece(), movements: [{ id: 1, movement_type: 'opening', to_location_id: 3, weight_g: '5', quantity: 1, moved_at: '2026-12-10T10:00:00Z', status: 'completed' }] } }],
    'GET /attachments?table_name=jewellery_stock&record_id=5': () => [200, { data: [{ id: 77, file_name: 'ring.png', mime_type: 'image/png', size_bytes: 2000, uploaded_at: '2026-12-10T10:00:00Z' }] }],
    'POST /jewellery/stock/5/adjust': (b) => (calls.push(b), [200, { data: { ...piece({ net_weight_g: '4.9' }), movements: [] } }]),
  });
  return calls;
}

describe('jewellery stock rules', () => {
  it("prices a piece at the sell rate plus the making charge", () => {
    // 5 g × 40,000 + category making 2,000/g × 5 g
    expect(todaysPrice(piece(), rates, ring)).toEqual({ amount: 210000, currency: 'XOF' });
    expect(todaysPrice(piece({ making_charge_type: 'per_piece', making_charge_value: '15000' }), rates, ring)).toEqual({ amount: 215000, currency: 'XOF' });
    expect(todaysPrice(piece({ purity_name: '14K' }), rates, ring)).toBeNull();
    expect(weightTotals([lot, lot])).toMatchObject({ quantity: 8, net: 300, reserved: 20, cost: { XOF: 12000000 } });
  });
});

describe('jewellery stock screen', () => {
  it('shows tagged pieces as photo cards, then as a table', async () => {
    setup();
    renderApp('/jewellery/stock');
    expect(await screen.findByText('RING-0001')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'RING-0001' })).toHaveAttribute('src', '/api/attachments/77/file');
    expect(await screen.findByText(/210,000/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('columnheader', { name: 'Design no' })).toBeInTheDocument();
  });

  it('shows weight stock with totals', async () => {
    setup();
    renderApp('/jewellery/stock?tab=weight');
    expect(await screen.findByText('Chains')).toBeInTheDocument();
    const net = screen.getByRole('region', { name: 'Total net weight' });
    expect(within(net).getByText('150.000 g')).toBeInTheDocument();
    expect(within(net).getByText('4 pieces')).toBeInTheDocument();
  });

  it('opens a piece with its price, pictures and history, and adjusts it', async () => {
    const calls = setup();
    renderApp('/jewellery/stock/5');
    expect(await screen.findByRole('heading', { name: 'RING-0001' })).toBeInTheDocument();
    expect(screen.getByText('Opening stock')).toBeInTheDocument();
    expect(await screen.findByText('ring.png')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Adjust' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Net g'), '4.9');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Scale check');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adjust' }));
    await waitFor(() => expect(calls).toEqual([{ kind: 'correct', reason: 'Scale check', net_weight_g: '4.9' }]));
  });
});
