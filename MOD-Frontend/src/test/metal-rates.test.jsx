import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

const person = { id: 1, first_name: 'Ada', last_name: 'Admin' };
const admin = (modules, perms) => ({
  id: 1, username: 'admin', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules,
  access: Object.fromEntries(modules.map((m) => [m, { roles: ['ADMIN'], permissions: ['dashboard.view', ...perms], scope: { type: 'all' } }])),
});
const xof = { id: 1, code: 'XOF', name: 'CFA franc', is_base: true, is_active: true };
const bko = { id: 3, code: 'BKO', name: 'Bamako', currency_code: 'XOF', is_active: true };
const lastGold = {
  id: 5, metal: 'gold', location_id: null, location: null, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am',
  buy_rate: '40000', sell_rate: '40500', buy_per_gram: '40000', sell_per_gram: '40500', effective_at: '2026-12-10T08:00:00Z', created_by: person,
};

describe('bullion metal rates', () => {
  const user = admin(['bullion'], ['bullion.rates.view', 'bullion.rates.manage']);
  const routes = (calls) => ({
    'GET /bullion/metal-rates?metal=gold&location_id=company&currency_code=XOF&page_size=1': () => [200, { total: 1, data: [lastGold] }],
    'GET /bullion/metal-rates?metal=silver&location_id=company&currency_code=XOF&page_size=1': () => [200, { total: 0, data: [] }],
    'POST /bullion/metal-rates/batch': (b) => (calls.push(b), [201, { data: [] }]),
  });

  it('shows the last rate, the change as you type, and saves the filled metals', async () => {
    const calls = [];
    mockApi({
      'GET /auth/me': () => [200, { user }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /currencies': () => [200, { data: [xof] }],
      'GET /locations?status=active': () => [200, { data: [bko] }],
      ...routes(calls),
    }, { prefix: 'GET /bullion/metal-rates?metal=gold&location_id=company&currency_code=XOF&from=', reply: () => [200, { total: 1, data: [lastGold] }] });
    renderApp('/bullion/metal-rates');
    expect(await screen.findByText("Today's rate sheet")).toBeInTheDocument();
    expect(await screen.findByText(/40,000\.00 \/ 40,500\.00/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Gold buy'), '40250');
    expect(screen.getByText('+250.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rates' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Gold sell'), '40700');
    await userEvent.click(screen.getByRole('button', { name: 'Save rates' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].rates).toEqual([
      expect.objectContaining({ metal: 'gold', location_id: null, currency_code: 'XOF', rate_unit: 'gram', buy_rate: '40250', sell_rate: '40700' }),
    ]);
    expect(['am', 'pm']).toContain(calls[0].rates[0].rate_session);
  });

  it('lists the history with who entered each rate', async () => {
    mockApi({
      'GET /auth/me': () => [200, { user }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /currencies': () => [200, { data: [xof] }],
      'GET /locations?status=active': () => [200, { data: [bko] }],
      ...routes([]),
    }, { prefix: 'GET /bullion/metal-rates?metal=gold&location_id=company&currency_code=XOF&from=', reply: () => [200, { total: 1, data: [lastGold] }] });
    renderApp('/bullion/metal-rates');
    const heading = await screen.findByRole('heading', { name: 'Rate history' });
    const section = heading.closest('section');
    expect(await within(section).findByText('Ada Admin')).toBeInTheDocument();
    expect(within(section).getByText('40,000.0000')).toBeInTheDocument();
  });
});

describe('jewellery metal rates', () => {
  const user = admin(['jewellery'], ['jewellery.rates.view', 'jewellery.rates.manage']);
  const sheet = {
    location_id: null, currency_code: 'XOF',
    data: [{ id: 7, metal: 'gold', purity_name: '18K', purity_pct: '75', location_id: null, scope: 'company', currency_code: 'XOF', sell_rate_per_g: '40000', wholesale_rate_per_g: '38000', old_gold_buy_rate_per_g: null, exchange_value_per_g: null, effective_at: '2026-12-10T08:00:00Z' }],
  };

  function setup() {
    const calls = [];
    mockApi({
      'GET /auth/me': () => [200, { user }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /currencies': () => [200, { data: [xof] }],
      'GET /locations?status=active': () => [200, { data: [bko] }],
      'GET /jewellery/rates/current': () => [200, { data: sheet }],
      'GET /jewellery/rates/current?currency_code=XOF': () => [200, { data: sheet }],
      'GET /jewellery/rates?location_id=company&page_size=1': () => [200, { total: 1, data: [sheet.data[0]] }],
      'POST /jewellery/rates': (b) => (calls.push(b), [201, { data: [] }]),
    }, { prefix: 'GET /jewellery/rates?location_id=company&from=', reply: () => [200, { total: 1, data: [{ ...sheet.data[0], created_by: person }] }] });
    return calls;
  }

  it('shows the design karats and keeps the other rates of a changed karat', async () => {
    const calls = setup();
    renderApp('/jewellery/metal-rates');
    expect(await screen.findByText('24K Gold')).toBeInTheDocument();
    expect(screen.getByText('925 Silver')).toBeInTheDocument();
    const sell = await screen.findByLabelText('18K Gold · Selling');
    await waitFor(() => expect(sell).toHaveValue('40000'));
    await userEvent.clear(sell);
    await userEvent.type(sell, '41000');
    expect(screen.getByText('1 karat changed.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save rates' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].rates).toEqual([
      { metal: 'gold', purity_name: '18K', purity_pct: '75', location_id: null, currency_code: 'XOF', sell_rate_per_g: '41000', wholesale_rate_per_g: '38000', old_gold_buy_rate_per_g: null, exchange_value_per_g: null },
    ]);
  });

  it('adds a purity to the sheet', async () => {
    setup();
    renderApp('/jewellery/metal-rates');
    await userEvent.click(await screen.findByRole('button', { name: 'Add purity' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Karat'), '18k');
    await userEvent.type(within(dialog).getByLabelText('Purity %'), '75');
    expect(within(dialog).getByText('This karat is already on the sheet.')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Karat'));
    await userEvent.type(within(dialog).getByLabelText('Karat'), '20k');
    await userEvent.clear(within(dialog).getByLabelText('Purity %'));
    await userEvent.type(within(dialog).getByLabelText('Purity %'), '83.3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('20K Gold')).toBeInTheDocument();
  });
});
