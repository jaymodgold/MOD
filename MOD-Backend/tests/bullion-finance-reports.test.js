import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

// B13: bullion profit and losses, daily closing and audit log (seeded documents).

let t;
let bko;
let kys;
let admin;
let finance;
let accounts;
let kysManager;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']], location_id: bko.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']], location_id: bko.id }));
  kysManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  const party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Gold Trader' })).body.data;
  const agent = await t.prisma.agent.create({ data: { agent_code: 'AG-1', name: 'Agent', commission_currency: 'XOF' } });
  const account = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash', opening_balance: '1000' })).body.data;
  const p = t.prisma;
  const day = new Date('2026-12-05T10:00:00Z');

  // Stock with cost, sold on a final sale (metal value 1,000 + fee 50; cost 800 → trading 200).
  const bar = (code, cost, status = 'sold') => p.bullion_inventory.create({ data: { stock_code: code, metal: 'gold', location_id: bko.id, item_type: 'bar', gross_weight_g: '10', net_weight_g: '10', purity_pct: '100', fine_weight_g: '10', cost_amount: cost, cost_currency_code: cost ? 'XOF' : null, status } });
  const s1 = await bar('S1', '800');
  const s2 = await bar('S2', null); // unknown cost
  const inv = (n, data) => p.bullion_invoice.create({ data: { invoice_no: n, invoice_date: day, party_id: party.id, location_id: bko.id, currency_code: 'XOF', metal: 'gold', pricing_type: 'fixed', status: 'final', ...data } });
  const sale = await inv('BKO-SI-1', { invoice_type: 'sale', total_fine_weight_g: '10', sub_total: '1050', total_amount: '1050', agent_id: agent.id, commission_amount: '30' });
  await p.bullion_invoice_item.createMany({ data: [
    { invoice_id: sale.id, line_no: 1, line_type: 'gold', inventory_id: s1.id, fine_weight_g: '10', amount: '1000' },
    { invoice_id: sale.id, line_no: 2, line_type: 'service', amount: '50' },
  ] });
  const sale2 = await inv('BKO-SI-2', { invoice_type: 'sale', total_fine_weight_g: '10', sub_total: '900', total_amount: '900' });
  await p.bullion_invoice_item.create({ data: { invoice_id: sale2.id, line_no: 1, line_type: 'gold', inventory_id: s2.id, fine_weight_g: '10', amount: '900' } });

  // Swap charge (income 25) on the sale.
  const rate = await p.bullion_metal_rate.create({ data: { metal: 'gold', currency_code: 'XOF', rate_unit: 'gram', rate_session: 'pm', buy_rate: '100', sell_rate: '101', effective_at: day } });
  await p.bullion_swap_charge.create({ data: { swap_date: day, metal: 'gold', charge_type: 'daily', swap_basis: 'invoice', party_id: party.id, invoice_id: sale.id, position: 'short', unfixed_weight_g: '10', rate_session: 'pm', metal_rate_id: rate.id, rate_per_g: '100', swap_pct: '1', amount: '25', currency_code: 'XOF', status: 'approved' } });

  // Refining job: fee 40, loss 1 g of 10 g input costing 600 → loss value 60.
  const fee = await p.bullion_invoice.create({ data: { invoice_no: 'BKO-PI-F', invoice_date: day, party_id: party.id, location_id: bko.id, currency_code: 'XOF', metal: null, invoice_type: 'purchase', pricing_type: 'fixed', status: 'final', total_amount: '40' } });
  const input = await bar('S3', '600', 'melted');
  const job = await p.bullion_process.create({ data: { process_no: 'BKO-PR-1', process_type: 'refining', location_id: bko.id, started_at: day, completed_at: day, status: 'completed', input_weight_g: '10', input_fine_weight_g: '10', loss_fine_weight_g: '1', service_invoice_id: fee.id } });
  await p.bullion_process_input.create({ data: { process_id: job.id, inventory_id: input.id, weight_g: '10', fine_weight_g: '10' } });

  // Cash: 1,000 opening; +500 the day before; +200 in and −100 out on the day.
  const pay = (n, direction, amount, at) => p.bullion_payment.create({ data: { payment_no: n, direction, method: 'cash', location_id: bko.id, account_id: account.id, party_id: party.id, currency_code: 'XOF', amount, paid_at: new Date(at), status: 'approved' } });
  await pay('RV-0', 'in', '500', '2026-12-04T10:00:00Z');
  await pay('RV-1', 'in', '200', '2026-12-05T09:00:00Z');
  await pay('PV-1', 'out', '100', '2026-12-05T15:00:00Z');
  await bar('S4', '100', 'in_stock');
});
after(() => t.stop());

