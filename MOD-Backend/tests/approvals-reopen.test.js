import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

// A rejected or sent-back decision can be taken back: the request waits again, with a reason, and the earlier decision
// stays in the history. Who could decide it (or Admin) may do it. Approved decisions cannot be re-opened yet.

let t;
let svc;
let bko;
let admin;
let sales;
let salesManager;
let customer;
let ring;

before(async () => {
  t = await setup();
  svc = await import('../src/modules/shared/approvals/approvals.service.js');
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
});
after(() => t.stop());

/** A delivered sale of one ring and a return of it waiting for the Sales Manager. */
async function pendingReturn() {
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
  const piece = await t.prisma.jewellery_stock.findFirst({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' } });
  const inv = (await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: [{ stock_id: piece.id }] })).body.data;
  await salesManager.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
  const res = await sales.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: inv.items[0].id }] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
const decide = (who, ret, decision, note) => who.post(`/api/approvals/${ret.approval_request.id}/decision`).send({ decision, ...(note && { note }) });
const status = async (ret) => (await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id } })).status;

describe('re-opening a decision', () => {
  test('a rejected return waits again, with the reason; the earlier decision stays in the history; then it can be approved', async () => {
    const ret = await pendingReturn();
    assert.equal((await decide(salesManager, ret, 'reject', 'wrong piece')).status, 200);
    assert.equal(await status(ret), 'rejected');
    let req = (await salesManager.get(`/api/approvals/${ret.approval_request.id}`)).body.data;
    assert.deepEqual([req.status, req.can_reopen, req.can_decide], ['rejected', true, false]);

    assert.equal((await sales.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'I asked again' })).status, 403, 'the requester cannot (it is not theirs to decide)');
    assert.equal((await salesManager.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({})).status, 400, 'a reason is required');
    const res = await salesManager.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'the customer brought the receipt' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    req = res.body.data;
    assert.deepEqual([req.status, req.can_decide, req.can_reopen, req.decided_by ?? null, req.decision_note ?? null], ['pending', true, false, null, null]);
    assert.equal(await status(ret), 'pending');
    const reopened = req.history.find((h) => h.action === 'reopen');
    assert.equal(reopened.changes.note, 'the customer brought the receipt');
    assert.deepEqual([reopened.changes.status.from, reopened.changes.previous_decision.note], ['rejected', 'wrong piece']);
    assert.ok(req.history.some((h) => h.action === 'reject'), 'the rejection is still there');

    assert.equal((await decide(salesManager, ret, 'approve')).status, 200);
    assert.equal(await status(ret), 'approved');
    assert.equal((await t.prisma.jewellery_stock.findFirst({ where: { id: (await t.prisma.jewellery_sale_return_item.findFirst({ where: { sale_return_id: ret.id } })).stock_id } })).status, 'in_stock', 'approving it again works as the first time');
  });

  test('a sent-back request can be re-opened by the approver; Admin may too', async () => {
    const ret = await pendingReturn();
    assert.equal((await decide(salesManager, ret, 'return', 'add the reason')).status, 200);
    assert.equal((await salesManager.get(`/api/approvals/${ret.approval_request.id}`)).body.data.status, 'returned');
    const res = await admin.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'no need to change anything' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.status, 'pending');
  });

  test('only a decided request, and one that can be undone, can be re-opened', async () => {
    const ret = await pendingReturn();
    assert.equal((await salesManager.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'x' })).body.error.code, 'NOT_REOPENABLE', 'still pending');
    // a cancelled request is not a decision either
    await salesManager.post(`/api/jewellery/returns/${ret.id}/cancel`).send({ reason: 'x' });
    assert.equal((await salesManager.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'x' })).body.error.code, 'NOT_REOPENABLE', 'cancelled');
  });

  test('a kind of request whose rejection has effects and no way to undo them yet is refused', async () => {
    svc.registerApprovalHandler('fake_kind', { approve: async () => {}, reject: async () => {}, cancel: async () => {} });
    const maker = await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id });
    const request = await t.prisma.$transaction((tx) =>
      svc.requestApproval(tx, { ...maker, roles: [{ code: 'SALES', module: 'jewellery' }] }, { module: 'jewellery', tableName: 'fake_kind', recordId: 4242, always: 'SALES_MANAGER', locationId: bko.id }),
    );
    assert.ok(request, 'the fake request exists');
    assert.equal((await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'reject', note: 'no' })).status, 200);
    const res = await salesManager.post(`/api/approvals/${request.id}/reopen`).send({ note: 'again' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'REOPEN_NOT_SUPPORTED');
    assert.equal((await salesManager.get(`/api/approvals/${request.id}`)).body.data.can_reopen, false);
  });

  test('an approved decision of a kind with no way to undo it is refused', async () => {
    svc.registerApprovalHandler('fake_kind_b', { approve: async () => {}, reject: async () => {}, cancel: async () => {} });
    const maker = await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id });
    const request = await t.prisma.$transaction((tx) =>
      svc.requestApproval(tx, { ...maker, roles: [{ code: 'SALES', module: 'jewellery' }] }, { module: 'jewellery', tableName: 'fake_kind_b', recordId: 4343, always: 'SALES_MANAGER', locationId: bko.id }),
    );
    assert.equal((await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' })).status, 200);
    assert.equal((await salesManager.post(`/api/approvals/${request.id}/reopen`).send({ note: 'x' })).body.error.code, 'REOPEN_NOT_SUPPORTED');
  });

  test('a second open request on the same record blocks re-opening', async () => {
    const ret = await pendingReturn();
    await decide(salesManager, ret, 'reject', 'no');
    await t.prisma.approval_request.create({ data: { module: 'jewellery', table_name: 'jewellery_sale_return', record_id: ret.id, action: 'create', approver_role_id: (await t.prisma.role.findUnique({ where: { code: 'SALES_MANAGER' } })).id, requested_by: (await t.prisma.user.findFirst()).id, status: 'pending' } });
    assert.equal((await salesManager.post(`/api/approvals/${ret.approval_request.id}/reopen`).send({ note: 'again' })).body.error.code, 'APPROVAL_OPEN');
  });
});

