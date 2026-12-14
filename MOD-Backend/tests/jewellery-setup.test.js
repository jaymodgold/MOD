import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let salesManager;
let sales;
let invManager;
let bullionManager;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  invManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: bko.id }));
  bullionManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
});
after(() => t.stop());

const r = (extra) => ({ metal: 'gold', purity_name: '18k', purity_pct: '75', sell_rate_per_g: '40000', ...extra });

describe('jewellery rates', () => {
  test('company sheet by Admin, office override by the Sales Manager; the active sheet', async () => {
    const company = await admin.post('/api/jewellery/rates').send({
      rates: [r({ effective_at: '2026-12-10T07:00:00Z' }), r({ purity_name: '22K', purity_pct: '91.6', sell_rate_per_g: '48000', effective_at: '2026-12-10T07:00:00Z' })],
    });
    assert.equal(company.status, 201, JSON.stringify(company.body));
    assert.equal(company.body.data[0].purity_name, '18K');
    assert.equal(company.body.data[0].currency_code, 'XOF', 'base currency');

    assert.equal((await salesManager.post('/api/jewellery/rates').send({ rates: [r()] })).status, 403, 'company rates are Admin only');
    assert.equal((await salesManager.post('/api/jewellery/rates').send({ rates: [r({ location_id: kys.id })] })).status, 404, 'own office only');
    assert.equal((await sales.post('/api/jewellery/rates').send({ rates: [r({ location_id: bko.id })] })).status, 403);
    const own = await salesManager.post('/api/jewellery/rates').send({ rates: [r({ location_id: bko.id, sell_rate_per_g: '41000', effective_at: '2026-12-10T08:00:00Z' })] });
    assert.equal(own.status, 201, JSON.stringify(own.body));

    const sheet = (await sales.get('/api/jewellery/rates/current').query({ location_id: bko.id })).body.data;
    assert.deepEqual(sheet.data.map((x) => [x.purity_name, x.sell_rate_per_g, x.scope]), [['22K', '48000', 'company'], ['18K', '41000', 'office']]);
    const kysSheet = (await admin.get('/api/jewellery/rates/current').query({ location_id: kys.id })).body.data;
    assert.equal(kysSheet.data.find((x) => x.purity_name === '18K').sell_rate_per_g, '40000');

    const bad = await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75' }] });
    assert.equal(bad.status, 400, 'at least one rate');

    // History for the rates screen: date range and who entered each row.
    const hist = (await admin.get('/api/jewellery/rates').query({ location_id: bko.id, from: '2026-12-10T00:00:00Z' })).body;
    assert.equal(hist.total, 1);
    assert.equal(hist.data[0].sell_rate_per_g, '41000');
    assert.ok(hist.data[0].created_by?.first_name, 'entered by');
    assert.equal((await admin.get('/api/jewellery/rates').query({ location_id: bko.id, from: '2026-12-11T00:00:00Z' })).body.total, 0);
  });
});

describe('jewellery categories', () => {
  test('the Inventory Manager sets them up; checks', async () => {
    const res = await invManager.post('/api/jewellery/categories').send({
      code: 'ring', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', min_making_charge_value: '2000', currency_code: 'XOF',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.code, 'RING');
    const cat = res.body.data;

    assert.equal((await sales.post('/api/jewellery/categories').send({ code: 'X', name: 'X', tracking_type: 'weight' })).status, 403);
    assert.equal((await bullionManager.post('/api/jewellery/categories').send({ code: 'X', name: 'X', tracking_type: 'weight' })).status, 403, 'a bullion role is not a jewellery role');
    assert.equal((await invManager.post('/api/jewellery/categories').send({ code: 'RING', name: 'Again', tracking_type: 'weight' })).body.error.code, 'CODE_EXISTS');
    assert.equal((await invManager.post('/api/jewellery/categories').send({ code: 'C1', name: 'C', tracking_type: 'weight', making_charge_value: '10', currency_code: 'XOF' })).body.error.code, 'CHARGE_TYPE');
    assert.equal((await invManager.patch(`/api/jewellery/categories/${cat.id}`).send({ min_making_charge_value: '3000' })).body.error.code, 'MIN_ABOVE_DEFAULT');

    const upd = await invManager.patch(`/api/jewellery/categories/${cat.id}`).send({ tracking_type: 'weight', name: 'Rings (weight)' });
    assert.equal(upd.status, 200, 'no stock yet: tracking may change');
    await t.prisma.jewellery_stock.create({ data: { category_id: cat.id, location_id: bko.id, metal: 'gold', status: 'in_stock' } });
    assert.equal((await invManager.patch(`/api/jewellery/categories/${cat.id}`).send({ tracking_type: 'tagged' })).body.error.code, 'TRACKING_FIXED');

    const list = (await sales.get('/api/jewellery/categories').query({ search: 'ring' })).body;
    assert.equal(list.total, 1);
  });
});
