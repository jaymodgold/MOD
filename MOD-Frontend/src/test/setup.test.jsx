import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const admin = (perms) => ({
  id: 1, username: 'admin', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ADMIN'], permissions: ['dashboard.view', ...perms], scope: { type: 'all' } } },
});
const office = { id: 3, code: 'BKO', name: 'Bamako', city: 'Bamako', country: 'Mali', currency_code: 'XOF', manager: null, user_count: 2, department_count: 1, is_active: true, bullion_inventory_only: false };
const roles = [
  { id: 1, code: 'ADMIN', name: 'Administrator', modules: ['bullion', 'jewellery', 'all'] },
  { id: 2, code: 'SALES', name: 'Sales', modules: ['jewellery'] },
];
const awa = {
  id: 7, first_name: 'Awa', last_name: 'Diallo', username: 'awa', phone: null, email: null, location_id: 3, department_id: null,
  is_active: true, last_login_at: null, location: { id: 3, name: 'Bamako' }, department: null,
  roles: [{ id: 1, role_code: 'ADMIN', role_name: 'Administrator', module: 'bullion' }],
};

function setup(perms, over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: admin(perms) }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /locations?status=all': () => [200, { data: [office] }],
    'GET /roles': () => [200, { data: roles }],
    'GET /users/7': () => [200, { data: awa }],
    'GET /locations/3': () => [200, { data: office }],
    'GET /users?status=all': () => [200, { data: [awa] }],
    'GET /users?status=active': () => [200, { data: [awa] }],
    'GET /currencies': () => [200, { data: [{ code: 'XOF', name: 'CFA franc' }] }],
    'GET /departments?status=all': () => [200, { data: [{ id: 4, code: 'OPS', name: 'Operations', location_id: 3, is_active: true }] }],
    'GET /departments?status=active&location_id=3': () => [200, { data: [] }],
    'POST /users': (b) => (calls.push(['create', b]), [201, { data: { id: 8 } }]),
    'PATCH /users/7': (b) => (calls.push(['patch', b]), [200, { data: awa }]),
    'PUT /users/7/roles': (b) => (calls.push(['roles', b]), [200, { data: awa }]),
    'POST /users/7/reset-password': (b) => (calls.push(['reset', b]), [200, { data: { ok: true } }]),
    'POST /departments': (b) => (calls.push(['dept', b]), [201, { data: { id: 5 } }]),
    ...over,
  });
  return calls;
}

describe('users', () => {
  it('lists users with role badges and office', async () => {
    setup(['users.manage']);
    renderApp('/bullion/users');
    const row = (await screen.findByText('Awa Diallo')).closest('tr');
    expect(within(row).getByText('Administrator · Bullion')).toBeInTheDocument();
    expect(within(row).getByText('Bamako')).toBeInTheDocument();
    expect(within(row).getByText('Never')).toBeInTheDocument();
  });

  it('creates a user with both modules as "all" and shows the password once', async () => {
    const calls = setup(['users.manage']);
    renderApp('/bullion/users');
    await screen.findByText('Awa Diallo');
    await userEvent.click(screen.getByRole('button', { name: 'New user' }));
    const panel = (await screen.findByRole('heading', { name: 'New user' })).closest('form');
    await userEvent.type(within(panel).getByLabelText('First name'), 'Moussa');
    await userEvent.type(within(panel).getByLabelText('Last name'), 'Keita');
    await userEvent.type(within(panel).getByLabelText(/^Username/), 'moussa');
    expect(within(panel).getByRole('checkbox', { name: 'Sales · Jewellery' })).toBeInTheDocument();
    expect(within(panel).queryByRole('checkbox', { name: 'Sales · Bullion' })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByText('Give at least one role.')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('checkbox', { name: 'Administrator · Bullion' }));
    await userEvent.click(within(panel).getByRole('checkbox', { name: 'Administrator · Jewellery' }));
    const pw = within(panel).getByLabelText('Temporary password').value;
    expect(pw.length).toBeGreaterThanOrEqual(12);
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls[0]?.[0]).toBe('create'));
    expect(calls[0][1]).toMatchObject({ username: 'moussa', temporary_password: pw, roles: [{ role_code: 'ADMIN', module: 'all' }], location_id: null });
    expect(await screen.findByTestId('shown-password')).toHaveTextContent(pw);
  });

  it('edits without touching roles when they did not change, and resets the password', async () => {
    const calls = setup(['users.manage']);
    renderApp('/bullion/users');
    await userEvent.click(await screen.findByText('Awa Diallo'));
    const panel = (await screen.findByRole('heading', { name: 'Edit user' })).closest('form');
    await userEvent.click(within(panel).getByRole('switch', { name: 'Active' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual(['patch', expect.objectContaining({ is_active: false, location_id: 3 })]);

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit user' })).toBeNull()); // the panel slides out first
    await userEvent.click(await screen.findByText('Awa Diallo'));
    await userEvent.click(within((await screen.findByRole('heading', { name: 'Edit user' })).closest('form')).getByRole('button', { name: 'Reset password' }));
    await waitFor(() => expect(calls[1]?.[0]).toBe('reset'));
    expect(await screen.findByTestId('shown-password')).toHaveTextContent(calls[1][1].temporary_password);
  });
});

describe('offices', () => {
  it('is read-only without setup.manage', async () => {
    setup(['setup.view']);
    renderApp('/bullion/offices');
    await userEvent.click(await screen.findByText('BKO'));
    const panel = (await screen.findByRole('heading', { name: 'Bamako' })).closest('form');
    expect(within(panel).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(panel).getByLabelText('Name')).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByText('BKO')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New office' })).toBeNull();
  });
});

describe('departments', () => {
  it('creates a department in an office', async () => {
    const calls = setup(['setup.view', 'setup.manage']);
    renderApp('/bullion/departments');
    expect(await screen.findByText('Operations')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New department' }));
    const panel = await screen.findByRole('dialog');
    await userEvent.click(within(panel).getByRole('combobox', { name: 'Office' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bamako' }));
    await userEvent.type(within(panel).getByLabelText('Code'), 'acc');
    await userEvent.type(within(panel).getByLabelText('Name'), 'Accounts');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual(['dept', { location_id: 3, code: 'acc', name: 'Accounts' }]));
  });
});
