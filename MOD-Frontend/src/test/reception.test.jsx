import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { preview, purityFromDensity } from '@/pages/reception/calc';

const user = (perms, scope = { type: 'location' }) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'parties.view', ...perms], scope } },
});
const manager = user(['bullion.reception.view', 'bullion.reception.manage']);
const viewer = user(['bullion.reception.view'], { type: 'all' });
const party = { id: 5, party_code: 'P-00005', name: 'Emirates Bullion', approval_status: 'approved' };
const item = (id, extra = {}) => ({
  id, line_no: id, item_type: 'bar', description: null, declared_gross_weight_g: '1000', declared_karat: '22', declared_fine_weight_g: '916.67', declared_net_weight_g: '1000', declared_purity_pct: '91.667',
  office_gross_weight_g: '999.85', office_purity_pct: '99.52', sample_weight_g: null, net_loss_g: null, status: 'received', ...extra,
});
const rec = (extra = {}) => ({
  id: 7, reception_no: 'BKO-RC-2026-00001', metal: 'gold', entry_type: 'purchase', status: 'received', received_at: '2026-12-11T09:00:00Z',
  delivered_by_name: 'Khalid', delivered_by_phone: null, remarks: null, location: { id: 3, code: 'BKO', name: 'Bamako' }, party, agent: null,
  received_by: { id: 1, first_name: 'Ada', last_name: 'Admin' }, approval_request: null, items: [item(1), item(2, { status: 'in_lab' })], ...extra,
});

const files = [{ id: 31, file_name: 'delivery-note.pdf', mime_type: 'application/pdf', size_bytes: 204800, uploaded_at: '2026-12-11T09:05:00Z', uploaded_by: { first_name: 'Ada', last_name: 'Admin' } }];

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/receptions?page=1&page_size=50': () => [200, { total: 1, data: [{ ...rec(), piece_count: 2, gross_weight_g: '1999.85' }] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [party] }],
    'GET /agents?status=active&page_size=200': () => [200, { data: [] }],
    'POST /bullion/receptions': (b) => (calls.push(['create', b]), [201, { data: rec({ id: 8 }) }]),
    'GET /bullion/receptions/8': () => [200, { data: rec({ id: 8 }) }],
    'GET /bullion/receptions/7': () => [200, { data: rec() }],
    'POST /bullion/receptions/7/send-to-lab': (b) => (calls.push(['lab', b]), [200, { data: rec({ items: [item(1, { status: 'in_lab' }), item(2, { status: 'in_lab' })], status: 'in_lab' }) }]),
    'GET /attachments?table_name=bullion_reception&record_id=7': () => [200, { data: files }],
    'GET /attachments?table_name=bullion_reception&record_id=8': () => [200, { data: [] }],
    'POST /attachments': (b) => (calls.push(['upload', b]), [201, { data: {} }]),
    'POST /bullion/receptions/7/cancel': (b) => (calls.push(['cancel', b]), [200, { data: rec({ status: 'cancelled' }) }]),
    ...over,
  });
  return calls;
}

describe('piece calculations (same as the server)', () => {
  it('works out net, purity, karat, density and fine', () => {
    const c = preview('gold', { declared_gross_weight_g: '1000', declared_karat: '22', office_gross_weight_g: '100', office_water_weight_g: '94.82' });
    expect(c.declared_net_weight_g).toBe(1000);
    expect(c.declared_purity_pct).toBe(91.667);
    expect(c.declared_fine_weight_g).toBe(916.67);
    expect(c.office_density).toBe(19.305);
    expect(c.office_purity_pct).toBe(purityFromDensity('gold', 19.305));
    expect(preview('gold', { weight_before_sampling_g: '1000', weight_after_sampling_g: '997.5', sample_weight_g: '2.3' }).net_loss_g).toBe(0.2);
  });
});

