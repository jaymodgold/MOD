import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { allocated, autoFill, toAllocations } from '@/pages/payments/alloc';

// B4.2: payments — list, new payment with automatic (editable) allocation, payment page, receipt,
// and "Add payment" on the invoice.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'ACCOUNTS', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view', 'parties.view', 'bullion.invoice.view', 'bullion.payment.view', ...perms], scope: { type: 'location' } } },
});
const accounts = user(['bullion.payment.manage', 'bullion.invoice.manage']);
const viewer = user([]);
const party = { id: 5, party_code: 'P-00005', name: 'Ledger Supplier', party_type: 'supplier', approval_status: 'approved' };
const office = { id: 3, code: 'BKO', name: 'Bamako', address: 'Rue 12', city: 'Bamako', country: 'Mali', phone: '+223 1' };
const openInv = [
  { id: 20, invoice_no: 'BKO-PI-2026-00001', invoice_date: '2026-12-01T00:00:00Z', currency_code: 'XOF', pricing_type: 'fixed', total_amount: '1000000', paid_amount: '400000', open_amount: '600000', refund: false, over_limit_needs_finance: false },
  { id: 21, invoice_no: 'BKO-PI-2026-00002', invoice_date: '2026-12-05T00:00:00Z', currency_code: 'XOF', pricing_type: 'fixed', total_amount: '500000', paid_amount: '0', open_amount: '500000', refund: false, over_limit_needs_finance: false },
];
const alloc = (id, invoice, amount) => ({ id, amount, weight_g: null, invoice_amount: amount, invoice: { id: invoice.id, invoice_no: invoice.invoice_no, invoice_type: 'purchase', invoice_date: invoice.invoice_date, currency_code: 'XOF', total_amount: invoice.total_amount, paid_amount: invoice.paid_amount, payment_status: 'partly_paid' } });
const payment = (extra = {}) => ({
  id: 70, payment_no: 'BKO-PAY-2026-00001', direction: 'out', method: 'cash', status: 'approved', paid_at: '2026-12-12T09:00:00Z', amount: '800000', currency_code: 'XOF',
  unallocated_amount: '0', metal: null, metal_weight_g: null, metal_fine_weight_g: null, unallocated_weight_g: null, purity_pct: null, reference_no: 'R-1', bank_name: null, remarks: null, exceeds_limit: false,
  party, agent: null, location: office, account: { id: 9, name: 'Main till', currency_code: 'XOF', account_type: 'cash' }, created_by: { first_name: 'Ada', last_name: 'Admin' }, approval_request: null,
  allocations: [alloc(1, openInv[0], '600000'), alloc(2, openInv[1], '200000')],
  ...extra,
});

function setup(u = accounts, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /bullion/payments?page=1&page_size=50': () => [200, { total: 1, data: [payment()] }],
    'GET /parties?status=active&page_size=200': () => [200, { data: [party] }],
    'GET /agents?status=active&page_size=200': () => [200, { data: [] }],
    'GET /bullion/accounts?status=active&page_size=200&account_type=cash&location_id=3': () => [200, { data: [{ id: 9, name: 'Main till', currency_code: 'XOF' }] }],
    'GET /bullion/payments/open-invoices?party_id=5&direction=out&location_id=3': () => [200, { data: openInv }],
    'POST /bullion/payments': (b) => (calls.push(['create', b]), [201, { data: payment() }]),
    'GET /bullion/payments/70': () => [200, { data: payment() }],
    'DELETE /bullion/payments/70/allocations/2': () => (calls.push(['remove', 2]), [200, { data: payment({ unallocated_amount: '200000', allocations: [alloc(1, openInv[0], '600000')] }) }]),
    'POST /bullion/payments/70/cancel': (b) => (calls.push(['cancel', b]), [202, { data: payment(), pending_approval: true }]),
    ...over,
  });
  return calls;
}

describe('payment allocation (same as the server)', () => {
  it('fills open invoices oldest first, then refunds, skipping other currencies', () => {
    const inv = [...openInv, { id: 22, currency_code: 'USD', open_amount: '10', refund: false }, { id: 23, currency_code: 'XOF', open_amount: '50000', refund: true }];
    expect(autoFill([inv[3], ...inv.slice(0, 3)], '1150000', 'XOF')).toEqual({ 20: '600000', 21: '500000', 23: '50000' });
    expect(autoFill(openInv, '700000', 'XOF')).toEqual({ 20: '600000', 21: '100000' });
    expect(allocated({ 20: '0.1', 21: '0.2' })).toBe(0.3);
    expect(toAllocations({ 20: '5', 21: '', 22: '0' }, false)).toEqual([{ invoice_id: 20, amount: '5' }]);
    expect(toAllocations({ 20: '1.5' }, true)).toEqual([{ invoice_id: 20, weight_g: '1.5' }]);
  });
});

