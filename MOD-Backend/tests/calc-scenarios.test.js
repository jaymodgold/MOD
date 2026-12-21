import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { setup } from './helpers.js';

// Jewellery sales, returns and instalments run with demo-like inputs (many random sales), each result checked against a
// separate hand calculation written here with exact decimals: line = net x rate + making, total = lines - discount,
// commission = net x rate, a return of every line refunds exactly what was charged, instalments add up to what is owed.

const D = (v) => new Prisma.Decimal(v ?? 0);
const money = (v) => D(v).toDecimalPlaces(2);
let seed = 20261221;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (lo, hi, places = 3) => D(lo + rnd() * (hi - lo)).toDecimalPlaces(places).toString();

let t;
let bko;
let admin;
let sales;
let salesManager;
let customer;
let agent;
let ring;
const RATE = 40000;
const TRIALS = 25;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Calc Customer' })).body.data;
  agent = (await admin.post('/api/agents').send({ name: 'Calc Agent', commission_per_gram: '37.5', commission_currency: 'XOF' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: String(RATE), effective_at: '2026-12-01T00:00:00Z' }] });
});
after(() => t.stop());

/** `n` new tagged rings of random weights, some with their own making type and value. */
async function pieces(n) {
  const items = Array.from({ length: n }, () => {
    const own = rnd() < 0.5;
    const type = pick(['per_gram', 'per_piece']);
    return { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: between(2, 40), ...(own && { making_charge_type: type, making_charge_value: type === 'per_gram' ? between(500, 4000, 2) : between(5000, 60000, 0) }) };
  });
  const res = await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return t.prisma.jewellery_stock.findMany({ where: { category_id: ring.id, status: 'in_stock', tag_no: { not: null } }, orderBy: { id: 'desc' }, take: n });
}

describe('jewellery sales and returns against a hand calculation', () => {
  test(`${TRIALS} random sales: lines, total, commission and ledger are what the hand calculation gives; returning every line refunds exactly the total`, async () => {
    for (let trial = 1; trial <= TRIALS; trial += 1) {
      const stock = await pieces(1 + Math.floor(rnd() * 4));
      const typed = stock.map((s) => (rnd() < 0.3 ? { stock_id: s.id, making_charge_value: between(1000, 5000, 2) } : { stock_id: s.id }));
      // the hand calculation
      let sumNet = D(0);
      let lines = D(0);
      const expected = stock.map((s, i) => {
        const net = D(s.net_weight_g);
        const type = s.making_charge_type ?? 'per_gram';
        const value = typed[i].making_charge_value ?? s.making_charge_value ?? 2500;
        const metal = money(net.mul(RATE));
        const making = type === 'per_piece' ? money(D(1).mul(value)) : money(net.mul(value));
        sumNet = sumNet.plus(net);
        lines = lines.plus(metal).plus(making);
        return { metal: metal.toString(), making: making.toString(), amount: metal.plus(making).toString() };
      });
      const discount = rnd() < 0.5 ? money(lines.mul(D(rnd() * 0.3))) : D(0);
      const total = lines.minus(discount);
      const withAgent = rnd() < 0.5;
      const res = await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: typed, ...(discount.gt(0) && { discount_amount: discount.toString() }), ...(withAgent && { agent_id: agent.id }) });
      assert.equal(res.status, 201, `trial ${trial}: ${JSON.stringify(res.body)}`);
      const inv = res.body.data;
      assert.deepEqual(inv.items.map((l) => [l.metal_amount, l.making_amount, l.amount]), expected.map((e) => [e.metal, e.making, e.amount]), `trial ${trial} lines`);
      assert.equal(inv.total_amount, total.toString(), `trial ${trial} total`);
      if (withAgent) assert.equal(inv.commission_amount, money(sumNet.mul('37.5')).toString(), `trial ${trial} commission`);
      await salesManager.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
      const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'invoice', source_id: inv.id, party_id: customer.id } });
      assert.equal(row.money_debit.toString(), total.toString(), `trial ${trial} ledger`);

      // return every line (in one or two returns): the refunds add up to exactly what was charged
      const split = inv.items.length > 1 && rnd() < 0.5 ? 1 : inv.items.length;
      const first = inv.items.slice(0, split);
      const second = inv.items.slice(split);
      let refunded = D(0);
      for (const part of [first, second].filter((p) => p.length)) {
        const r = await salesManager.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: part.map((l) => ({ invoice_item_id: l.id })) });
        assert.equal(r.status, 201, `trial ${trial} return: ${JSON.stringify(r.body)}`);
        refunded = refunded.plus(r.body.data.refund_amount);
      }
      assert.equal(refunded.toString(), total.toString(), `trial ${trial}: the refunds add up to what was charged`);
      const back = await t.prisma.jewellery_party_ledger.findMany({ where: { party_id: customer.id, source_id: inv.id } });
      assert.ok(back.length >= 1);
    }
  });

  test('instalments: whole parts, the last takes the rest, and they add up to what is owed', async () => {
    for (let trial = 1; trial <= 12; trial += 1) {
      const stock = await pieces(1 + Math.floor(rnd() * 3));
      const inv = (await salesManager.post('/api/jewellery/invoices').send({ party_id: customer.id, items: stock.map((s) => ({ stock_id: s.id })) })).body.data;
      const count = 2 + Math.floor(rnd() * 5);
      const plan = await salesManager.post(`/api/jewellery/installments/invoice/${inv.id}`).send({ count, first_due_date: '2027-01-10', every: pick(['week', 'month']) });
      assert.equal(plan.status, 200, `trial ${trial}: ${JSON.stringify(plan.body)}`);
      const parts = (plan.body.data.installments ?? plan.body.data).map((p) => D(p.amount));
      assert.equal(parts.length, count);
      assert.equal(parts.reduce((s, p) => s.plus(p), D(0)).toString(), D(inv.total_amount).toString(), `trial ${trial}: the parts add up to the total`);
      assert.ok(parts.slice(0, -1).every((p) => p.eq(p.toDecimalPlaces(0)) && p.eq(parts[0])), 'the first parts are equal whole amounts');
    }
  });
});

