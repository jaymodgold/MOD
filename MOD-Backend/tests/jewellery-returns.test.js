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

describe('returns approved before B34 are corrected', () => {
  let finance;
  let cash;
  const sell = async (extra) => {
    await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }, { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
    const free = await t.prisma.jewellery_stock.findMany({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' }, take: 2 });
    const res = await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: free.map((x) => ({ stock_id: x.id })), ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await salesManager.post(`/api/jewellery/invoices/${res.body.data.id}/deliver`).send({});
    return res.body.data;
  };
  /** A return as it was before B34: the undiscounted amounts, no commission given back. */
  const oldStyle = async (ret, amount) => {
    await t.prisma.jewellery_sale_return_item.updateMany({ where: { sale_return_id: ret.id }, data: { amount } });
    await t.prisma.jewellery_sale_return.update({ where: { id: ret.id }, data: { total_amount: amount, refund_amount: amount, commission_reversed_amount: '0' } });
    await t.prisma.jewellery_party_ledger.deleteMany({ where: { source_type: 'sale_return', source_id: ret.id, agent_id: { not: null } } });
    await t.prisma.jewellery_party_ledger.updateMany({ where: { source_type: 'sale_return', source_id: ret.id, party_id: { not: null } }, data: { money_credit: amount } });
  };
  const owedToAgent = async (agentId) => (await t.prisma.jewellery_party_ledger.findMany({ where: { agent_id: agentId } })).reduce((t0, r) => t0 + Number(r.money_credit ?? 0) - Number(r.money_debit ?? 0), 0);
  const run = async (id, apply) => {
    const { repairReturn } = await import('../src/modules/jewellery/sales/returns.js');
    const me = await t.prisma.user.findFirst({ select: { id: true } });
    return t.prisma.$transaction((tx) => repairReturn(tx, { id: me.id }, id, { apply }));
  };

  test('the refund goes down to what was charged and the commission goes back; a dry run changes nothing; a second run does nothing', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Old Agent', commission_per_gram: '100', commission_currency: 'XOF' })).body.data;
    const sale = await sell({ agent_id: agent.id, discount_amount: '42500' });
    const ret = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: sale.id, items: [{ invoice_item_id: sale.items[0].id }] })).body.data;
    assert.equal(ret.refund_amount, '191250');
    await oldStyle(ret, '212500');
    assert.equal(await owedToAgent(agent.id), 1000, 'before: the agent kept everything');

    const dry = await run(ret.id, false);
    assert.deepEqual([dry.refund, dry.commission, dry.review], [{ from: '212500', to: '191250' }, { from: '0', to: '500' }, false]);
    assert.equal((await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id } })).refund_amount.toString(), '212500', 'a dry run saves nothing');

    await run(ret.id, true);
    const done = await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id }, include: { jewellery_sale_return_item: true } });
    assert.deepEqual([done.total_amount.toString(), done.refund_amount.toString(), done.commission_reversed_amount.toString(), done.jewellery_sale_return_item[0].amount.toString()], ['191250', '191250', '500', '191250']);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'sale_return', source_id: ret.id, party_id: { not: null } } });
    assert.equal(row.money_credit.toString(), '191250');
    assert.equal(await owedToAgent(agent.id), 500);
    assert.equal(await run(ret.id, true), null, 'nothing left to correct');
  });

  test('a fixed commission per invoice goes back with the last return only, counted in the order they were made', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Old Fixed Agent', commission_per_invoice: '3000', commission_currency: 'XOF' })).body.data;
    const sale = await sell({ agent_id: agent.id, commission_type: 'per_invoice' });
    const one = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: sale.id, items: [{ invoice_item_id: sale.items[0].id }] })).body.data;
    const two = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: sale.id, items: [{ invoice_item_id: sale.items[1].id }] })).body.data;
    await oldStyle(one, '212500');
    await oldStyle(two, '212500');
    assert.equal(await owedToAgent(agent.id), 3000);
    await run(one.id, true);
    assert.equal(await owedToAgent(agent.id), 3000, 'the first return alone does not bring it back');
    await run(two.id, true);
    assert.equal(await owedToAgent(agent.id), 0, 'the last one does');
  });

  test('a refund already paid for more than the corrected amount is left alone and listed; the commission still goes back', async () => {
    finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
    const accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
    cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
    const agent = (await admin.post('/api/agents').send({ name: 'Paid Agent', commission_per_gram: '100', commission_currency: 'XOF' })).body.data;
    const sale = await sell({ agent_id: agent.id, discount_amount: '42500' });
    const ret = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: sale.id, refund_type: 'refund', items: [{ invoice_item_id: sale.items[0].id }] })).body.data;
    await oldStyle(ret, '212500');
    const pay = await finance.post('/api/jewellery/payments').send({ direction: 'out', method: 'cash', account_id: cash.id, location_id: bko.id, party_id: customer.id, amount: '212500', allocations: [{ sale_return_id: ret.id, amount: '212500' }] });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    assert.equal((await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id } })).status, 'completed');
    const plan = await run(ret.id, true);
    assert.deepEqual([plan.review, plan.paid, plan.refund.to], [true, '212500', '191250']);
    const after = await t.prisma.jewellery_sale_return.findUnique({ where: { id: ret.id } });
    assert.deepEqual([after.refund_amount.toString(), after.commission_reversed_amount.toString(), after.status], ['212500', '500', 'completed'], 'the amount stays, the commission is given back');
  });
});
