import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp, findForm } from './render';

// B2.5: labs in Setup, lots from the queue, results per bar on the lot page, retest and the
// report that counts on the reception page.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'parties.view', 'labs.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.reception.view', 'bullion.reception.manage', 'labs.manage']);
const viewer = user(['bullion.reception.view']);
const labs = [
  { id: 1, code: 'SGS', name: 'SGS Bamako', contact_person: 'Moussa', phone: '+223 1', email: null, address: null, is_active: true },
  { id: 2, code: 'ALS', name: 'ALS Dakar', contact_person: null, phone: null, email: null, address: null, is_active: true },
];
const reception = { id: 7, reception_no: 'BKO-RC-2026-00001', metal: 'gold', received_at: '2026-12-11T09:00:00Z', location: { id: 3, code: 'BKO' }, party: { id: 5, name: 'Emirates Bullion' } };
const piece = (id, extra = {}) => ({
  id, line_no: id, item_type: 'bar', description: null, status: 'received', report_count: 0, lot: null,
  declared_gross_weight_g: '500', declared_karat: '22', declared_purity_pct: '91.667', declared_fine_weight_g: '458.335', reception, ...extra,
});
const lotItem = (id, extra = {}) => ({
  id: 100 + id, line_no: id, reception_item_id: id, inventory_id: null, lab_report_id: null,
  piece: { id, line_no: id, item_type: 'bar', status: 'in_lab', declared_gross_weight_g: '500', declared_karat: '22' },
  reception: { id: 7, reception_no: 'BKO-RC-2026-00001', party: { id: 5, party_code: 'P-00005', name: 'Emirates Bullion' } }, stock: null, report: null, ...extra,
});
const lot = (extra = {}) => ({
  id: 9, lot_no: 'BKO-LOT-2026-00001', lot_type: 'lot', metal: 'gold', status: 'sent', sent_at: '2026-12-11T10:00:00Z', created_at: '2026-12-11T09:30:00Z',
  remarks: null, cancel_reason: null, location: { id: 3, code: 'BKO', name: 'Bamako' }, lab: { id: 1, code: 'SGS', name: 'SGS Bamako' },
  items: [lotItem(1), lotItem(2)], ...extra,
});

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /labs?status=all&page_size=200': () => [200, { data: labs }],
    'GET /labs?status=active&page_size=200': () => [200, { data: labs }],
    'POST /labs': (b) => (calls.push(['lab', b]), [201, { data: { id: 3, ...b, is_active: true } }]),
    'GET /bullion/lab/queue?page_size=200&status=received': () => [200, { total: 3, data: [piece(1), piece(2), piece(3, { status: 'in_lab', lot: { id: 8, lot_no: 'BKO-LOT-2026-00000', status: 'sent', lab: { id: 2, name: 'ALS Dakar' } } })] }],
    'GET /bullion/lab/queue?page_size=200': () => [200, { total: 3, data: [piece(1), piece(2), piece(3, { status: 'in_lab', lot: { id: 8, lot_no: 'BKO-LOT-2026-00000', status: 'sent', lab: { id: 2, name: 'ALS Dakar' } } })] }],
    'POST /bullion/lab/lots': (b) => (calls.push(['lot', b]), [201, { data: lot({ status: 'open' }) }]),
    'GET /bullion/lab/lots/9': () => [200, { data: lot() }],
    'GET /bullion/lab/lots?page=1&page_size=50': () => [200, { total: 1, data: [{ ...lot(), items: undefined, piece_count: 2, result_count: 1 }] }],
    'GET /attachments?table_name=bullion_lab_lot&record_id=9': () => [200, { data: [{ id: 55, file_name: 'sgs-certificate.pdf', mime_type: 'application/pdf', size_bytes: 1000, uploaded_at: '2026-12-11T11:00:00Z', uploaded_by: null }] }],
    ...over,
  });
  return calls;
}

