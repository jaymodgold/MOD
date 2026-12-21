import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

// B33: shipping charge per gram. An office default (CFA for BKO) and a supplier/customer's own rate for an office.

let t;
let bko;
let kys;
let admin;
let accounts;
let manager;
let sales;
let party;
let other;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Ship Co' })).body.data;
  other = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Other Ship Co' })).body.data;
});
after(() => t.stop());

const suggest = (who, q) => who.get('/api/bullion/shipping-rates/suggest').query(q);

describe('shipping rates', () => {
  test('an office default in the office currency; the party rate wins; the charge is grams x rate', async () => {
    assert.equal((await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '1000' })).body.data.rate_per_g, null, 'no rate yet');
    const def = await accounts.post('/api/bullion/shipping-rates').send({ location_id: bko.id, rate_per_g: '12.5' });
    assert.equal(def.status, 201, JSON.stringify(def.body));
    assert.deepEqual([def.body.data.currency_code, def.body.data.party, def.body.data.rate_per_g], [bko.currency_code, null, '12.5']);
    const a = (await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '1234.567' })).body.data;
    assert.deepEqual([a.source, a.rate_per_g, a.currency_code, a.amount], ['office', '12.5', bko.currency_code, '15432.09']);
    const own = await accounts.post('/api/bullion/shipping-rates').send({ location_id: bko.id, party_id: party.id, rate_per_g: '10' });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    const b = (await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '1234.567' })).body.data;
    assert.deepEqual([b.source, b.rate_per_g, b.amount], ['party', '10', '12345.67']);
    const c = (await suggest(accounts, { location_id: bko.id, party_id: other.id })).body.data;
    assert.deepEqual([c.source, c.rate_per_g, c.amount], ['office', '12.5', null], 'another party takes the office default');
    assert.equal((await suggest(accounts, { location_id: kys.id, party_id: party.id, gross_g: '10' })).body.data.rate_per_g, null, 'another office has none');
  });

  test('the amount follows the currency decimals; a switched-off rate is not used', async () => {
    const xof = (await admin.get('/api/currencies')).body.data.find((x) => x.code === bko.currency_code);
    await admin.patch(`/api/currencies/${xof.id}`).send({ decimals: 0 });
    const a = (await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '1234.567' })).body.data;
    assert.equal(a.amount, '12346');
    await admin.patch(`/api/currencies/${xof.id}`).send({ decimals: 2 });
    const own = (await accounts.get('/api/bullion/shipping-rates').query({ location_id: bko.id, party_id: party.id })).body.data[0];
    assert.equal((await accounts.patch(`/api/bullion/shipping-rates/${own.id}`).send({ is_active: false })).body.data.is_active, false);
    assert.deepEqual((await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '100' })).body.data.source, 'office');
    await accounts.patch(`/api/bullion/shipping-rates/${own.id}`).send({ is_active: true, rate_per_g: '9.5' });
    assert.equal((await suggest(accounts, { location_id: bko.id, party_id: party.id, gross_g: '100' })).body.data.amount, '950');
  });

  test('one default per office and one rate per party and office; checks', async () => {
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: bko.id, rate_per_g: '1' })).body.error.code, 'RATE_EXISTS');
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: bko.id, party_id: party.id, rate_per_g: '1' })).body.error.code, 'RATE_EXISTS');
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: kys.id, rate_per_g: '0' })).status, 400);
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: kys.id, party_id: 99999, rate_per_g: '1' })).body.error.code, 'BAD_REFERENCE');
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: 99999, rate_per_g: '1' })).body.error.code, 'BAD_REFERENCE');
    assert.equal((await accounts.post('/api/bullion/shipping-rates').send({ location_id: kys.id, rate_per_g: '0.123456789' })).status, 400, 'at most 8 decimals');
    const list = (await accounts.get('/api/bullion/shipping-rates').query({ scope: 'default' })).body.data;
    assert.deepEqual(list.map((r) => [r.location.code, r.party]), [['BKO', null]]);
    assert.equal((await accounts.get('/api/bullion/shipping-rates').query({ scope: 'party' })).body.total, 1);
  });

  test('who can keep them and who can read the suggestion; the audit log', async () => {
    assert.equal((await manager.post('/api/bullion/shipping-rates').send({ location_id: bko.id, party_id: other.id, rate_per_g: '5' })).status, 403, 'keeping them is Accounts, Finance and Admin');
    assert.equal((await sales.get('/api/bullion/shipping-rates/suggest').query({ location_id: bko.id })).status, 403, 'a jewellery user has no bullion invoice rights');
    assert.equal((await manager.get('/api/bullion/shipping-rates/suggest').query({ location_id: bko.id })).status, 403, 'the suggestion is for those who see bullion invoices');
    assert.equal((await manager.get('/api/bullion/shipping-rates')).status, 403);
    assert.equal((await accounts.get('/api/bullion/shipping-rates/suggest').query({ location_id: bko.id, gross_g: '10' })).status, 200, 'an invoice maker reads it');
    const mine = await admin.post('/api/bullion/shipping-rates').send({ location_id: kys.id, party_id: party.id, rate_per_g: '3' });
    assert.equal(mine.status, 201);
    assert.equal((await admin.delete(`/api/bullion/shipping-rates/${mine.body.data.id}`)).status, 204);
    const log = await t.prisma.audit_log.findMany({ where: { table_name: 'bullion_shipping_rate' }, orderBy: { id: 'asc' } });
    assert.ok(log.some((l) => l.action === 'create') && log.some((l) => l.action === 'update') && log.some((l) => l.action === 'delete'));
  });
});
