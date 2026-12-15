import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let sales;
let kysSales;
let customer;
let cash;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  kysSales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: kys.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  const ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
  const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null } } });
  await sales.post('/api/jewellery/invoices').send({ party_id: customer.id, invoice_date: '2026-12-05T10:00:00Z', items: [{ stock_id: piece.id }] });
  await sales.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, party_id: customer.id, amount: '100000', paid_at: '2026-12-05T11:00:00Z' });
});
after(() => t.stop());

describe('dashboard', () => {
  test("today's figures per module, office and currency, limited to what the user sees", async () => {
    const res = await sales.get('/api/dashboard?date=2026-12-05');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const d = res.body.data;
    assert.deepEqual(Object.keys(d.modules), ['jewellery'], 'Sales work in jewellery only');
    const [office] = d.modules.jewellery.offices;
    assert.equal(office.location.code, 'BKO');
    assert.deepEqual(office.currencies.XOF.sales, { count: 1, amount: '212500', net_g: '5' });
    assert.deepEqual(office.currencies.XOF.money_in, { count: 1, amount: '100000' });

    assert.deepEqual(Object.keys((await admin.get('/api/dashboard?date=2026-12-05')).body.data.modules), ['bullion', 'jewellery']);
    assert.deepEqual((await kysSales.get('/api/dashboard?date=2026-12-05')).body.data.modules.jewellery.offices, [], 'another office sees nothing');
    assert.deepEqual((await sales.get('/api/dashboard?date=2026-12-06')).body.data.modules.jewellery.offices, [], 'another day');
    assert.equal((await kysSales.get(`/api/dashboard?location_id=${bko.id}`)).status, 404);
  });
});

describe('dashboard overview (B1.4)', () => {
  test('jewellery blocks, filled from the same data as the reports', async () => {
    const res = await admin.get('/api/dashboard/overview?module=jewellery&date=2026-12-05');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const d = res.body.data;
    assert.equal(d.module, 'jewellery');
    assert.deepEqual(d.rates.data.map((r) => [r.purity_name, r.sell_rate_per_g]), [['18K', '40000']]);
    assert.deepEqual(d.payments_due, [{ currency: 'XOF', to_receive: '112500', overdue_installments: '0' }]);
    assert.deepEqual(d.cash, [{ currency: 'XOF', amount: '100000' }]);
    assert.deepEqual(d.stock, [{ office: 'BKO', pieces: 1, net_g: '5', tagged: 1 }]);
    assert.deepEqual(d.due, []);
    assert.equal(d.approvals.total, 0);
    assert.equal(d.today[0].currencies.XOF.sales.amount, '212500');
  });

  test('limited to the offices the user sees; other modules refused', async () => {
    const d = (await sales.get('/api/dashboard/overview?module=jewellery&date=2026-12-05')).body.data;
    assert.deepEqual(d.cash, [{ currency: 'XOF', amount: '100000' }], 'their office cash');
    assert.ok(Array.isArray(d.stock));
    const k = (await kysSales.get('/api/dashboard/overview?module=jewellery&date=2026-12-05')).body.data;
    assert.deepEqual(k.stock, []);
    assert.deepEqual(k.cash, [], 'no cash account in KYS');
    assert.deepEqual(k.today, []);
    assert.equal((await sales.get('/api/dashboard/overview?module=bullion')).status, 403, 'not their module');
    assert.equal((await kysSales.get(`/api/dashboard/overview?module=jewellery&location_id=${bko.id}`)).status, 404);
  });

  test('bullion blocks for the admin', async () => {
    const res = await admin.get('/api/dashboard/overview?module=bullion');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const d = res.body.data;
    for (const k of ['unfixed', 'payments_due', 'cash', 'stock', 'approvals', 'today']) assert.ok(d[k] != null, k);
    assert.ok('rates' in d);
  });
});