describe('labs in Setup', () => {
  it('lists labs and adds one in a pop-up', async () => {
    const calls = setup();
    renderApp('/bullion/labs');
    expect(await screen.findByText('SGS Bamako')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New lab' }));
    const dialog = await findForm();
    await userEvent.type(within(dialog).getByLabelText('Code'), 'bv');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Bureau Veritas');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['lab', expect.objectContaining({ code: 'bv', name: 'Bureau Veritas', contact_person: null })]));
  });

  it('is read-only without labs.manage', async () => {
    setup(user(['bullion.reception.view']));
    renderApp('/bullion/labs');
    expect(await screen.findByText('SGS Bamako')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New lab' })).toBeNull();
  });
});

describe('lab lots', () => {
  it('makes a lot from ticked waiting bars', async () => {
    const calls = setup();
    renderApp('/bullion/lab?tab=queue');
    await screen.findAllByText('Emirates Bullion');
    expect(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 3' })).toBeDisabled();
    expect(screen.getByText(/BKO-LOT-2026-00000/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 1' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 2' }));
    expect(screen.getByText('2 bars ticked')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New lot' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create lot' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a lab');
    await userEvent.click(within(dialog).getByLabelText('Lab'));
    await userEvent.click(await screen.findByRole('option', { name: 'SGS Bamako (SGS)' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create lot' }));
    await waitFor(() =>
      expect(calls).toContainEqual(['lot', { lot_type: 'lot', lab_id: 1, metal: 'gold', location_id: 3, remarks: null, items: [{ reception_item_id: 1 }, { reception_item_id: 2 }] }]),
    );
    expect(await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' })).toBeInTheDocument();
  });

  it('queue is by reception: one heading with its bars, and one tick for all its waiting bars', async () => {
    setup();
    renderApp('/bullion/lab?tab=queue');
    const head = (await screen.findAllByRole('link', { name: 'BKO-RC-2026-00001' })).find((l) => l.closest('section'));
    expect(head).toHaveAttribute('href', '/bullion/reception/7');
    expect(head.closest('section')).toHaveTextContent('3 bars');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all bars of BKO-RC-2026-00001' }));
    // bars 1 and 2 are waiting; bar 3 is already in a lot and stays unticked
    expect(screen.getByText('2 bars ticked')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 3' })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all bars of BKO-RC-2026-00001' }));
    expect(screen.getByText('Tick waiting bars to make a lot.')).toBeInTheDocument();
  });

  it('shows each bar\'s invoice and purity report as links, in the lot tree and on the lot page', async () => {
    const linked = lot({ items: [lotItem(1, { invoices: [{ id: 61, invoice_no: 'BKO-PI-2026-00012', invoice_type: 'purchase', status: 'provisional' }], purity_reports: [{ id: 71, report_no: 'BKO-PR-2026-00003', status: 'open', report_sent_at: null }] }), lotItem(2)] });
    setup(manager, { 'GET /bullion/lab/lots/9': () => [200, { data: linked }] });
    renderApp('/bullion/lab');
    await userEvent.click(await screen.findByRole('button', { name: 'Show bars of BKO-LOT-2026-00001' }));
    expect(await screen.findByRole('link', { name: 'BKO-PI-2026-00012' })).toHaveAttribute('href', '/bullion/invoices/61');
    expect(screen.getByRole('link', { name: 'BKO-PR-2026-00003' })).toHaveAttribute('href', '/bullion/lab/purity/71');
  });

  it('shows them on the lot page too', async () => {
    const linked = lot({ items: [lotItem(1, { invoices: [{ id: 61, invoice_no: 'BKO-PI-2026-00012', invoice_type: 'purchase', status: 'provisional' }], purity_reports: [] }), lotItem(2)] });
    setup(manager, { 'GET /bullion/lab/lots/9': () => [200, { data: linked }] });
    renderApp('/bullion/lab/lots/9');
    expect(await screen.findByRole('link', { name: 'BKO-PI-2026-00012' })).toHaveAttribute('href', '/bullion/invoices/61');
  });

  it('New lot page: waiting bars by reception, tick a reception whole, running total, creates the lot', async () => {
    const calls = setup();
    renderApp('/bullion/lab/lots/new');
    await screen.findByRole('heading', { name: 'New lot' });
    // bar 3 is already in a lot: not offered
    expect(await screen.findByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 1' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 3' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Create lot' }));
    const alerts = (await screen.findAllByRole('alert')).map((x) => x.textContent);
    expect(alerts).toEqual(expect.arrayContaining(['Choose a lab', 'Tick at least one bar.']));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all bars of BKO-RC-2026-00001' }));
    expect(screen.getByText('2 bars · 1,000.000 g')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 2' }));
    expect(screen.getByText('1 bar · 500.000 g')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select BKO-RC-2026-00001 barre 2' }));
    await userEvent.click(screen.getByLabelText('Lab'));
    await userEvent.click(await screen.findByRole('option', { name: 'SGS Bamako (SGS)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create lot' }));
    await waitFor(() => expect(calls).toContainEqual(['lot', { lot_type: 'lot', lab_id: 1, metal: 'gold', location_id: 3, remarks: null, items: [{ reception_item_id: 1 }, { reception_item_id: 2 }] }]));
    expect(await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' })).toBeInTheDocument();
  });

  it('the Lots tab has a New lot button for those who manage receptions', async () => {
    setup();
    renderApp('/bullion/lab');
    expect(await screen.findByRole('link', { name: 'New lot' })).toHaveAttribute('href', '/bullion/lab/lots/new');
  });

  it('lists lots with their results count', async () => {
    setup();
    renderApp('/bullion/lab?tab=lots');
    const row = (await screen.findByText('BKO-LOT-2026-00001')).closest('div.rounded-lg');
    expect(within(row).getByText('1 / 2')).toBeInTheDocument();
    expect(within(row).getByText('At the lab')).toBeInTheDocument();
  });

  it('opens a lot to show its bars under the reception, with their results and links', async () => {
    const withResult = lot({ items: [lotItem(1, { lab_report_id: 41, report: { id: 41, report_no: 'BKO-LAB-2026-00002', lab_ref: 'SGS-778', purity_ppt: '916.75', purity_pct: '91.675', fine_weight_g: '458.375', certificate_attachment_id: 55, certificate_page: 2 } }), lotItem(2)] });
    setup(manager, { 'GET /bullion/lab/lots/9': () => [200, { data: withResult }] });
    renderApp('/bullion/lab');
    await userEvent.click(await screen.findByRole('button', { name: 'Show bars of BKO-LOT-2026-00001' }));
    const rc = await screen.findByRole('link', { name: 'BKO-RC-2026-00001' });
    expect(rc).toHaveAttribute('href', '/bullion/reception/7');
    const group = rc.closest('div.rounded-lg');
    expect(within(group).getByText('Barre 1')).toBeInTheDocument();
    expect(within(group).getByText('SGS-778')).toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'BKO-LAB-2026-00002' })).toHaveAttribute('href', '/bullion/lab/reports/41');
    expect(within(group).getByText('No result yet')).toBeInTheDocument();
    expect(within(group).getByText(/2 bars/)).toBeInTheDocument();
  });

  it('enters a result per bar in ppt, cut to 3 decimals, with the certificate page', async () => {
    const saved = lot({ items: [lotItem(1, { lab_report_id: 41, report: { id: 41, report_no: 'BKO-LAB-2026-00002', lab_ref: 'SGS-778', purity_ppt: '916.75', purity_pct: '91.675', fine_weight_g: '458.375', certificate_attachment_id: 55, certificate_page: 2 } }), lotItem(2)] });
    const calls = setup(manager, { 'POST /bullion/lab/lots/9/items/101/result': (b) => (calls.push(['result', b]), [201, { data: { lot: saved, report_id: 41 } }]) });
    renderApp('/bullion/lab/lots/9');
    await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' });
    await userEvent.click(screen.getByLabelText('Certificate file'));
    await userEvent.click(await screen.findByRole('option', { name: 'sgs-certificate.pdf' }));
    const bar = 'BKO-RC-2026-00001 Barre 1';
    await userEvent.click(screen.getByRole('button', { name: `Save result ${bar}` }));
    expect(await screen.findByText('Enter the purity in ‰ or %.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(`Lab ref ${bar}`), 'SGS-778');
    await userEvent.type(screen.getByLabelText(`Purity ‰ ${bar}`), '916.758');
    await userEvent.click(screen.getByRole('button', { name: `Save result ${bar}` }));
    expect(await screen.findByText('Up to 1000, 2 decimals at most.')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(`Purity ‰ ${bar}`));
    await userEvent.type(screen.getByLabelText(`Purity ‰ ${bar}`), '916.75');
    expect(screen.getByText('= 91.675% · 22.002 K')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(`Page ${bar}`), '2{Enter}');
    await waitFor(() =>
      expect(calls).toContainEqual(['result', { test_method: 'fire_assay', lab_ref: 'SGS-778', purity_ppt: '916.75', purity_pct: null, certificate_attachment_id: 55, certificate_page: '2' }]),
    );
    expect(await screen.findByText('SGS-778')).toBeInTheDocument();
    expect(screen.getByText('91.675% · 22.002 K')).toBeInTheDocument();
  });

  it('sends an open lot and removes a bar before that', async () => {
    const calls = setup(manager, {
      'GET /bullion/lab/lots/9': () => [200, { data: lot({ status: 'open', sent_at: null }) }],
      'DELETE /bullion/lab/lots/9/items/102': () => (calls.push(['remove']), [200, { data: lot({ status: 'open', items: [lotItem(1)] }) }]),
      'POST /bullion/lab/lots/9/send': () => (calls.push(['send']), [200, { data: lot() }]),
    });
    renderApp('/bullion/lab/lots/9');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove BKO-RC-2026-00001 barre 2' }));
    await waitFor(() => expect(calls).toContainEqual(['remove']));
    await userEvent.click(screen.getByRole('button', { name: 'Send to lab' }));
    await waitFor(() => expect(calls).toContainEqual(['send']));
    expect(await screen.findAllByText('At the lab')).not.toHaveLength(0);
  });

  it('shows results read-only without manage permission', async () => {
    setup(viewer);
    renderApp('/bullion/lab/lots/9');
    await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' });
    expect(screen.queryByRole('button', { name: /Save result/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel lot' })).toBeNull();
  });
});

describe('retest and the report that counts', () => {
  const r1 = { id: 41, report_no: 'BKO-LAB-2026-00002', purity_pct: '91.675', lab: { id: 1, code: 'SGS', name: 'SGS Bamako' } };
  const r2 = { id: 42, report_no: 'BKO-LAB-2026-00003', purity_pct: '91.2', lab: { id: 2, code: 'ALS', name: 'ALS Dakar' } };
  const item = (id, extra) => ({ id, line_no: id, item_type: 'bar', declared_gross_weight_g: '500', declared_karat: '22', declared_fine_weight_g: '458.335', status: 'tested', lab_reports: [], latest_lab: null, ...extra });
  const rec = {
    id: 7, reception_no: 'BKO-RC-2026-00001', metal: 'gold', entry_type: 'purchase', status: 'tested', received_at: '2026-12-11T09:00:00Z', agreed_karat: '22',
    delivered_by_name: null, delivered_by_phone: null, remarks: null, location: { id: 3, code: 'BKO', name: 'Bamako' }, agent: null, received_by: null, approval_request: null,
    party: { id: 5, party_code: 'P-00005', name: 'Emirates Bullion' },
    items: [item(1, { lab_reports: [r2, r1], latest_lab: r2 }), item(2, { lab_reports: [r1], latest_lab: r1 })],
  };
  const extra = (calls) => ({
    'GET /bullion/receptions/7': () => [200, { data: rec }],
    'GET /attachments?table_name=bullion_reception&record_id=7': () => [200, { data: [] }],
    'PUT /bullion/receptions/7/items/1/counting-report': (b) => (calls.push(['counting', b]), [200, { data: { ...rec, items: [item(1, { lab_reports: [r2, r1], latest_lab: r1 }), rec.items[1]] } }]),
  });

  it('chooses which report counts after a retest', async () => {
    const calls = [];
    setup(manager, extra(calls));
    renderApp('/bullion/reception/7');
    const choice = await screen.findByRole('combobox', { name: 'Report used for barre 1' });
    expect(screen.queryByRole('combobox', { name: 'Report used for barre 2' })).toBeNull();
    await userEvent.click(choice);
    await userEvent.click(await screen.findByRole('option', { name: 'SGS Bamako · 22.002 K' }));
    await waitFor(() => expect(calls).toContainEqual(['counting', { lab_report_id: 41 }]));
  });

  it('sends tested bars to a retest lot at a lab that has not tested them', async () => {
    const calls = [];
    const all = setup(manager, extra(calls));
    renderApp('/bullion/reception/7');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select barre 2' }));
    expect(screen.getByRole('button', { name: 'Send 0 to lab' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Retest 1' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Lab'));
    expect(screen.queryByRole('option', { name: 'SGS Bamako (SGS)' })).toBeNull();
    await userEvent.click(await screen.findByRole('option', { name: 'ALS Dakar (ALS)' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create lot' }));
    await waitFor(() => expect(all).toContainEqual(['lot', expect.objectContaining({ lot_type: 'retest', lab_id: 2, items: [{ reception_item_id: 2 }] })]));
  });
});

describe('read certificate', () => {
  const draft = {
    lab_name: 'A.R.Y', test_method: 'fire_assay', tested_at: '2026-12-30', certificate_count: 2, waiting_count: 2,
    rows: [
      { page: 2, report_no: 'CE9207', purity_ppt: 916.7, item_id: 101, deviation: 'none', warnings: [] },
      { page: 3, report_no: 'CE9208', purity_ppt: 995.1, item_id: 102, deviation: 'non-homogeneous', warnings: [{ code: 'DEVIATION', message: 'The lab says the bar is not homogeneous.' }] },
    ],
    unmatched_items: [], skipped_pages: [1], summary: null, notes: '', warnings: [],
  };

  it('reads a PDF, shows the matches and saves the file then the results', async () => {
    const calls = [];
    setup(manager, {
      'POST /bullion/lab/lots/9/read-certificate': (b) => (calls.push(['read', b.getAll('files').map((f) => f.name)]), [200, { data: draft }]),
      'POST /attachments': (b) => (calls.push(['file', b.get('table_name'), b.get('record_id')]), [201, { data: { id: 77 } }]),
      'POST /bullion/lab/lots/9/results': (b) => (calls.push(['results', b]), [201, { data: { lot: lot() } }]),
    });
    renderApp('/bullion/lab/lots/9');
    await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' });
    await userEvent.click(screen.getByRole('button', { name: 'Read certificate' }));
    const pdf = new File(['%PDF-1.4'], 'ary.pdf', { type: 'application/pdf' });
    await userEvent.upload(await screen.findByLabelText('Choose certificate files'), pdf);
    await userEvent.click(screen.getByRole('button', { name: 'Read the certificate' }));
    expect(await screen.findByText('The lab says the bar is not homogeneous.')).toBeInTheDocument();
    expect(screen.getByLabelText('Purity ‰ of page 2')).toHaveValue('916.7');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'results')).toBeTruthy());
    expect(calls[0]).toEqual(['read', ['ary.pdf']]);
    expect(calls).toContainEqual(['file', 'bullion_lab_lot', '9']);
    const body = calls.find((c) => c[0] === 'results')[1];
    expect(body).toMatchObject({ test_method: 'fire_assay', certificate_attachment_id: 77 });
    expect(body.results).toEqual([
      { item_id: 101, lab_ref: 'CE9207', purity_ppt: 916.7, certificate_page: 2 },
      { item_id: 102, lab_ref: 'CE9208', purity_ppt: 995.1, certificate_page: 3, remarks: 'non-homogeneous' },
    ]);
  });

  it('blocks Save while a bar is used twice', async () => {
    setup(manager, { 'POST /bullion/lab/lots/9/read-certificate': () => [200, { data: draft }] });
    renderApp('/bullion/lab/lots/9');
    await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' });
    await userEvent.click(screen.getByRole('button', { name: 'Read certificate' }));
    await userEvent.upload(await screen.findByLabelText('Choose certificate files'), new File(['%PDF-1.4'], 'ary.pdf', { type: 'application/pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Read the certificate' }));
    await screen.findByLabelText('Bar for page 3');
    await userEvent.selectOptions(screen.getByLabelText('Bar for page 3'), '101');
    expect(screen.getAllByText('This bar is used twice.').length).toBe(2);
    expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled();
  });
});
