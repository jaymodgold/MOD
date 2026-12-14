import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let sales;
let customer;
let supplier;
let ring;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Jewel Supplier' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/rates').send({
    rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', exchange_value_per_g: '32000', effective_at: '2026-12-01T00:00:00Z' }],
  });
});
after(() => t.stop());

const order = (body) => sales.post('/api/jewellery/orders').send({ party_id: customer.id, ...body });
const line = () => ({ category_id: ring.id, metal: 'gold', purity_name: '18K', estimated_weight_g: '5', description: 'Custom ring' });

/** An approved supplier purchase of `n` 18K rings of 5 g; returns its piece ids. */
async function supplierPurchase(n) {
  const items = Array.from({ length: n }, () => ({ category_id: ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: '5', rate_per_g: '35000' }));
  const p = (await accounts.post('/api/jewellery/purchases').send({ location_id: bko.id, party_id: supplier.id, metal: 'gold', settlement_type: 'money', items })).body.data;
  const d = await finance.post(`/api/approvals/${p.approval_request.id}/decision`).send({ decision: 'approve' });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  const lines = await t.prisma.jewellery_purchase_item.findMany({ where: { purchase_id: p.id }, orderBy: { line_no: 'asc' } });
  return { id: p.id, stock: lines.map((l) => l.stock_id) };
}

describe('jewellery orders', () => {
  test('locked rate: order → sent → received → billed with the metal advance → delivered', async () => {
    const res = await order({ rate_type: 'locked', items: [line()] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const o = res.body.data;
    assert.match(o.order_no, /^BKO-JOR-\d{4}-00001$/);
    // 5 g x 40,000 + 5 x 2,500
    assert.deepEqual([o.status, o.items[0].rate_per_g, o.estimated_amount], ['ordered', '40000', '212500']);

    // The customer's own metal: 2 g at 32,000 exchange value.
    const metal = await sales.post('/api/jewellery/old-gold').send({ transaction_type: 'order_metal', order_id: o.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '2' }] });
    assert.equal(metal.status, 201, JSON.stringify(metal.body));
    assert.deepEqual([metal.body.data.status, metal.body.data.total_value, metal.body.data.party_id], ['completed', '64000', customer.id]);

    // The rate sheet changes; the locked order keeps 40,000.
    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '45000', exchange_value_per_g: '32000', effective_at: '2026-12-02T00:00:00Z' }] });

    assert.equal((await sales.post(`/api/jewellery/orders/${o.id}/send`).send({ supplier_party_id: supplier.id })).status, 403, 'sales do not send');
    const sent = await accounts.post(`/api/jewellery/orders/${o.id}/send`).send({ supplier_party_id: supplier.id });
    assert.equal(sent.body.data.status, 'sent');
    const p = await supplierPurchase(1);
    const rec = await accounts.post(`/api/jewellery/orders/${o.id}/receive`).send({ purchase_id: p.id, lines: [{ order_item_id: o.items[0].id, stock_id: p.stock[0] }] });
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    assert.equal(rec.body.data.status, 'received');
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: p.stock[0] } })).status, 'reserved', 'held for the order');

    const billed = await sales.post(`/api/jewellery/orders/${o.id}/bill`).send({});
    assert.equal(billed.status, 200, JSON.stringify(billed.body));
    const inv = billed.body.data.invoice;
    assert.deepEqual([billed.body.data.order.status, inv.order_id, inv.total_amount, inv.old_gold_amount], ['ready', o.id, '212500', '64000']);
    assert.equal(inv.items[0].rate_per_g, '40000');
    assert.equal((await sales.put(`/api/jewellery/invoices/${inv.id}`).send({ party_id: customer.id, items: [{ stock_id: p.stock[0] }] })).body.error.code, 'ORDER_INVOICE');

    // Cancel the invoice: the order goes back to received with its piece and advance.
    await sales.post(`/api/jewellery/invoices/${inv.id}/cancel`).send({ reason: 'redo' });
    const back = (await sales.get(`/api/jewellery/orders/${o.id}`)).body.data;
    assert.deepEqual([back.status, back.advances[0].invoice_id, back.invoice], ['received', null, null]);
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: p.stock[0] } })).status, 'reserved');

    const again = (await sales.post(`/api/jewellery/orders/${o.id}/bill`).send({})).body.data.invoice;
    assert.equal(again.old_gold_amount, '64000');
    const d = await sales.post(`/api/jewellery/invoices/${again.id}/deliver`).send({});
    assert.equal(d.body.data.pending, true, 'not fully paid: early delivery');
    const request = await t.prisma.approval_request.findFirst({ where: { table_name: 'jewellery_invoice', record_id: again.id, status: 'pending' } });
    await admin.post(`/api/approvals/${request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await sales.get(`/api/jewellery/orders/${o.id}`)).body.data.status, 'delivered');
    assert.equal((await t.prisma.jewellery_stock.findUnique({ where: { id: p.stock[0] } })).status, 'sold');
  });

  test('delivery rate bills at the sheet; cancel needs the metal advance cancelled first', async () => {
    const o = (await order({ rate_type: 'delivery', items: [line()] })).body.data;
    assert.equal(o.items[0].rate_per_g, null);
    await accounts.post(`/api/jewellery/orders/${o.id}/send`).send({ supplier_party_id: supplier.id });
    const p = await supplierPurchase(1);
    assert.equal((await accounts.post(`/api/jewellery/orders/${o.id}/receive`).send({ purchase_id: p.id, lines: [] })).status, 400);
    await accounts.post(`/api/jewellery/orders/${o.id}/receive`).send({ purchase_id: p.id, lines: [{ order_item_id: o.items[0].id, stock_id: p.stock[0] }] });
    const inv = (await sales.post(`/api/jewellery/orders/${o.id}/bill`).send({})).body.data.invoice;
    assert.equal(inv.items[0].rate_per_g, '45000', "today's sheet");

    const o2 = (await order({ rate_type: 'delivery', items: [line()] })).body.data;
    const metal = (await sales.post('/api/jewellery/old-gold').send({ transaction_type: 'order_metal', order_id: o2.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '1' }] })).body.data;
    assert.equal((await t.prisma.jewellery_order.findUnique({ where: { id: o2.id } })).customer_metal_fine_g.toString(), '0.75');
    assert.equal((await sales.post(`/api/jewellery/orders/${o2.id}/cancel`).send({ reason: 'x' })).body.error.code, 'ORDER_ADVANCES');
    const sm = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
    assert.equal((await sm.post(`/api/jewellery/old-gold/${metal.id}/cancel`).send({ reason: 'given back' })).status, 200);
    assert.equal((await t.prisma.jewellery_order.findUnique({ where: { id: o2.id } })).customer_metal_fine_g.toString(), '0');
    assert.equal((await sales.post(`/api/jewellery/orders/${o2.id}/cancel`).send({ reason: 'x' })).body.data.status, 'cancelled');
  });
});
