import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const user = {
  id: 1, username: 'fm', firstName: 'Fatou', lastName: 'Manager', mustChangePassword: false, location: null,
  roles: [{ code: 'FINANCE_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['FINANCE_MANAGER'], permissions: ['dashboard.view', 'approvals.view'], scope: { type: 'all' } } },
};
const person = (id, first, last) => ({ id, first_name: first, last_name: last });
const req = (id, extra = {}) => ({
  id, module: 'bullion', table_name: 'bullion_payment', record_id: id, action: 'create', status: 'pending',
  requested_at: '2026-12-10T09:00:00Z', decided_at: null, decision_note: null, proposed_changes: { payment_no: `PAY-${id}`, amount: '148500' },
  location: { id: 3, code: 'BKO', name: 'Bamako' }, requested_by: person(7, 'Awa', 'Diallo'), decided_by: null,
  approver_role: { code: 'FINANCE_MANAGER', name: 'Finance manager' },
  subject: { number: `PAY-${id}`, party: 'Gold Supplier SA', amount: '148500', currency: 'USD', weight_g: null },
  ...extra,
});
const filters = { types: ['bullion_payment'], requesters: [person(7, 'Awa', 'Diallo')], offices: [{ id: 3, code: 'BKO', name: 'Bamako' }] };

function setup(over = {}) {
  const calls = [];
  const fetchMock = mockApi({
    'GET /auth/me': () => [200, { user }],
    'GET /approvals/counts': () => [200, { data: { inbox: 2, returned: 0 } }],
    'GET /approvals?view=inbox&page_size=100&in_module=bullion': () => [200, { total: 2, data: [req(11), req(12)], filters }],
    'GET /approvals?view=history&page_size=100&in_module=bullion': () => [200, { total: 1, data: [req(9, { status: 'rejected', decided_by: person(1, 'Fatou', 'Manager'), decided_at: '2026-12-09T10:00:00Z', decision_note: 'Wrong amount' })], filters }],
    'GET /approvals?view=mine&page_size=100&in_module=bullion': () => [200, { total: 1, data: [req(5, { status: 'returned' })], filters }],
    'GET /approvals/11': () => [200, { data: { ...req(11), can_decide: true, can_cancel: false, history: [{ action: 'request_approval', created_at: '2026-12-10T09:00:00Z', user: person(7, 'Awa', 'Diallo'), changes: {} }] } }],
    'POST /approvals/11/decision': (b) => (calls.push(['decide', 11, b]), [200, { data: req(11, { status: 'approved' }) }]),
    'POST /approvals/12/decision': (b) => (calls.push(['decide', 12, b]), [200, { data: req(12, { status: 'rejected' }) }]),
    'POST /approvals/bulk-approve': (b) => (calls.push(['bulk', b]), [200, { data: b.ids.map((id) => ({ id, ok: true })) }]),
    'POST /approvals/5/cancel': () => (calls.push(['cancel', 5]), [200, { data: req(5, { status: 'cancelled' }) }]),
    ...over,
  });
  return { calls, fetchMock };
}

describe('approvals', () => {
  it('lists waiting requests with number, party amount and requester', async () => {
    setup();
    renderApp('/bullion/approvals');
    expect(await screen.findByText('PAY-11')).toBeInTheDocument();
    expect(screen.getAllByText('USD 148,500.00')).toHaveLength(2);
    expect(screen.getAllByText('Awa Diallo').length).toBeGreaterThan(0);
    expect(screen.getByRole('tab', { name: 'Waiting (2)' })).toBeInTheDocument();
  });

  it('approves one request', async () => {
    const { calls } = setup();
    renderApp('/bullion/approvals');
    const row = (await screen.findByText('PAY-11')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls).toContainEqual(['decide', 11, { decision: 'approve' }]));
  });

  it('asks for a reason before rejecting', async () => {
    const { calls } = setup();
    renderApp('/bullion/approvals');
    const row = (await screen.findByText('PAY-12')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByText('A reason is required.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Wrong supplier');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls).toContainEqual(['decide', 12, { decision: 'reject', note: 'Wrong supplier' }]));
  });

  it('approves the selected requests together', async () => {
    const { calls } = setup();
    renderApp('/bullion/approvals');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select request 11' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select request 12' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    await waitFor(() => expect(calls).toContainEqual(['bulk', { ids: [11, 12] }]));
  });

  it('opens the details panel with changes and history', async () => {
    setup();
    renderApp('/bullion/approvals?id=11');
    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText('Gold Supplier SA')).toBeInTheDocument();
    expect(within(panel).getByText('payment no')).toBeInTheDocument();
    expect(within(panel).getByText('Requested · Awa Diallo')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Send back' })).toBeInTheDocument();
  });

  it('shows history with status and decision', async () => {
    setup();
    renderApp('/bullion/approvals?tab=history');
    const row = (await screen.findByText('PAY-9')).closest('tr');
    expect(within(row).getByText('Rejected')).toBeInTheDocument();
    expect(within(row).getByText('Fatou Manager')).toBeInTheDocument();
  });

  it('re-opens a rejected request with a reason; the history keeps both decisions', async () => {
    const calls = [];
    let reopened = false;
    const history = () => [
      { action: 'request_approval', created_at: '2026-12-08T09:00:00Z', user: person(7, 'Awa', 'Diallo'), changes: {} },
      { action: 'reject', created_at: '2026-12-09T10:00:00Z', user: person(1, 'Fatou', 'Manager'), changes: { note: 'Wrong supplier' } },
      ...(reopened ? [{ action: 'reopen', created_at: '2026-12-10T08:00:00Z', user: person(1, 'Fatou', 'Manager'), changes: { note: 'The receipt was found', previous_decision: { status: 'rejected', note: 'Wrong supplier' } } }] : []),
    ];
    setup({
      'GET /approvals/9': () => [200, { data: reopened ? { ...req(9), can_decide: true, can_reopen: false, history: history() } : { ...req(9, { status: 'rejected', decided_by: person(1, 'Fatou', 'Manager'), decision_note: 'Wrong supplier' }), can_decide: false, can_reopen: true, history: history() } }],
      'POST /approvals/9/reopen': (b) => ((reopened = true), calls.push(['reopen', 9, b]), [200, { data: req(9) }]),
    });
    renderApp('/bullion/approvals?tab=history&id=9');
    const ue = userEvent.setup();
    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText('Rejected · Fatou Manager')).toBeInTheDocument();
    await ue.click(within(panel).getByRole('button', { name: 'Re-open' }));
    const ask = (await screen.findAllByRole('dialog')).at(-1);
    expect(within(ask).getByText('Re-open this request?')).toBeInTheDocument();
    await ue.click(within(ask).getByRole('button', { name: 'Re-open' }));
    expect(await within(ask).findByText('A reason is required.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await ue.type(within(ask).getByLabelText(/Reason/), 'The receipt was found');
    await ue.click(within(ask).getByRole('button', { name: 'Re-open' }));
    await waitFor(() => expect(calls).toEqual([['reopen', 9, { note: 'The receipt was found' }]]));
    // the panel now shows both decisions in the history, and it can be decided again
    expect(await screen.findByText('Re-opened · Fatou Manager')).toBeInTheDocument();
    expect(screen.getByText('Rejected · Fatou Manager')).toBeInTheDocument();
    expect(screen.getByText('“The receipt was found”')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows no Re-open button when the request cannot be re-opened', async () => {
    setup({ 'GET /approvals/9': () => [200, { data: { ...req(9, { status: 'approved' }), can_decide: false, can_reopen: false, history: [] } }] });
    renderApp('/bullion/approvals?tab=history&id=9');
    const panel = await screen.findByRole('dialog');
    await within(panel).findByText('Gold Supplier SA');
    expect(within(panel).queryByRole('button', { name: 'Re-open' })).not.toBeInTheDocument();
  });

  it('lets the requester cancel their own request', async () => {
    const { calls } = setup();
    renderApp('/bullion/approvals?tab=mine');
    expect(await screen.findByText('Sent back')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(calls).toContainEqual(['cancel', 5]));
  });
});
