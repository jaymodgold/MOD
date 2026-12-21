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

describe('a return gives back the discount share and the agent commission', () => {
  const sell = async (extra) => {
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }, { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const free = await t.prisma.jewellery_stock.findMany({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' }, take: 2 });
    const res = await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: free.map((x) => ({ stock_id: x.id })), ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const d = await salesManager.post(`/api/jewellery/invoices/${res.body.data.id}/deliver`).send({});
    assert.equal(d.body.data.invoice.delivery_status, 'delivered', JSON.stringify(d.body));
    return res.body.data;
  };
  const back = async (invoice, lines, extra = {}) => {
    const res = await salesManager.post('/api/jewellery/returns').send({ invoice_id: invoice.id, items: lines.map((l) => ({ invoice_item_id: l.id })), ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const agentRows = (agentId) => t.prisma.jewellery_party_ledger.findMany({ where: { agent_id: agentId }, orderBy: { id: 'asc' } });
  const owedTo = (rows) => rows.reduce((t0, r) => t0 + Number(r.money_credit ?? 0) - Number(r.money_debit ?? 0), 0);

  test('the refund is what was charged: the line less its share of the discount; commission per gram goes back', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Return Agent', commission_per_gram: '100', commission_currency: 'XOF' })).body.data;
    // two rings: 212,500 each = 425,000; a 42,500 discount gives 382,500; commission 10 g x 100 = 1,000
    const sale = await sell({ agent_id: agent.id, discount_amount: '42500' });
    assert.deepEqual([sale.total_amount, sale.commission_amount], ['382500', '1000']);
    const one = await back(sale, [sale.items[0]]);
    assert.deepEqual([one.total_amount, one.refund_amount], ['191250', '191250'], 'not the undiscounted 212,500');
    assert.equal((await t.prisma.jewellery_sale_return.findUnique({ where: { id: one.id } })).commission_reversed_amount.toString(), '500');
    assert.equal(owedTo(await agentRows(agent.id)), 500, '1,000 earned less 500 given back');
    const two = await back(sale, [sale.items[1]]);
    assert.equal(two.refund_amount, '191250');
    assert.equal(owedTo(await agentRows(agent.id)), 0, 'everything came back');
    // the customer's two refunds add up to exactly what the invoice charged
    assert.equal(Number(one.refund_amount) + Number(two.refund_amount), Number(sale.total_amount));
  });

  test('a fixed commission per invoice goes back only when the whole invoice has come back', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Fixed Agent', commission_per_invoice: '3000', commission_currency: 'XOF' })).body.data;
    const sale = await sell({ agent_id: agent.id, commission_type: 'per_invoice' });
    assert.equal(sale.commission_amount, '3000');
    await back(sale, [sale.items[0]]);
    assert.equal(owedTo(await agentRows(agent.id)), 3000, 'half the invoice: the agent keeps it');
    await back(sale, [sale.items[1]]);
    assert.equal(owedTo(await agentRows(agent.id)), 0, 'all of it: the commission goes back');
  });

  test('a sale without discount or agent is as before; a walk-in return still gives the agent\'s commission back', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Walk Agent', commission_per_gram: '100', commission_currency: 'XOF' })).body.data;
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const piece = await t.prisma.jewellery_stock.findFirst({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' } });
    const res = await salesManager.post('/api/jewellery/invoices').send({ walk_in_name: 'Walk In', agent_id: agent.id, items: [{ stock_id: piece.id }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await salesManager.post(`/api/jewellery/invoices/${res.body.data.id}/deliver`).send({});
    const r = await back(res.body.data, [res.body.data.items[0]]);
    assert.equal(r.refund_amount, '212500');
    assert.equal(owedTo(await agentRows(agent.id)), 0);
  });
});
