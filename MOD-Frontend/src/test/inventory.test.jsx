import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { fineChange, listUrl, stockCsv, START_FILTERS } from '@/pages/inventory/stock';

// B9: inventory — summary tiles, pieces list with filters, return held pieces, piece page, adjust.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'OPERATIONS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['OPERATIONS'], permissions: ['dashboard.view', 'bullion.stock.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.stock.manage']);
const viewer = user([]);
const office = { id: 3, code: 'BKO', name: 'Bamako' };
const bar = {
  id: 11, stock_code: 'BKO-AU-0001', metal: 'gold', item_type: 'bar', serial_no: 'SN-1', gross_weight_g: '1000.500', net_weight_g: '1000.000', fine_weight_g: '999.500', purity_pct: '99.95',
  cost_amount: '50000000', cost_currency_code: 'XOF', status: 'in_stock', created_at: '2026-12-01T10:00:00Z', location: office, owner: null, held_for_party: false, reception: { id: 7, reception_no: 'BKO-RC-2026-00007', line_no: 1 },
};
const held = { ...bar, id: 12, stock_code: 'BKO-AU-0002', serial_no: null, cost_amount: null, owner: { id: 5, party_code: 'P-00005', name: 'Held Owner' }, held_for_party: true, reception: null };
const summary = [{ location: office, metal: 'gold', pieces: 2, net_weight_g: '2000', fine_weight_g: '999.5', held_fine_weight_g: '999.5', in_transit_fine_weight_g: '0', in_transit_pieces: 0, by_type: { bar: '999.5' }, cost_amount: '50000000' }];

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/stock/summary': () => [200, { data: summary }],
    'GET /bullion/stock?page=1&page_size=50&status=in_stock': () => [200, { total: 2, data: [bar, held] }],
    'GET /bullion/stock?page=1&page_size=50&status=in_stock&ownership=held': () => [200, { total: 1, data: [held] }],
    'GET /bullion/stock/11': () => [200, { data: { ...bar, movements: [{ id: 1, movement_type: 'in', weight_g: '1000.000', moved_at: '2026-12-01T10:00:00Z', status: 'completed', remarks: null, from: null, to: 'BKO' }] } }],
    'GET /bullion/stock/12': () => [200, { data: { ...held, movements: [] } }],
    'POST /bullion/stock/returns': (b) => (calls.push(['return', b]), [201, { data: [] }]),
    'POST /bullion/stock/11/adjust': (b) => (calls.push(['adjust', b]), [200, { data: null }]),
    ...over,
  });
  return calls;
}

describe('inventory helpers', () => {
  it('builds the list URL and the fine change', () => {
    expect(listUrl({ ...START_FILTERS, search: ' AU ', metal: 'gold' }, 2, 50)).toBe('/bullion/stock?page=2&page_size=50&search=AU&metal=gold&status=in_stock');
    expect(fineChange(bar, { net: '999.000', purity: '' })).toBe(-0.999);
    expect(fineChange(bar, { net: '', purity: '' })).toBe(0);
  });

  it('writes pieces as CSV', () => {
    expect(stockCsv([bar, held]).split('\r\n')).toEqual([
      'Stock code,Metal,Type,Serial no,Office,Owner,Gross g,Net g,Purity ‰,Fine g,Cost,Currency,Status,Reception',
      'BKO-AU-0001,gold,bar,SN-1,BKO,MOD Gold,1000.500,1000.000,999.50,999.500,50000000,XOF,in_stock,BKO-RC-2026-00007/1',
      'BKO-AU-0002,gold,bar,,BKO,Held Owner,1000.500,1000.000,999.50,999.500,,XOF,in_stock,',
    ]);
  });
});

