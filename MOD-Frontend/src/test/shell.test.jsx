import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const ALL = [
  'dashboard.view', 'approvals.view', 'bullion.reception.view', 'bullion.invoice.view', 'bullion.fixing.view',
  'bullion.payment.view', 'bullion.accounts.view', 'bullion.ledger.view', 'bullion.swap.view', 'bullion.stock.view',
  'bullion.process.view', 'bullion.rates.view', 'parties.view', 'agents.view', 'users.manage', 'setup.view',
  'jewellery.sale.view', 'jewellery.order.view', 'jewellery.old_gold.view', 'jewellery.purchase.view',
  'jewellery.stock.view', 'jewellery.fixing.view', 'jewellery.payment.view', 'jewellery.accounts.view',
  'jewellery.ledger.view', 'jewellery.rates.view', 'jewellery.category.view',
];
const admin = {
  id: 1, username: 'admin', firstName: 'System', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion', 'jewellery'],
  access: {
    bullion: { roles: ['ADMIN'], permissions: ALL, scope: { type: 'all' } },
    jewellery: { roles: ['ADMIN'], permissions: ALL, scope: { type: 'all' } },
  },
};
const sales = {
  id: 2, username: 'awa', firstName: 'Awa', lastName: 'Diallo', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako' },
  roles: [{ code: 'SALES', module: 'jewellery' }], modules: ['jewellery'],
  access: {
    jewellery: {
      roles: ['SALES'],
      permissions: ['dashboard.view', 'jewellery.sale.view', 'jewellery.order.view', 'jewellery.stock.view', 'parties.view'],
      scope: { type: 'location', locationId: 3 },
    },
  },
};

const api = (user, extra = {}) =>
  mockApi({
    'GET /auth/me': () => [200, { user }],
    'GET /approvals/counts': () => [200, { data: { inbox: 3, returned: 0 } }],
    'GET /locations?status=active': () => [200, { data: [{ id: 3, code: 'BKO', name: 'Bamako' }] }],
    ...extra,
  });

describe('app shell', () => {
  it('opens the dashboard with the bullion menu for an admin', async () => {
    api(admin);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    for (const name of ['Reception', 'Price fixing', 'Swap', 'Refining', 'Users', 'Currencies']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.getByText('Operations')).toBeInTheDocument();
    expect(screen.getAllByText('System Admin').length).toBeGreaterThan(0);
  });

  it('shows the pending approvals count', async () => {
    api(admin);
    renderApp('/bullion/dashboard');
    expect(await screen.findByText('3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '3 approvals waiting' })).toHaveAttribute('href', '/bullion/approvals');
  });

  it('switches module and keeps the screen when the other module has it', async () => {
    api(admin);
    renderApp('/bullion/payments');
    await screen.findByRole('heading', { name: 'Payments' });
    const switches = screen.getAllByRole('group', { name: 'Module' });
    await userEvent.click(within(switches[0]).getByRole('button', { name: 'Jewellery' }));
    expect(await screen.findByRole('link', { name: 'Custom orders' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payments' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reception' })).not.toBeInTheDocument();
    expect(localStorage.getItem('mod-module')).toBe('jewellery');
  });

  it('opens a placeholder for screens not built yet', async () => {
    api(admin);
    renderApp('/jewellery/sales');
    expect(await screen.findByRole('heading', { name: 'Sales' })).toBeInTheDocument();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
  });

  it('limits the menu to the role', async () => {
    api(sales);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sales' })).toBeInTheDocument();
    for (const name of ['Users', 'Approvals', 'Purchases', 'Offices', 'Price fixing']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: 'Module' })).not.toBeInTheDocument();
    expect(screen.getByText('Bamako')).toBeInTheDocument();
  });

  it('sends users away from screens and modules they cannot open', async () => {
    api(sales);
    renderApp('/jewellery/users');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('redirects a module the user does not have', async () => {
    api(sales);
    renderApp('/bullion/dashboard');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Custom orders' })).toBeInTheDocument();
  });

  it('shows the office picker to users who see all offices', async () => {
    api(admin);
    renderApp('/bullion/dashboard');
    expect(await screen.findByRole('combobox', { name: 'Office' })).toHaveTextContent('All offices');
  });

  it('signs out from the account menu', async () => {
    api(admin, { 'POST /auth/logout': () => [204] });
    renderApp('/bullion/dashboard');
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});
