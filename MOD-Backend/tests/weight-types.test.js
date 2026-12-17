// B21: weight types — a Setup list of names with their weight in grams.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let admin;
let manager;
let accounts;
let sales;

before(async () => {
  t = await setup();
  const bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
});
after(() => t.stop());

describe('weight types', () => {
  test('add several types with their grams; the list is ordered by weight', async () => {
    const oz = await manager.post('/api/weight-types').send({ name: '1 oz', weight_g: '31.1035' });
    assert.equal(oz.status, 201, JSON.stringify(oz.body));
    assert.equal(oz.body.data.weight_g, '31.1035');
    assert.equal((await manager.post('/api/weight-types').send({ name: 'Tola', weight_g: 11.6638 })).status, 201);
    assert.equal((await manager.post('/api/weight-types').send({ name: '1 kg', weight_g: '1000' })).status, 201);
    const rows = (await accounts.get('/api/weight-types')).body.data;
    assert.deepEqual(rows.map((r) => [r.name, r.weight_g]), [['Tola', '11.6638'], ['1 oz', '31.1035'], ['1 kg', '1000']]);
    assert.equal((await accounts.get('/api/weight-types?search=ola')).body.total, 1);
  });

  test('refuses a repeated name (any case), zero or too many decimals', async () => {
    const dup = await manager.post('/api/weight-types').send({ name: 'TOLA', weight_g: '5' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'NAME_EXISTS');
    assert.equal((await manager.post('/api/weight-types').send({ name: 'Zero', weight_g: '0' })).status, 400);
    assert.equal((await manager.post('/api/weight-types').send({ name: 'Fine', weight_g: '1.12345' })).status, 400);
    assert.equal((await manager.post('/api/weight-types').send({ name: ' ', weight_g: '1' })).status, 400);
  });

  test('edit the grams or switch a type off; the audit log keeps it', async () => {
    const id = (await manager.post('/api/weight-types').send({ name: '10 tola', weight_g: '116.638' })).body.data.id;
    const edited = await manager.patch(`/api/weight-types/${id}`).send({ weight_g: '116.6380', is_active: false });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.is_active, false);
    assert.equal((await manager.get('/api/weight-types?status=inactive')).body.total, 1);
    assert.equal((await manager.get('/api/weight-types?status=active')).body.data.some((r) => r.id === id), false);
    assert.equal((await manager.patch(`/api/weight-types/${id}`).send({ name: '1 oz' })).body.error.code, 'NAME_EXISTS');
    assert.equal((await manager.patch('/api/weight-types/99999').send({ name: 'x' })).status, 404);
    const audit = await t.prisma.audit_log.findMany({ where: { table_name: 'weight_type' } });
    assert.ok(audit.some((a) => a.action === 'create') && audit.some((a) => a.action === 'update'));
  });

  test('everyone signed in can see the list; only the Inventory Manager and Admin change it', async () => {
    assert.equal((await sales.get('/api/weight-types')).status, 200);
    assert.equal((await accounts.post('/api/weight-types').send({ name: 'Nope', weight_g: '1' })).status, 403);
    assert.equal((await sales.post('/api/weight-types').send({ name: 'Nope', weight_g: '1' })).status, 403);
    assert.equal((await admin.post('/api/weight-types').send({ name: 'Admin made', weight_g: '2' })).status, 201);
  });
});
