import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { batchErrors, listUrl, openingItem, rowErrors, START } from '@/pages/jstock/rules';

// B19: add one piece (pop-up), add many (page, tagged or weight rows), tag sheets.

const me = {
  id: 1, username: 'u', firstName: 'Ina', lastName: 'Manager', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'jewellery' }], modules: ['jewellery'],
  access: { jewellery: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'jewellery.stock.view', 'jewellery.stock.manage'], scope: { type: 'location' } } },
};
const ring = { id: 1, code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2000', currency_code: 'XOF', is_active: true };
const chain = { id: 2, code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: null, making_charge_value: null, currency_code: null, is_active: true };
const rates = { location_id: 3, currency_code: 'XOF', data: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000' }] };
const office = { id: 3, code: 'BKO', name: 'Bamako' };
const stock = (id, tag, extra) => ({ id, tag_no: tag, metal: 'gold', purity_name: '18K', purity_pct: '75', design_no: 'D-1', quantity: 1, net_weight_g: '5', gross_weight_g: '5', making_charge_type: null, making_charge_value: null, status: 'in_stock', jewellery_category: { id: 1, name: 'Rings', tracking_type: 'tagged' }, location: office, tracking: 'tagged', photo_id: null, ...extra });

function setup(over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: me }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /jewellery/categories?page_size=200': () => [200, { data: [ring, chain] }],
    'GET /jewellery/rates/current': () => [200, { data: rates }],
    'GET /jewellery/rates/current?location_id=3': () => [200, { data: rates }],
    [`GET ${listUrl('tagged', START, 1, 48)}`]: () => [200, { total: 0, data: [] }],
    'POST /jewellery/stock/opening': (b) => (calls.push(b), [201, { data: { pending: false, stock: b.items.map((_, i) => stock(10 + i, `BKO-RING-0000${i + 1}`)) } }]),
    ...over,
  });
  return calls;
}

describe('adding stock rules', () => {
  it('checks rows and builds the API lines', () => {
    expect(rowErrors({ net: '' }, true)).toEqual({ net: 'required' });
    expect(rowErrors({ net: '6', gross: '5' }, true)).toEqual({ net: 'netAboveGross' });
    expect(rowErrors({ net: '5', quantity: '2.5' }, false)).toEqual({ quantity: 'badQuantity' });
    expect(batchErrors({ category_id: '', purity_name: '', purity_pct: '120', making_type: 'category' })).toEqual({ category_id: 'required', purity_name: 'required', purity_pct: 'badPct' });
    const b = { category_id: '1', metal: 'gold', purity_name: '18k', purity_pct: '75', making_type: 'per_piece', making_value: '15000' };
    expect(openingItem(b, { tag: '', design: 'D-9', gross: '5,2', net: '5', cost: '' }, true)).toEqual({ category_id: 1, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', gross_weight_g: '5.2', design_no: 'D-9', making_charge_type: 'per_piece', making_charge_value: '15000' });
    expect(openingItem({ ...b, category_id: '2' }, { net: '100', quantity: '4', cost: '4000000' }, false)).toEqual({ category_id: 2, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '100', cost_amount: '4000000', quantity: 4 });
  });
});

async function choose(label, option, root = document.body) {
  await userEvent.click(within(root).getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('add one piece', () => {
  it('fills the purity from the karat, shows the price, saves opening stock', async () => {
    const calls = setup();
    renderApp('/jewellery/stock');
    await userEvent.click(await screen.findByRole('button', { name: 'Add one' }));
    const dialog = await screen.findByRole('dialog');
    await choose('Category', 'Rings · tagged', dialog);
    await userEvent.type(within(dialog).getByLabelText('Karat'), '18K');
    expect(within(dialog).getByLabelText('Purity %')).toHaveValue('75');
    await userEvent.type(within(dialog).getByLabelText('Net g'), '5');
    // 5 g × 40,000 + 2,000/g making (category)
    expect(within(dialog).getByText(/210,000/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([{ items: [{ category_id: 1, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] }]));
  });
});

describe('add many pieces', () => {
  it('saves the filled tagged rows', async () => {
    const calls = setup();
    renderApp('/jewellery/stock/new');
    await screen.findByRole('heading', { name: 'Add many pieces' });
    await choose('Category', 'Rings · tagged');
    await userEvent.type(screen.getByLabelText('Karat'), '18K');
    await userEvent.type(screen.getByLabelText('Net g 1'), '5');
    await userEvent.type(screen.getByLabelText('Design no 1'), 'D-1');
    await userEvent.type(screen.getByLabelText('Net g 2'), '6.5');
    await userEvent.type(screen.getByLabelText('Tag 2'), 'own-7');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].items).toEqual([
      { category_id: 1, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', design_no: 'D-1' },
      { category_id: 1, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '6.5', tag_no: 'OWN-7' },
    ]);
  });

  it('takes rows of weight for a weight category and refuses bad rows', async () => {
    const calls = setup();
    renderApp('/jewellery/stock/new');
    await screen.findByRole('heading', { name: 'Add many pieces' });
    await choose('Category', 'Chains · by weight');
    await userEvent.type(screen.getByLabelText('Karat'), '18K');
    expect(screen.queryByLabelText('Tag 1')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Net g 1'), '100');
    await userEvent.type(screen.getByLabelText('Pieces 1'), '1.5');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Fix the rows marked in red.')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Pieces 1'));
    await userEvent.type(screen.getByLabelText('Pieces 1'), '4');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([{ items: [{ category_id: 2, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '100', quantity: 4 }] }]));
  });
});

describe('tag sheet', () => {
  it('prints a tag per piece with barcode, karat, weight, design and price', async () => {
    setup({
      'GET /jewellery/stock?ids=10,11&page_size=200': () => [200, { total: 2, data: [stock(10, 'BKO-RING-00001'), stock(11, 'BKO-RING-00002', { design_no: null, net_weight_g: '8.45' })] }],
    });
    // any rate-at-date query answers the sheet
    const real = globalThis.fetch;
    globalThis.fetch = (url, init) => (String(url).includes('/jewellery/rates/current?location_id=3&at=') ? Promise.resolve(new Response(JSON.stringify({ data: rates }), { status: 200, headers: { 'content-type': 'application/json' } })) : real(url, init));
    try {
      renderApp('/print/jewellery/tags?ids=10,11&size=65x10&date=2026-12-10');
      const tag = await screen.findByLabelText('BKO-RING-00001', { selector: 'div' });
      expect(within(tag).getByRole('img', { name: 'BKO-RING-00001' })).toBeInTheDocument();
      expect(within(tag).getByText('18K • 5.00 g')).toBeInTheDocument();
      expect(within(tag).getByText('D-1')).toBeInTheDocument();
      expect(await within(tag).findByText(/210,000/)).toBeInTheDocument();
      expect(screen.getByText(/2 tags · 65 × 10 mm · prices of 2026-12-10/)).toBeInTheDocument();
    } finally {
      globalThis.fetch = real;
    }
  });
});
