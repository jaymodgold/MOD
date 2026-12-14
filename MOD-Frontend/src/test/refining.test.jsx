import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { outFine, rowFine, rowOk, toOutput } from '@/pages/refining/rules';

// B11: refining — jobs list, new job (page or Inventory ticks), output rows with in/out/loss,
// complete, cancel, link the refinery fee invoice.

const bko = { id: 3, code: 'BKO', name: 'Bamako' };
const user = (roles, perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: bko,
  roles: roles.map((code) => ({ code, module: 'bullion' })), modules: ['bullion'],
  access: { bullion: { roles, permissions: ['dashboard.view', 'bullion.stock.view', 'bullion.process.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['INVENTORY_MANAGER'], ['bullion.stock.manage', 'bullion.process.manage']);
const accounts = user(['ACCOUNTS'], ['bullion.invoice.manage']);
const scrap = { id: 11, stock_code: 'BKO-ST-0011', metal: 'gold', item_type: 'scrap', net_weight_g: '100.000', purity_pct: '90', fine_weight_g: '90.000', cost_amount: '4000000', status: 'in_stock', held_for_party: false, location: bko };
const refinery = { id: 9, party_code: 'P-00009', name: 'Kayes Refinery' };
const job = (over = {}) => ({
  id: 40, process_no: 'BKO-PR-2026-00001', process_type: 'refining', status: 'open', started_at: '2026-12-10T12:00:00Z', completed_at: null, remarks: null,
  input_weight_g: '100.000', input_fine_weight_g: '90.000', output_weight_g: null, output_fine_weight_g: null, loss_fine_weight_g: null, loss_pct: null,
  silver_input_fine_g: null, silver_output_fine_g: null, silver_loss_fine_g: null,
  location: bko, refinery, fee_invoice: null, inputs: [{ ...scrap, status: 'in_process', weight_g: '100.000' }], outputs: [], ...over,
});

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/processes?page=1&page_size=50': () => [200, { total: 1, data: [job()] }],
    'GET /bullion/processes/40': () => [200, { data: job() }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [refinery] }],
    'GET /bullion/stock?page=1&page_size=200&status=in_stock&ownership=company&location_id=3': () => [200, { total: 1, data: [scrap] }],
    'GET /bullion/invoices?invoice_type=purchase&page_size=200&party_id=9': () => [200, { total: 2, data: [
      { id: 80, invoice_no: 'BKO-PI-2026-00080', metal: null, status: 'final', total_amount: '150000', currency_code: 'XOF', party: refinery },
      { id: 81, invoice_no: 'BKO-PI-2026-00081', metal: 'gold', status: 'final', total_amount: '9', currency_code: 'XOF', party: refinery },
    ] }],
    'POST /bullion/processes': (b) => (calls.push(['start', b]), [201, { data: job() }]),
    'POST /bullion/processes/40/complete': (b) => (calls.push(['complete', b]), [200, { data: job({ status: 'completed' }) }]),
    'POST /bullion/processes/40/cancel': (b) => (calls.push(['cancel', b]), [200, { data: job({ status: 'cancelled' }) }]),
    'PATCH /bullion/processes/40/fee-invoice': (b) => (calls.push(['fee', b]), [200, { data: job() }]),
    ...over,
  });
  return calls;
}

describe('refining helpers', () => {
  it('works out fine grams and checks rows', () => {
    const row = { metal: 'gold', item_type: 'bar', gross: '88.5', net: '', purity: '99.9', serial: ' ', refiner: '' };
    expect(rowFine(row)).toBe(88.412);
    expect(rowOk(row)).toBe(true);
    expect(rowOk({ ...row, net: '90' })).toBe(false);
    expect(outFine([row, { ...row, metal: 'silver', gross: '5', purity: '100' }])).toEqual({ gold: 88.412, silver: 5 });
    expect(toOutput(row)).toEqual({ metal: 'gold', item_type: 'bar', gross_weight_g: '88.5', purity_pct: '99.9', serial_no: null, refiner_name: null });
  });
});

describe('refining', () => {
  it('lists jobs', async () => {
    setup();
    renderApp('/bullion/refining');
    const row = await screen.findByRole('row', { name: 'BKO-PR-2026-00001' });
    expect(within(row).getByText('Kayes Refinery')).toBeInTheDocument();
    expect(within(row).getByText('Open')).toBeInTheDocument();
  });

  it('starts a job with company stock and a refinery', async () => {
    const calls = setup();
    renderApp('/bullion/refining/new');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Add BKO-ST-0011' }));
    await userEvent.click(screen.getByLabelText('Refinery (outside company)'));
    await userEvent.click(await screen.findByRole('option', { name: /Kayes Refinery/ }));
    await userEvent.click(screen.getByRole('button', { name: /Start job/ }));
    await waitFor(() => expect(calls).toEqual([['start', { process_type: 'refining', inventory_ids: [11], refinery_party_id: 9, remarks: null }]]));
    expect(await screen.findByRole('heading', { name: 'BKO-PR-2026-00001' })).toBeInTheDocument();
  });

  it('completes a job with output bars; refuses more out than in', async () => {
    const calls = setup();
    renderApp('/bullion/refining/40');
    const out = await screen.findByRole('region', { name: 'Coming out' });
    await userEvent.type(within(out).getByLabelText('Gross g 1'), '95');
    await userEvent.type(within(out).getByLabelText('Purity % 1'), '99.9');
    expect(within(out).getByRole('status')).toHaveTextContent('Gold — in 90.000 g · out 94.905 g · loss -4.905 g');
    await userEvent.click(within(out).getByRole('button', { name: /Complete job/ }));
    expect(await within(out).findByText('Output fine is more than input fine.')).toBeInTheDocument();
    await userEvent.clear(within(out).getByLabelText('Gross g 1'));
    await userEvent.type(within(out).getByLabelText('Gross g 1'), '89.5');
    await userEvent.type(within(out).getByLabelText('Serial no 1'), 'R-1');
    await userEvent.click(within(out).getByRole('button', { name: /Complete job/ }));
    await waitFor(() => expect(calls).toEqual([['complete', { outputs: [{ metal: 'gold', item_type: 'bar', gross_weight_g: '89.5', purity_pct: '99.9', serial_no: 'R-1', refiner_name: null }], remarks: null }]]));
  });

  it('cancels an open job', async () => {
    const calls = setup();
    renderApp('/bullion/refining/40');
    await userEvent.click(await screen.findByRole('button', { name: /Cancel job/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Wrong pieces');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel job' }));
    await waitFor(() => expect(calls).toEqual([['cancel', { reason: 'Wrong pieces' }]]));
  });

  it('Accounts links a fee-only invoice and cannot complete', async () => {
    const calls = setup(accounts);
    renderApp('/bullion/refining/40');
    await userEvent.click(await screen.findByRole('button', { name: 'Link invoice' }));
    expect(screen.queryByRole('region', { name: 'Coming out' })).toBeNull();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Refinery fee invoice'));
    expect(screen.queryByRole('option', { name: /00081/ })).toBeNull(); // has metal
    await userEvent.click(await screen.findByRole('option', { name: /BKO-PI-2026-00080/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([['fee', { service_invoice_id: 80 }]]));
  });
});
