import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { groupLines, progress, signedGrams, unweighedLots } from '@/pages/jcounts/rules';

// B20: jewellery stock counts — list, new count, scan / tick / weigh, lots, submit, count sheet.

const me = {
  id: 1, username: 'u', firstName: 'Ina', lastName: 'Manager', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'jewellery' }], modules: ['jewellery'],
  access: { jewellery: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'jewellery.stock.view', 'jewellery.stock.manage'], scope: { type: 'location' } } },
};
const rings = { id: 1, name: 'Rings', tracking_type: 'tagged' };
const chains = { id: 2, name: 'Chains', tracking_type: 'weight' };
const piece = (id, tag, counted = null, weighed = null) => ({
  id, expected_quantity: 1, expected_weight_g: '5', counted_quantity: counted, counted_weight_g: weighed ?? (counted ? '5' : null),
  jewellery_stock: { id: 100 + id, tag_no: tag, purity_name: '18K', design_no: 'D-1', net_weight_g: '5', jewellery_category: rings, photo_id: null },
});
const lot = (counted = null) => ({ id: 9, expected_quantity: 10, expected_weight_g: '100', counted_quantity: counted?.q ?? null, counted_weight_g: counted?.g ?? null, jewellery_stock: { id: 109, tag_no: null, purity_name: '22K', jewellery_category: chains, photo_id: null } });
const count = (lines, extra) => ({
  id: 4, count_no: 'BKO-SC-2026-00001', status: 'open', location: { id: 3, code: 'BKO', name: 'Bamako' }, counted_by_user: { id: 1, name: 'Ina Manager' }, created_at: '2026-12-12T09:00:00Z', remarks: null, approval_request: null,
  lines, totals: { expected_pieces: 12, counted_pieces: 0, missing: 2, weight_difference_g: '0' }, ...extra,
});

function setup(state) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: me }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /jewellery/categories?page_size=200': () => [200, { data: [{ ...rings, is_active: true }, { ...chains, is_active: true }] }],
    'GET /jewellery/stock-counts?page=1&page_size=50': () => [200, { total: 1, data: [{ ...count([]), totals: { expected_pieces: 12, counted_pieces: 11, missing: 1, weight_difference_g: '-0.6' } }] }],
    'POST /jewellery/stock-counts': (b) => (calls.push(['open', b]), [201, { data: count(state.lines) }]),
    'GET /jewellery/stock-counts/4': () => [200, { data: count(state.lines, state.extra) }],
    'POST /jewellery/stock-counts/4/scan': (b) => {
      calls.push(['scan', b]);
      if (b.tag_no.toUpperCase() === 'NOPE') return [400, { error: { code: 'TAG_NOT_ON_COUNT', message: 'Tag NOPE is not on this count: no such tag.' } }];
      state.lines = state.lines.map((l) => (l.jewellery_stock.tag_no === b.tag_no.toUpperCase() ? { ...l, counted_quantity: 1, counted_weight_g: '5' } : l));
      return [200, { data: count(state.lines) }];
    },
    'PUT /jewellery/stock-counts/4/lines/1': (b) => (calls.push(['line1', b]), (state.lines = state.lines.map((l) => (l.id === 1 ? { ...l, ...b } : l))), [200, { data: count(state.lines) }]),
    'PUT /jewellery/stock-counts/4/lines/2': (b) => (calls.push(['line2', b]), (state.lines = state.lines.map((l) => (l.id === 2 ? { ...l, ...b } : l))), [200, { data: count(state.lines) }]),
    'PUT /jewellery/stock-counts/4/lines/9': (b) => (calls.push(['lot', b]), (state.lines = state.lines.map((l) => (l.id === 9 ? { ...l, ...b } : l))), [200, { data: count(state.lines) }]),
    'POST /jewellery/stock-counts/4/submit': () => (calls.push(['submit']), [200, { data: { count: count(state.lines, { status: 'submitted' }), pending: true } }]),
  });
  return calls;
}

describe('count rules', () => {
  it('groups lines, measures progress and finds unweighed lots', () => {
    const lines = [piece(1, 'R-1', 1), piece(2, 'R-2'), lot()];
    const g = groupLines(lines);
    expect(g.groups.map((x) => [x.name, x.lines.length])).toEqual([['Rings', 2]]);
    expect(g.lots).toHaveLength(1);
    expect(progress(lines)).toEqual({ done: 1, total: 2, pct: 50 });
    expect(unweighedLots(lines)).toHaveLength(1);
    expect(signedGrams('-0.6')).toBe('-0.600 g');
    expect(signedGrams(2.1)).toBe('+2.100 g');
  });
});

describe('stock counts list', () => {
  it('shows totals and opens a new count for the chosen categories', async () => {
    const state = { lines: [piece(1, 'R-1'), piece(2, 'R-2'), lot()] };
    const calls = setup(state);
    renderApp('/jewellery/stock-counts');
    expect(await screen.findByText('BKO-SC-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('-0.600 g')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New count' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Rings' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start count' }));
    await waitFor(() => expect(calls).toContainEqual(['open', { category_ids: [1] }]));
    expect(await screen.findByRole('heading', { name: 'Stock count BKO-SC-2026-00001' })).toBeInTheDocument();
  });
});

describe('counting', () => {
  it('scans, ticks by hand, weighs, fills lots and submits', async () => {
    const state = { lines: [piece(1, 'R-1'), piece(2, 'R-2'), lot()] };
    const calls = setup(state);
    renderApp('/jewellery/stock-counts/4');
    const scan = await screen.findByLabelText('Scan tag or barcode…');
    await userEvent.type(scan, 'nope{Enter}');
    expect(await screen.findByText(/not on this count/)).toBeInTheDocument();
    await userEvent.clear(scan);
    await userEvent.type(scan, 'r-1{Enter}');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Found R-1' })).toBeChecked());
    expect(screen.getByText('R-1 found')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 ticked')).toBeInTheDocument();

    // weigh R-1 at 4.9 g
    await userEvent.type(screen.getByLabelText('Weighed g of R-1'), '4.9{Enter}');
    await waitFor(() => expect(calls).toContainEqual(['line1', { counted_weight_g: '4.9' }]));

    // R-2 ticked by hand
    await userEvent.click(screen.getByRole('checkbox', { name: 'Found R-2' }));
    await waitFor(() => expect(calls).toContainEqual(['line2', { counted_quantity: 1, counted_weight_g: '5' }]));

    // submit waits for the lot
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Counted pieces of 22K Chains'), '10');
    await userEvent.type(screen.getByLabelText('Counted g of 22K Chains'), '99.5');
    await userEvent.tab();
    await waitFor(() => expect(calls).toContainEqual(['lot', { counted_quantity: 10, counted_weight_g: '99.5' }]));
    await userEvent.click(await screen.findByRole('button', { name: 'Submit for approval' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Every piece is ticked.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(calls).toContainEqual(['submit']));
    expect(await screen.findByText('Submitted')).toBeInTheDocument();
  });

  it('prints the count sheet', async () => {
    window.print = () => {};
    setup({ lines: [piece(1, 'R-1'), lot()] });
    renderApp('/print/jewellery/stock-count/4');
    expect(await screen.findByRole('heading', { name: 'Stock count sheet' })).toBeInTheDocument();
    expect(screen.getByText('R-1')).toBeInTheDocument();
    expect(screen.getByText('22K Chains')).toBeInTheDocument();
    expect(screen.getByText('Checked by (Inventory Manager)')).toBeInTheDocument();
  });
});
