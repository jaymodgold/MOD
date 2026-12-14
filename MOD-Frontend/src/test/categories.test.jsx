import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['jewellery'],
  access: { jewellery: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'jewellery.rates.view', ...perms], scope: { type: 'all' } } },
});
const manager = user(['jewellery.category.view', 'jewellery.category.manage']);
const viewer = user(['jewellery.category.view']);
const cat = (id, extra = {}) => ({
  id, code: `CAT-${id}`, name: `Category ${id}`, tracking_type: 'tagged', making_charge_type: 'per_gram',
  making_charge_value: '18.5', min_making_charge_value: '14', currency_code: 'USD', is_active: true, ...extra,
});
const list = [cat(1, { name: '22K Gold Bangles' }), cat(2, { name: '22K Gold Chains', tracking_type: 'weight', is_active: false })];

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /jewellery/categories?status=all&page=1&page_size=50': () => [200, { total: 2, data: list }],
    'GET /jewellery/categories?status=all&page=1&page_size=50&tracking_type=weight': () => [200, { total: 1, data: [list[1]] }],
    'GET /currencies': () => [200, { data: [{ code: 'USD', name: 'US dollar', is_active: true }] }],
    'POST /jewellery/categories': (b) => (calls.push(['create', b]), [201, { data: cat(9, b) }]),
    'PATCH /jewellery/categories/2': (b) => (calls.push(['update', b]), [400, { error: { code: 'TRACKING_FIXED', message: 'This category has stock; its tracking type cannot change.' } }]),
    ...over,
  });
  return calls;
}

describe('jewellery categories', () => {
  it('lists tracking, making charges and status, and filters by tracking', async () => {
    setup();
    renderApp('/jewellery/categories');
    const row = (await screen.findByText('22K Gold Bangles')).closest('tr');
    expect(within(row).getByText('Tag')).toBeInTheDocument();
    expect(within(row).getByText('18.50')).toBeInTheDocument();
    expect(within(row).getByText('14.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Weight' }));
    await waitFor(() => expect(screen.queryByText('22K Gold Bangles')).toBeNull());
    expect(screen.getByText('22K Gold Chains')).toBeInTheDocument();
  });

  it('checks the making charge before creating', async () => {
    const calls = setup();
    renderApp('/jewellery/categories');
    await screen.findByText('22K Gold Bangles');
    await userEvent.click(screen.getByRole('button', { name: /new category/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Code'), 'ring-18');
    await userEvent.type(within(dialog).getByLabelText('Name'), '18K Rings');
    await userEvent.type(within(dialog).getByLabelText('Default charge'), '10');
    await userEvent.type(within(dialog).getByLabelText('Minimum charge'), '12');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('The minimum cannot be more than the default.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose per gram or per piece for the making charge.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose the currency of the making charge.')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Minimum charge'));
    await userEvent.type(within(dialog).getByLabelText('Minimum charge'), '8');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Per piece' }));
    await userEvent.click(within(dialog).getByLabelText('Currency'));
    await userEvent.click(await screen.findByRole('option', { name: /USD/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][1]).toMatchObject({ code: 'ring-18', tracking_type: 'tagged', making_charge_type: 'per_piece', making_charge_value: '10', min_making_charge_value: '8', currency_code: 'USD' });
  });

  it('shows the server refusal under Tracked by when the category has stock', async () => {
    setup();
    renderApp('/jewellery/categories');
    await userEvent.click(await screen.findByText('22K Gold Chains'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tag' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('This category has stock; its tracking type cannot change.')).toBeInTheDocument();
  });

  it('is read-only without manage permission', async () => {
    setup(viewer);
    renderApp('/jewellery/categories');
    await userEvent.click(await screen.findByText('22K Gold Bangles'));
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /new category/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
