import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

// A currency without decimals (XOF, "Decimals" 0 in Setup > Currencies): every amount the server works out is
// a whole number, typed fees and discounts are rounded to it, and a payment with cents is refused, so an invoice
// can be paid exactly and a party's account closes at zero.

let t;
let bko;
let admin;
let finance;
let cash;
const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;
const whole = (v) => Number.isInteger(Number(v));

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  const xof = (await admin.get('/api/currencies')).body.data.find((c) => c.code === 'XOF');
  const res = await admin.patch(`/api/currencies/${xof.id}`).send({ decimals: 0 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  cash = (await admin.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Safe', opening_balance: '1000000000' })).body.data;
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '50000', sell_rate: '51000', effective_at: at('07', '07') });
});
after(() => t.stop());

const newParty = async (name, extra = {}) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name, ...extra })).body.data;
const receive = async (party, items) => (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('08', '08'), items })).body.data;

describe('a currency with no decimals', () => {
  test('a fixed purchase: lines, fees, discount, other charges, total and commission are whole numbers', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Whole Agent', commission_per_gram: '10.55', commission_per_invoice: '99.5', commission_currency: 'XOF' })).body.data;
    const p = await newParty('Whole Co', { agent_id: agent.id });
    const r = await receive(p, [{ item_type: 'bar', declared_gross_weight_g: '123.457', declared_karat: '21.7' }, { item_type: 'bar', declared_gross_weight_g: '99.99', declared_karat: '22' }]);
    const res = await admin.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10', '10'), party_id: p.id, lab_engagement: false,
      discount_amount: '100.40', other_charges: '-250.60',
      lines: [
        { line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '49873.4567', premium_per_g: '-12.3456', other_charges: '33.33' },
        { line_type: 'gold', reception_item_id: r.items[1].id, rate_per_g: '49873.4567' },
        { line_type: 'service', description: 'Assay', amount: '1500.75' },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    for (const v of [...inv.lines.map((l) => l.amount), inv.sub_total, inv.discount_amount, inv.other_charges, inv.total_amount, inv.commission_amount]) assert.ok(whole(v), `${v} should be a whole number`);
    assert.equal(inv.discount_amount, '100');
    assert.equal(inv.other_charges, '-251');
    assert.equal(inv.lines.find((l) => l.line_type === 'service').amount, '1501');
    // The total is what the lines add up to, with the fees deducted on a purchase.
    const metal = inv.lines.filter((l) => l.line_type !== 'service').reduce((t0, l) => t0 + Number(l.amount), 0);
    assert.equal(Number(inv.total_amount), metal - 1501 - 100 - 251);
  });

  test('an unfixed purchase fixed in parts: allocations whole, the invoice total whole and equal to the ledger', async () => {
    const p = await newParty('Whole Fix Co');
    const r = await receive(p, [{ item_type: 'bar', declared_gross_weight_g: '400.123', declared_karat: '22' }, { item_type: 'bar', declared_gross_weight_g: '300.777', declared_karat: '21.5' }]);
    const inv = (await admin.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('10', '10'), party_id: p.id,
      lines: r.items.map((i, x) => ({ line_type: 'gold', reception_item_id: i.id, premium_per_g: (-50.1234 - x * 7.3333).toFixed(4) })),
    })).body.data;
    assert.ok(whole(inv.provisional_amount) && whole(inv.margin_amount) && whole(inv.payment_limit_amount), 'the unfixed valuation is whole too');
    const fine = Number(inv.total_fine_weight_g);
    const parts = [(fine * 0.31).toFixed(3), (fine * 0.27).toFixed(3)];
    parts.push((fine - Number(parts[0]) - Number(parts[1])).toFixed(3));
    for (const [i, w] of parts.entries()) {
      const fx = await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: w, rate_per_g: (49123.4567 + i * 77.7777).toFixed(4), fixed_at: at('11', '09') });
      assert.equal(fx.status, 201, JSON.stringify(fx.body));
      assert.ok(whole(fx.body.data.amount), `fixing amount ${fx.body.data.amount}`);
    }
    const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(done.fixing_status, 'fixed');
    assert.ok(whole(done.total_amount), done.total_amount);
    const st = (await admin.get('/api/bullion/ledger/statement').query({ party_id: p.id })).body.data;
    assert.equal(-Number(st.closing.money.XOF), Number(done.total_amount));
    for (const row of st.rows) for (const v of [row.money_debit, row.money_credit]) assert.ok(v == null || whole(v), `ledger ${v}`);
    // The pieces' costs are whole and add up to the invoice's metal value.
    const costs = await t.prisma.bullion_inventory.findMany({ where: { reception_item_id: { in: r.items.map((i) => i.id) }, item_type: { not: 'sample' } } });
    assert.ok(costs.every((c) => whole(c.cost_amount)));
    assert.equal(costs.reduce((t0, c) => t0 + Number(c.cost_amount), 0), Number(done.sub_total));
  });

  test('a payment with cents is refused; a whole one pays the invoice exactly', async () => {
    const p = await newParty('Whole Pay Co');
    const r = await receive(p, [{ item_type: 'bar', declared_gross_weight_g: '123.457', declared_karat: '21.7' }]);
    const inv = (await admin.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10', '10'), party_id: p.id, lab_engagement: false, lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '49873.4567' }] })).body.data;
    const pay = (amount) => admin.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: p.id, account_id: cash.id, amount, paid_at: at('12', '09') });
    const bad = await pay(String(Number(inv.total_amount) + 0.5));
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'AMOUNT_DECIMALS');
    const ok = await pay(inv.total_amount);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    await finance.post(`/api/approvals/${ok.body.data.approval_request?.id}/decision`).send({ decision: 'approve' }).catch(() => {});
    const after = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(after.payment_status, 'paid');
    assert.equal(after.paid_amount, inv.total_amount);
  });
});