describe('bullion payments', () => {
  it('lists payments', async () => {
    setup();
    renderApp('/bullion/payments');
    expect(await screen.findByText('BKO-PAY-2026-00001')).toBeInTheDocument();
    expect(screen.getAllByText('800,000.00').length).toBeGreaterThan(0); // amount without the code: the Currency column shows XOF
    expect(screen.getByRole('button', { name: /New payment/ })).toBeInTheDocument();
  });

  it('pays from an invoice: allocation filled, then edited; the rest is an advance', async () => {
    const calls = setup();
    renderApp('/bullion/payments/new?party=5&direction=out&invoice=21&amount=800000&office=3');
    await screen.findByRole('heading', { name: 'New payment' });
    await userEvent.click(screen.getByLabelText('Account'));
    await userEvent.click(await screen.findByRole('option', { name: /Main till/ }));
    // The invoice it came from goes first.
    const first = await screen.findByLabelText('Amount for BKO-PI-2026-00002');
    expect(first).toHaveValue('500000');
    expect(screen.getByLabelText('Amount for BKO-PI-2026-00001')).toHaveValue('300000');
    await userEvent.clear(screen.getByLabelText('Amount for BKO-PI-2026-00001'));
    await userEvent.type(screen.getByLabelText('Amount for BKO-PI-2026-00001'), '100000');
    expect(screen.getByText('advance XOF 200,000.00', { exact: false })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ direction: 'out', method: 'cash', party_id: 5, account_id: 9, amount: '800000' });
    expect(calls[0][1].allocations).toEqual(expect.arrayContaining([{ invoice_id: 21, amount: '500000' }, { invoice_id: 20, amount: '100000' }]));
    expect(await screen.findByRole('heading', { name: 'BKO-PAY-2026-00001' })).toBeInTheDocument();
  });

  it('refuses allocations above the payment', async () => {
    const calls = setup();
    renderApp('/bullion/payments/new?party=5&direction=out&amount=100&office=3');
    await screen.findByRole('heading', { name: 'New payment' });
    await userEvent.click(screen.getByLabelText('Account'));
    await userEvent.click(await screen.findByRole('option', { name: /Main till/ }));
    const box = await screen.findByLabelText('Amount for BKO-PI-2026-00002');
    await userEvent.type(box, '500');
    await userEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Allocations are more than the payment.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('shows the payment, removes an allocation and asks to cancel', async () => {
    const calls = setup();
    renderApp('/bullion/payments/70');
    expect(await screen.findByRole('heading', { name: 'BKO-PAY-2026-00001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Print receipt/ })).toHaveAttribute('href', '/print/bullion/payment/70');
    await userEvent.click(screen.getByRole('button', { name: 'Remove allocation to BKO-PI-2026-00002' }));
    await waitFor(() => expect(calls).toContainEqual(['remove', 2]));
    await userEvent.click(screen.getByRole('button', { name: /Cancel payment/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Wrong till');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel payment' }));
    await waitFor(() => expect(calls).toContainEqual(['cancel', { reason: 'Wrong till' }]));
  });

  it('a viewer sees no cancel or remove', async () => {
    setup(viewer);
    renderApp('/bullion/payments/70');
    await screen.findByRole('heading', { name: 'BKO-PAY-2026-00001' });
    expect(screen.queryByRole('button', { name: /Cancel payment/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove allocation/ })).toBeNull();
  });

  it('prints the receipt with the invoices covered', async () => {
    setup();
    window.print = () => {};
    renderApp('/print/bullion/payment/70');
    expect(await screen.findByRole('heading', { name: 'Payment voucher' })).toBeInTheDocument();
    expect(screen.getByText('Paid to')).toBeInTheDocument();
    expect(screen.getByText('Ledger Supplier (P-00005)')).toBeInTheDocument();
    expect(screen.getByText('Rue 12, Bamako, Mali')).toBeInTheDocument();
    expect(screen.getByText('BKO-PI-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('Prepared by')).toBeInTheDocument();
    // Stitch's print headings: a heading over the table, "Invoice number", "Balance remaining"
    expect(screen.getByRole('heading', { name: 'Invoices covered' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Invoice number' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Balance remaining' })).toBeInTheDocument();
    expect(screen.getByText('MOD Gold and Jewellery')).toBeInTheDocument();
  });
});
