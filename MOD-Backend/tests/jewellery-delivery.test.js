import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let sales;
let salesManager;
let ring;
let chain;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', min_making_charge_value: '2000', currency_code: 'XOF' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
  const piece = { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', cost_amount: '150000' };
  const res = await admin.post('/api/jewellery/stock/opening').send({
    location_id: bko.id,
    items: [piece, piece, { category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 20, cost_amount: '4000000' }],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await admin.post('/api/jewellery/rates').send({
    rates: [
      { metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' },
      { metal: 'gold', purity_name: '22K', purity_pct: '91.6', sell_rate_per_g: '48000', effective_at: '2026-12-01T00:00:00Z' },
    ],
  });
});
after(() => t.stop());

const tag = (n) => t.prisma.jewellery_stock.findUnique({ where: { tag_no: `BKO-RING-0000${n}` } });
const lot = () => t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, tag_no: null } });
const sell = (body) => sales.post('/api/jewellery/invoices').send(body);
const deliver = (who, id) => who.post(`/api/jewellery/invoices/${id}/deliver`).send({});

describe('jewellery delivery', () => {
  test('unpaid: early delivery waits for the Sales Manager, then stock leaves', async () => {
    const l = await lot();
    const inv = (await sell({ walk_in_name: 'Walk In', items: [{ stock_id: (await tag(1)).id }, { stock_id: l.id, weight_g: '10', quantity: 2 }] })).body.data;
    const res = await deliver(sales, inv.id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.pending, true);
    assert.equal(res.body.data.invoice.delivery_status, 'pending');
    assert.equal((await deliver(sales, inv.id)).body.error.code, 'APPROVAL_OPEN');

    const request = await t.prisma.approval_request.findFirst({ where: { table_name: 'jewellery_invoice', record_id: inv.id, status: 'pending' } });
    const decision = await salesManager.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal(decision.status, 200, JSON.stringify(decision.body));

    const done = await t.prisma.jewellery_invoice.findUnique({ where: { id: inv.id } });
    assert.equal(done.delivery_status, 'delivered');
    assert.ok(done.delivery_approved_by);
    assert.equal((await tag(1)).status, 'sold');
    const after = await lot();
    assert.deepEqual(
      [after.net_weight_g.toString(), after.quantity, after.reserved_weight_g.toString(), after.cost_amount.toString()],
      ['90', 18, '0', '3600000'],
      'lot loses 10 g, 2 pieces and 10% of its cost',
    );
    assert.equal(await t.prisma.jewellery_stock_movement.count({ where: { movement_type: 'sale_out', invoice_item_id: { in: inv.items.map((i) => i.id) } } }), 2);
    assert.equal((await sales.put(`/api/jewellery/invoices/${inv.id}`).send({ walk_in_name: 'X', items: [{ stock_id: (await tag(2)).id }] })).body.error.code, 'INVOICE_DELIVERED');
    assert.equal((await deliver(sales, inv.id)).body.error.code, 'INVOICE_DELIVERED');
  });

  test('the Sales Manager delivers at once; drafts and low making are refused', async () => {
    const draft = (await sell({ walk_in_name: 'X', draft: true, items: [{ stock_id: (await tag(2)).id }] })).body.data;
    assert.equal((await deliver(sales, draft.id)).body.error.code, 'INVOICE_STATUS');
    await sales.post(`/api/jewellery/invoices/${draft.id}/cancel`).send({ reason: 'redo' });

    const low = (await sell({ walk_in_name: 'X', items: [{ stock_id: (await tag(2)).id, making_charge_value: '1800' }] })).body.data;
    assert.equal((await deliver(salesManager, low.id)).body.error.code, 'APPROVAL_OPEN');
    await salesManager.post(`/api/approvals/${low.approval_request.id}/decision`).send({ decision: 'approve' });

    const res = await deliver(salesManager, low.id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.pending, res.body.data.invoice.delivery_status], [false, 'delivered']);
    assert.equal((await tag(2)).status, 'sold');
  });
});