describe('old invoices with cents are rounded once the currency has no decimals', () => {
  const setDecimals = async (decimals) => {
    const xof = (await admin.get('/api/currencies')).body.data.find((x) => x.code === 'XOF');
    assert.equal((await admin.patch(`/api/currencies/${xof.id}`).send({ decimals })).status, 200);
  };
  const fixedPurchase = async (name) => {
    const agent = (await admin.post('/api/agents').send({ name: `Agent ${name}`, commission_per_gram: '10.55', commission_per_invoice: '99.5', commission_currency: 'XOF' })).body.data;
    const p = await newParty(name, { agent_id: agent.id });
    const r = await receive(p, [{ item_type: 'bar', declared_gross_weight_g: '123.457', declared_karat: '21.7' }, { item_type: 'bar', declared_gross_weight_g: '99.99', declared_karat: '22' }]);
    const res = await admin.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10', '10'), party_id: p.id, lab_engagement: false,
      discount_amount: '100.40', other_charges: '-250.60',
      lines: [
        { line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '49873.4567', premium_per_g: '-12.3456', other_charges: '33.33' },
        { line_type: 'gold', reception_item_id: r.items[1].id, rate_per_g: '49873.4567' },
        { line_type: 'service', description: 'Assay', amount: '1500.75' },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return { p, r, inv: res.body.data };
  };

  test('a fixed purchase saved with cents becomes what a new one gives today; ledger, costs and commission follow', async () => {
    const { roundInvoiceMoney } = await import('../src/modules/bullion/invoices/invoices.service.js');
    const me = await t.prisma.user.findFirst({ select: { id: true } });
    await setDecimals(2);
    const old = await fixedPurchase('Cents Co');
    assert.ok(!whole(old.inv.total_amount), `saved with cents: ${old.inv.total_amount}`);
    await setDecimals(0);
    const changed = await t.prisma.$transaction((tx) => roundInvoiceMoney(tx, { id: me.id }, old.inv.id));
    assert.equal(changed, true);
    const done = (await admin.get(`/api/bullion/invoices/${old.inv.id}`)).body.data;
    for (const v of [...done.lines.map((l) => l.amount), done.sub_total, done.discount_amount, done.other_charges, done.total_amount, done.commission_amount]) assert.ok(v == null || whole(v), `${v} should be whole`);
    // the same invoice made today, in a currency with no decimals, gives the same figures
    const fresh = await fixedPurchase('Fresh Co');
    assert.deepEqual([done.sub_total, done.total_amount, done.commission_amount, done.lines.map((l) => l.amount)], [fresh.inv.sub_total, fresh.inv.total_amount, fresh.inv.commission_amount, fresh.inv.lines.map((l) => l.amount)]);
    const st = (await admin.get('/api/bullion/ledger/statement').query({ party_id: old.p.id })).body.data;
    assert.equal(-Number(st.closing.money.XOF), Number(done.total_amount), 'the ledger follows');
    const costs = await t.prisma.bullion_inventory.findMany({ where: { reception_item_id: { in: old.r.items.map((i) => i.id) }, item_type: { not: 'sample' } } });
    assert.ok(costs.every((x) => whole(x.cost_amount)));
    assert.equal(costs.reduce((t0, x) => t0 + Number(x.cost_amount), 0), Number(done.sub_total) + 1501 - 100 - 251, 'the costs are the metal lines (before the fee) with the header discount and charges, as for a new purchase');
    assert.equal(await t.prisma.$transaction((tx) => roundInvoiceMoney(tx, { id: me.id }, old.inv.id)), false, 'nothing left to round');
  });

  test('an unfixed purchase with fixings saved with cents is worked out again from rounded fixings', async () => {
    const { roundInvoiceMoney } = await import('../src/modules/bullion/invoices/invoices.service.js');
    const { roundFixingMoney } = await import('../src/modules/bullion/fixings/fixings.service.js');
    const me = await t.prisma.user.findFirst({ select: { id: true } });
    await setDecimals(2);
    const p = await newParty('Cents Fix Co');
    const r = await receive(p, [{ item_type: 'bar', declared_gross_weight_g: '400.123', declared_karat: '22' }, { item_type: 'bar', declared_gross_weight_g: '300.777', declared_karat: '21.5' }]);
    const inv = (await admin.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('10', '10'), party_id: p.id,
      lines: r.items.map((i, x) => ({ line_type: 'gold', reception_item_id: i.id, premium_per_g: (-50.1234 - x * 7.3333).toFixed(4) })),
    })).body.data;
    const fine = Number(inv.total_fine_weight_g);
    const parts = [(fine * 0.31).toFixed(3), (fine * 0.27).toFixed(3)];
    parts.push((fine - Number(parts[0]) - Number(parts[1])).toFixed(3));
    for (const [i, w] of parts.entries()) {
      const fx = await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: w, rate_per_g: (49123.4567 + i * 77.7777).toFixed(4), fixed_at: at('11', '09') });
      assert.equal(fx.status, 201, JSON.stringify(fx.body));
    }
    const old = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(old.fixing_status, 'fixed');
    assert.ok(!whole(old.total_amount), `saved with cents: ${old.total_amount}`);
    await setDecimals(0);
    for (const fx of await t.prisma.bullion_fixing.findMany({ where: { party_id: p.id } })) await t.prisma.$transaction((tx) => roundFixingMoney(tx, { id: me.id }, fx.id));
    await t.prisma.$transaction((tx) => roundInvoiceMoney(tx, { id: me.id }, inv.id));
    const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.ok(whole(done.total_amount) && whole(done.sub_total) && whole(done.provisional_amount ?? 0), done.total_amount);
    for (const a of await t.prisma.bullion_fixing_allocation.findMany({ where: { invoice_id: inv.id } })) assert.ok(whole(a.amount), `allocation ${a.amount}`);
    for (const fx of await t.prisma.bullion_fixing.findMany({ where: { party_id: p.id } })) assert.ok(whole(fx.amount), `fixing ${fx.amount}`);
    const st = (await admin.get('/api/bullion/ledger/statement').query({ party_id: p.id })).body.data;
    assert.equal(-Number(st.closing.money.XOF), Number(done.total_amount), 'the ledger follows');
  });
});
