import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let customer;
let agent;
let lotId;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Wholesale Buyer' })).body.data;
  agent = (await admin.post('/api/agents').send({ name: 'Agent J', commission_per_gram: '500', commission_currency: 'XOF' })).body.data;
  const chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '200' }] });
  lotId = (await t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id } })).id;
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '22K', purity_pct: '91.6', sell_rate_per_g: '48000', wholesale_rate_per_g: '46000', effective_at: '2026-12-01T00:00:00Z' }] });
});
after(() => t.stop());

const wholesale = (body) => accounts.post('/api/jewellery/invoices').send({ location_id: bko.id, sale_type: 'wholesale', party_id: customer.id, ...body });
const rows = (source_type, source_id) => t.prisma.jewellery_party_ledger.findMany({ where: { source_type, source_id }, orderBy: { id: 'asc' } });

describe('jewellery wholesale', () => {
  test('money: wholesale rate + making; agent commission waits for delivery; who may sell', async () => {
    const res = await wholesale({ agent_id: agent.id, items: [{ stock_id: lotId, weight_g: '10' }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    // 10 x 46,000 + 10 x 1,500; commission 10 g x 500 (agent default)
    assert.deepEqual([inv.total_amount, inv.commission_type, inv.commission_value, inv.commission_amount], ['475000', 'per_gram', '500', '5000']);
    const r = await rows('invoice', inv.id);
    assert.deepEqual(r.map((x) => [x.party_id, x.agent_id, x.money_debit?.toString()]), [[customer.id, null, '475000']], 'no commission before delivery');

    assert.equal((await accounts.post('/api/jewellery/invoices').send({ location_id: bko.id, walk_in_name: 'X', items: [{ stock_id: lotId, weight_g: '1' }] })).status, 403, 'Accounts: wholesale only');
    assert.equal((await wholesale({ party_id: null, walk_in_name: 'X', items: [{ stock_id: lotId, weight_g: '1' }] })).body.error.code, 'WHOLESALE_PARTY');
    assert.equal((await admin.post('/api/jewellery/invoices').send({ location_id: bko.id, walk_in_name: 'X', settlement_type: 'metal', metal: 'gold', items: [{ stock_id: lotId, weight_g: '1' }] })).body.error.code, 'RETAIL_MONEY');
  });

  test('unfixed: grams owed until sell fixings turn them into money', async () => {
    const f1 = (await finance.post('/api/jewellery/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'sell', party_id: customer.id, weight_g: '5', rate_per_g: '45000' })).body.data;
    assert.equal(f1.status, 'open');
    assert.equal((await wholesale({ settlement_type: 'unfixed', metal: 'gold', items: [{ stock_id: lotId, weight_g: '20', rate_per_g: '1' }] })).body.error.code, 'NO_RATE');

    const res = await wholesale({ settlement_type: 'unfixed', metal: 'gold', items: [{ stock_id: lotId, weight_g: '20' }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    let inv = (await accounts.get(`/api/jewellery/invoices/${res.body.data.id}`)).body.data;
    // fine 20 x 91.6% = 18.32 g; making 30,000; 5 g fixed at 45,000 = 225,000
    assert.deepEqual([inv.total_fine_weight_g, inv.fixed_weight_g, inv.fixing_status, inv.metal_amount, inv.total_amount], ['18.32', '5', 'partly_fixed', '225000', '255000']);
    const [row] = await rows('invoice', inv.id);
    assert.deepEqual([row.metal_debit_g.toString(), row.money_debit.toString()], ['18.32', '30000'], 'the customer owes the grams and the making');
    const [fx] = await rows('fixing', f1.id);
    assert.deepEqual([fx.metal_credit_g.toString(), fx.money_debit.toString()], ['5', '225000'], 'sell fixing: grams become money owed');

    const f2 = (await finance.post('/api/jewellery/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'sell', party_id: customer.id, weight_g: '20', rate_per_g: '46000' })).body.data;
    assert.deepEqual([f2.status, f2.allocated_weight_g], ['partly_allocated', '13.32']);
    inv = (await accounts.get(`/api/jewellery/invoices/${inv.id}`)).body.data;
    assert.deepEqual([inv.fixing_status, inv.total_amount], ['fixed', String(30000 + 225000 + 13.32 * 46000)]);
    assert.equal((await accounts.put(`/api/jewellery/invoices/${inv.id}`).send({ party_id: customer.id, items: [{ stock_id: lotId, weight_g: '1' }] })).body.error.code, 'INVOICE_FIXED');
  });

  test('metal: the customer owes fine grams plus making', async () => {
    const res = await wholesale({ settlement_type: 'metal', metal: 'gold', items: [{ stock_id: lotId, weight_g: '10' }], discount_amount: '5000' });
    const [row] = await rows('invoice', res.body.data.id);
    assert.deepEqual([row.metal_debit_g.toString(), row.money_debit.toString()], ['9.16', '10000'], 'making 15,000 - discount 5,000');
  });
});
