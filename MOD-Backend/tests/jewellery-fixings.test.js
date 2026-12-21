import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let supplier;
let customer;
let ring;
let chain;
let p1;
let p2;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Fix Supplier' })).body.data;
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Fix Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight' })).body.data;
  p1 = await unfixed('2026-12-01', [{ category_id: chain.id, purity_name: '22K', purity_pct: '91.6', net_weight_g: '100' }]); // 91.6 g fine
  p2 = await unfixed('2026-12-02', [{ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '5', making_charge_type: 'per_piece', making_charge_value: '10000' }]); // 3.75 g
});
after(() => t.stop());

async function unfixed(day, items) {
  const res = await admin.post('/api/jewellery/purchases').send({ location_id: bko.id, party_id: supplier.id, metal: 'gold', settlement_type: 'unfixed', purchase_date: `${day}T10:00:00Z`, items });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await decide(finance, res.body.data.approval_request.id);
  return res.body.data;
}
async function decide(who, requestId, decision = 'approve') {
  const res = await who.post(`/api/approvals/${requestId}/decision`).send({ decision, note: 'ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}
const fix = (who, body) => who.post('/api/jewellery/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: supplier.id, ...body });
const purchase = (id) => t.prisma.jewellery_purchase.findUnique({ where: { id } });
const stockOf = async (purchaseId) => t.prisma.jewellery_stock.findUnique({ where: { id: (await t.prisma.jewellery_purchase_item.findFirst({ where: { purchase_id: purchaseId } })).stock_id } });

describe('jewellery fixing', () => {
  test('fixings go to the oldest unfixed purchases; value reaches the purchase, stock cost and ledger', async () => {
    const f1 = (await fix(finance, { weight_g: '50', rate_per_g: '40000' })).body.data;
    assert.match(f1.fixing_no, /^BKO-JFX-\d{4}-00001$/);
    assert.deepEqual([f1.status, f1.amount, f1.allocations.length], ['allocated', '2000000', 1]);
    let a = await purchase(p1.id);
    assert.deepEqual([a.fixed_weight_g.toString(), a.fixing_status, a.total_amount.toString()], ['50', 'partly_fixed', '2000000']);
    assert.equal((await stockOf(p1.id)).cost_amount.toString(), '2000000');
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'fixing', source_id: f1.id } });
    assert.deepEqual([row.metal_debit_g.toString(), row.money_credit.toString()], ['50', '2000000']);

    // Accounts' fixing waits for Finance and does nothing until then.
    const f2 = (await fix(accounts, { weight_g: '50', rate_per_g: '41000' })).body.data;
    assert.equal(f2.status, 'pending');
    assert.equal((await purchase(p1.id)).fixed_weight_g.toString(), '50');
    await decide(finance, f2.approval_request.id);
    const g2 = (await accounts.get(`/api/jewellery/fixings/${f2.id}`)).body.data;
    // 41.6 g to P1 (now fully fixed), 3.75 g to P2, 4.65 g still free.
    assert.deepEqual(g2.allocations.map((x) => [x.jewellery_purchase.purchase_no, x.weight_g, x.amount]), [[p1.purchase_no, '41.6', '1705600'], [p2.purchase_no, '3.75', '153750']]);
    assert.deepEqual([g2.status, g2.allocated_weight_g], ['partly_allocated', '45.35']);
    a = await purchase(p1.id);
    assert.deepEqual([a.fixing_status, a.total_amount.toString()], ['fixed', '3705600']);
    const b = await purchase(p2.id);
    assert.deepEqual([b.fixing_status, b.total_amount.toString()], ['fixed', '163750'], 'making 10,000 + 153,750');
    assert.equal((await stockOf(p2.id)).cost_amount.toString(), '163750');

    // A new unfixed purchase takes the free grams.
    const p3 = await unfixed('2026-12-03', [{ category_id: chain.id, purity_name: '22K', purity_pct: '91.6', net_weight_g: '10' }]);
    assert.equal((await purchase(p3.id)).fixed_weight_g.toString(), '4.65');
    assert.equal((await t.prisma.jewellery_fixing.findUnique({ where: { id: f2.id } })).status, 'allocated');
  });

  test('allocations can be removed; an allocated fixing is cancelled with Finance; checks', async () => {
    const f = (await fix(finance, { weight_g: '3', rate_per_g: '40000' })).body.data;
    const p3 = await t.prisma.jewellery_purchase.findFirst({ where: { purchase_date: new Date('2026-12-03T10:00:00Z') } });
    assert.equal((await purchase(p3.id)).fixed_weight_g.toString(), '7.65');
    assert.equal((await accounts.patch(`/api/jewellery/fixings/${f.id}`).send({ rate_per_g: '1' })).body.error.code, 'FIXING_STATUS', 'allocated: no edit');

    const removed = await accounts.delete(`/api/jewellery/fixings/${f.id}/allocations/${f.allocations[0].id}`);
    assert.equal(removed.body.data.status, 'open');
    assert.equal((await purchase(p3.id)).fixed_weight_g.toString(), '4.65');
    const lotCost = (await stockOf(p3.id)).cost_amount.toString();

    await accounts.post(`/api/jewellery/fixings/${f.id}/auto-allocate`);
    const c = await accounts.post(`/api/jewellery/fixings/${f.id}/cancel`).send({ reason: 'wrong rate' });
    assert.equal(c.body.data.pending, true);
    await decide(finance, c.body.data.fixing.approval_request.id);
    assert.equal((await t.prisma.jewellery_fixing.findUnique({ where: { id: f.id } })).status, 'cancelled');
    assert.equal((await purchase(p3.id)).fixed_weight_g.toString(), '4.65');
    assert.equal((await stockOf(p3.id)).cost_amount.toString(), lotCost, 'cost goes back');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'fixing', source_id: f.id } }), 0);

    // A sell fixing stays open until sales invoices exist (A12).
    const sell = (await fix(finance, { fixing_type: 'sell', party_id: customer.id, weight_g: '5', rate_per_g: '42000' })).body.data;
    assert.deepEqual([sell.status, sell.allocations.length], ['open', 0]);
    assert.equal((await fix(finance, { fixing_type: 'sell', weight_g: '5', rate_per_g: '1' })).body.error.code, 'PARTY_TYPE');
    assert.equal((await accounts.post(`/api/jewellery/fixings/${sell.id}/allocations`).send({ purchase_id: p3.id, weight_g: '1' })).body.error.code, 'FIXING_MISMATCH');
  });
});

