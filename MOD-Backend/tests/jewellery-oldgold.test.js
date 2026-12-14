import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let sales;
let salesManager;
let customer;
let ring;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  const piece = { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' };
  assert.equal((await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [piece, piece] })).status, 201);
  const r = await admin.post('/api/jewellery/rates').send({
    rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', old_gold_buy_rate_per_g: '30000', exchange_value_per_g: '32000', effective_at: '2026-12-01T00:00:00Z' }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
after(() => t.stop());

const tag = (n) => t.prisma.jewellery_stock.findUnique({ where: { tag_no: `BKO-RING-0000${n}` } });
const oldLot = () => t.prisma.jewellery_stock.findFirst({ where: { tag_no: null, location_id: bko.id, jewellery_category: { code: 'OLDGOLD' } } });
const take = (who, body) => who.post('/api/jewellery/old-gold').send(body);

describe('jewellery old gold', () => {
  test('a buy waits for the Sales Manager, then enters the old gold lot and credits the customer', async () => {
    const res = await take(sales, {
      transaction_type: 'buy', party_id: customer.id,
      items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '10', deduction_pct: '10' }, { metal: 'gold', purity_name: '18K', net_weight_g: '2', valuation_method: 'agreed', amount: '50000' }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const og = res.body.data;
    assert.match(og.receipt_no, /^BKO-JOG-\d{4}-00001$/);
    // 10 g x 30,000 less 10% = 270,000; agreed 50,000
    assert.deepEqual([og.status, og.total_value, og.items[0].amount, og.items[0].fine_weight_g], ['pending', '320000', '270000', '7.5']);
    assert.equal(await oldLot(), null, 'no stock before approval');

    const d = await salesManager.post(`/api/approvals/${og.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    const lot = await oldLot();
    assert.deepEqual([lot.net_weight_g.toString(), lot.cost_amount.toString()], ['12', '320000']);
    assert.equal(await t.prisma.jewellery_stock_movement.count({ where: { movement_type: 'old_gold_in', stock_id: lot.id } }), 2);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'old_gold', source_id: og.id } });
    assert.equal(row.money_credit.toString(), '320000');

    // Old gold is not for sale.
    assert.equal((await sales.post('/api/jewellery/invoices').send({ walk_in_name: 'X', items: [{ stock_id: lot.id, weight_g: '1' }] })).body.error.code, 'OLD_GOLD_NOT_FOR_SALE');

    // Cancel: Sales Manager only; grams and value leave the lot.
    assert.equal((await sales.post(`/api/jewellery/old-gold/${og.id}/cancel`).send({ reason: 'x' })).status, 403);
    const c = await salesManager.post(`/api/jewellery/old-gold/${og.id}/cancel`).send({ reason: 'wrong weight' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const after = await oldLot();
    assert.deepEqual([after.net_weight_g.toString(), after.cost_amount.toString()], ['0', '0']);
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'old_gold', source_id: og.id } }), 0);
  });

  test('an exchange counts as paid on the invoice and lets it deliver without approval', async () => {
    const inv = (await sales.post('/api/jewellery/invoices').send({ walk_in_name: 'Walk In', items: [{ stock_id: (await tag(1)).id }] })).body.data;
    assert.equal(inv.total_amount, '212500');
    const big = await take(sales, { transaction_type: 'exchange', invoice_id: inv.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '10' }] });
    assert.equal(big.body.error.code, 'EXCHANGE_TOO_HIGH', '10 g x 32,000 > 212,500');

    const res = await take(sales, { transaction_type: 'exchange', invoice_id: inv.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '5', valuation_method: 'agreed', amount: '212500' }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.status, res.body.data.walk_in_name], ['completed', 'Walk In']);
    const after = await t.prisma.jewellery_invoice.findUnique({ where: { id: inv.id } });
    assert.equal(after.old_gold_amount.toString(), '212500');
    assert.equal((await sales.post(`/api/jewellery/invoices/${inv.id}/cancel`).send({ reason: 'x' })).body.error.code, 'INVOICE_OLD_GOLD');

    const d = await sales.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
    assert.deepEqual([d.body.data.pending, d.body.data.invoice.delivery_status], [false, 'delivered'], 'fully settled by the old gold');
  });

  test('a buy by the Sales Manager applies at once; exchange needs a final undelivered invoice', async () => {
    const res = await take(salesManager, { transaction_type: 'buy', walk_in_name: 'Moussa', items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '1' }] });
    assert.deepEqual([res.body.data.status, res.body.data.total_value], ['approved', '30000']);
    assert.equal((await take(sales, { transaction_type: 'exchange', items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '1' }] })).body.error.code, 'INVOICE_REQUIRED');
    assert.equal((await take(sales, { transaction_type: 'buy', items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '1' }] })).body.error.code, 'CUSTOMER_REQUIRED');
    assert.equal((await take(sales, { transaction_type: 'buy', walk_in_name: 'X', items: [{ metal: 'gold', purity_name: '9K', net_weight_g: '1' }] })).body.error.code, 'RATE_REQUIRED');
  });
});
