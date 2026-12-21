import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let sales;
let otherSales;
let salesManager;
let customer;
let ring;
let chain;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  otherSales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', min_making_charge_value: '2000', currency_code: 'XOF' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
  const piece = { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' };
  const res = await admin.post('/api/jewellery/stock/opening').send({
    location_id: bko.id,
    items: [piece, piece, piece, { category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 20 }],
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
const lot = () => t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, tag_no: null, status: 'in_stock' } });
const sell = (who, body) => who.post('/api/jewellery/invoices').send(body);

describe('jewellery retail sales', () => {
  test('priced from the rate sheet plus making; pieces and lot grams are reserved', async () => {
    const r1 = await tag(1);
    const l = await lot();
    const res = await sell(sales, { walk_in_name: 'Walk In', walk_in_phone: '70000000', items: [{ stock_id: r1.id }, { stock_id: l.id, weight_g: '10', quantity: 2 }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.match(inv.invoice_no, /^BKO-JSI-\d{4}-00001$/);
    // ring 5 x 40,000 + 5 x 2,500; chain 10 x 48,000 + 10 x 1,500
    assert.deepEqual(inv.items.map((i) => [i.metal_amount, i.making_amount, i.amount]), [['200000', '12500', '212500'], ['480000', '15000', '495000']]);
    assert.deepEqual([inv.total_amount, inv.status, inv.delivery_status], ['707500', 'final', 'pending']);
    assert.equal((await tag(1)).status, 'reserved');
    const after = await lot();
    assert.deepEqual([after.reserved_weight_g.toString(), after.reserved_quantity, after.net_weight_g.toString()], ['10', 2, '100'], 'stock leaves on delivery');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'invoice', source_id: inv.id } }), 0, 'walk-in: no ledger');

    assert.equal((await sell(sales, { walk_in_name: 'X', items: [{ stock_id: r1.id }] })).body.error.code, 'STOCK_STATUS');
    assert.equal((await sell(sales, { walk_in_name: 'X', items: [{ stock_id: l.id, weight_g: '95' }] })).body.error.code, 'LOT_SHORT');
    assert.equal((await sell(sales, { items: [{ stock_id: (await tag(2)).id }] })).body.error.code, 'CUSTOMER_REQUIRED');
    assert.equal((await otherSales.get(`/api/jewellery/invoices/${inv.id}`)).status, 404, 'sales see their own sales');
    assert.equal((await salesManager.get(`/api/jewellery/invoices/${inv.id}`)).status, 200);
  });

  test('making below the minimum waits for the Sales Manager; a customer sale posts to the ledger', async () => {
    const res = await sell(sales, { party_id: customer.id, items: [{ stock_id: (await tag(2)).id, making_charge_value: '1800' }] });
    const inv = res.body.data;
    const line = inv.items[0];
    assert.deepEqual([line.default_making_charge, line.making_charge_value, line.making_difference, line.below_minimum], ['2500', '1800', '-3500', true]);
    assert.equal(inv.low_making_pending, true);
    const decision = await salesManager.post(`/api/approvals/${inv.approval_request.id}/decision`).send({ decision: 'approve', note: 'loyal customer' });
    assert.equal(decision.status, 200, JSON.stringify(decision.body));
    assert.equal((await sales.get(`/api/jewellery/invoices/${inv.id}`)).body.data.low_making_pending, false);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'invoice', source_id: inv.id } });
    assert.equal(row.money_debit.toString(), '209000', 'the customer owes 200,000 + 9,000');

    const report = (await salesManager.get('/api/jewellery/invoices/making-report')).body.data;
    assert.ok(report.some((r) => r.below_minimum === 1 && r.making_difference === '-3500'));
  });

  test('a piece with its own making type is checked against the minimum too', async () => {
    // the Rings minimum is 2,000 per gram: 5 g = 10,000. A piece charged per piece: 8,000 is below, 12,000 is not.
    const open = await admin.post('/api/jewellery/stock/opening').send({
      location_id: bko.id,
      items: [
        { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', making_charge_type: 'per_piece', making_charge_value: '8000' },
        { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', making_charge_type: 'per_piece', making_charge_value: '12000' },
        { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', making_charge_type: 'per_piece', making_charge_value: '12000' },
      ],
    });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const pieces = await t.prisma.jewellery_stock.findMany({ where: { making_charge_type: 'per_piece', status: 'in_stock' }, orderBy: { id: 'asc' } });
    const low = await sell(sales, { party_id: customer.id, items: [{ stock_id: pieces[0].id }] });
    assert.equal(low.status, 201, JSON.stringify(low.body));
    assert.deepEqual([low.body.data.items[0].making_amount, low.body.data.items[0].below_minimum, low.body.data.low_making_pending], ['8000', true, true]);
    const fine = await sell(sales, { party_id: customer.id, items: [{ stock_id: pieces[1].id }] });
    assert.deepEqual([fine.body.data.items[0].making_amount, fine.body.data.items[0].below_minimum, fine.body.data.low_making_pending], ['12000', false, false]);
    // a typed value is compared the same way: per piece, 9,000 is below the 10,000 the minimum gives on 5 g
    const typed = await sell(sales, { party_id: customer.id, draft: true, items: [{ stock_id: pieces[2].id, making_charge_value: '9000' }] });
    assert.equal(typed.body.data.items[0].below_minimum, true);
  });

  test('edit moves reservations; cancel releases them and removes the ledger row', async () => {
    const inv = (await sell(sales, { party_id: customer.id, draft: true, items: [{ stock_id: (await tag(3)).id }] })).body.data;
    assert.equal(inv.status, 'draft');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_id: inv.id, source_type: 'invoice' } }), 0, 'draft: no ledger');
    const l = await lot();
    const edit = await sales.put(`/api/jewellery/invoices/${inv.id}`).send({ party_id: customer.id, draft: false, items: [{ stock_id: l.id, weight_g: '5' }] });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal((await tag(3)).status, 'in_stock', 'freed');
    assert.equal((await lot()).reserved_weight_g.toString(), '15');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_id: inv.id, source_type: 'invoice' } }), 1);

    const c = await sales.post(`/api/jewellery/invoices/${inv.id}/cancel`).send({ reason: 'changed mind' });
    assert.equal(c.body.data.status, 'cancelled');
    assert.equal((await lot()).reserved_weight_g.toString(), '10');
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_id: inv.id, source_type: 'invoice' } }), 0);
  });
});
