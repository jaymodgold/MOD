import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { allocated, autoFill, toAllocations } from '@/pages/fixing/alloc';

// B5: price fixing — list, new fixing with the suggested rate and editable allocation, fixing page,
// confirmation, and "Fix price" on an unfixed invoice.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'parties.view', 'bullion.invoice.view', 'bullion.fixing.view', ...perms], scope: { type: 'location' } } },
});
const accounts = user(['bullion.fixing.manage', 'bullion.invoice.manage']);
const viewer = user([]);
const party = { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', party_type: 'supplier', approval_status: 'approved' };
const customer = { id: 6, party_code: 'P-00006', name: 'Gold Buyer', party_type: 'customer', approval_status: 'approved' };
const office = { id: 3, code: 'BKO', name: 'Bamako', address: 'Rue 12', city: 'Bamako', country: 'Mali', phone: null };
const openInv = [
  { id: 30, invoice_no: 'BKO-PI-2026-00010', invoice_date: '2026-12-01T00:00:00Z', currency_code: 'XOF', total_fine_weight_g: '1000', fixed_weight_g: '0', metal_settled_weight_g: '0', open_g: '1000' },
  { id: 31, invoice_no: 'BKO-PI-2026-00011', invoice_date: '2026-12-05T00:00:00Z', currency_code: 'XOF', total_fine_weight_g: '750', fixed_weight_g: '250', metal_settled_weight_g: '0', open_g: '500' },
];
const fixing = (extra = {}) => ({
  id: 90, fixing_no: 'BKO-FX-2026-00001', metal: 'gold', fixing_type: 'buy', fixed_at: '2026-12-12T10:30:00Z', weight_g: '1500', rate_per_g: '51000', currency_code: 'XOF', amount: '76500000',
  allocated_weight_g: '1200', free_weight_g: '300', status: 'partly_allocated', remarks: null, location: office, party, created_by: { first_name: 'Ada', last_name: 'Admin' }, approval_request: null,
  allocations: [
    { id: 1, weight_g: '1000', amount: '50950000', invoice: { id: 30, invoice_no: 'BKO-PI-2026-00010', invoice_date: '2026-12-01T00:00:00Z', fixing_status: 'fixed', total_fine_weight_g: '1000', fixed_weight_g: '1000' } },
    { id: 2, weight_g: '200', amount: '10190000', invoice: { id: 31, invoice_no: 'BKO-PI-2026-00011', invoice_date: '2026-12-05T00:00:00Z', fixing_status: 'partly_fixed', total_fine_weight_g: '750', fixed_weight_g: '450' } },
  ],
  ...extra,
});
const rate = (s, r) => [200, { data: { currency_code: 'XOF', rate_per_g: r, metal_rate_id: s === 'am' ? 11 : 12 } }];

function setup(u = accounts, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/fixings?page=1&page_size=50': () => [200, { total: 1, data: [fixing()] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [party, customer] }],
    'GET /bullion/fixings/suggested-rate?metal=gold&fixing_type=buy&location_id=3&rate_session=am': () => rate('am', '50900.0000'),
    'GET /bullion/fixings/suggested-rate?metal=gold&fixing_type=buy&location_id=3&rate_session=pm': () => rate('pm', '51000.0000'),
    'GET /bullion/fixings/open-invoices?party_id=5&metal=gold&fixing_type=buy&location_id=3': () => [200, { data: openInv }],
    'POST /bullion/fixings': (b) => (calls.push(['create', b]), [201, { data: fixing() }]),
    'GET /bullion/fixings/90': () => [200, { data: fixing() }],
    'GET /bullion/fixings/open-invoices?party_id=5&metal=gold&fixing_type=buy&location_id=3&currency_code=XOF': () => [200, { data: [{ ...openInv[1], fixed_weight_g: '450', open_g: '300' }] }],
    'POST /bullion/fixings/90/allocations': (b) => (calls.push(['add', b]), [201, { data: fixing() }]),
    'POST /bullion/fixings/90/auto-allocate': () => (calls.push(['auto']), [200, { data: fixing() }]),
    'DELETE /bullion/fixings/90/allocations/2': () => (calls.push(['remove', 2]), [200, { data: fixing() }]),
    'POST /bullion/fixings/90/cancel': (b) => (calls.push(['cancel', b]), [202, { data: fixing(), pending_approval: true }]),
    ...over,
  });
  return calls;
}

describe('fixing allocation (same as the server)', () => {
  it('fills invoices in order up to their unfixed grams', () => {
    expect(autoFill(openInv, '1200')).toEqual({ 30: '1000', 31: '200' });
    expect(autoFill(openInv, '2000')).toEqual({ 30: '1000', 31: '500' });
    expect(allocated({ 30: '0.001', 31: '0.002' })).toBe(0.003);
    expect(toAllocations({ 30: '5', 31: '' })).toEqual([{ invoice_id: 30, weight_g: '5' }]);
  });
});

