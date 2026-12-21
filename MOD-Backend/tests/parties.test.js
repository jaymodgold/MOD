import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let office;
let dep;
let admin;

before(async () => {
  t = await setup();
  office = await t.office();
  dep = await t.department(office.id);
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
});
after(() => t.stop());

const party = (extra = {}) => ({
  party_type: 'supplier',
  entity_type: 'company',
  name: `Sahel Mining ${Math.floor(Math.random() * 1e6)}`,
  phone: `+223 ${Math.floor(Math.random() * 1e8)}`,
  ...extra,
});

describe('agents', () => {
  test('Accounts adds an agent with an automatic code, no approval', async () => {
    const accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
    const res = await accounts
      .post('/api/agents')
      .send({ name: 'Moussa Traoré', commission_per_gram: '0.5', commission_per_invoice: 2500, commission_currency: 'xof' });
    assert.equal(res.status, 201);
    assert.match(res.body.data.agent_code, /^AG-\d{4}$/);
    assert.equal(res.body.data.commission_per_gram, '0.5');
    assert.equal(res.body.data.commission_currency, 'XOF');
    const second = await accounts.post('/api/agents').send({ name: 'Second' });
    assert.notEqual(second.body.data.agent_code, res.body.data.agent_code);
  });

  test('commission needs a currency and cannot be negative or too precise', async () => {
    const r1 = await admin.post('/api/agents').send({ name: 'A', commission_per_gram: '1' });
    assert.equal(r1.status, 400);
    const r2 = await admin.post('/api/agents').send({ name: 'A', commission_per_gram: '-1', commission_currency: 'XOF' });
    assert.equal(r2.status, 400);
    const r3 = await admin.post('/api/agents').send({ name: 'A', commission_per_invoice: '1.234', commission_currency: 'XOF' });
    assert.equal(r3.status, 400);
    const ok = await admin.post('/api/agents').send({ name: 'A' });
    const edit = await admin.patch(`/api/agents/${ok.body.data.id}`).send({ commission_per_gram: '0.25' });
    assert.equal(edit.body.error.code, 'COMMISSION_CURRENCY');
  });

  test('only Accounts, Finance and Admin manage agents; everyone reads them', async () => {
    const im = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id }));
    assert.equal((await im.post('/api/agents').send({ name: 'X' })).status, 403);
    assert.equal((await im.get('/api/agents')).status, 200);
  });
});

