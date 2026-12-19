import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { groupBars, ounces, pureOf, totalsOf } from '../pages/purity/rules';
import { mockApi, renderApp } from './render';

// B15: purity reports (list tab, new report with the bar picker, view with "Report sent") and the
// "send the report first" rule on purchases.

const me = {
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'bullion.reception.view', 'bullion.reception.manage', 'invoice.view', 'invoice.manage'], scope: { type: 'location' } } },
};
const customer = { id: 5, party_code: 'P-00005', name: 'Buyer Co' };
const supplier = { id: 6, party_code: 'P-00006', name: 'Mine Co' };
const rec = (id, party) => ({ id, reception_no: `BKO-RC-2026-0000${id}`, received_at: '2026-12-12T08:00:00Z', agreed_karat: '22', party });
const bar = (id, reception, lab) => ({ id, line_no: id, item_type: 'bar', status: 'tested', declared_gross_weight_g: '1000', declared_karat: '22', declared_purity_pct: '91.667', reception, lab });
const item = (n, extra = {}) => ({
  id: 70 + n, line_no: n, reception_item_id: n, piece: { id: n, line_no: n, item_type: 'bar', declared_gross_weight_g: '1000' }, reception: rec(1, customer),
  buyer_weight_g: '1001.5', lab: { report_id: 40 + n, report_no: 'BKO-LAB-2026-00001', lab_ref: `L${n}`, purity_pct: '91.679', certificate_attachment_id: 9, certificate_page: n },
  purity_pct: '91.679', pure_weight_g: '918.165', ounces: '29.52', provisional: { purity_pct: '91.6', pure_weight_g: '917.374' }, complete: true, ...extra,
});
const report = (extra = {}) => ({
  id: 12, report_no: 'BKO-PR-2026-00001', metal: 'gold', report_date: '2026-12-12T10:00:00Z', agreed_purity_pct: '91.6', status: 'open', report_sent_at: null,
  cancelled_at: null, cancel_reason: null, remarks: null, created_at: '2026-12-12T10:00:00Z', location: { id: 3, code: 'BKO', name: 'Bamako' }, party: customer,
  items: [item(1), item(2, { buyer_weight_g: null, pure_weight_g: null, ounces: null, complete: false })],
  totals: { bars: 2, complete_bars: 1, buyer_weight_g: '1001.5', pure_weight_g: '918.165', ounces: '29.52', purity_pct: null, provisional_pure_weight_g: '1833.374' },
  complete: false, ...extra,
});

function setup(over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: me }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/lab/queue?page_size=200': () => [200, { total: 0, data: [] }],
    'GET /bullion/lab/purity-reports?page=1&page_size=50': () => [200, { total: 1, data: [{ ...report(), items: undefined, bar_count: 2, buyer_weight_g: '1001.5', missing_buyer_weights: 1 }] }],
    'GET /bullion/lab/purity-reports/12': () => [200, { data: report() }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [{ ...customer, party_type: 'customer', approval_status: 'approved' }, { ...supplier, party_type: 'supplier', approval_status: 'approved' }] }],
    'GET /bullion/lab/purity-reports/bars?metal=gold&location_id=3': () => [200, { data: [bar(1, rec(1, customer), { report_no: 'R1', purity_pct: '91.679' }), bar(2, rec(1, customer), null), bar(3, rec(2, supplier), null)] }],
    'POST /bullion/lab/purity-reports': (b) => (calls.push(['create', b]), [201, { data: report() }]),
    'POST /bullion/lab/purity-reports/12/sent': () => (calls.push(['sent']), [200, { data: report({ report_sent_at: '2026-12-12T12:00:00Z' }) }]),
    ...over,
  });
  return calls;
}

describe('purity rules', () => {
  it('works out pure grams, ounces and totals like the server', () => {
    expect(pureOf('1001.5', '91.679')).toBe(918.165);
    expect(pureOf('', '91.679')).toBeNull();
    expect(ounces(2811.365)).toBe(90.387);
    expect(ounces(2811.365, 30)).toBe(93.712); // the ounce of Setup > Weight types
    expect(totalsOf([{ buyer_weight_g: '1000', purity_pct: '99.5' }, { buyer_weight_g: '998', purity_pct: null }])).toEqual({ weight: 1998, pure: 995, ounces: 31.99, complete: false, missing: 1 });
  });

  it('puts the customer’s receptions first', () => {
    const groups = groupBars([bar(3, rec(2, supplier)), bar(1, rec(1, customer))], 5);
    expect(groups.map((g) => g.reception_no)).toEqual(['BKO-RC-2026-00001', 'BKO-RC-2026-00002']);
  });
});

describe('purity reports', () => {
  it('lists reports on the Lab page tab', async () => {
    setup();
    renderApp('/bullion/lab?tab=purity');
    const row = (await screen.findByText('BKO-PR-2026-00001')).closest('tr');
    expect(within(row).getByText('Buyer Co')).toBeInTheDocument();
    expect(within(row).getByText('1 buyer weight missing')).toBeInTheDocument();
    expect(within(row).getByText('To send')).toBeInTheDocument();
  });

  it('creates a report: customer, own bars ticked first, buyer weights', async () => {
    const calls = setup();
    renderApp('/bullion/lab/purity/new');
    await screen.findByRole('heading', { name: 'New purity report' });
    await userEvent.click(screen.getByLabelText('Customer'));
    expect(screen.queryByRole('option', { name: /Mine Co/ })).toBeNull();
    await userEvent.click(await screen.findByRole('option', { name: 'Buyer Co (P-00005)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add bars' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('2 bars · 2,000.000 g')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 bars' }));
    await userEvent.type(screen.getByLabelText('Buyer weight BKO-RC-2026-00001 · Barre 1'), '1001,5');
    expect(screen.getByText('918.165')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create report' }));
    await waitFor(() =>
      expect(calls).toContainEqual([
        'create',
        { party_id: 5, metal: 'gold', agreed_purity_pct: null, remarks: null, items: [{ reception_item_id: 1, buyer_weight_g: '1001.5' }, { reception_item_id: 2, buyer_weight_g: null }] },
      ]),
    );
    expect(await screen.findByRole('heading', { name: 'BKO-PR-2026-00001' })).toBeInTheDocument();
  });

  it('shows provisional values and allows "Mark sent" only when complete', async () => {
    const calls = setup({ 'GET /bullion/lab/purity-reports/12': () => [200, { data: report({ complete: true, items: [item(1), item(2)], totals: { ...report().totals, complete_bars: 2, purity_pct: '91.679' } }) }] });
    renderApp('/bullion/lab/purity/12');
    await screen.findByRole('heading', { name: 'BKO-PR-2026-00001' });
    expect(screen.getByRole('link', { name: /Certificate pages/ })).toHaveAttribute('href', '/api/bullion/lab/purity-reports/12/certificates');
    await userEvent.click(screen.getByRole('button', { name: 'Mark sent' }));
    await waitFor(() => expect(calls).toContainEqual(['sent']));
    expect(await screen.findByText('Report sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('keeps "Mark sent" off while a buyer weight is missing', async () => {
    setup();
    renderApp('/bullion/lab/purity/12');
    await screen.findByRole('heading', { name: 'BKO-PR-2026-00001' });
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Provisional')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Mark sent' });
    expect(button).toBeDisabled();
    // the reason is the hover tooltip only, with no text beside the button
    expect(button.parentElement.getAttribute('title')).toMatch(/buyer weights? missing|Every bar needs its lab result first/);
    expect(screen.queryByText(/buyer weights? missing|Every bar needs its lab result first/)).toBeNull();
  });
});
