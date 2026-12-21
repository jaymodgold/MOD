import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { lineAmount, totals } from '@/pages/invoices/lines';

// B3.2: bullion invoices — list, ledger-style purchase with the bar picker, settlement on the lab.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF' },
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'parties.view', 'bullion.invoice.view', ...perms], scope: { type: 'location' } } },
});
const accounts = user(['bullion.invoice.manage']);
const viewer = user([]);
const party = { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', party_type: 'supplier', approval_status: 'approved', agent: null };
const bar = (id, extra = {}) => ({ id, line_no: id, item_type: 'bar', status: 'received', declared_gross_weight_g: '500', declared_net_weight_g: '500', declared_karat: '22', declared_purity_pct: '91.667', declared_fine_weight_g: '458.335', lab: null, ...extra });
const groups = [
  { id: 7, reception_no: 'BKO-RC-2026-00001', received_at: '2026-12-11T08:00:00Z', agreed_karat: '22', bars: [bar(1), bar(2, { lab: { id: 41, report_no: 'BKO-LAB-2026-00002', purity_pct: '91.675', fine_weight_g: '458.375' } })] },
  { id: 8, reception_no: 'BKO-RC-2026-00002', received_at: '2026-12-11T09:00:00Z', agreed_karat: '22', bars: [bar(3)] },
];
const line = (id, extra = {}) => ({
  id: 100 + id, line_no: id, line_type: 'gold', description: null, value_source: 'declared', gross_weight_g: '500', net_weight_g: '500', purity_pct: '91.667', fine_weight_g: '458.335',
  rate_per_g: '50000', premium_per_g: null, other_charges: null, amount: '22916750', reception_item_id: id, inventory_id: null,
  piece: { reception_no: 'BKO-RC-2026-00001', line_no: id, item_type: 'bar' }, lab_report: null, stock: null, ...extra,
});
const invoice = (extra = {}) => ({
  id: 20, invoice_no: 'BKO-PI-2026-00001', invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', lab_engagement: true, invoice_date: '2026-12-11T00:00:00Z', due_date: null,
  currency_code: 'XOF', total_fine_weight_g: '916.67', fixed_weight_g: null, metal_settled_weight_g: null, sub_total: '45833500', discount_amount: '0', other_charges: '0', total_amount: '45833500',
  commission_amount: null, margin_pct: null, payment_limit_amount: null, status: 'final', paid_amount: '20000000', payment_status: 'partly_paid', remarks: null,
  location: { id: 3, code: 'BKO', name: 'Bamako' }, party, agent: null, reception: { id: 7, reception_no: 'BKO-RC-2026-00001' }, lines: [line(1), line(2)], approval_request: null, ...extra,
});
const settlement = {
  applies: true, ready: true, settled: false, relicat: '-414750',
  lines: [
    { line_id: 101, line_no: 1, provisional: { purity_pct: '91.667', fine_weight_g: '458.335', amount: '22916750' }, lab: { purity_pct: '91.675', fine_weight_g: '458.375', amount: '22918750' }, difference: '2000' },
    { line_id: 102, line_no: 2, provisional: { purity_pct: '91.667', fine_weight_g: '458.335', amount: '22916750' }, lab: { purity_pct: '90', fine_weight_g: '450', amount: '22500000' }, difference: '-416750' },
  ],
};

const customer = { id: 6, party_code: 'P-00006', name: 'Gold Buyer', party_type: 'customer', approval_status: 'approved' };
const stock = [
  { id: 51, stock_code: 'BKO-ST-00051', item_type: 'bar', serial_no: null, gross_weight_g: '1000', net_weight_g: '1000', purity_pct: '99.5', fine_weight_g: '995', status: 'in_stock' },
  { id: 52, stock_code: 'BKO-ST-00052', item_type: 'scrap', serial_no: 'S-9', gross_weight_g: '200', net_weight_g: '200', purity_pct: '75', fine_weight_g: '150', status: 'in_stock' },
];

function setup(u = accounts, over = {}) {
  let sentAt = null;
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/invoices?page=1&page_size=50': () => [200, { total: 1, data: [invoice()] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [party, customer] }],
    'GET /agents?status=active&page_size=200': () => [200, { data: [] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', is_active: true }, { code: 'USD', is_active: true }] }],
    'GET /bullion/invoices/open-bars?party_id=5&metal=gold&location_id=3': () => [200, { data: groups }],
    'POST /bullion/invoices': (b) => (calls.push(['create', b]), [201, { data: invoice() }]),
    'GET /bullion/invoices/open-stock?metal=gold&location_id=3': () => [200, { data: stock }],
    'GET /bullion/invoices/20': () => [200, { data: invoice({ report_sent_at: sentAt }) }],
    'GET /bullion/invoices/20/settlement': () => [200, { data: settlement }],
    'POST /bullion/invoices/20/report-sent': () => ((sentAt = '2026-12-12T09:00:00Z'), calls.push(['sent']), [200, { data: invoice({ report_sent_at: sentAt }) }]),
    'POST /bullion/invoices/20/settle': () => (calls.push(['settle']), [200, { data: invoice({ total_amount: '45418750' }), pending_approval: false }]),
    ...over,
  });
  return calls;
}

describe('invoice line values (same as the server)', () => {
  it('values a bar on the agreed carat or the lab, with base, premium and charges', () => {
    const row = { bar: bar(2, { lab: { fine_weight_g: '458.375' } }), source: 'declared', rate: '', premium: '', charges: '' };
    expect(lineAmount(row, '50000')).toBe(22916750);
    expect(lineAmount({ ...row, source: 'lab' }, '50000')).toBe(22918750);
    expect(lineAmount({ ...row, premium: '-100', charges: '500' }, '50000')).toBe(22871416.5); // 458.335 × 49,900 + 500
    expect(lineAmount(row, '')).toBeNull();
    expect(totals([row], [{ amount: '25000' }], '50000', { discount: '1000', other: '', fixed: true }).total).toBe(22916750 - 25000 - 1000);
  });
});

describe('bullion invoices', () => {
  it('lists invoices with payment and status', async () => {
    setup();
    renderApp('/bullion/invoices');
    const row = (await screen.findByText('BKO-PI-2026-00001')).closest('tr');
    expect(within(row).getByText('Ledger Supplier')).toBeInTheDocument();
    expect(within(row).getByText('XOF 45,833,500.00')).toBeInTheDocument();
    expect(within(row).getByText('Partly paid')).toBeInTheDocument();
  });

  it('is dated today by default, in day/month/year, and has no due date', async () => {
    setup();
    renderApp('/bullion/invoices/new');
    await screen.findByRole('heading', { name: 'New purchase' });
    const d = new Date();
    const today = [d.getDate(), d.getMonth() + 1].map((n) => String(n).padStart(2, '0')).join('/') + '/' + d.getFullYear();
    expect(screen.getByLabelText('Date')).toHaveValue(today);
    expect(screen.queryByLabelText('Due date')).toBeNull();
  });

  it('starts in the office currency and lets it be changed', async () => {
    const calls = setup();
    renderApp('/bullion/invoices/new');
    await screen.findByRole('heading', { name: 'New purchase' });
    const box = screen.getByLabelText('Currency');
    await waitFor(() => expect(box).toHaveTextContent('XOF'));
    await userEvent.click(box);
    await userEvent.click(await screen.findByRole('option', { name: 'USD' }));
    expect(box).toHaveTextContent('USD');
    expect(calls).toHaveLength(0);
  });

  const received = (extra = {}) => ({ id: 9, reception_no: 'BKO-RC-2026-00009', received_at: '2026-12-19T08:00:00Z', agreed_karat: null, bars: [bar(31), bar(32, { declared_gross_weight_g: '250.5', declared_karat: '21.5' })], ...extra });
  const withNewReception = (who, calls, draft) =>
    setup(who, {
      'POST /bullion/receptions/read-image': (b) => (calls.push(['read', b.getAll('files').map((f) => f.name)]), [200, { data: draft }]),
      'POST /bullion/invoices/receptions': (b) => (calls.push(['reception', b]), [201, { data: { id: 9, reception_no: 'BKO-RC-2026-00009' } }]),
      'GET /bullion/invoices/open-bars?party_id=5&metal=gold&location_id=3': () => [200, { data: [...groups, received()] }],
      'POST /attachments': (b) => (calls.push(['upload', b.get('table_name'), b.get('record_id'), b.get('file').name]), [201, { data: {} }]),
      'POST /bullion/invoices': (b) => (calls.push(['create', b]), [201, { data: invoice() }]),
    });
  const openDialog = async () => {
    renderApp('/bullion/invoices/new');
    const ue = userEvent.setup();
    await screen.findByRole('heading', { name: 'New purchase' });
    expect(screen.getByRole('button', { name: 'New reception' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add reception' })).toBeDisabled();
    expect(screen.queryByText('Lab engagement')).toBeNull(); // not offered: a new purchase uses its agreed carat
    await ue.click(screen.getByLabelText('Supplier'));
    await ue.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    await ue.click(screen.getByRole('button', { name: 'New reception' }));
    return { ue, dialog: await screen.findByRole('dialog') };
  };

  it('New reception: type the bars, Create reception makes it at once and its bars come onto the invoice', async () => {
    const calls = [];
    withNewReception(accounts, calls, {});
    const { ue, dialog } = await openDialog();
    // a bar needs its carat: the price needs a purity
    await ue.type(within(dialog).getByLabelText('Weight (g) Barre 1'), '500');
    await ue.click(within(dialog).getByRole('button', { name: 'Create reception' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls).toHaveLength(0);
    await ue.type(within(dialog).getByLabelText('Agreed carat'), '22'); // fills the empty carats
    expect(within(dialog).getByLabelText('Carat Barre 1')).toHaveValue('22');
    await ue.click(within(dialog).getByRole('button', { name: 'Add bar' }));
    await ue.type(within(dialog).getByLabelText('Weight (g) Barre 2'), '250.5');
    await ue.clear(within(dialog).getByLabelText('Carat Barre 2'));
    await ue.type(within(dialog).getByLabelText('Carat Barre 2'), '21.5');
    await ue.click(within(dialog).getByRole('button', { name: 'Create reception' }));
    await waitFor(() => expect(calls).toContainEqual(['reception', { party_id: 5, metal: 'gold', bars: [{ weight_g: '500', karat: '22' }, { weight_g: '250.5', karat: '21.5' }] }]));
    // the bars are on the invoice as received bars of the new reception
    expect(await screen.findByText('BKO-RC-2026-00009 · Barre 31')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await ue.type(screen.getByLabelText('Base (per fine g)'), '50000');
    await ue.click(screen.getByRole('button', { name: 'Save invoice' }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'create')).toBeTruthy());
    const body = calls.find((c) => c[0] === 'create')[1];
    expect(body.lines.map((l) => l.reception_item_id)).toEqual([31, 32]);
    expect(body).not.toHaveProperty('new_bars');
  });

  it('New reception: Create from image fills the bars, the files are attached to the reception', async () => {
    const calls = [];
    withNewReception(accounts, calls, { pieces: [{ weight: '500', karat: '22', uncertain: false }, { weight: '250.5', karat: '21.5', uncertain: true }], stated_total_weight_g: null, warnings: [{ code: 'X', message: 'Check the weights.' }] });
    const { ue, dialog } = await openDialog();
    await ue.click(within(dialog).getByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), new File([new Uint8Array(50)], 'slip.png', { type: 'image/png' }));
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    await waitFor(() => expect(calls[0]).toEqual(['read', ['slip.png']]));
    await ue.click(within(screen.getAllByRole('dialog').at(-1)).getByRole('button', { name: 'Fill the bars' }));
    // nothing is created by reading: the bars fill the pop-up to check, with the doubts shown
    expect(calls.some((c) => c[0] === 'reception')).toBe(false);
    expect(within(screen.getByRole('dialog')).getByLabelText('Weight (g) Barre 1')).toHaveValue('500');
    expect(screen.getByText('Check the weights.')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Check this bar' })).toHaveLength(1);
    await ue.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create reception' }));
    await waitFor(() => expect(calls).toContainEqual(['upload', 'bullion_reception', '9', 'slip.png']));
    expect(calls).toContainEqual(['reception', { party_id: 5, metal: 'gold', bars: [{ weight_g: '500', karat: '22' }, { weight_g: '250.5', karat: '21.5' }] }]);
    expect(await screen.findByText('BKO-RC-2026-00009 · Barre 32')).toBeInTheDocument();
  });

  it('prices per gram, per ounce or per any weight type of Setup: the invoice keeps the rate per gram', async () => {
    const calls = setup(accounts, { 'GET /weight-types?status=active&page_size=200': () => [200, { total: 2, data: [{ id: 4, name: 'Ounce', weight_g: '31.1035', is_active: true }, { id: 5, name: '100 g bar', weight_g: '100', is_active: true }, { id: 6, name: '3 g piece', weight_g: '3', is_active: true }] }] });
    renderApp('/bullion/invoices/new');
    const ue = userEvent.setup();
    await screen.findByRole('heading', { name: 'New purchase' });
    await ue.click(screen.getByLabelText('Supplier'));
    await ue.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    await ue.click(screen.getByRole('button', { name: 'Add reception' }));
    const dialog = await screen.findByRole('dialog');
    await ue.click(await within(dialog).findByRole('checkbox', { name: 'Tick all of BKO-RC-2026-00002' }));
    await ue.click(within(dialog).getByRole('button', { name: /Add 1 bar/ }));
    await ue.click(await screen.findByRole('combobox', { name: 'Rate for' }));
    await ue.click(await screen.findByRole('option', { name: '100 g bar (100 g)' }));
    await ue.type(screen.getByLabelText('Base (per fine g)'), '5000000');
    expect(screen.getByText('= 50000 per gram')).toBeInTheDocument();
    // going back to gram turns the typed rate into the per-gram rate
    await ue.click(screen.getByRole('combobox', { name: 'Rate for' }));
    await ue.click(await screen.findByRole('option', { name: 'gram' }));
    expect(screen.getByLabelText('Base (per fine g)')).toHaveValue('50000');
    await ue.click(screen.getByRole('combobox', { name: 'Rate for' }));
    await ue.click(await screen.findByRole('option', { name: 'Ounce (31.1035 g)' }));
    expect(screen.getByLabelText('Base (per fine g)')).toHaveValue('1555175'); // 50,000 x 31.1035
    // a rate for a 3 g piece is divided by 3 and keeps 8 decimals, not 4
    await ue.click(screen.getByRole('combobox', { name: 'Rate for' }));
    await ue.click(await screen.findByRole('option', { name: '3 g piece (3 g)' }));
    await ue.clear(screen.getByLabelText('Base (per fine g)'));
    await ue.type(screen.getByLabelText('Base (per fine g)'), '100');
    expect(screen.getByText('= 33.33333333 per gram')).toBeInTheDocument();
    await ue.click(screen.getByRole('button', { name: 'Save invoice' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1].lines[0].rate_per_g).toBe('33.33333333');
    expect(calls[0][1]).toMatchObject({ weight_type_id: 6, rate_typed: '100' }); // the weight type the rate was typed for is kept
  });

  it('suggests the shipping charge on the gross grams and adds it as a fee on a click', async () => {
    // reception 2 has one 500 g bar: 500 g x 12.5 = 6,250 XOF, the supplier's own rate
    const calls = setup(accounts, { 'GET /bullion/shipping-rates/suggest?location_id=3&party_id=5&gross_g=500': () => [200, { data: { currency_code: 'XOF', rate_per_g: '12.5', source: 'party', rate_id: 2, gross_g: '500', amount: '6250' } }] });
    renderApp('/bullion/invoices/new');
    const ue = userEvent.setup();
    await screen.findByRole('heading', { name: 'New purchase' });
    await ue.click(screen.getByLabelText('Supplier'));
    await ue.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    expect(screen.queryByText('Suggested shipping charge:')).not.toBeInTheDocument();
    await ue.click(screen.getByRole('button', { name: 'Add reception' }));
    const dialog = await screen.findByRole('dialog');
    await ue.click(await within(dialog).findByRole('checkbox', { name: 'Tick all of BKO-RC-2026-00002' }));
    await ue.click(within(dialog).getByRole('button', { name: /Add 1 bar/ }));
    expect(await screen.findByText('Suggested shipping charge:')).toBeInTheDocument();
    expect(screen.getByText(/500(\.0+)? g × 12\.5\d* per gram, this supplier.s own rate/)).toBeInTheDocument();
    await ue.type(screen.getByLabelText('Base (per fine g)'), '50000');
    await ue.click(screen.getByRole('button', { name: 'Add as a fee' }));
    expect(screen.queryByText('Suggested shipping charge:')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Fee 1 description')).toHaveValue('Shipping');
    expect(screen.getByLabelText('Fee 1 amount')).toHaveValue('6250');
    await ue.click(screen.getByRole('button', { name: 'Save invoice' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1].lines.at(-1)).toEqual({ line_type: 'service', description: 'Shipping', amount: '6250' });
  });

  it('shows no suggestion when the supplier and the office have no rate', async () => {
    setup(accounts, { 'GET /bullion/shipping-rates/suggest?location_id=3&party_id=5&gross_g=500': () => [200, { data: { currency_code: 'XOF', rate_per_g: null, source: null, rate_id: null, gross_g: '500', amount: null } }] });
    renderApp('/bullion/invoices/new');
    const ue = userEvent.setup();
    await screen.findByRole('heading', { name: 'New purchase' });
    await ue.click(screen.getByLabelText('Supplier'));
    await ue.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    await ue.click(screen.getByRole('button', { name: 'Add reception' }));
    const dialog = await screen.findByRole('dialog');
    await ue.click(await within(dialog).findByRole('checkbox', { name: 'Tick all of BKO-RC-2026-00002' }));
    await ue.click(within(dialog).getByRole('button', { name: /Add 1 bar/ }));
    await screen.findByText('Fees');
    expect(screen.queryByText('Suggested shipping charge:')).not.toBeInTheDocument();
  });

  it('makes a purchase from bars of two receptions at one base', async () => {
    const calls = setup();
    renderApp('/bullion/invoices/new');
    await screen.findByRole('heading', { name: 'New purchase' });
    expect(screen.getByRole('button', { name: 'Add reception' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Supplier'));
    await userEvent.click(await screen.findByRole('option', { name: /Ledger Supplier/ }));
    // there is no agent box: the agent is the supplier's own, shown under the supplier
    expect(screen.queryByLabelText('Agent')).toBeNull();
    expect(screen.getByText('No agent: direct (an agent is linked in Suppliers & customers)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add reception' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Tick all of BKO-RC-2026-00001' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /BKO-RC-2026-00002/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Tick BKO-RC-2026-00002 barre 3' }));
    expect(within(dialog).getByText('3 bars · 1,500.000 g · 1,375.005 g fine')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 3 bars' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('→ 22.002 K', { exact: false })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Base (per fine g)'), '50000');
    expect(screen.getAllByText(/22,916,750\.00/)).toHaveLength(3);
    expect(screen.getAllByText(/68,750,250\.00/)).toHaveLength(2); // metal value and total
    await userEvent.click(screen.getByRole('button', { name: 'More for BKO-RC-2026-00001 · Barre 2' }));
    await userEvent.click(screen.getByLabelText('Value from'));
    await userEvent.click(await screen.findByRole('option', { name: 'Lab result' }));
    expect(screen.getByText(/22,918,750\.00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0][1];
    expect(body).toMatchObject({ invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', party_id: 5, lab_engagement: false });
    expect(body).not.toHaveProperty('agent_id');
    expect(body.lines).toEqual([
      { line_type: 'gold', reception_item_id: 1, value_source: 'declared', rate_per_g: '50000', premium_per_g: null, other_charges: null },
      { line_type: 'gold', reception_item_id: 2, value_source: 'lab', rate_per_g: '50000', premium_per_g: null, other_charges: null },
      { line_type: 'gold', reception_item_id: 3, value_source: 'declared', rate_per_g: '50000', premium_per_g: null, other_charges: null },
    ]);
    expect(await screen.findByRole('heading', { name: 'BKO-PI-2026-00001' })).toBeInTheDocument();
  });

  it('shows the weight type the rate was typed for', async () => {
    setup(accounts, { 'GET /bullion/invoices/20': () => [200, { data: invoice({ weight_type: { id: 6, name: '3 g piece' }, rate_weight_g: '3', rate_typed: '100' }) }] });
    renderApp('/bullion/invoices/20');
    expect(await screen.findByText('Rate typed for weight type')).toBeInTheDocument();
    expect(screen.getByText(/100.* \/ 3 g piece \(3(\.0+)? g\)/)).toBeInTheDocument();
  });

  it('shows the relicat and settles on the lab', async () => {
    const calls = setup();
    renderApp('/bullion/invoices/20');
    expect(await screen.findByText('Settlement on the lab')).toBeInTheDocument();
    expect(screen.getByText('XOF 414,750.00')).toBeInTheDocument();
    expect(screen.getByText('The supplier owes us')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show per bar' }));
    expect(screen.getByText('XOF -416,750.00')).toBeInTheDocument();
    // The report is sent before settling (ledger rule).
    expect(screen.getByRole('button', { name: 'Settle on lab' })).toBeDisabled();
    expect(screen.getByText('Send the report first: mark it sent, then settle.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark sent' }));
    await waitFor(() => expect(calls).toContainEqual(['sent']));
    expect(await screen.findByText('Report sent')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Settle on lab' }));
    await waitFor(() => expect(calls).toContainEqual(['settle']));
  });

  it('adds a payment for the remaining amount and lists the payments', async () => {
    setup(user(['bullion.invoice.manage', 'bullion.payment.manage', 'bullion.payment.view']), {
      'GET /bullion/payments?invoice_id=20&page_size=100': () => [200, { data: [{ id: 70, payment_no: 'BKO-PAY-2026-00001', paid_at: '2026-12-12T09:00:00Z', method: 'cash', status: 'approved', amount: '20000000', currency_code: 'XOF', allocations: [{ amount: '20000000', invoice_amount: '20000000', invoice: { id: 20 } }] }] }],
    });
    renderApp('/bullion/invoices/20');
    const link = await screen.findByRole('link', { name: /Add payment/ });
    expect(link).toHaveAttribute('href', '/bullion/payments/new?party=5&direction=out&invoice=20&office=3&amount=25833500.00');
    expect(await screen.findByRole('link', { name: 'BKO-PAY-2026-00001' })).toHaveAttribute('href', '/bullion/payments/70');
  });

  it('cannot settle before every lab result, and a viewer cannot edit', async () => {
    setup(viewer, { 'GET /bullion/invoices/20/settlement': () => [200, { data: { ...settlement, ready: false, lines: [settlement.lines[0], { ...settlement.lines[1], lab: null, difference: null }] } }] });
    renderApp('/bullion/invoices/20');
    expect(await screen.findByText('Lab results 1 / 2')).toBeInTheDocument();
    expect(screen.getByText('Every bar needs its lab result first.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Settle on lab' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('makes a sale from company stock, fees added, customers only', async () => {
    const calls = setup();
    renderApp('/bullion/invoices/new?type=sale');
    await screen.findByRole('heading', { name: 'New sale' });
    await userEvent.click(screen.getByLabelText('Customer'));
    expect(await screen.findByRole('option', { name: /Gold Buyer/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ledger Supplier/ })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: /Gold Buyer/ }));
    expect(screen.queryByText('Lab engagement')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add stock' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Search stock code or serial'), 'S-9');
    expect(within(dialog).queryByText('BKO-ST-00051')).toBeNull();
    await userEvent.clear(within(dialog).getByLabelText('Search stock code or serial'));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Tick all stock' }));
    expect(within(dialog).getByText('2 pieces · 1,200.000 g · 1,145.000 g fine')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 pieces' }));
    await userEvent.type(screen.getByLabelText('Base (per fine g)'), '51000');
    await userEvent.click(screen.getByRole('button', { name: 'Add fee' }));
    await userEvent.type(screen.getByLabelText('Fee 1 description'), 'Handling');
    await userEvent.type(screen.getByLabelText('Fee 1 amount'), '5000');
    // 1,145 g × 51,000 = 58,395,000 + 5,000 fee
    expect(screen.getByText(/58,400,000\.00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0][1];
    expect(body).toMatchObject({ invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', party_id: 6 });
    expect(body.lab_engagement).toBeUndefined();
    expect(body.lines).toEqual([
      { line_type: 'gold', inventory_id: 51, rate_per_g: '51000', premium_per_g: null, other_charges: null },
      { line_type: 'gold', inventory_id: 52, rate_per_g: '51000', premium_per_g: null, other_charges: null },
      { line_type: 'service', description: 'Handling', amount: '5000' },
    ]);
  });
});