describe('suppliers/customers', () => {
  test('Admin\'s new supplier is approved at once with an automatic code', async () => {
    const res = await admin.post('/api/parties').send(party());
    assert.equal(res.status, 201);
    assert.match(res.body.data.party_code, /^P-\d{5}$/);
    assert.equal(res.body.data.approval_status, 'approved');
    assert.equal(res.body.data.approval_request, null);
  });

  test('Accounts\' new supplier waits for Finance and is usable meanwhile; approval marks it approved', async () => {
    const accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
    const res = await accounts.post('/api/parties').send(party());
    assert.equal(res.body.data.approval_status, 'pending');
    assert.equal(res.body.data.is_active, true);
    const requestId = res.body.data.approval_request.id;

    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
    const inbox = await finance.get('/api/approvals').query({ view: 'inbox' });
    const row = inbox.body.data.find((r) => r.id === requestId);
    assert.equal(row.module, 'shared');
    assert.equal(row.table_name, 'party');

    await finance.post(`/api/approvals/${requestId}/decision`).send({ decision: 'approve' });
    const after = await accounts.get(`/api/parties/${res.body.data.id}`);
    assert.equal(after.body.data.approval_status, 'approved');
    assert.equal(after.body.data.approval_request, null);
  });

  test('rejection deactivates it and it cannot be reactivated', async () => {
    const assistantUser = await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: office.id });
    const assistant = await t.login(assistantUser);
    const res = await assistant.post('/api/parties').send(party());
    assert.equal(res.body.data.approval_status, 'pending');

    const manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id }));
    const id = res.body.data.approval_request.id;
    await manager.post(`/api/approvals/${id}/decision`).send({ decision: 'reject', note: 'Duplicate' });

    const after = await admin.get(`/api/parties/${res.body.data.id}`);
    assert.equal(after.body.data.approval_status, 'rejected');
    assert.equal(after.body.data.is_active, false);
    const reactivate = await admin.patch(`/api/parties/${res.body.data.id}`).send({ is_active: true });
    assert.equal(reactivate.body.error.code, 'PARTY_REJECTED');
  });

  test('a rejected party can be re-opened: it waits again, active, and can then be approved', async () => {
    const assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: office.id }));
    const res = await assistant.post('/api/parties').send(party());
    const manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id }));
    const id = res.body.data.approval_request.id;
    await manager.post(`/api/approvals/${id}/decision`).send({ decision: 'reject', note: 'Duplicate' });
    assert.equal((await admin.get(`/api/parties/${res.body.data.id}`)).body.data.is_active, false);
    const back = await manager.post(`/api/approvals/${id}/reopen`).send({ note: 'It is not a duplicate' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const mid = (await admin.get(`/api/parties/${res.body.data.id}`)).body.data;
    assert.deepEqual([mid.approval_status, mid.is_active], ['pending', true]);
    await manager.post(`/api/approvals/${id}/decision`).send({ decision: 'approve' });
    assert.equal((await admin.get(`/api/parties/${res.body.data.id}`)).body.data.approval_status, 'approved');
  });

  test('managers\' new records need no approval', async () => {
    const im = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id }));
    const res = await im.post('/api/parties').send(party());
    assert.equal(res.body.data.approval_status, 'approved');
  });

  test('Sales see and add customers only; their requests go to their Sales Manager', async () => {
    const supplier = (await admin.post('/api/parties').send(party({ party_type: 'supplier' }))).body.data;
    const sales = await t.login(
      await t.user({ roles: [['SALES', 'jewellery']], location_id: office.id, department_id: dep.id }),
    );
    const denied = await sales.post('/api/parties').send(party({ party_type: 'supplier' }));
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'CUSTOMERS_ONLY');

    const customer = await sales.post('/api/parties').send(party({ party_type: 'customer', entity_type: 'individual' }));
    assert.equal(customer.status, 201);
    assert.equal(customer.body.data.approval_status, 'pending');

    const list = await sales.get('/api/parties').query({ page_size: 200 });
    assert.ok(list.body.data.every((p) => p.party_type !== 'supplier'));
    assert.equal((await sales.get(`/api/parties/${supplier.id}`)).status, 404);
    assert.equal((await sales.patch(`/api/parties/${customer.body.data.id}`).send({ party_type: 'supplier' })).status, 403);

    const sm = await t.login(
      await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: office.id, department_id: dep.id }),
    );
    const inbox = await sm.get('/api/approvals').query({ view: 'inbox' });
    assert.ok(inbox.body.data.some((r) => r.id === customer.body.data.approval_request.id));
  });

  test('same name or phone warns but still saves', async () => {
    const first = (await admin.post('/api/parties').send(party({ name: 'Kati Gold', phone: '+22370000001' }))).body.data;
    const check = await admin.get('/api/parties/duplicates').query({ name: 'kati gold' });
    assert.ok(check.body.data.some((p) => p.id === first.id));

    const again = await admin.post('/api/parties').send(party({ name: 'Other name', phone: '+22370000001' }));
    assert.equal(again.status, 201);
    assert.ok(again.body.data.possible_duplicates.some((p) => p.id === first.id));
    const excluded = await admin.get('/api/parties/duplicates').query({ name: 'Kati Gold', exclude_id: first.id });
    assert.equal(excluded.body.data.some((p) => p.id === first.id), false);
  });

  test('only active agents can be linked; filters work', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Broker' })).body.data;
    const linked = await admin.post('/api/parties').send(party({ agent_id: agent.id }));
    assert.equal(linked.body.data.agent.id, agent.id);
    const byAgent = await admin.get('/api/parties').query({ agent_id: agent.id });
    assert.deepEqual(byAgent.body.data.map((p) => p.id), [linked.body.data.id]);

    // "Suppliers" and "Customers" include parties that are both; entity filter.
    const both = (await admin.post('/api/parties').send(party({ name: 'Both Ways SARL', party_type: 'both', entity_type: 'company' }))).body.data;
    const ids = async (q) => (await admin.get('/api/parties').query({ page_size: 200, ...q })).body.data.map((p) => p.id);
    assert.ok((await ids({ party_type: 'supplier' })).includes(both.id));
    assert.ok((await ids({ party_type: 'customer' })).includes(both.id));
    assert.ok(!(await ids({ entity_type: 'individual' })).includes(both.id));
    assert.ok((await ids({ entity_type: 'company' })).includes(both.id));

    await admin.patch(`/api/agents/${agent.id}`).send({ is_active: false });
    const refused = await admin.post('/api/parties').send(party({ agent_id: agent.id }));
    assert.equal(refused.body.error.code, 'AGENT_INACTIVE');
  });

  test('edits apply at once and are audited', async () => {
    const p = (await admin.post('/api/parties').send(party())).body.data;
    const res = await admin.patch(`/api/parties/${p.id}`).send({ city: 'Sikasso' });
    assert.equal(res.body.data.city, 'Sikasso');
    const log = await t.prisma.audit_log.findFirst({ where: { table_name: 'party', record_id: p.id, action: 'update' } });
    assert.deepEqual(log.changes.city, { from: null, to: 'Sikasso' });
  });
});

describe('an approved party can be taken back', () => {
  test('an approved party waits again and can be approved again', async () => {
    const assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: office.id }));
    const res = await assistant.post('/api/parties').send(party());
    const manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: office.id }));
    const id = res.body.data.approval_request.id;
    await manager.post(`/api/approvals/${id}/decision`).send({ decision: 'approve' });
    assert.equal((await admin.get(`/api/parties/${res.body.data.id}`)).body.data.approval_status, 'approved');
    const back = await manager.post(`/api/approvals/${id}/reopen`).send({ note: 'check the details' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await admin.get(`/api/parties/${res.body.data.id}`)).body.data.approval_status, 'pending');
    await manager.post(`/api/approvals/${id}/decision`).send({ decision: 'approve' });
    assert.equal((await admin.get(`/api/parties/${res.body.data.id}`)).body.data.approval_status, 'approved');
  });
});
