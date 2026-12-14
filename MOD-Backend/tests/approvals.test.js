import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let svc;
let officeA;
let officeB;
let applied;

before(async () => {
  t = await setup();
  svc = await import('../src/modules/shared/approvals/approvals.service.js');
  officeA = await t.office();
  officeB = await t.office();
});
after(() => t.stop());

beforeEach(() => {
  applied = [];
  svc.clearApprovalHandlers();
  svc.registerApprovalHandler('test_record', {
    approve: async (tx, request) => applied.push(['approve', request.id]),
    reject: async (tx, request) => applied.push(['reject', request.id]),
    cancel: async (tx, request) => applied.push(['cancel', request.id]),
  });
});

// Builds the session-user shape the services expect.
const sessionUser = (u, roles) => ({ ...u, roles: roles.map(([code, module]) => ({ code, module })) });

async function makeRequest(dbUser, roles, opts) {
  return t.prisma.$transaction((tx) =>
    svc.requestApproval(tx, sessionUser(dbUser, roles), {
      module: 'bullion',
      tableName: 'test_record',
      recordId: Math.floor(Math.random() * 1e6),
      action: 'create',
      proposedChanges: { amount: '100.00' },
      ...opts,
    }),
  );
}

describe('approval routing', () => {
  test('Accounts money records go to Finance; Finance needs none', async () => {
    const accounts = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const finance = await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] });
    const req = await makeRequest(accounts, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const role = await t.prisma.role.findUnique({ where: { id: req.approver_role_id } });
    assert.equal(role.code, 'FINANCE_MANAGER');
    assert.equal(req.status, 'pending');
    assert.equal(await makeRequest(finance, [['FINANCE_MANAGER', 'bullion']], { area: 'money' }), null);
  });

  test('one open request per record', async () => {
    const accounts = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const roles = [['ACCOUNTS', 'bullion']];
    await makeRequest(accounts, roles, { area: 'money', recordId: 777 });
    await assert.rejects(() => makeRequest(accounts, roles, { area: 'money', recordId: 777 }), { code: 'APPROVAL_OPEN' });
  });
});

describe('approval inbox and decisions', () => {
  test('Finance sees it, approves it, the handler runs and it is audited', async () => {
    const accounts = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const financeUser = await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] });
    const req = await makeRequest(accounts, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const finance = await t.login(financeUser);

    const inbox = await finance.get('/api/approvals').query({ view: 'inbox' });
    assert.ok(inbox.body.data.some((r) => r.id === req.id));
    assert.ok((await finance.get('/api/approvals/counts')).body.data.inbox >= 1);

    const res = await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'approved');
    assert.equal(res.body.data.decided_by.id, financeUser.id);
    assert.deepEqual(applied, [['approve', req.id]]);
    assert.deepEqual(
      res.body.data.history.map((h) => h.action),
      ['request_approval', 'approve'],
    );

    const again = await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_DECIDED');
  });

  test('a manager of another office, or another module, cannot see or decide', async () => {
    const assistant = await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: officeA.id });
    const req = await makeRequest(assistant, [['INVENTORY_ASSISTANT', 'bullion']], { area: 'stock' });

    const otherOffice = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: officeB.id }));
    const inbox = await otherOffice.get('/api/approvals').query({ view: 'inbox' });
    assert.equal(inbox.body.data.some((r) => r.id === req.id), false);
    assert.equal((await otherOffice.get(`/api/approvals/${req.id}`)).status, 404);
    assert.equal((await otherOffice.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' })).status, 403);

    const jewelleryOnly = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: officeA.id }));
    assert.equal((await jewelleryOnly.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' })).status, 403);

    const sameOffice = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: officeA.id }));
    assert.ok((await sameOffice.get('/api/approvals').query({ view: 'inbox' })).body.data.some((r) => r.id === req.id));
    assert.equal((await sameOffice.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' })).status, 200);
  });

  test('reject needs a reason; the requester sees the result', async () => {
    const accountsUser = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const req = await makeRequest(accountsUser, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'all']] }));

    const noReason = await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'reject' });
    assert.equal(noReason.status, 400);
    const ok = await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'reject', note: 'Wrong amount' });
    assert.equal(ok.body.data.status, 'rejected');
    assert.deepEqual(applied, [['reject', req.id]]);

    const accounts = await t.login(accountsUser);
    const mine = await accounts.get('/api/approvals').query({ view: 'mine' });
    const row = mine.body.data.find((r) => r.id === req.id);
    assert.equal(row.status, 'rejected');
    assert.equal(row.decision_note, 'Wrong amount');
  });

  test('send back, then the requester resubmits', async () => {
    const accountsUser = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const req = await makeRequest(accountsUser, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
    const accounts = await t.login(accountsUser);

    const back = await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'return', note: 'Attach receipt' });
    assert.equal(back.body.data.status, 'returned');
    assert.equal((await accounts.get('/api/approvals/counts')).body.data.returned, 1);

    const re = await accounts.post(`/api/approvals/${req.id}/resubmit`).send({ proposed_changes: { amount: '90.00' } });
    assert.equal(re.status, 200);
    assert.equal(re.body.data.status, 'pending');
    assert.deepEqual(re.body.data.proposed_changes, { amount: '90.00' });
    assert.equal(re.body.data.decision_note, null);
  });

  test('nobody decides their own request, not even Admin', async () => {
    const adminUser = await t.user({ roles: [['ADMIN', 'all']] });
    const req = await makeRequest(adminUser, [['ADMIN', 'all']], { always: 'FINANCE_MANAGER' });
    const admin = await t.login(adminUser);
    const res = await admin.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    assert.equal(res.status, 403);
    const other = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
    assert.equal((await other.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' })).status, 200);
  });

  test('bulk approve reports each request', async () => {
    const accounts = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const r1 = await makeRequest(accounts, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const r2 = await makeRequest(accounts, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
    await finance.post(`/api/approvals/${r2.id}/decision`).send({ decision: 'approve' });

    const res = await finance.post('/api/approvals/bulk-approve').send({ ids: [r1.id, r2.id] });
    assert.deepEqual(
      res.body.data.map((x) => [x.id, x.ok]),
      [
        [r1.id, true],
        [r2.id, false],
      ],
    );
    assert.equal(res.body.data[1].code, 'ALREADY_DECIDED');
  });

  test('the requester can cancel; history lists decided requests', async () => {
    const accountsUser = await t.user({ roles: [['ACCOUNTS', 'bullion']] });
    const req = await makeRequest(accountsUser, [['ACCOUNTS', 'bullion']], { area: 'money' });
    const accounts = await t.login(accountsUser);
    const res = await accounts.post(`/api/approvals/${req.id}/cancel`).send({});
    assert.equal(res.body.data.status, 'cancelled');
    assert.deepEqual(applied, [['cancel', req.id]]);
    const history = await accounts.get('/api/approvals').query({ view: 'history' });
    assert.ok(history.body.data.some((r) => r.id === req.id));
    // Someone else cannot cancel it.
    const other = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
    const req2 = await makeRequest(accountsUser, [['ACCOUNTS', 'bullion']], { area: 'money' });
    assert.equal((await other.post(`/api/approvals/${req2.id}/cancel`).send({})).status, 404);
  });

  test('audit log lists approval actions for Admin', async () => {
    const admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
    const res = await admin.get('/api/audit').query({ table_name: 'approval_request' });
    assert.equal(res.status, 200);
    assert.ok(res.body.total > 0);
    assert.equal(typeof res.body.data[0].id, 'string');
  });
});