describe('bullion price fixing', () => {
  it('lists fixings with remaining grams', async () => {
    setup();
    renderApp('/bullion/fixing');
    expect(await screen.findByText('BKO-FX-2026-00001')).toBeInTheDocument();
    expect(screen.getAllByText('300.000 g').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /New fixing/ })).toBeInTheDocument();
  });

  it('fixes from an invoice: suggested rate on click, allocation filled then edited', async () => {
    const calls = setup();
    renderApp('/bullion/fixing/new?party=5&side=buy&metal=gold&invoice=31&office=3&grams=1500');
    await screen.findByRole('heading', { name: 'New price fixing' });
    expect(screen.getByLabelText(/Rate\/g/)).toHaveValue('');
    await userEvent.click(await screen.findByRole('button', { name: 'Use the PM rate' }));
    expect(screen.getByLabelText(/Rate\/g/)).toHaveValue('51000');
    expect(screen.getByLabelText('Amount')).toHaveValue('XOF 76,500,000.00');
    // The invoice it came from first.
    expect(await screen.findByLabelText('Grams for BKO-PI-2026-00011')).toHaveValue('500');
    expect(screen.getByLabelText('Grams for BKO-PI-2026-00010')).toHaveValue('1000');
    await userEvent.clear(screen.getByLabelText('Grams for BKO-PI-2026-00010'));
    await userEvent.type(screen.getByLabelText('Grams for BKO-PI-2026-00010'), '700');
    expect(screen.getByText('remaining 300.000 g', { exact: false })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save fixing' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ fixing_type: 'buy', metal: 'gold', party_id: 5, weight_g: '1500', rate_per_g: '51000', metal_rate_id: 12 });
    expect(calls[0][1].allocations).toEqual([{ invoice_id: 30, weight_g: '700' }, { invoice_id: 31, weight_g: '500' }]);
    expect(await screen.findByRole('heading', { name: 'BKO-FX-2026-00001' })).toBeInTheDocument();
  });

  it('takes the rate for a weight type and sends the type with the typed rate', async () => {
    const calls = setup(accounts, { 'GET /weight-types?status=active&page_size=200': () => [200, { total: 1, data: [{ id: 4, name: '100 g bar', weight_g: '100.0000', is_active: true }] }] });
    renderApp('/bullion/fixing/new?party=5&side=buy&metal=gold&office=3&grams=200');
    await screen.findByRole('heading', { name: 'New price fixing' });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Rate for' }));
    await userEvent.click(await screen.findByRole('option', { name: '100 g bar (100 g)' }));
    await userEvent.type(screen.getByLabelText(/^Rate for/, { selector: 'input' }), '5100000');
    expect(screen.getByText('= 51000 per gram')).toBeInTheDocument();
    expect(screen.getByLabelText('Amount')).toHaveValue('XOF 10,200,000.00');
    await userEvent.click(screen.getByRole('button', { name: 'Save fixing' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ rate_per_g: '51000', weight_type_id: 4, rate_typed: '5100000' });
  });

  it('lets the currency be changed: its rate is asked for and the fixing is saved in it', async () => {
    const asked = [];
    const calls = setup(accounts, {
      'GET /currencies': () => [200, { data: [{ code: 'XOF', is_active: true, is_base: true }, { code: 'USD', is_active: true, is_base: false }] }],
      'GET /bullion/fixings/suggested-rate?metal=gold&fixing_type=buy&location_id=3&rate_session=pm&currency_code=USD': () => (asked.push('pm'), [200, { data: { currency_code: 'USD', rate_per_g: '88.1500', metal_rate_id: 21 } }]),
      'GET /bullion/fixings/suggested-rate?metal=gold&fixing_type=buy&location_id=3&rate_session=am&currency_code=USD': () => [200, { data: { currency_code: 'USD', rate_per_g: null, metal_rate_id: null } }],
    });
    renderApp('/bullion/fixing/new?party=5&side=buy&metal=gold&office=3&grams=1500');
    await screen.findByRole('heading', { name: 'New price fixing' });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Currency' }));
    await userEvent.click(await screen.findByRole('option', { name: 'USD' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use the PM rate' }));
    expect(screen.getByLabelText(/Rate\/g/)).toHaveValue('88.15');
    expect(asked).toContain('pm');
    await userEvent.click(screen.getByRole('button', { name: 'Save fixing' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ currency_code: 'USD', rate_per_g: '88.15', metal_rate_id: 21 });
  });

  it('on a phone: invoices are cards, the footer shows Remaining and a full-width Save', async () => {
    const real = window.matchMedia;
    window.matchMedia = (q) => ({ matches: q.includes('max-width: 639px'), addEventListener() {}, removeEventListener() {} });
    try {
      const calls = setup();
      renderApp('/bullion/fixing/new?party=5&side=buy&metal=gold&office=3&grams=1500');
      await screen.findByRole('heading', { name: 'New price fixing' });
      await userEvent.click(await screen.findByRole('button', { name: 'Use the PM rate' }));
      expect(await screen.findByLabelText('Grams for BKO-PI-2026-00010')).toHaveValue('1000');
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.getByText('Remaining: 0.000 g')).toBeInTheDocument();
      expect(screen.getByText('Allocated 1,500.000 / 1,500.000 g')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Save fixing' }));
      await waitFor(() => expect(calls).toHaveLength(1));
    } finally {
      window.matchMedia = real;
    }
  });

  it('refuses more grams than an invoice has unfixed', async () => {
    const calls = setup();
    renderApp('/bullion/fixing/new?party=5&grams=100');
    await screen.findByRole('heading', { name: 'New price fixing' });
    await userEvent.type(screen.getByLabelText(/Rate\/g/), '51000');
    const box = await screen.findByLabelText('Grams for BKO-PI-2026-00011');
    await userEvent.clear(screen.getByLabelText('Grams for BKO-PI-2026-00010'));
    await userEvent.type(box, '600');
    await userEvent.click(screen.getByRole('button', { name: 'Save fixing' }));
    expect(await screen.findByText('Allocations are more than the fixing.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('shows the fixing, allocates the rest, removes and cancels', async () => {
    const calls = setup();
    renderApp('/bullion/fixing/90');
    expect(await screen.findByRole('heading', { name: 'BKO-FX-2026-00001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Print confirmation/ })).toHaveAttribute('href', '/print/bullion/fixing/90');
    await userEvent.click(screen.getByRole('button', { name: 'Allocate' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Number'));
    await userEvent.click(await screen.findByRole('option', { name: /BKO-PI-2026-00011/ }));
    expect(within(dialog).getByLabelText('Allocate (g)')).toHaveValue('300');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Allocate' }));
    await waitFor(() => expect(calls).toContainEqual(['add', { invoice_id: 31, weight_g: '300' }]));
    await userEvent.click(screen.getByRole('button', { name: /Allocate the rest/ }));
    await waitFor(() => expect(calls).toContainEqual(['auto']));
    await userEvent.click(screen.getByRole('button', { name: 'Remove allocation to BKO-PI-2026-00011' }));
    await waitFor(() => expect(calls).toContainEqual(['remove', 2]));
    await userEvent.click(screen.getByRole('button', { name: /Cancel fixing/ }));
    const cancel = await screen.findByRole('dialog');
    await userEvent.type(within(cancel).getByLabelText(/Reason/), 'Wrong rate');
    await userEvent.click(within(cancel).getByRole('button', { name: 'Cancel fixing' }));
    await waitFor(() => expect(calls).toContainEqual(['cancel', { reason: 'Wrong rate' }]));
  });

  it('a viewer cannot change a fixing', async () => {
    setup(viewer);
    renderApp('/bullion/fixing/90');
    await screen.findByRole('heading', { name: 'BKO-FX-2026-00001' });
    expect(screen.queryByRole('button', { name: /Cancel fixing/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Allocate/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove allocation/ })).toBeNull();
  });

  it('prints the confirmation with both signatures', async () => {
    setup();
    window.print = () => {};
    renderApp('/print/bullion/fixing/90');
    expect(await screen.findByRole('heading', { name: 'Price fixing confirmation' })).toBeInTheDocument();
    expect(screen.getByText('Ledger Supplier (P-00005)')).toBeInTheDocument();
    expect(screen.getByText('Rue 12, Bamako, Mali')).toBeInTheDocument();
    expect(screen.getByText('BKO-PI-2026-00011')).toBeInTheDocument();
    expect(screen.getByText('300.000 g')).toBeInTheDocument(); // 750 − 450 still unfixed
    expect(screen.getByText('For Ledger Supplier')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Invoices allocated' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Invoice number' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Remaining unfixed g' })).toBeInTheDocument();
  });

  it('"Fix price" on an unfixed invoice fills the fixing', async () => {
    const inv = {
      id: 31, invoice_no: 'BKO-PI-2026-00011', invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', lab_engagement: false, invoice_date: '2026-12-05T00:00:00Z', due_date: null,
      currency_code: 'XOF', total_fine_weight_g: '750', fixed_weight_g: '250', metal_settled_weight_g: '0', total_amount: null, paid_amount: '0', payment_status: 'unpaid', fixing_status: 'partly_fixed',
      status: 'provisional', remarks: null, margin_pct: '10', payment_limit_amount: '1000', location: office, party, agent: null, reception: null, lines: [], approval_request: null,
    };
    setup(accounts, {
      'GET /bullion/invoices/31': () => [200, { data: inv }],
      'GET /bullion/fixings?invoice_id=31&page_size=100': () => [200, { data: [fixing()] }],
    });
    renderApp('/bullion/invoices/31');
    const link = await screen.findByRole('link', { name: /Fix price/ });
    expect(link).toHaveAttribute('href', '/bullion/fixing/new?party=5&side=buy&metal=gold&invoice=31&office=3&grams=500');
    expect(await screen.findByRole('link', { name: 'BKO-FX-2026-00001' })).toHaveAttribute('href', '/bullion/fixing/90');
  });
});