describe('old gold and repairs against a hand calculation', () => {
  test('random old gold receipts: each line = net x rate x (100 - deduction) / 100, the total is their sum, and we owe the customer exactly that', async () => {
    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: String(RATE), old_gold_buy_rate_per_g: '31250.5', effective_at: '2026-12-02T00:00:00Z' }] });
    for (let trial = 1; trial <= 15; trial += 1) {
      const items = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ metal: 'gold', purity_name: '18K', net_weight_g: between(1, 60), ...(rnd() < 0.6 && { deduction_pct: between(0, 15, 2) }) }));
      const lines = items.map((i) => money(D(i.net_weight_g).mul('31250.5').mul(D(100).minus(i.deduction_pct ?? 0)).div(100)));
      const total = lines.reduce((s, x) => s.plus(x), D(0));
      const res = await salesManager.post('/api/jewellery/old-gold').send({ transaction_type: 'buy', party_id: customer.id, items });
      assert.equal(res.status, 201, `trial ${trial}: ${JSON.stringify(res.body)}`);
      const og = res.body.data;
      assert.deepEqual(og.items.map((i) => i.amount), lines.map((x) => x.toString()), `trial ${trial} lines`);
      assert.equal(og.total_value, total.toString(), `trial ${trial} total`);
      const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'old_gold', source_id: og.id } });
      assert.equal(row.money_credit.toString(), total.toString(), `trial ${trial}: we owe the customer the value`);
    }
  });

  test('random repairs: added metal x the sell rate + the charge is the total, and the customer owes exactly that', async () => {
    for (let trial = 1; trial <= 10; trial += 1) {
      const added = rnd() < 0.7 ? between(0.1, 6) : null;
      const charge = between(500, 20000, 2);
      const r = (await sales.post('/api/jewellery/repairs').send({ party_id: customer.id, item_description: `Repair ${trial}`, metal: 'gold', purity_name: '18K', problem: 'resize', weight_before_g: '5' })).body.data;
      await sales.post(`/api/jewellery/repairs/${r.id}/start`).send({});
      const ready = await sales.post(`/api/jewellery/repairs/${r.id}/ready`).send({ weight_after_g: '6', ...(added && { added_metal_g: added }), repair_charge: charge });
      assert.equal(ready.status, 200, `trial ${trial}: ${JSON.stringify(ready.body)}`);
      const metal = added ? money(D(added).mul(RATE)) : D(0);
      assert.equal(ready.body.data.total_amount, metal.plus(charge).toString(), `trial ${trial} total`);
      const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'repair', source_id: r.id } });
      assert.equal(row.money_debit.toString(), metal.plus(charge).toString(), `trial ${trial} ledger`);
    }
  });
});

describe('what a customer still owes follows returns', () => {
  test('receivables: an unpaid invoice that was returned in full is not owed; a part return lowers what is owed by its refund', async () => {
    const accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
    const who = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Returning Customer' })).body.data;
    const owed = async () => (await accounts.get('/api/jewellery/reports/receivables').query({ party_id: who.id })).body.data.rows.reduce((s, r) => s.plus(r.total), D(0));
    const stock = await pieces(2);
    const inv = (await salesManager.post('/api/jewellery/invoices').send({ party_id: who.id, items: stock.map((s) => ({ stock_id: s.id })) })).body.data;
    await salesManager.post(`/api/jewellery/invoices/${inv.id}/deliver`).send({});
    assert.equal((await owed()).toString(), D(inv.total_amount).toString(), 'before any return it owes the whole invoice');
    const one = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: inv.items[0].id }] })).body.data;
    assert.equal((await owed()).toString(), D(inv.total_amount).minus(one.refund_amount).toString(), 'a part return lowers it by what was refunded');
    const two = (await salesManager.post('/api/jewellery/returns').send({ invoice_id: inv.id, items: [{ invoice_item_id: inv.items[1].id }] })).body.data;
    assert.equal(D(one.refund_amount).plus(two.refund_amount).toString(), D(inv.total_amount).toString());
    assert.equal((await owed()).toString(), '0', 'returned in full: nothing is owed');
    // and it agrees with the customer's ledger account
    const st = (await accounts.get('/api/jewellery/ledger/statement').query({ party_id: who.id })).body.data;
    assert.equal(st.closing.money.XOF ?? '0', '0');
    // nor can a payment be put on goods that came back
    const cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Calc cash' })).body.data;
    const pay = await sales.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, party_id: who.id, amount: '1000', paid_at: '2026-12-20', allocations: [{ invoice_id: inv.id, amount: '1000' }] });
    assert.equal(pay.status, 400, JSON.stringify(pay.body));
    assert.match(pay.body.error.code, /ALLOCATION|ROOM|ABOVE|EXCEED|TOO/i);
  });
});
