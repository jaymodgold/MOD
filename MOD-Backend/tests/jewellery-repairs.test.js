import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let sales;
let salesManager;
let customer;
let supplier;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Workshop' })).body.data;
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
});
after(() => t.stop());

const go = (who, id, step, body = {}) => who.post(`/api/jewellery/repairs/${id}/${step}`).send(body);

describe('jewellery repairs', () => {
  test('in-house: received → in progress → ready (added metal + charge) → delivered with approval', async () => {
    const res = await sales.post('/api/jewellery/repairs').send({ party_id: customer.id, item_description: 'Broken ring', metal: 'gold', purity_name: '18K', problem: 'resize', weight_before_g: '4.5' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const r = res.body.data;
    assert.match(r.repair_no, /^BKO-JRP-\d{4}-00001$/);
    assert.equal(r.status, 'received');
    assert.equal((await go(sales, r.id, 'deliver')).body.error.code, 'REPAIR_STATUS');
    assert.equal((await go(sales, r.id, 'start')).body.data.status, 'in_progress');

    const ready = await go(sales, r.id, 'ready', { weight_after_g: '5', added_metal_g: '0.5', repair_charge: '5000' });
    assert.equal(ready.status, 200, JSON.stringify(ready.body));
    // 0.5 g x 40,000 + 5,000
    assert.deepEqual([ready.body.data.status, ready.body.data.added_metal_amount, ready.body.data.total_amount], ['ready', '20000', '25000']);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'repair', source_id: r.id } });
    assert.equal(row.money_debit.toString(), '25000');

    const d = await go(sales, r.id, 'deliver');
    assert.equal(d.body.data.pending, true, 'unpaid: the Sales Manager approves');
    const request = await t.prisma.approval_request.findFirst({ where: { table_name: 'jewellery_repair', record_id: r.id, status: 'pending' } });
    assert.equal((await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' })).status, 200);
    assert.equal((await sales.get(`/api/jewellery/repairs/${r.id}`)).body.data.status, 'delivered');
    assert.equal((await go(sales, r.id, 'cancel', { reason: 'x' })).body.error.code, 'REPAIR_STATUS');
  });

  test('outside: sent to the supplier; their charge is noted; cancel removes the ledger row', async () => {
    const r = (await salesManager.post('/api/jewellery/repairs').send({ walk_in_name: 'Moussa', item_description: 'Chain', problem: 'clasp' })).body.data;
    assert.equal((await go(salesManager, r.id, 'send', { supplier_party_id: customer.id })).body.error.code, 'BAD_REFERENCE');
    assert.equal((await go(salesManager, r.id, 'send', { supplier_party_id: supplier.id })).body.data.status, 'sent');
    assert.equal((await go(salesManager, r.id, 'ready', { repair_charge: '8000' })).body.error.code, 'SUPPLIER_CHARGE');
    assert.equal((await go(salesManager, r.id, 'ready', { added_metal_g: '1', repair_charge: '8000', supplier_charge: '5000' })).body.error.code, 'RATE_REQUIRED', 'no karat on the piece');
    const ready = (await go(salesManager, r.id, 'ready', { repair_charge: '8000', supplier_charge: '5000' })).body.data;
    assert.deepEqual([ready.total_amount, ready.supplier_charge, ready.repair_type], ['8000', '5000', 'outside']);
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'repair', source_id: r.id } }), 0, 'walk-in');
    const d = (await go(salesManager, r.id, 'deliver')).body.data;
    assert.deepEqual([d.pending, d.repair.status], [false, 'delivered'], "the Sales Manager's own goes at once");

    const r2 = (await sales.post('/api/jewellery/repairs').send({ party_id: customer.id, repair_charge: '3000' })).body.data;
    await go(sales, r2.id, 'ready', {});
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'repair', source_id: r2.id } }), 1);
    assert.equal((await go(sales, r2.id, 'cancel', { reason: 'customer took it back' })).body.data.status, 'cancelled');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'repair', source_id: r2.id } }), 0);
  });
});

describe('a repair delivery decision can be taken back', () => {
  test('an approved early delivery goes back: the repair is ready again, and can be approved again', async () => {
    const r = (await sales.post('/api/jewellery/repairs').send({ party_id: customer.id, item_description: 'Chain', metal: 'gold', purity_name: '18K', problem: 'clasp', weight_before_g: '4' })).body.data;
    await go(sales, r.id, 'start');
    await go(sales, r.id, 'ready', { weight_after_g: '4', repair_charge: '3000' });
    await go(sales, r.id, 'deliver');
    const request = await t.prisma.approval_request.findFirst({ where: { table_name: 'jewellery_repair', record_id: r.id, status: 'pending' } });
    await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await sales.get(`/api/jewellery/repairs/${r.id}`)).body.data.status, 'delivered');
    const back = await salesManager.post(`/api/approvals/${request.id}/reopen`).send({ note: 'the customer has not come' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const again = (await sales.get(`/api/jewellery/repairs/${r.id}`)).body.data;
    assert.equal(again.status, 'ready');
    await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await sales.get(`/api/jewellery/repairs/${r.id}`)).body.data.status, 'delivered');
  });
});
