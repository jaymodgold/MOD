import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let sales;
let salesManager;
let supplier;
let customer;
let agent;
let ring;
let cash;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Jewel Supplier' })).body.data;
  customer = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Trade Customer' })).body.data;
  agent = (await admin.post('/api/agents').send({ name: 'Agent One', commission_currency: 'XOF', commission_per_gram: '100' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', wholesale_rate_per_g: '38000', old_gold_buy_rate_per_g: '30000', effective_at: '2026-12-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
});
after(() => t.stop());

const decide = async (who, requestId, decision = 'approve') => {
  const res = await who.post(`/api/approvals/${requestId}/decision`).send({ decision, note: 'ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};
async function purchase(body) {
  const p = (await accounts.post('/api/jewellery/purchases').send({ location_id: bko.id, party_id: supplier.id, metal: 'gold', ...body })).body.data;
  await decide(finance, p.approval_request.id);
  return p;
}
const out = (who, body) => who.post('/api/jewellery/payments').send({ direction: 'out', method: 'cash', account_id: cash.id, location_id: bko.id, ...body });
const metal = (who, body) => who.post('/api/jewellery/payments/metal').send({ location_id: bko.id, metal: 'gold', ...body });

describe('jewellery money out and metal payments', () => {
  test('money out waits for Finance, pays purchases oldest first and debits the supplier', async () => {
    const p1 = await purchase({ settlement_type: 'money', items: [{ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '5', rate_per_g: '40000' }] }); // 162,500 with making
    const p2 = await purchase({ settlement_type: 'money', items: [{ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '5', rate_per_g: '40000' }] });
    assert.equal((await out(sales, { party_id: supplier.id, amount: '1000' })).status, 403);

    const res = await out(accounts, { party_id: supplier.id, amount: '200000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const pay = res.body.data;
    assert.match(pay.payment_no, /^BKO-JPV-\d{4}-00001$/);
    assert.deepEqual([pay.status, pay.allocations.map((a) => a.amount)], ['pending', ['162500', '37500']]);
    assert.equal((await t.prisma.jewellery_purchase.findUnique({ where: { id: p1.id } })).payment_status, 'unpaid', 'waiting: not counted yet');
    assert.equal((await out(accounts, { party_id: supplier.id, amount: '200000', allocations: [{ purchase_id: p1.id, amount: '1' }] })).body.error.code, 'ABOVE_OWED', 'the waiting payment holds it');

    await decide(finance, pay.approval_request.id);
    assert.equal((await t.prisma.jewellery_purchase.findUnique({ where: { id: p1.id } })).payment_status, 'paid');
    assert.equal((await t.prisma.jewellery_purchase.findUnique({ where: { id: p2.id } })).paid_amount.toString(), '37500');
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'payment', source_id: pay.id } });
    assert.equal(row.money_debit.toString(), '200000');
    assert.equal((await accounts.get(`/api/jewellery/accounts/${cash.id}`)).body.data.balance, '-200000');

    // A waiting payment is cancelled at once; a rejected one frees what it held.
    const w = (await out(accounts, { party_id: supplier.id, amount: '10000' })).body.data;
    await decide(finance, w.approval_request.id, 'reject');
    assert.equal((await accounts.get(`/api/jewellery/payments/${w.id}`)).body.data.status, 'rejected');
    const w2 = (await out(accounts, { party_id: supplier.id, amount: '10000' })).body.data;
    assert.equal((await accounts.post(`/api/jewellery/payments/${w2.id}/cancel`).send({ reason: 'typo' })).body.data.payment.status, 'cancelled');
  });

  test('old gold buys, refund returns and agents are paid out; Finance pays at once', async () => {
    const og = (await salesManager.post('/api/jewellery/old-gold').send({ transaction_type: 'buy', party_id: customer.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '2' }] })).body.data;
    const pay = (await out(finance, { party_id: customer.id, amount: '60000', allocations: [{ old_gold_id: og.id, amount: '60000' }] })).body.data;
    assert.equal(pay.status, 'approved', "Finance's own count at once");
    assert.equal((await t.prisma.jewellery_old_gold.findUnique({ where: { id: og.id } })).payment_status, 'paid');

    // A refund return is completed when paid.
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null }, status: 'in_stock' } });
    const inv = (await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: [{ stock_id: piece.id }] })).body.data;
    await salesManager.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
    const ret = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: inv.id, refund_type: 'refund', items: [{ invoice_item_id: inv.items[0].id }] })).body.data;
    assert.equal(ret.status, 'approved');
    await out(finance, { party_id: customer.id, amount: '212500', allocations: [{ sale_return_id: ret.id, amount: '212500' }] });
    assert.equal((await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id } })).status, 'completed');

    assert.equal((await out(finance, { agent_id: agent.id, amount: '500', allocations: [{ purchase_id: 1, amount: '500' }] })).body.error.code, 'AGENT_NOT_ALLOCATED');
    const ag = (await out(finance, { agent_id: agent.id, amount: '500' })).body.data;
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'payment', source_id: ag.id } });
    assert.deepEqual([row.agent_id, row.money_debit.toString()], [agent.id, '500']);
  });

  test('metal out settles a metal purchase from stock; metal in settles a wholesale invoice into old gold', async () => {
    const p = await purchase({ settlement_type: 'metal', items: [{ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '10' }] }); // 7.5 fine g owed
    const lot = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: null, jewellery_category: { code: 'OLDGOLD' } } }); // 2 g of old gold (18K)
    assert.equal((await metal(accounts, { direction: 'out', party_id: supplier.id, stock_id: lot.id, weight_g: '5' })).body.error.code, 'LOT_SHORT');
    const res = await metal(accounts, { direction: 'out', party_id: supplier.id, stock_id: lot.id, weight_g: '2' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const mp = res.body.data;
    assert.deepEqual([mp.status, mp.metal_fine_weight_g, mp.allocations[0].weight_g], ['pending', '1.5', '1.5']);
    assert.equal((await metal(accounts, { direction: 'out', party_id: supplier.id, stock_id: lot.id, weight_g: '1' })).body.error.code, 'STOCK_BUSY', 'held while waiting');
    await decide(finance, mp.approval_request.id);
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: lot.id } })).net_weight_g.toString(), '0');
    assert.equal((await t.prisma.jewellery_purchase.findUnique({ where: { id: p.id } })).metal_settled_weight_g.toString(), '1.5');
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'payment', source_id: mp.id } });
    assert.equal(row.metal_debit_g.toString(), '1.5');
    assert.equal((await finance.post(`/api/jewellery/payments/${mp.id}/cancel`).send({ reason: 'x' })).body.error.code, 'METAL_FINAL');

    // Metal in: a metal wholesale invoice of 5 g 18K → 3.75 fine g owed.
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null }, status: 'in_stock' } });
    const inv = (await accounts.post('/api/jewellery/invoices').send({ sale_type: 'wholesale', settlement_type: 'metal', metal: 'gold', location_id: bko.id, party_id: customer.id, items: [{ stock_id: piece.id }] })).body.data;
    const mi = (await metal(accounts, { direction: 'in', party_id: customer.id, weight_g: '4', purity_pct: '99.9' })).body.data;
    assert.deepEqual([mi.status, mi.metal_fine_weight_g, mi.allocations[0].weight_g, mi.unallocated_g], ['approved', '3.996', '3.75', '0.246']);
    assert.equal((await t.prisma.jewellery_invoice.findUnique({ where: { id: inv.id } })).metal_settled_weight_g.toString(), '3.75');
    assert.ok(await t.prisma.jewellery_stock_movement.findFirst({ where: { movement_type: 'payment_in', payment_id: mi.id } }));
  });
});