describe('inventory', () => {
  it('scans a code to open the piece, and Adjust stock opens the adjustment for the code typed', async () => {
    setup(manager, { 'GET /bullion/stock?search=BKO-AU-0001&page_size=5': () => [200, { data: [bar] }] });
    renderApp('/bullion/inventory');
    const box = await screen.findByRole('textbox', { name: 'Scan barcode' });
    await userEvent.type(box, 'BKO-AU-0001');
    await userEvent.click(screen.getByRole('button', { name: 'Adjust stock' }));
    expect(await screen.findByRole('dialog', { name: /Adjust BKO-AU-0001/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.type(box, 'BKO-AU-0001{Enter}'); // closing the dialog cleared the box
    expect(await screen.findByText('Movement history')).toBeInTheDocument(); // the piece page
  });

  it('shows tiles and the pieces list; in-stock pieces can be ticked; only held ones returned', async () => {
    setup();
    renderApp('/bullion/inventory');
    expect(await screen.findByText('Gold fine g')).toBeInTheDocument(); // the four totals cards
    const matrix = await screen.findByRole('region', { name: 'Totals by office × type' });
    expect(within(matrix).getByRole('button', { name: 'BKO Gold Bar' })).toHaveTextContent('999.50');
    expect(await screen.findByRole('row', { name: 'BKO-AU-0001' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select BKO-AU-0002' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select BKO-AU-0001' }));
    expect(screen.getByRole('button', { name: /Transfer/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Return to owner/ })).toBeNull(); // company stock
  });

  it('filters held stock and returns ticked pieces with one reason', async () => {
    const calls = setup();
    renderApp('/bullion/inventory');
    await userEvent.click(await screen.findByLabelText('Ownership'));
    await userEvent.click(await screen.findByRole('option', { name: 'Held for others' }));
    await waitFor(() => expect(screen.queryByRole('row', { name: 'BKO-AU-0001' })).toBeNull());
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select BKO-AU-0002' }));
    await userEvent.click(screen.getByRole('button', { name: /Return to owner/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Owner collected');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return to owner' }));
    await waitFor(() => expect(calls).toEqual([['return', { inventory_ids: [12], reason: 'Owner collected' }]]));
  });

  it('a viewer sees no ticks', async () => {
    setup(viewer);
    renderApp('/bullion/inventory');
    expect(await screen.findByRole('row', { name: 'BKO-AU-0002' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('opens a piece with its history and corrects its weight', async () => {
    const calls = setup();
    renderApp('/bullion/inventory/11');
    expect(await screen.findByRole('heading', { name: 'BKO-AU-0001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BKO-RC-2026-00007/ })).toHaveAttribute('href', '/bullion/reception/7');
    expect(within(screen.getByRole('region', { name: 'Movement history' })).getByText('Received')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Return to owner/ })).toBeNull(); // company stock
    await userEvent.click(screen.getByRole('button', { name: /Adjust/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Net g'), '999');
    expect(within(dialog).getByRole('status', { name: 'Fine g change' })).toHaveTextContent('-0.999 g');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Reweighed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adjust' }));
    await waitFor(() => expect(calls).toEqual([['adjust', { kind: 'correct', reason: 'Reweighed', net_weight_g: '999' }]]));
  });

  it('writes a piece off and refuses net above gross', async () => {
    const calls = setup();
    renderApp('/bullion/inventory/11');
    await userEvent.click(await screen.findByRole('button', { name: /Adjust/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Net g'), '2000');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adjust' }));
    expect(await within(dialog).findByText('Net cannot be more than gross.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Write off' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adjust' }));
    await waitFor(() => expect(calls).toEqual([['adjust', { kind: 'write_off', reason: 'x' }]]));
  });

  it('returns a held piece from its page', async () => {
    const calls = setup();
    renderApp('/bullion/inventory/12');
    await userEvent.click(await screen.findByRole('button', { name: /Return to owner/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Back');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return to owner' }));
    await waitFor(() => expect(calls).toEqual([['return', { inventory_ids: [12], reason: 'Back' }]]));
  });
});
