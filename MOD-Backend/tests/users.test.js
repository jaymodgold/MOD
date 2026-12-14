import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, setup } from './helpers.js';

let t;
let admin;
let adminUser;
let office;
let otherOffice;
let dep;

before(async () => {
  t = await setup();
  adminUser = await t.user({ roles: [['ADMIN', 'all']] });
  admin = await t.login(adminUser);
  office = await t.office();
  otherOffice = await t.office();
  dep = await t.department(office.id);
});
after(() => t.stop());

const newUser = (extra = {}) => ({
  first_name: 'Awa',
  last_name: 'Diallo',
  username: `awa${Math.floor(Math.random() * 1e6)}`,
  temporary_password: 'Temp1234',
  roles: [{ role_code: 'ACCOUNTS', module: 'bullion' }],
  ...extra,
});

describe('users', () => {
  test('Admin creates a user who must change the password', async () => {
    const res = await admin.post('/api/users').send(newUser({ location_id: office.id }));
    assert.equal(res.status, 201);
    assert.equal(res.body.data.must_change_password, true);
    assert.equal(res.body.data.roles[0].role_code, 'ACCOUNTS');
    assert.equal(res.body.data.location.id, office.id);
    assert.equal('password_hash' in res.body.data, false);

    const audit = await t.prisma.audit_log.findFirst({ where: { table_name: 'user', record_id: res.body.data.id, action: 'create' } });
    assert.ok(audit);
    assert.equal(audit.user_id, adminUser.id);
    assert.equal(JSON.stringify(audit.changes).includes('Temp1234'), false);
  });

  test('duplicate usernames are refused', async () => {
    const body = newUser();
    assert.equal((await admin.post('/api/users').send(body)).status, 201);
    const again = await admin.post('/api/users').send(body);
    assert.equal(again.status, 409);
  });

  test('role rules: office, department and jewellery-only roles', async () => {
    const im = await admin.post('/api/users').send(newUser({ roles: [{ role_code: 'INVENTORY_MANAGER', module: 'bullion' }] }));
    assert.equal(im.body.error.code, 'ROLE_NEEDS_OFFICE');

    const sales = await admin
      .post('/api/users')
      .send(newUser({ location_id: office.id, roles: [{ role_code: 'SALES', module: 'jewellery' }] }));
    assert.equal(sales.body.error.code, 'ROLE_NEEDS_DEPARTMENT');

    const bullionSales = await admin.post('/api/users').send(
      newUser({ location_id: office.id, department_id: dep.id, roles: [{ role_code: 'SALES', module: 'bullion' }] }),
    );
    assert.equal(bullionSales.body.error.code, 'ROLE_MODULE');

    const mismatch = await admin.post('/api/users').send(newUser({ location_id: otherOffice.id, department_id: dep.id }));
    assert.equal(mismatch.body.error.code, 'DEPARTMENT_OFFICE_MISMATCH');

    const ok = await admin.post('/api/users').send(
      newUser({ location_id: office.id, department_id: dep.id, roles: [{ role_code: 'SALES', module: 'jewellery' }] }),
    );
    assert.equal(ok.status, 201);
  });

  test('changing roles keeps the old role as history and ends sessions', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const session = await t.login(u);
    const res = await admin.put(`/api/users/${u.id}/roles`).send({
      roles: [{ role_code: 'FINANCE_MANAGER', module: 'all' }],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.roles.map((r) => r.role_code), ['FINANCE_MANAGER']);

    const rows = await t.prisma.user_role.findMany({ where: { user_id: u.id }, orderBy: { id: 'asc' } });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].is_active, false);
    assert.ok(rows[0].revoked_at);
    assert.equal(rows[0].revoked_by, adminUser.id);
    assert.equal((await session.get('/api/auth/me')).status, 401);
  });

  test('moving a user out of the office their role needs is refused', async () => {
    const u = await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id });
    const res = await admin.patch(`/api/users/${u.id}`).send({ location_id: null });
    assert.equal(res.body.error.code, 'ROLE_NEEDS_OFFICE');
  });

  test('reset password forces a change and ends sessions', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const session = await t.login(u);
    assert.equal((await admin.post(`/api/users/${u.id}/reset-password`).send({ temporary_password: 'Reset1234' })).status, 204);
    assert.equal((await session.get('/api/auth/me')).status, 401);
    const again = await t.login(u, 'Reset1234');
    assert.equal((await again.get('/api/auth/me')).body.user.mustChangePassword, true);
    assert.equal((await again.get('/api/locations')).status, 403);
  });

  test('deactivating a user ends their session; Admin cannot deactivate themself', async () => {
    const u = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const session = await t.login(u);
    assert.equal((await admin.patch(`/api/users/${u.id}`).send({ is_active: false })).status, 200);
    assert.equal((await session.get('/api/auth/me')).status, 401);

    const self = await admin.patch(`/api/users/${adminUser.id}`).send({ is_active: false });
    assert.equal(self.body.error.code, 'SELF_DEACTIVATE');
    const selfRole = await admin.put(`/api/users/${adminUser.id}/roles`).send({ roles: [{ role_code: 'ACCOUNTS', module: 'all' }] });
    assert.equal(selfRole.body.error.code, 'SELF_ADMIN');
  });

  test('search and filters', async () => {
    await admin.post('/api/users').send(newUser({ first_name: 'Zeinab', location_id: otherOffice.id }));
    const found = await admin.get('/api/users').query({ search: 'zein' });
    assert.ok(found.body.data.every((u) => u.first_name === 'Zeinab'));
    const byOffice = await admin.get('/api/users').query({ location_id: otherOffice.id });
    assert.ok(byOffice.body.data.length >= 1);
    assert.ok(byOffice.body.data.every((u) => u.location_id === otherOffice.id));
  });

  test('validation errors list the fields', async () => {
    const res = await admin.post('/api/users').send({ username: 'x', temporary_password: PASSWORD });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION');
    assert.ok(res.body.error.fields.some((f) => f.path === 'first_name'));
  });
});

describe('offices and departments', () => {
  test('create, update and audit an office', async () => {
    const res = await admin.post('/api/locations').send({ code: 'bko', name: 'Bamako', currency_code: 'xof' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.code, 'BKO');
    assert.equal(res.body.data.currency_code, 'XOF');
    const upd = await admin.patch(`/api/locations/${res.body.data.id}`).send({ city: 'Bamako', bullion_inventory_only: true });
    assert.equal(upd.body.data.bullion_inventory_only, true);
    const log = await t.prisma.audit_log.findFirst({ where: { table_name: 'location', record_id: res.body.data.id, action: 'update' } });
    assert.deepEqual(log.changes.bullion_inventory_only, { from: false, to: true });
  });

  test('department codes are unique per office', async () => {
    const a = await admin.post('/api/departments').send({ location_id: office.id, code: 'gold', name: 'Gold' });
    assert.equal(a.status, 201);
    const b = await admin.post('/api/departments').send({ location_id: office.id, code: 'GOLD', name: 'Gold 2' });
    assert.equal(b.status, 409);
    const c = await admin.post('/api/departments').send({ location_id: otherOffice.id, code: 'GOLD', name: 'Gold' });
    assert.equal(c.status, 201);
    const list = await admin.get('/api/departments').query({ location_id: office.id });
    assert.ok(list.body.data.every((d) => d.location_id === office.id));
  });
});