describe('receptions', () => {
  it('lists receptions with pieces, gross weight and status', async () => {
    setup();
    renderApp('/bullion/reception');
    const row = (await screen.findByText('BKO-RC-2026-00001')).closest('tr');
    expect(within(row).getByText('Emirates Bullion')).toBeInTheDocument();
    expect(within(row).getByText('1,999.850')).toBeInTheDocument();
    expect(within(row).getByText('Received')).toBeInTheDocument();
  });

  it('creates a reception with ledger bars: weight + agreed carat, pure worked out', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    await screen.findByRole('heading', { name: 'New reception' });
    await userEvent.click(screen.getByLabelText('Supplier/customer'));
    await userEvent.click(await screen.findByRole('option', { name: /Emirates Bullion/ }));
    await userEvent.type(screen.getByLabelText('Agreed purity (‰)'), '995');
    await userEvent.type(screen.getByLabelText('Agreed carat'), '22');
    await userEvent.click(screen.getByRole('button', { name: 'Save reception' }));
    expect(calls).toHaveLength(0);
    expect(screen.getAllByText('Required').length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText('Weight (g) Barre 1'), '500');
    expect(screen.getByLabelText('Carat Barre 1')).toHaveValue('22');
    expect(screen.getAllByText('458.335').length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText('Carat Barre 1'), '{Enter}');
    await userEvent.type(screen.getByLabelText('Weight (g) Barre 2'), '250.5');
    await userEvent.clear(screen.getByLabelText('Carat Barre 2'));
    await userEvent.type(screen.getByLabelText('Carat Barre 2'), '21.5');
    expect(screen.getByText('Total · 2 bars')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save reception' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0][1];
    expect(body).toMatchObject({ metal: 'gold', entry_type: 'purchase', party_id: 5, agreed_karat: '22', agreed_purity_ppt: '995' });
    expect(body.agent_id).toBeUndefined(); // the agent comes from the supplier
    expect(body.location_id).toBeUndefined();
    expect(body.items).toEqual([
      { item_type: 'bar', declared_gross_weight_g: '500', declared_karat: '22' },
      { item_type: 'bar', declared_gross_weight_g: '250.5', declared_karat: '21.5' },
    ]);
    expect(await screen.findByRole('heading', { name: 'BKO-RC-2026-00001' })).toBeInTheDocument();
  });

  it('saves a bar without a carat and leaves its pure weight empty', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    await userEvent.type(await screen.findByLabelText('Weight (g) Barre 1'), '100');
    await userEvent.click(screen.getByLabelText('Supplier/customer'));
    await userEvent.click(await screen.findByRole('option', { name: /Emirates Bullion/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save reception' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1].items).toEqual([{ item_type: 'bar', declared_gross_weight_g: '100', declared_karat: null }]);
  });

  it('refuses a carat above 24', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    await userEvent.type(await screen.findByLabelText('Weight (g) Barre 1'), '100');
    await userEvent.type(screen.getByLabelText('Carat Barre 1'), '25');
    await userEvent.click(screen.getByLabelText('Supplier/customer'));
    await userEvent.click(await screen.findByRole('option', { name: /Emirates Bullion/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save reception' }));
    expect(await screen.findByText('A carat above 0 and up to 24, up to 3 decimals.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('sends received bars to the lab and cancels with a reason', async () => {
    const calls = setup();
    renderApp('/bullion/reception/7');
    await screen.findByRole('heading', { name: 'BKO-RC-2026-00001' });
    expect(screen.getByRole('checkbox', { name: 'Select barre 2' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select barre 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 to lab' }));
    await waitFor(() => expect(calls).toContainEqual(['lab', { item_ids: [1] }]));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel reception' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Cancel reception' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Wrong supplier');
    await userEvent.click(confirm);
    await waitFor(() => expect(calls).toContainEqual(['cancel', { reason: 'Wrong supplier' }]));
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  });

  it('edits bars in place: changes, adds and removes with the right calls', async () => {
    const calls = setup(manager, {
      'GET /bullion/receptions/7': () => [200, { data: rec({ items: [item(1), item(2)] }) }],
      'PUT /bullion/receptions/7/items/1': (b) => (calls.push(['put', b]), [200, { data: rec() }]),
      'DELETE /bullion/receptions/7/items/2': () => (calls.push(['delete']), [200, { data: rec() }]),
      'POST /bullion/receptions/7/items': (b) => (calls.push(['post', b]), [201, { data: rec() }]),
    });
    renderApp('/bullion/reception/7');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit bars' }));
    await userEvent.clear(screen.getByLabelText('Weight (g) Barre 1'));
    await userEvent.type(screen.getByLabelText('Weight (g) Barre 1'), '990');
    await userEvent.click(screen.getByRole('button', { name: 'Remove barre 2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add bar' }));
    await userEvent.type(screen.getByLabelText('Weight (g) Barre 2'), '10');
    await userEvent.type(screen.getByLabelText('Carat Barre 2'), '18');
    await userEvent.click(screen.getByRole('button', { name: 'Save bars' }));
    await waitFor(() => expect(calls.map(([k]) => k)).toEqual(['delete', 'put', 'post']));
    expect(calls[1][1]).toEqual({ item_type: 'bar', declared_gross_weight_g: '990', declared_karat: '22' });
    expect(calls[2][1]).toEqual({ item_type: 'bar', declared_gross_weight_g: '10', declared_karat: '18' });
  });

  it('is view-only without manage permission', async () => {
    setup(viewer);
    renderApp('/bullion/reception/7');
    await screen.findByRole('heading', { name: 'BKO-RC-2026-00001' });
    expect(screen.queryByRole('button', { name: 'Edit bars' })).toBeNull();
    expect(screen.queryByRole('button', { name: /cancel reception/i })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('lists files and uploads new ones', async () => {
    const calls = setup();
    renderApp('/bullion/reception/7');
    const link = await screen.findByRole('link', { name: 'delivery-note.pdf' });
    expect(link).toHaveAttribute('href', '/api/attachments/31/file');
    const file = new File(['%PDF-1.4'], 'assay.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Choose files'), file);
    await waitFor(() => expect(calls.some(([k]) => k === 'upload')).toBe(true));
  });

  it('prints the slip with office, supplier and bar totals', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    setup(manager, { 'GET /bullion/receptions/7': () => [200, { data: rec({ location: { id: 3, code: 'BKO', name: 'Bamako', address: 'ACI 2000', city: 'Bamako', country: 'Mali', phone: '+22320000000' } }) }] });
    renderApp('/print/bullion/reception/7');
    expect(await screen.findByRole('heading', { name: 'Reception slip' })).toBeInTheDocument();
    expect(screen.getByText('Emirates Bullion (P-00005)')).toBeInTheDocument();
    expect(screen.getByText('ACI 2000, Bamako, Mali')).toBeInTheDocument();
    expect(screen.getByText('Total · 2 bars')).toBeInTheDocument();
    expect(screen.getByText('Barre 1')).toBeInTheDocument();
    expect(screen.getByText('2,000.000')).toBeInTheDocument();
    expect(screen.getByText('1,833.340')).toBeInTheDocument();
    await waitFor(() => expect(print).toHaveBeenCalled());
    print.mockRestore();
  });
});
