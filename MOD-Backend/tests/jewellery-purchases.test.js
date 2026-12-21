import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { D } from '../src/utils/weights.js';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let finance;
let invManager;
let sales;
let supplier;
let ring;
let chain;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  invManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: bko.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Jewel Supplier' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
});
after(() => t.stop());

const ringLine = (extra) => ({ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '5', making_charge_type: 'per_gram', making_charge_value: '2000', ...extra });
const chainLine = (extra) => ({ category_id: chain.id, purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 10, ...extra });
const buy = (who, body) => who.post('/api/jewellery/purchases').send({ location_id: bko.id, party_id: supplier.id, metal: 'gold', ...body });
const decide = async (who, requestId, decision = 'approve') => {
  const res = await who.post(`/api/approvals/${requestId}/decision`).send({ decision, note: 'ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};
const ledger = (id) => t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'purchase', source_id: id } });

describe('jewellery purchases', () => {
  test('a money purchase is priced per fine gram; Finance approval creates stock and ledger', async () => {
    const res = await buy(accounts, { settlement_type: 'money', items: [ringLine({ rate_per_g: '50000' }), chainLine({ rate_per_g: '50000' })] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.match(p.purchase_no, /^BKO-JP-\d{4}-00001$/);
    // ring: fine 3.75 x 50,000 = 187,500 + making 5 x 2,000 = 10,000
    // chain: fine 91.6 x 50,000 = 4,580,000 + making (category) 100 x 1,500 = 150,000
    assert.deepEqual(p.items.map((i) => [i.fine_weight_g, i.making_amount, i.amount]), [['3.75', '10000', '197500'], ['91.6', '150000', '4730000']]);
    assert.deepEqual([p.metal_amount, p.making_amount, p.total_amount, p.status], ['4767500', '160000', '4927500', 'draft']);
    assert.ok(p.approval_request);
    assert.equal(await t.prisma.jewellery_stock.count(), 0, 'nothing before approval');
    assert.equal((await accounts.post(`/api/approvals/${p.approval_request.id}/decision`).send({ decision: 'approve' })).status, 403);

    await decide(finance, p.approval_request.id);
    const after = (await accounts.get(`/api/jewellery/purchases/${p.id}`)).body.data;
    assert.equal(after.status, 'approved');
    assert.equal(after.items[0].jewellery_stock.tag_no, 'BKO-RING-00001');
    const piece = await t.prisma.jewellery_stock.findUnique({ where: { tag_no: 'BKO-RING-00001' } });
    assert.deepEqual([piece.cost_amount.toString(), piece.supplier_party_id], ['197500', supplier.id]);
    const lot = await t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id } });
    assert.deepEqual([lot.net_weight_g.toString(), lot.cost_amount.toString(), lot.quantity], ['100', '4730000', 10]);
    const rows = await ledger(p.id);
    assert.deepEqual(rows.map((r) => [r.money_credit?.toString(), r.metal_credit_g]), [['4927500', null]], 'we owe the supplier');
  });

  test('metal and unfixed purchases owe fine grams plus making in money', async () => {
    assert.equal((await buy(accounts, { settlement_type: 'unfixed', items: [ringLine({ rate_per_g: '1' })] })).body.error.code, 'NO_RATE');
    assert.equal((await buy(accounts, { settlement_type: 'money', items: [ringLine()] })).body.error.code, 'RATE_REQUIRED');
    assert.equal((await buy(sales, { settlement_type: 'metal', items: [ringLine()] })).status, 403);

    const res = await buy(invManager, { settlement_type: 'unfixed', items: [chainLine({ making_charge_value: null }), ringLine()] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.deepEqual([p.total_fine_weight_g, p.making_amount, p.total_amount, p.fixing_status, p.fixed_weight_g], ['95.35', '10000', '10000', 'unfixed', '0']);
    await decide(finance, p.approval_request.id);
    const [row] = await ledger(p.id);
    assert.deepEqual([row.metal, row.metal_credit_g.toString(), row.money_credit.toString()], ['gold', '95.35', '10000']);
  });

  test('a rejected draft is edited and sent again', async () => {
    const p = (await buy(accounts, { settlement_type: 'metal', items: [ringLine()] })).body.data;
    assert.equal((await accounts.put(`/api/jewellery/purchases/${p.id}`).send({ party_id: supplier.id, items: [ringLine()] })).body.error.code, 'APPROVAL_OPEN');
    await decide(finance, p.approval_request.id, 'reject');
    assert.equal((await accounts.get(`/api/jewellery/purchases/${p.id}`)).body.data.status, 'draft');
    const edit = await accounts.put(`/api/jewellery/purchases/${p.id}`).send({ party_id: supplier.id, items: [ringLine({ net_weight_g: '6' })] });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.data.total_net_weight_g, '6');
    await decide(finance, edit.body.data.approval_request.id);
    assert.equal((await accounts.get(`/api/jewellery/purchases/${p.id}`)).body.data.status, 'approved');
  });

  test('an approved purchase is cancelled with Finance only while its stock is untouched', async () => {
    const p = (await buy(accounts, { settlement_type: 'money', items: [ringLine({ rate_per_g: '50000' }), chainLine({ rate_per_g: '50000', net_weight_g: '10', quantity: 1 })] })).body.data;
    await decide(finance, p.approval_request.id);
    const lotBefore = await t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, status: 'in_stock' } });

    const res = await accounts.post(`/api/jewellery/purchases/${p.id}/cancel`).send({ reason: 'wrong supplier' });
    assert.equal(res.body.data.pending, true);
    await decide(finance, res.body.data.purchase.approval_request.id);
    const after = (await accounts.get(`/api/jewellery/purchases/${p.id}`)).body.data;
    assert.equal(after.status, 'cancelled');
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: after.items[0].jewellery_stock.id } })).status, 'returned');
    const lotAfter = await t.prisma.jewellery_stock.findUnique({ where: { id: lotBefore.id } });
    assert.equal(lotAfter.net_weight_g.toString(), D(lotBefore.net_weight_g).minus(10).toString());
    assert.equal((await ledger(p.id)).length, 0);

    // Moved stock: no cancel.
    const p2 = (await buy(accounts, { settlement_type: 'money', items: [ringLine({ rate_per_g: '50000' })] })).body.data;
    await decide(finance, p2.approval_request.id);
    const stockId = (await accounts.get(`/api/jewellery/purchases/${p2.id}`)).body.data.items[0].jewellery_stock.id;
    await admin.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: stockId }], to_location_id: kys.id });
    assert.equal((await finance.post(`/api/jewellery/purchases/${p2.id}/cancel`).send({ reason: 'x' })).body.error.code, 'STOCK_MOVED');

    // A draft is cancelled at once.
    const d = (await buy(accounts, { settlement_type: 'metal', items: [ringLine()] })).body.data;
    const c = await accounts.post(`/api/jewellery/purchases/${d.id}/cancel`).send({ reason: 'not needed' });
    assert.deepEqual([c.body.data.pending, c.body.data.purchase.status], [false, 'cancelled']);
  });
});