describe('a jewellery fixing decision can be taken back', () => {
  const reopen = (who, id, note = 'taking it back') => who.post(`/api/approvals/${id}/reopen`).send({ note });
  test('an approved fixing goes back to waiting and releases its purchase; a rejected one waits again', async () => {
    const f = (await fix(accounts, { weight_g: '10', rate_per_g: '42000' })).body.data;
    await decide(finance, f.approval_request.id);
    const counted = await t.prisma.jewellery_fixing.findUnique({ where: { id: f.id } });
    assert.ok(['allocated', 'partly_allocated'].includes(counted.status), counted.status);
    const target = (await t.prisma.jewellery_fixing_allocation.findFirst({ where: { fixing_id: f.id } })).purchase_id;
    const fixedBefore = (await purchase(target)).fixed_weight_g.toString();
    const back = await reopen(finance, f.approval_request.id, 'wrong rate');
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await t.prisma.jewellery_fixing.findUnique({ where: { id: f.id } })).status, 'pending');
    assert.equal(await t.prisma.jewellery_fixing_allocation.count({ where: { fixing_id: f.id } }), 0, 'its allocations are released');
    assert.notEqual((await purchase(target)).fixed_weight_g.toString(), fixedBefore, 'the purchase got its grams back');
    await decide(finance, f.approval_request.id);
    assert.equal((await purchase(target)).fixed_weight_g.toString(), fixedBefore, 'allocated again');
    const g = (await fix(accounts, { weight_g: '5', rate_per_g: '42000' })).body.data;
    await decide(finance, g.approval_request.id, 'reject');
    assert.equal((await reopen(finance, g.approval_request.id)).status, 200);
    assert.equal((await t.prisma.jewellery_fixing.findUnique({ where: { id: g.id } })).status, 'pending');
  });
});
