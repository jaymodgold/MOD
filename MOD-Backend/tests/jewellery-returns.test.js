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
let chain;
let inv;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/stock/opening').send({
    location_id: bko.id,
    items: [
      { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' },
      { category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 20, cost_amount: '4000000' },
    ],
  });
  await admin.post('/api/jewellery/rates').send({
    rates: [
      { metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' },
      { metal: 'gold', purity_name: '22K', purity_pct: '91.6', sell_rate_per_g: '48000', effective_at: '2026-12-01T00:00:00Z' },
    ],
  });
  const tagged = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null } } });
  const lot = await t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id } });
  inv = (await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: [{ stock_id: tagged.id }, { stock_id: lot.id, weight_g: '10', quantity: 2 }] })).body.data;
  const d = await salesManager.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
  assert.equal(d.body.data.invoice.delivery_status, 'delivered', JSON.stringify(d.body));
});
after(() => t.stop());

const lot = () => t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id } });

describe('jewellery sales returns', () => {
  test('a return waits for the Sales Manager; the piece and grams come back; the customer is credited', async () => {
    const [ringLine, chainLine] = inv.items;
    const res = await sales.post('/api/jewellery/returns').send({
      invoice_id: inv.id,
      items: [{ invoice_item_id: ringLine.id, deduction_amount: '12500' }, { invoice_item_id: chainLine.id, weight_g: '5', quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const r = res.body.data;
    assert.match(r.return_no, /^BKO-JSR-\d{4}-00001$/);
    // ring 212,500; chain half of 495,000 = 247,500; less 12,500
    assert.deepEqual([r.status, r.total_amount, r.deduction_amount, r.refund_amount, r.refund_type], ['pending', '460000', '12500', '447500', 'credit']);
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: ringLine.stock_id } })).status, 'sold', 'nothing before approval');

    const d = await salesManager.post(`/api/approvals/${r.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: ringLine.stock_id } })).status, 'in_stock');
    const l = await lot();
    // 90 g at 3,600,000 → +5 g at 40,000/g
    assert.deepEqual([l.net_weight_g.toString(), l.quantity, l.cost_amount.toString()], ['95', 19, '3800000']);
    assert.equal(await t.prisma.jewellery_stock_movement.count({ where: { movement_type: 'sale_return' } }), 2);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'sale_return', source_id: r.id } });
    assert.equal(row.money_credit.toString(), '447500');
  });

  test('no more than was sold; only delivered invoices; pending returns can be cancelled', async () => {
    const [ringLine, chainLine] = inv.items;
    assert.equal((await sales.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: ringLine.id }] })).body.error.code, 'ALREADY_RETURNED');
    assert.equal((await sales.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: chainLine.id, weight_g: '6' }] })).body.error.code, 'RETURN_TOO_MUCH');

    const rest = (await sales.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: chainLine.id }] })).body.data;
    assert.deepEqual([rest.items[0].net_weight_g, rest.items[0].quantity], ['5', 1], 'what is left of the line');
    const c = await sales.post(`/api/jewellery/returns/${rest.id}/cancel`).send({ reason: 'customer kept it' });
    assert.equal(c.body.data.status, 'cancelled');

    const open = (await sales.post('/api/jewellery/invoices').send({ walk_in_name: 'X', items: [{ stock_id: ringLine.stock_id }] })).body.data;
    assert.equal((await sales.post('/api/jewellery/returns').send({ invoice_id: open.id, items: [{ invoice_item_id: open.items[0].id }] })).body.error.code, 'INVOICE_STATUS');
  });
});
