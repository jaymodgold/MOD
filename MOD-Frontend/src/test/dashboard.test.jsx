import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { mockApi, renderApp } from './render';

const perms = [
  'dashboard.view', 'approvals.view', 'bullion.rates.view', 'bullion.invoice.view', 'bullion.payment.view',
  'bullion.accounts.view', 'bullion.stock.view', 'jewellery.rates.view', 'jewellery.sale.view', 'jewellery.sale.manage',
  'jewellery.payment.view', 'jewellery.accounts.view', 'jewellery.stock.view', 'jewellery.order.view',
];
const user = {
  id: 1, username: 'admin', firstName: 'System', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion', 'jewellery'],
  access: {
    bullion: { roles: ['ADMIN'], permissions: perms, scope: { type: 'all' } },
    jewellery: { roles: ['ADMIN'], permissions: perms, scope: { type: 'all' } },
  },
};
const approvals = {
  total: 7,
  rows: [{ id: 41, module: 'bullion', table_name: 'bullion_fixing', record_id: 9, action: 'create', requested_at: '2026-12-10T09:00:00Z', office: 'Bamako', requested_by: 'Awa Diallo', summary: null, subject: { number: 'BKO-FX-2026-00001', weight_g: '1250' } }],
};
const bullion = {
  date: '2026-12-10', module: 'bullion',
  rates: {
    missing: [{ metal: 'silver', rate_session: 'pm' }],
    gold: { latest: { rate_session: 'am', currency_code: 'USD', buy_per_gram: '87.42', sell_per_gram: '88.15' } },
    silver: { latest: { rate_session: 'am', currency_code: 'USD', buy_per_gram: '1.08', sell_per_gram: '1.14' } },
  },
  unfixed: { gold: { bought_g: '5000', sold_g: '750', net_g: '4250' } },
  payments_due: [{ currency: 'USD', to_receive: '128400', to_pay: '2000' }],
  cash: [{ currency: 'USD', amount: '512900' }, { currency: 'XOF', amount: '750000' }],
  stock: [{ office: 'BKO', gold_g: '12450', silver_g: '45200' }, { office: 'KYS', gold_g: '8920.5', silver_g: '31000' }],
  approvals,
  today: [],
};
const jewellery = {
  date: '2026-12-10', module: 'jewellery',
  rates: { location_id: null, currency_code: 'XOF', data: [{ metal: 'gold', purity_name: '18K', currency_code: 'XOF', sell_rate_per_g: '40000', old_gold_buy_rate_per_g: '36000' }] },
  payments_due: [{ currency: 'XOF', to_receive: '112500', overdue_installments: '0' }],
  cash: [{ currency: 'XOF', amount: '100000' }],
  stock: [{ office: 'BKO', pieces: 12, net_g: '48.5' }],
  due: [
    { kind: 'repair', id: 3, number: 'JRP-0003', customer: 'Awa Customer', status: 'in_progress', due: '2026-12-01T10:00:00Z' },
    { kind: 'order', id: 5, number: 'JOR-0005', customer: 'Moussa Traoré', status: 'sent', due: '2099-12-11T10:00:00Z' },
  ],
  approvals: { total: 0, rows: [] },
  today: [{ location: { code: 'BKO' }, currencies: { XOF: { sales: { count: 2, amount: '212500', net_g: '5' } } } }],
};
const api = () =>
  mockApi({
    'GET /auth/me': () => [200, { user }],
    'GET /approvals/counts': () => [200, { data: { inbox: 7, returned: 0 } }],
    'GET /locations?status=active': () => [200, { data: [] }],
    'GET /dashboard/overview?module=bullion': () => [200, { data: bullion }],
    'GET /dashboard/overview?module=jewellery': () => [200, { data: jewellery }],
  });

describe('dashboard', () => {
  it('shows the bullion blocks', async () => {
    api();
    renderApp('/bullion/dashboard');
    expect(await screen.findByText('88.15')).toBeInTheDocument();
    expect(screen.getByText('Rates still missing today: Silver PM')).toBeInTheDocument();
    expect(screen.getByText('4,250.000 g long')).toBeInTheDocument();
    expect(screen.getByText('USD 128,400.00')).toBeInTheDocument();
    expect(screen.getByText('To pay: USD 2,000.00')).toBeInTheDocument();
    expect(screen.getByText('USD 512,900.00')).toBeInTheDocument();
    expect(screen.getByText('XOF 750,000.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Price fixing' })).toHaveAttribute('href', '/bullion/approvals?id=41');
    expect(screen.getByText('BKO-FX-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('1,250.000 g')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    expect(screen.getByText('1 of 7 shown')).toBeInTheDocument();
    expect(screen.getByText('21,370.500')).toBeInTheDocument();
  });

  it('shows the jewellery blocks with orders and repairs due', async () => {
    api();
    renderApp('/jewellery/dashboard');
    expect(await screen.findByText('18K Gold')).toBeInTheDocument();
    expect(screen.getByText('40,000.00')).toBeInTheDocument();
    expect(screen.getByText('XOF 212,500.00')).toBeInTheDocument();
    expect(screen.getByText('XOF 112,500.00')).toBeInTheDocument();
    expect(screen.getByText('Nothing is waiting for you.')).toBeInTheDocument();
    expect(screen.getByText('JRP-0003')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('At supplier')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New sale' })).toHaveAttribute('href', '/jewellery/sales');
  });

  it('hides blocks the role may not see', async () => {
    api();
    jewellery.cash = null;
    jewellery.due = null;
    renderApp('/jewellery/dashboard');
    expect(await screen.findByText('18K Gold')).toBeInTheDocument();
    expect(screen.queryByText('Cash & bank balance')).not.toBeInTheDocument();
    expect(screen.queryByText('Orders and repairs due')).not.toBeInTheDocument();
  });
});