describe('approved returns, old gold and early deliveries can be taken back', () => {
  const reopen = (who, requestId) => who.post(`/api/approvals/${requestId}/reopen`).send({ note: 'taking it back' });

  test('an approved return puts the piece back as sold and waits; approving again brings it back once', async () => {
    const ret = await pendingReturn();
    await decide(salesManager, ret, 'approve');
    const item = await t.prisma.jewellery_sale_return_item.findFirst({ where: { sale_return_id: ret.id } });
    const piece = () => t.prisma.jewellery_stock.findUnique({ where: { id: item.stock_id } });
    assert.equal((await piece()).status, 'in_stock');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'sale_return', source_id: ret.id } }), 1);
    const back = await reopen(salesManager, ret.approval_request.id);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await piece()).status, 'sold');
    assert.equal(await status(ret), 'pending');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'sale_return', source_id: ret.id } }), 0);
    await decide(salesManager, ret, 'approve');
    assert.equal((await piece()).status, 'in_stock');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'sale_return', source_id: ret.id } }), 1);
  });

  test('an approved return cannot be taken back once the piece was sold again', async () => {
    const ret = await pendingReturn();
    await decide(salesManager, ret, 'approve');
    const item = await t.prisma.jewellery_sale_return_item.findFirst({ where: { sale_return_id: ret.id } });
    await t.prisma.jewellery_stock.update({ where: { id: item.stock_id }, data: { status: 'sold' } });
    assert.equal((await salesManager.get(`/api/approvals/${ret.approval_request.id}`)).body.data.can_reopen, false);
    assert.equal((await reopen(salesManager, ret.approval_request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED');
  });

  test('an approved early delivery brings the piece back to the invoice, which waits for delivery again', async () => {
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const piece = await t.prisma.jewellery_stock.findFirst({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' } });
    const inv = (await sales.post('/api/jewellery/invoices').send({ party_id: customer.id, items: [{ stock_id: piece.id }] })).body.data;
    const asked = await sales.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
    assert.equal(asked.body.data.pending, true, JSON.stringify(asked.body));
    const request = await t.prisma.approval_request.findFirst({ where: { table_name: 'jewellery_invoice', record_id: inv.id, status: 'pending' } });
    await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: piece.id } })).status, 'sold');
    const back = await reopen(salesManager, request.id);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: piece.id } })).status, 'reserved');
    assert.equal((await t.prisma.jewellery_invoice.findUnique({ where: { id: inv.id } })).delivery_status, 'pending');
    await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: piece.id } })).status, 'sold');
  });

  test('an approved old gold receipt leaves the lot again and waits; approving again brings it in once', async () => {
    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', old_gold_buy_rate_per_g: '30000', effective_at: '2026-12-02T00:00:00Z' }] });
    const og = (await sales.post('/api/jewellery/old-gold').send({ transaction_type: 'buy', party_id: customer.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '2' }] })).body.data;
    assert.ok(og.approval_request, JSON.stringify(og));
    await salesManager.post(`/api/approvals/${og.approval_request.id}/decision`).send({ decision: 'approve' });
    const lot = async () => t.prisma.jewellery_stock.findFirst({ where: { category_id: (await t.prisma.jewellery_category.findFirst({ where: { code: 'OLDGOLD' } })).id } });
    assert.equal((await lot()).net_weight_g.toString(), '2');
    const back = await reopen(salesManager, og.approval_request.id);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await lot()).net_weight_g.toString(), '0');
    assert.equal((await t.prisma.jewellery_old_gold.findUnique({ where: { id: og.id } })).status, 'pending');
    await salesManager.post(`/api/approvals/${og.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await lot()).net_weight_g.toString(), '2');
  });
});