describe('a purchase approval can be taken back', () => {
  test('an approved purchase goes back to a draft: its stock goes back to the supplier and the ledger entry is gone; approving again brings it in once', async () => {
    const res = await buy(accounts, { settlement_type: 'money', items: [chainLine({ rate_per_g: '50000' })] });
    const p = res.body.data;
    await decide(finance, p.approval_request.id);
    const lotOf = async () => (await t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, tag_no: null } }));
    const before = D((await lotOf()).net_weight_g).toString();
    assert.equal((await ledger(p.id)).length, 1);
    const back = await finance.post(`/api/approvals/${p.approval_request.id}/reopen`).send({ note: 'wrong supplier' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await t.prisma.jewellery_purchase.findUnique({ where: { id: p.id } })).status, 'draft');
    assert.equal((await ledger(p.id)).length, 0);
    assert.equal(D((await lotOf()).net_weight_g).toString(), String(Number(before) - 100), 'the 100 g went back');
    await decide(finance, p.approval_request.id);
    assert.equal(D((await lotOf()).net_weight_g).toString(), before, 'in once, not twice');
    assert.equal((await ledger(p.id)).length, 1);
  });

  test('not when its stock was sold or moved since, or it has payments', async () => {
    const p = (await buy(accounts, { settlement_type: 'money', items: [ringLine({ rate_per_g: '50000' })] })).body.data;
    await decide(finance, p.approval_request.id);
    const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null }, status: 'in_stock' }, orderBy: { id: 'desc' } });
    await t.prisma.jewellery_stock.update({ where: { id: piece.id }, data: { status: 'sold' } });
    assert.equal((await finance.get(`/api/approvals/${p.approval_request.id}`)).body.data.can_reopen, false);
    assert.equal((await finance.post(`/api/approvals/${p.approval_request.id}/reopen`).send({ note: 'x' })).body.error.code, 'REOPEN_NOT_SUPPORTED');
  });
});
