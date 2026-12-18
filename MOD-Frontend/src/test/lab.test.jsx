import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.reception.view', 'bullion.reception.manage']);
const viewer = user(['bullion.reception.view']);
const reception = { id: 7, reception_no: 'BKO-RC-2026-00001', metal: 'gold', received_at: '2026-12-11T09:00:00Z', location: { id: 3, code: 'BKO' }, party: { id: 5, name: 'Emirates Bullion' } };
const piece = (id, extra = {}) => ({
  id, line_no: id, item_type: 'bar', description: null, status: 'in_lab', report_count: 0,
  declared_gross_weight_g: '1000', declared_net_weight_g: '1000', declared_purity_pct: '99.5', declared_fine_weight_g: '995',
  office_gross_weight_g: '1000', office_net_weight_g: '1000', office_purity_pct: '99.2', office_fine_weight_g: '992', reception, ...extra,
});
const report = {
  id: 40, report_no: 'BKO-LAB-2026-00001', test_method: 'fire_assay', tested_at: '2026-12-11T10:00:00Z', external_lab_name: null,
  gross_weight_g: '1000', net_weight_g: '1000', fine_weight_g: '993.5', purity_pct: '99.35', karat: '23.844', water_weight_g: null, density: null,
  silver_pct: '0.5', copper_pct: null, other_metals_pct: null, remarks: 'Clean bar', metal: 'gold',
  tested_by: { id: 1, first_name: 'Ada', last_name: 'Admin' }, piece: { id: 1, line_no: 1, item_type: 'bar', description: '1 kg cast bar' },
  reception: { id: 7, reception_no: 'BKO-RC-2026-00001', party: { id: 5, party_code: 'P-00005', name: 'Emirates Bullion' } }, stock: null,
  location: { id: 3, code: 'BKO', name: 'Bamako', address: 'ACI 2000', city: 'Bamako', country: 'Mali', phone: null },
};

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/lab/queue?page_size=200': () => [200, { total: 2, data: [piece(1), piece(2, { status: 'received' })] }],
    'GET /bullion/lab/queue?page_size=200&status=received': () => [200, { total: 1, data: [piece(2, { status: 'received' })] }],
    'POST /bullion/lab/reports': (b) => (calls.push(['report', b]), [201, { data: report }]),
    'GET /bullion/lab/reports?page=1&page_size=50': () => [200, { total: 1, data: [report] }],
    'GET /bullion/lab/reports/40': () => [200, { data: report }],
    'GET /attachments?table_name=bullion_lab_report&record_id=40': () => [200, { data: [] }],
    ...over,
  });
  return calls;
}

describe('lab queue', () => {
  it('lists queued pieces and filters waiting ones', async () => {
    setup();
    renderApp('/bullion/lab?tab=queue');
    expect(await screen.findByRole('tab', { name: 'Waiting (2)' })).toBeInTheDocument();
    expect((await screen.findAllByText('Emirates Bullion')).length).toBeGreaterThanOrEqual(1);
    await userEvent.click(screen.getByRole('button', { name: 'Waiting' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /BKO-RC-2026-00001/ })).toHaveLength(1));
  });

  it('previews worked-out values and the difference, then saves the report', async () => {
    const calls = setup();
    renderApp('/bullion/lab?tab=queue');
    await userEvent.click((await screen.findAllByRole('button', { name: /BKO-RC-2026-00001\s*Piece 1/ }))[0]);
    expect(await screen.findByText('Agreed carat')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Net g'), '1000');
    await userEvent.type(screen.getByLabelText('Purity %'), '99.35');
    expect(screen.getByLabelText('Fine g')).toHaveAttribute('placeholder', '993.5');
    expect(screen.getByText('Purity +1.50 ‰, Fine +1.500 g')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Silver %'), '0.5');
    await userEvent.click(screen.getByRole('button', { name: 'Save report' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ reception_item_id: 1, test_method: 'fire_assay', net_weight_g: '1000', purity_pct: '99.35', fine_weight_g: null, silver_pct: '0.5' });
  });

  it('refuses percentages over 100 before sending', async () => {
    const calls = setup();
    renderApp('/bullion/lab?tab=queue');
    await userEvent.click((await screen.findAllByRole('button', { name: /BKO-RC-2026-00001\s*Piece 1/ }))[0]);
    await userEvent.type(await screen.findByLabelText('Purity %'), '99.5');
    await userEvent.type(screen.getByLabelText('Silver %'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Save report' }));
    expect(await screen.findByText(/cannot pass 100%/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('is read-only without manage permission', async () => {
    setup(viewer);
    renderApp('/bullion/lab?tab=queue');
    await userEvent.click((await screen.findAllByRole('button', { name: /BKO-RC-2026-00001\s*Piece 1/ }))[0]);
    expect(await screen.findByLabelText('Purity %')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save report' })).toBeNull();
  });
});

describe('lab reports', () => {
  it('lists reports and opens one', async () => {
    setup();
    renderApp('/bullion/lab?tab=reports');
    await userEvent.click(await screen.findByText('BKO-LAB-2026-00001'));
    expect(await screen.findByRole('heading', { name: 'BKO-LAB-2026-00001' })).toBeInTheDocument();
    expect(screen.getByText('993.500 g')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /print report/i })).toHaveAttribute('href', '/print/bullion/lab/40');
  });

  it('groups the reports by lot, single reports last', async () => {
    const inLot = { ...report, id: 41, report_no: 'BKO-LAB-2026-00002', lot: { id: 9, lot_no: 'BKO-LOT-2026-00001', lot_type: 'lot' }, lab: { id: 1, code: 'SGS', name: 'SGS Bamako' } };
    const inLot2 = { ...inLot, id: 42, report_no: 'BKO-LAB-2026-00003' };
    setup(undefined, { 'GET /bullion/lab/reports?page=1&page_size=50': () => [200, { total: 3, data: [{ ...report, lot: null }, inLot, inLot2] }] });
    renderApp('/bullion/lab?tab=reports');
    const lotLink = await screen.findByRole('link', { name: 'BKO-LOT-2026-00001' });
    expect(lotLink).toHaveAttribute('href', '/bullion/lab/lots/9');
    const lotGroup = lotLink.closest('div.rounded-lg');
    expect(within(lotGroup).getByText('BKO-LAB-2026-00002')).toBeInTheDocument();
    expect(within(lotGroup).getByText('BKO-LAB-2026-00003')).toBeInTheDocument();
    expect(within(lotGroup).queryByText('BKO-LAB-2026-00001')).toBeNull();
    const none = screen.getByText('No lot (single reports)').closest('div.rounded-lg');
    expect(within(none).getByText('BKO-LAB-2026-00001')).toBeInTheDocument();
    // the lot comes before the single reports
    expect(lotLink.compareDocumentPosition(screen.getByText('No lot (single reports)')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('prints the report', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    setup();
    renderApp('/print/bullion/lab/40');
    expect(await screen.findByRole('heading', { name: 'Laboratory report' })).toBeInTheDocument();
    expect(screen.getByText('Emirates Bullion (P-00005)')).toBeInTheDocument();
    expect(screen.getByText('Piece 1 — Bar (1 kg cast bar)')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('99.35 %')).toBeInTheDocument();
    await waitFor(() => expect(print).toHaveBeenCalled());
    print.mockRestore();
  });
});
