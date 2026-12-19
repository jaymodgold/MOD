import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B21: weight types — a Setup list of names with their weight in grams.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'INVENTORY_MANAGER', module: 'bullion' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'bullion.rates.view', 'weight_types.view', ...perms], scope: { type: 'all' } } },
});
const manager = user(['weight_types.manage']);
const rows = [
  { id: 1, name: 'Tola', weight_g: '11.6638', is_active: true },
  { id: 2, name: '1 oz', weight_g: '31.1035', is_active: true },
];

function setup(u = manager, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: u }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /weight-types?status=all&page_size=200': () => [200, { data: rows }],
    'POST /weight-types': (b) => (calls.push(['create', b]), [201, { data: { id: 3, ...b, is_active: true } }]),
    'PATCH /weight-types/1': (b) => (calls.push(['edit', b]), [200, { data: { ...rows[0], ...b } }]),
    ...over,
  });
  return calls;
}

describe('weight types', () => {
  it('is in the bullion Setup menu and lists the types with their grams', async () => {
    setup();
    renderApp('/bullion/weight-types');
    expect(await screen.findByRole('row', { name: 'Tola' })).toHaveTextContent('11.6638');
    expect(screen.getByRole('row', { name: '1 oz' })).toHaveTextContent('31.1035');
    expect(screen.getAllByRole('link', { name: 'Weight types' }).length).toBeGreaterThan(0);
  });

  it('adds a weight type', async () => {
    const calls = setup();
    renderApp('/bullion/weight-types');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /New weight type/ }));
    await ue.type(await screen.findByLabelText('Name'), '10 tola');
    await ue.type(screen.getByLabelText('Weight (g)'), '116.638');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([['create', { name: '10 tola', weight_g: '116.638', is_ounce: false }]]));
  });

  it('refuses a weight that is not a number above 0', async () => {
    const calls = setup();
    renderApp('/bullion/weight-types');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /New weight type/ }));
    await ue.type(await screen.findByLabelText('Name'), 'Bad');
    await ue.type(screen.getByLabelText('Weight (g)'), '0');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Use a weight above 0/)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('edits a type, and is read-only without the manage permission', async () => {
    const calls = setup();
    renderApp('/bullion/weight-types');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('row', { name: 'Tola' }));
    const grams = await screen.findByLabelText('Weight (g)');
    await ue.clear(grams);
    await ue.type(grams, '11.664');
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([['edit', { name: 'Tola', weight_g: '11.664', is_ounce: false, is_active: true }]]));
  });

  it('marks one type as the ounce and shows it in the list', async () => {
    const calls = setup(manager, { 'GET /weight-types?status=all&page_size=200': () => [200, { data: [rows[0], { ...rows[1], is_ounce: true }] }] });
    renderApp('/bullion/weight-types');
    const ue = userEvent.setup();
    expect(await screen.findByRole('row', { name: /1 oz/ })).toHaveTextContent('Ounce');
    await ue.click(await screen.findByRole('row', { name: 'Tola' }));
    await ue.click(await screen.findByRole('switch', { name: 'This is the ounce' }));
    await ue.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual([['edit', { name: 'Tola', weight_g: '11.6638', is_ounce: true, is_active: true }]]));
  });

  it('shows no New button to a user who cannot manage', async () => {
    setup(user([]));
    renderApp('/bullion/weight-types');
    await screen.findByRole('row', { name: 'Tola' });
    expect(screen.queryByRole('button', { name: /New weight type/ })).not.toBeInTheDocument();
  });
});
