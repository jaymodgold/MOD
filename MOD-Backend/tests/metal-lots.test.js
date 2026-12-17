// B21: metal lots — ounces with several rate lines, shared between parties, record only.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let manager;
let sales;
let alpha;
let beta;

const at = (h) => `2026-12-17T${h}:00:00Z`;
const body = (over = {}) => ({
  location_id: bko.id,
  metal: 'gold',
  lot_date: at('09'),
  currency_code: 'USD',
  lines: [
    { weight_oz: '100', rate_per_oz: '2650' },
    { weight_oz: '50', rate_per_oz: '2656.5', note: 'second tranche' },
  ],
  parties: [
    { party_id: alpha.id, weight_oz: '40' },
    { party_id: beta.id, weight_oz: '60.5' },
  ],
  ...over,
});

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  await t.prisma.currency.upsert({ where: { code: 'USD' }, update: {}, create: { code: 'USD', name: 'US dollar', is_base: false } });
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  alpha = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Alpha Gold' })).body.data;
  beta = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Beta Metals' })).body.data;
});
after(() => t.stop());

describe('metal lots', () => {
  test('several rates in one lot, shared between parties, totals worked out exactly', async () => {
    const res = await accounts.post('/api/bullion/metal-lots').send(body());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const lot = res.body.data;
    assert.match(lot.lot_no, /^BKO-ML-2026-00001$/);
    assert.equal(lot.status, 'open');
    assert.equal(lot.lines.length, 2);
    assert.equal(lot.parties.length, 2);
    // 100 + 50 oz; value 265000 + 132825 = 397825; average 397825 / 150
    assert.equal(lot.totals.weight_oz, '150');
    assert.equal(lot.totals.value, '397825');
    assert.equal(lot.totals.average_rate_per_oz, '2652.1667');
    assert.equal(lot.totals.weight_g, '4665.522'); // 150 oz × 31.1034768
    assert.equal(lot.totals.linked_oz, '100.5');
    assert.equal(lot.totals.free_oz, '49.5');
  });

  test('the currency is the office currency when left empty, and one party can sit on many lots', async () => {
    const { currency_code, ...rest } = body({ parties: [{ party_id: alpha.id, weight_oz: '10' }] });
    const res = await accounts.post('/api/bullion/metal-lots').send(rest);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.currency_code, 'XOF');
    const mine = (await accounts.get(`/api/bullion/metal-lots?party_id=${alpha.id}`)).body;
    assert.equal(mine.total, 2);
    assert.deepEqual(mine.data.map((l) => l.party_weight_oz).sort(), ['10', '40']);
    assert.equal((await accounts.get(`/api/bullion/metal-lots?party_id=${beta.id}`)).body.total, 1);
    assert.equal((await accounts.get('/api/bullion/metal-lots?search=beta')).body.total, 1);
  });

  test('refuses more ounces for the parties than the lot, a party twice, an inactive party', async () => {
    const over = await accounts.post('/api/bullion/metal-lots').send(body({ parties: [{ party_id: alpha.id, weight_oz: '150.0001' }] }));
    assert.equal(over.status, 400);
    assert.equal(over.body.error.code, 'PARTIES_EXCEED_LOT');
    const twice = await accounts.post('/api/bullion/metal-lots').send(body({ parties: [{ party_id: alpha.id, weight_oz: '1' }, { party_id: alpha.id, weight_oz: '2' }] }));
    assert.equal(twice.status, 400);
    await t.prisma.party.update({ where: { id: beta.id }, data: { is_active: false } });
    const inactive = await accounts.post('/api/bullion/metal-lots').send(body({ parties: [{ party_id: beta.id, weight_oz: '1' }] }));
    assert.equal(inactive.body.error.code, 'PARTY_INACTIVE');
    await t.prisma.party.update({ where: { id: beta.id }, data: { is_active: true } });
    const noLines = await accounts.post('/api/bullion/metal-lots').send(body({ lines: [] }));
    assert.equal(noLines.status, 400);
  });

  test('edit replaces the lines and parties while open; a cancelled lot cannot be edited', async () => {
    const lot = (await accounts.post('/api/bullion/metal-lots').send(body())).body.data;
    const edited = await accounts.put(`/api/bullion/metal-lots/${lot.id}`).send({
      lines: [{ weight_oz: '20', rate_per_oz: '2700' }],
      parties: [{ party_id: beta.id, weight_oz: '20' }],
      remarks: 'smaller',
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.data.totals.weight_oz, '20');
    assert.equal(edited.body.data.totals.free_oz, '0');
    assert.equal(edited.body.data.parties.length, 1);
    assert.equal(edited.body.data.lot_no, lot.lot_no);

    assert.equal((await accounts.post(`/api/bullion/metal-lots/${lot.id}/cancel`).send({})).status, 400);
    const done = await accounts.post(`/api/bullion/metal-lots/${lot.id}/cancel`).send({ reason: 'Entered twice' });
    assert.equal(done.body.data.status, 'cancelled');
    const again = await accounts.put(`/api/bullion/metal-lots/${lot.id}`).send({ lines: [{ weight_oz: '1', rate_per_oz: '1' }] });
    assert.equal(again.body.error.code, 'LOT_CANCELLED');
    assert.equal((await accounts.get('/api/bullion/metal-lots?status=cancelled')).body.total, 1);
  });

  test('who can see and change lots, and office limits', async () => {
    assert.equal((await sales.get('/api/bullion/metal-lots')).status, 403);
    assert.equal((await manager.get('/api/bullion/metal-lots')).status, 200);
    assert.equal((await manager.post('/api/bullion/metal-lots').send(body())).status, 403);
    const other = (await admin.post('/api/bullion/metal-lots').send(body({ location_id: kys.id, currency_code: 'USD' }))).body.data;
    assert.match(other.lot_no, /^KYS-ML-/);
    assert.equal((await manager.get(`/api/bullion/metal-lots/${other.id}`)).status, 404); // other office: hidden
    const seen = (await manager.get('/api/bullion/metal-lots')).body.data.map((l) => l.location.code);
    assert.ok(seen.length && seen.every((c) => c === 'BKO'));
    const audit = await t.prisma.audit_log.findMany({ where: { table_name: 'bullion_metal_lot' } });
    assert.ok(audit.some((a) => a.action === 'create') && audit.some((a) => a.action === 'cancel') && audit.some((a) => a.action === 'update'));
  });
});