const period = { from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:59:59Z' };

describe('bullion profit and losses', () => {
  test('lines per currency, months, unvalued sales', async () => {
    const res = await finance.get('/api/bullion/reports/profit-loss').query(period);
    assert.equal(res.status, 200);
    const xof = res.body.data.currencies.find((c) => c.currency === 'XOF');
    assert.deepEqual(xof.lines, { trading: '200', fees: '50', swap: '25', commission: '-30', refining_fees: '-40', weight_loss: '-60', net: '145' });
    assert.deepEqual(xof.unvalued, { invoices: 1, fine_g: '10' });
    assert.equal(xof.months[0].month, '2026-12');
    const csv = await finance.get('/api/bullion/reports/profit-loss').query({ ...period, format: 'csv' });
    assert.match(csv.text, /Net result/);
  });

  test('only Finance and Admin; office filter', async () => {
    assert.equal((await accounts.get('/api/bullion/reports/profit-loss').query(period)).status, 403);
    assert.equal((await kysManager.get('/api/bullion/reports/profit-loss').query(period)).status, 403);
    assert.deepEqual((await finance.get('/api/bullion/reports/profit-loss').query({ ...period, location_id: kys.id })).body.data.currencies, []);
    assert.equal((await admin.get('/api/bullion/reports/profit-loss').query(period)).body.data.currencies[0].lines.net, '145');
  });
});

describe('bullion daily closing', () => {
  test('cash, invoices, metal and waiting approvals of one office and day', async () => {
    const res = await accounts.get('/api/bullion/reports/daily-closing').query({ date: '2026-12-05T00:00:00Z' });
    assert.equal(res.status, 200);
    const d = res.body.data;
    assert.equal(d.office.code, 'BKO');
    assert.deepEqual(d.cash.map((c) => [c.opening, c.money_in, c.money_out, c.closing]), [['1500', '200', '100', '1600']]);
    const sales = d.invoices.find((i) => i.invoice_type === 'sale');
    assert.equal(sales.invoices, 2);
    assert.equal(sales.amount, '1950');
    assert.equal(d.metals.find((m) => m.metal === 'gold').fine_now_g, '10');
    assert.equal(typeof d.waiting_approvals, 'number');
    assert.equal((await admin.get('/api/bullion/reports/daily-closing').query({ date: '2026-12-05T00:00:00Z' })).body.error.code, 'OFFICE_REQUIRED');
    assert.deepEqual((await accounts.get('/api/bullion/reports/daily-closing').query({ date: '2026-12-05T00:00:00Z', location_id: kys.id })).body.data.cash, []);
    assert.equal((await kysManager.get('/api/bullion/reports/daily-closing').query({ date: '2026-12-05T00:00:00Z' })).status, 403, 'no accounts view');
  });
});

describe('audit log', () => {
  test('lists entries with user and number; filters; office scope', async () => {
    const res = await finance.get('/api/bullion/reports/audit-log').query({ table_name: 'bullion_account' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].action, 'create');
    assert.equal(res.body.data[0].user.office, 'BKO');
    const facets = (await finance.get('/api/bullion/reports/audit-log/facets')).body.data;
    assert.ok(facets.tables.includes('bullion_account'));
    assert.ok(facets.users.every((u) => u.name));
    assert.ok((await admin.get('/api/bullion/reports/audit-log').query({ table_name: 'party' })).body.data.length >= 1);
    assert.equal((await accounts.get('/api/bullion/reports/audit-log')).status, 403);
  });
});

describe('commission in profit and losses', () => {
  test("is filed under the invoice's currency, which is the one the amount is in (also when the agent's own currency differs)", async () => {
    const party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Commission Party' })).body.data;
    const agentUsd = await t.prisma.agent.create({ data: { agent_code: 'AG-USD', name: 'Dollar Agent', commission_currency: 'USD' } });
    const day = new Date('2027-01-05T10:00:00Z');
    await t.prisma.bullion_invoice.create({
      data: { invoice_no: 'BKO-PI-C1', invoice_date: day, party_id: party.id, location_id: bko.id, currency_code: 'XOF', metal: 'gold', invoice_type: 'purchase', pricing_type: 'fixed', status: 'final', total_fine_weight_g: '10', sub_total: '1000', total_amount: '1000', agent_id: agentUsd.id, commission_amount: '77' },
    });
    const res = await finance.get('/api/bullion/reports/profit-loss').query({ from: '2027-01-01T00:00:00Z', to: '2027-01-31T23:59:59Z' });
    assert.equal(res.status, 200);
    const currencies = res.body.data.currencies.map((c) => c.currency);
    assert.deepEqual(currencies, ['XOF'], 'nothing is filed under the agent\'s USD');
    assert.equal(res.body.data.currencies[0].lines.commission, '-77');
  });
});
