import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AREAS,
  canDecide,
  permissionsFor,
  resolveApprover,
  ROLES,
  scopeFor,
} from '../src/permissions/permissions.js';
import { setup } from './helpers.js';

const as = (...roles) => ({ id: 1, location_id: 10, department_id: 20, roles: roles.map(([code, module]) => ({ code, module })) });

describe('permission rules (unit)', () => {
  test('approval routing follows the line manager', () => {
    assert.equal(resolveApprover(as(['ACCOUNTS', 'bullion']), 'bullion', { area: AREAS.MONEY }), ROLES.FINANCE_MANAGER);
    assert.equal(resolveApprover(as(['FINANCE_MANAGER', 'bullion']), 'bullion', { area: AREAS.MONEY }), null);
    assert.equal(
      resolveApprover(as(['INVENTORY_ASSISTANT', 'jewellery']), 'jewellery', { area: AREAS.STOCK }),
      ROLES.INVENTORY_MANAGER,
    );
    assert.equal(resolveApprover(as(['SALES', 'jewellery']), 'jewellery', { area: AREAS.SALES }), ROLES.SALES_MANAGER);
    assert.equal(resolveApprover(as(['ADMIN', 'all']), 'bullion', { area: AREAS.MONEY }), null);
  });

  test('a manager outside their own area still needs approval', () => {
    assert.equal(
      resolveApprover(as(['INVENTORY_MANAGER', 'bullion']), 'bullion', { area: AREAS.MONEY }),
      ROLES.FINANCE_MANAGER,
    );
  });

  test('new suppliers/customers go to the creator\'s line manager', () => {
    assert.equal(resolveApprover(as(['ACCOUNTS', 'bullion']), 'shared', { area: AREAS.MASTER }), ROLES.FINANCE_MANAGER);
    assert.equal(resolveApprover(as(['SALES', 'jewellery']), 'shared', { area: AREAS.MASTER }), ROLES.SALES_MANAGER);
    assert.equal(resolveApprover(as(['INVENTORY_MANAGER', 'bullion']), 'shared', { area: AREAS.MASTER }), null);
  });

  test('a fixed approver applies even to Admin (daily swap charges)', () => {
    assert.equal(resolveApprover(as(['ADMIN', 'all']), 'bullion', { always: ROLES.FINANCE_MANAGER }), ROLES.FINANCE_MANAGER);
  });

  test('roles count only in their module', () => {
    const u = as(['SALES', 'jewellery']);
    assert.deepEqual(permissionsFor(u, 'bullion'), []);
    assert.ok(permissionsFor(u, 'jewellery').includes('approvals.view'));
  });

  test('scope: all, own office or own department', () => {
    assert.equal(scopeFor(as(['ACCOUNTS', 'bullion']), 'bullion').type, 'all');
    assert.deepEqual(scopeFor(as(['INVENTORY_ASSISTANT', 'bullion']), 'bullion'), { type: 'location', locationId: 10 });
    assert.equal(scopeFor(as(['SALES_MANAGER', 'jewellery']), 'jewellery').type, 'department');
    assert.equal(scopeFor(as(['SALES', 'jewellery'], ['ACCOUNTS', 'jewellery']), 'jewellery').type, 'all');
  });

  test('office limits on deciding', () => {
    const im = as(['INVENTORY_MANAGER', 'bullion']);
    const base = { requested_by: 2, module: 'bullion' };
    assert.equal(canDecide(im, { ...base, location_id: 10 }, ROLES.INVENTORY_MANAGER), true);
    assert.equal(canDecide(im, { ...base, location_id: 11 }, ROLES.INVENTORY_MANAGER), false);
    assert.equal(canDecide(im, { ...base, location_id: 10, module: 'jewellery' }, ROLES.INVENTORY_MANAGER), false);
    const sm = as(['SALES_MANAGER', 'jewellery']);
    assert.equal(canDecide(sm, { ...base, module: 'jewellery', department_id: 21 }, ROLES.SALES_MANAGER), false);
    assert.equal(canDecide(as(['ADMIN', 'all']), { ...base, requested_by: 1 }, ROLES.FINANCE_MANAGER), false);
  });
});

describe('permissions through the API', () => {
  let t;
  before(async () => {
    t = await setup();
  });
  after(() => t.stop());

  test('only Admin manages users, roles, offices and departments', async () => {
    const office = await t.office();
    const accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'all']] }));
    const admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));

    assert.equal((await accounts.get('/api/users')).status, 403);
    assert.equal((await accounts.get('/api/roles')).status, 403);
    assert.equal((await accounts.get('/api/audit')).status, 403);
    assert.equal((await accounts.post('/api/locations').send({ code: 'X', name: 'X', currency_code: 'XOF' })).status, 403);
    assert.equal((await accounts.patch(`/api/locations/${office.id}`).send({ name: 'Y' })).status, 403);
    assert.equal((await accounts.get('/api/locations')).status, 200, 'everyone may read offices');

    assert.equal((await admin.get('/api/users')).status, 200);
    assert.equal((await admin.get('/api/audit')).status, 200);
    assert.equal((await admin.post('/api/locations').send({ code: 'NEW', name: 'New', currency_code: 'xof' })).status, 201);
  });

  test('a jewellery-only role is refused in bullion', async () => {
    const office = await t.office();
    const dep = await t.department(office.id);
    const sales = await t.login(
      await t.user({ roles: [['SALES', 'jewellery']], location_id: office.id, department_id: dep.id }),
    );
    assert.equal((await sales.get('/api/approvals').set('X-Module', 'jewellery')).status, 200);
    assert.equal((await sales.get('/api/approvals').set('X-Module', 'bullion')).status, 403);
  });

  test('/me gives the menu permissions for each module', async () => {
    const office = await t.office();
    const agent = await t.login(
      await t.user({ roles: [['INVENTORY_MANAGER', 'bullion'], ['ACCOUNTS', 'jewellery']], location_id: office.id }),
    );
    const { user } = (await agent.get('/api/auth/me')).body;
    assert.deepEqual(user.modules, ['bullion', 'jewellery']);
    assert.deepEqual(user.access.bullion.roles, ['INVENTORY_MANAGER']);
    assert.equal(user.access.bullion.scope.type, 'location');
    assert.equal(user.access.jewellery.scope.type, 'all');
    assert.equal(user.access.bullion.permissions.includes('users.manage'), false);
    assert.equal(user.location.id, office.id);
  });

  test('Admin sees every permission in both modules', async () => {
    const agent = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
    const { user } = (await agent.get('/api/auth/me')).body;
    for (const m of ['bullion', 'jewellery']) {
      assert.ok(user.access[m].permissions.includes('users.manage'));
      assert.ok(user.access[m].permissions.includes('setup.manage'));
      assert.ok(user.access[m].permissions.includes('audit.view'));
    }
  });
});
