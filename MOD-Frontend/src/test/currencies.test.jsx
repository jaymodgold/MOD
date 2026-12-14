import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const admin = (perms) => ({
  id: 1, username: 'admin', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ADMIN'], permissions: ['dashboard.view', ...perms], scope: { type: 'all' } } },
});
const xof = { id: 1, code: 'XOF', name: 'CFA franc (BCEAO)', is_base: true, is_active: true };
const usd = { id: 2, code: 'USD', name: 'US dollar', is_base: false, is_active: true };
const rate = { id: 9, currency_code: 'USD', rate_to_base: '605.50000000', effective_at: '2026-12-10T09:00:00Z', created_by: { id: 1, first_name: 'Ada', last_name: 'Admin' } };

function setup(perms, currencies = [xof, usd]) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: admin(perms) }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /currencies': () => [200, { data: currencies }],
    'GET /exchange-rates?page=1&page_size=50': () => [200, { total: 1, data: [rate] }],
    'POST /currencies': (b) => (calls.push(['create', b]), [201, { data: { id: 3, ...b } }]),
    'POST /currencies/2/make-base': () => (calls.push(['base', 2]), [200, { data: usd }]),
    'POST /exchange-rates': (b) => (calls.push(['rate', b]), [201, { data: { id: 10, ...b } }]),
    'DELETE /exchange-rates/9': () => (calls.push(['delete', 9]), [204, null]),
  });
  return calls;
}

describe('currencies', () => {
  it('adds a currency from the quick-pick list', async () => {
    const calls = setup(['setup.view', 'setup.manage'], []);
    renderApp('/bullion/currencies');
    expect(await screen.findByText(/first one you add becomes the base/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New currency' }));
    const panel = await screen.findByRole('dialog');
    await userEvent.click(within(panel).getByRole('combobox', { name: 'Common currencies' }));
    await userEvent.click(await screen.findByRole('option', { name: 'XOF — CFA franc (BCEAO)' }));
    expect(within(panel).getByLabelText('Code')).toHaveValue('XOF');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['create', { code: 'XOF', name: 'CFA franc (BCEAO)' }]));
  });

  it('makes another currency the base after confirming', async () => {
    const calls = setup(['setup.view', 'setup.manage']);
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByText('US dollar'));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Make base' }));
    const confirm = await screen.findByRole('dialog', { name: 'Make USD the base currency?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Make base' }));
    await waitFor(() => expect(calls).toContainEqual(['base', 2]));
  });

  it('deletes a currency never used, after confirming', async () => {
    const calls = [];
    const gbp = { id: 4, code: 'GBP', name: 'Pound sterling', is_base: false, is_active: true, can_delete: true };
    setup(['setup.view', 'setup.manage'], [xof, usd, gbp]);
    // add the delete route on top of the shared mock
    const prev = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => (opts.method === 'DELETE' && url.endsWith('/currencies/4') ? (calls.push('delete'), new Response(null, { status: 204 })) : prev(url, opts));
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByText('Pound sterling'));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete GBP?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toEqual(['delete']));
  });

  it('offers only deactivation for a currency already used', async () => {
    setup(['setup.view', 'setup.manage'], [xof, { ...usd, can_delete: false }]);
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByText('US dollar'));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(within(panel).getByText(/it can only be made inactive/)).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: 'Active' })).toBeEnabled();
  });

  it('is read-only without setup.manage', async () => {
    setup(['setup.view']);
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByText('US dollar'));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Make base' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New currency' })).toBeNull();
  });
});

describe('exchange rates', () => {
  it('lists rates against the base and adds a new one', async () => {
    const calls = setup(['setup.view', 'setup.manage']);
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByRole('tab', { name: 'Exchange rates' }));
    const row = (await screen.findByText('605.50000000 XOF')).closest('tr');
    expect(within(row).getByText('Ada Admin')).toBeInTheDocument();
    expect(screen.getByText('Base currency: XOF')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Currency' }));
    await userEvent.click(await screen.findByRole('option', { name: 'USD — US dollar' }));
    await userEvent.type(screen.getByLabelText('Rate to base'), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/number above 0/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Rate to base'));
    await userEvent.type(screen.getByLabelText('Rate to base'), '606.25');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls[0]?.[0]).toBe('rate'));
    expect(calls[0][1]).toMatchObject({ currency_code: 'USD', rate_to_base: '606.25' });
    expect(calls[0][1].effective_at).toMatch(/Z$/);
  });

  it('deletes a rate from its panel', async () => {
    const calls = setup(['setup.view', 'setup.manage']);
    renderApp('/bullion/currencies');
    await userEvent.click(await screen.findByRole('tab', { name: 'Exchange rates' }));
    await userEvent.click(await screen.findByText('605.50000000 XOF'));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toContainEqual(['delete', 9]));
  });
});
