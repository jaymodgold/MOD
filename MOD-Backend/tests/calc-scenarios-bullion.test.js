import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { setup } from './helpers.js';

// Bullion purchases and sales run with demo-like inputs (many random bars, rates, premiums, charges, fees, discounts), every
// result checked against a separate hand calculation: line = fine x (rate + premium) + charges, total = lines -/+ fees - discount
// + other charges, stock cost = lines + other - discount, payments settle the invoice and the party's account to zero, the cash
// book moves by what was paid, and the profit of selling it all is the sale less the cost.

const D = (v) => new Prisma.Decimal(v ?? 0);
const money = (v) => D(v).toDecimalPlaces(2);
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const between = (lo, hi, places) => D(lo + rnd() * (hi - lo)).toDecimalPlaces(places).toString();
const TRIALS = 20;
const OPENING = '9000000000';

let t;
let bko;
let admin;
let finance;
let cash;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  cash = (await finance.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Safe', opening_balance: OPENING })).body.data;
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;
const closing = async (partyId) => (await finance.get('/api/bullion/ledger/statement').query({ party_id: partyId })).body.data.closing.money.XOF ?? '0';
/** The payment is split in 1 to 3 parts that add up to exactly the total. */
function splits(total) {
  const n = 1 + Math.floor(rnd() * 3);
  const parts = [];
  let left = D(total);
  for (let i = 1; i < n; i += 1) { const p = money(left.mul(D(0.2 + rnd() * 0.4))); parts.push(p); left = left.minus(p); }
  parts.push(left);
  return parts.filter((p) => p.gt(0));
}

describe('bullion purchases and sales against a hand calculation', () => {
  test(`${TRIALS} random purchases, then sold in full: invoice, stock cost, payments, ledger, cash book and profit`, async () => {
    let cashExpected = D(OPENING);
    let tradingExpected = D(0);
    let feesExpected = D(0);
    for (let trial = 1; trial <= TRIALS; trial += 1) {
      const supplier = await newParty(`Supplier ${trial}`);
      const buyer = await newParty(`Buyer ${trial}`);
      const bars = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ gross: between(80, 1200, 3), purity: between(86, 99.9, 3) }));
      const rec = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: supplier.id, received_at: '2027-02-05T08:00:00Z', items: bars.map((b) => ({ item_type: 'bar', declared_gross_weight_g: b.gross, declared_purity_pct: b.purity })) })).body.data;
      assert.ok(rec?.items?.length === bars.length, `trial ${trial}: reception`);

      // ---- the purchase, by hand
      const lines = bars.map((b, i) => ({ id: rec.items[i].id, fine: D(b.gross).mul(b.purity).div(100).toDecimalPlaces(3), rate: between(45000, 55000, 4), premium: rnd() < 0.6 ? between(-120, 150, 4) : null, charges: rnd() < 0.3 ? between(-500, 900, 2) : null }));
      const amounts = lines.map((l) => money(l.fine.mul(D(l.rate).plus(l.premium ?? 0)).plus(l.charges ?? 0)));
      const metal = amounts.reduce((s, a) => s.plus(a), D(0));
      const fee = rnd() < 0.5 ? between(500, 4000, 2) : null;
      const discount = rnd() < 0.5 ? between(100, 3000, 2) : null;
      const other = rnd() < 0.5 ? between(-900, 1500, 2) : null;
      const total = metal.minus(fee ?? 0).minus(discount ?? 0).plus(other ?? 0);
      const cost = metal.plus(other ?? 0).minus(discount ?? 0);
      const res = await admin.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: '2027-02-10T10:00:00Z', party_id: supplier.id, lab_engagement: false,
        ...(discount && { discount_amount: discount }), ...(other && { other_charges: other }),
        lines: [
          ...lines.map((l) => ({ line_type: 'gold', reception_item_id: l.id, value_source: 'declared', rate_per_g: l.rate, ...(l.premium && { premium_per_g: l.premium }), ...(l.charges && { other_charges: l.charges }) })),
          ...(fee ? [{ line_type: 'service', description: 'Assay', amount: fee }] : []),
        ],
      });
      assert.equal(res.status, 201, `trial ${trial}: ${JSON.stringify(res.body)}`);
      const inv = res.body.data;
      assert.deepEqual(inv.lines.filter((l) => l.line_type !== 'service').map((l) => [l.fine_weight_g, l.amount]), lines.map((l, i) => [l.fine.toString(), amounts[i].toString()]), `trial ${trial} lines`);
      assert.equal(inv.total_amount, total.toString(), `trial ${trial} total`);
      assert.equal(await closing(supplier.id), total.neg().toString(), `trial ${trial}: we owe the supplier the total`);
      const stocks = await t.prisma.bullion_inventory.findMany({ where: { reception_item_id: { in: lines.map((l) => l.id) }, item_type: { not: 'sample' } } });
      assert.equal(stocks.reduce((s, x) => s.plus(x.cost_amount ?? 0), D(0)).toString(), cost.toString(), `trial ${trial}: the stock costs add up to the lines with the header discount and charges`);

      // ---- pay it in 1 to 3 payments: paid, and the account is at zero
      for (const part of splits(total)) {
        const p = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: supplier.id, account_id: cash.id, amount: part.toString(), paid_at: '2027-02-12T09:00:00Z' });
        assert.equal(p.status, 201, `trial ${trial} payment: ${JSON.stringify(p.body)}`);
      }
      cashExpected = cashExpected.minus(total);
      const paid = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
      assert.deepEqual([paid.payment_status, paid.paid_amount], ['paid', total.toString()], `trial ${trial} paid`);
      assert.equal(await closing(supplier.id), '0', `trial ${trial}: the supplier's account is at zero`);

      // ---- sell all of it: the profit is the sale less the cost; the buyer pays and is at zero
      const sellRates = stocks.map(() => between(46000, 57000, 4));
      const saleAmounts = stocks.map((s, i) => money(D(s.fine_weight_g).mul(sellRates[i])));
      const saleMetal = saleAmounts.reduce((a, x) => a.plus(x), D(0));
      const saleFee = rnd() < 0.4 ? between(300, 2500, 2) : null;
      const saleDiscount = rnd() < 0.4 ? between(100, 2000, 2) : null;
      const saleOther = rnd() < 0.4 ? between(100, 1500, 2) : null;
      const saleTotal = saleMetal.plus(saleFee ?? 0).minus(saleDiscount ?? 0).plus(saleOther ?? 0);
      const sale = await admin.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: '2027-03-10T10:00:00Z', party_id: buyer.id,
        ...(saleDiscount && { discount_amount: saleDiscount }), ...(saleOther && { other_charges: saleOther }),
        lines: [...stocks.map((s, i) => ({ line_type: 'gold', inventory_id: s.id, rate_per_g: sellRates[i] })), ...(saleFee ? [{ line_type: 'service', description: 'Handling', amount: saleFee }] : [])],
      });
      assert.equal(sale.status, 201, `trial ${trial} sale: ${JSON.stringify(sale.body)}`);
      assert.equal(sale.body.data.total_amount, saleTotal.toString(), `trial ${trial} sale total`);
      assert.equal(await closing(buyer.id), saleTotal.toString(), `trial ${trial}: the buyer owes the sale total`);
      for (const part of splits(saleTotal)) {
        const p = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'in', method: 'cash', party_id: buyer.id, account_id: cash.id, amount: part.toString(), paid_at: '2027-03-12T09:00:00Z' });
        assert.equal(p.status, 201, `trial ${trial} receipt: ${JSON.stringify(p.body)}`);
      }
      cashExpected = cashExpected.plus(saleTotal);
      assert.equal(await closing(buyer.id), '0', `trial ${trial}: the buyer's account is at zero`);
      tradingExpected = tradingExpected.plus(saleMetal.minus(saleDiscount ?? 0).plus(saleOther ?? 0)).minus(cost);
      feesExpected = feesExpected.plus(saleFee ?? 0);
    }
    const account = (await finance.get(`/api/bullion/accounts/${cash.id}`)).body.data;
    assert.equal(account.balance, cashExpected.toString(), 'the cash book moved by what was paid and received');
    const pl = (await admin.get('/api/bullion/reports/profit-loss').query({ from: '2027-03-01T00:00:00Z', to: '2027-03-31T23:59:59Z' })).body.data.currencies.find((c) => c.currency === 'XOF').lines;
    assert.equal(pl.trading, tradingExpected.toString(), 'trading profit = every sale (metal, discount, other charges) less the cost of what was sold');
    assert.equal(pl.fees, feesExpected.toString(), 'the sale fees are their own line');
  });
});

describe('unfixed purchases fixed in parts against a hand calculation', () => {
  test('random bars with premiums and charges, fixed by 1 to 4 fixings at different rates: total, stock cost, ledger and payment', async () => {
    for (let trial = 1; trial <= 15; trial += 1) {
      const supplier = await newParty(`Unfixed Supplier ${trial}`);
      const bars = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ gross: between(100, 900, 3), purity: between(88, 99.9, 3) }));
      const rec = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: supplier.id, received_at: '2027-04-05T08:00:00Z', items: bars.map((b) => ({ item_type: 'bar', declared_gross_weight_g: b.gross, declared_purity_pct: b.purity })) })).body.data;
      const lines = bars.map((b, i) => ({ id: rec.items[i].id, fine: D(b.gross).mul(b.purity).div(100).toDecimalPlaces(3), premium: rnd() < 0.7 ? between(-150, 200, 4) : null, charges: rnd() < 0.3 ? between(-400, 700, 2) : null }));
      const fine = lines.reduce((s, l) => s.plus(l.fine), D(0));
      const fee = rnd() < 0.4 ? between(300, 2500, 2) : null;
      const discount = rnd() < 0.4 ? between(100, 1500, 2) : null;
      const other = rnd() < 0.4 ? between(-600, 900, 2) : null;
      const inv = (await admin.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: '2027-04-10T10:00:00Z', party_id: supplier.id, lab_engagement: false,
        ...(discount && { discount_amount: discount }), ...(other && { other_charges: other }),
        lines: [...lines.map((l) => ({ line_type: 'gold', reception_item_id: l.id, value_source: 'declared', ...(l.premium && { premium_per_g: l.premium }), ...(l.charges && { other_charges: l.charges }) })), ...(fee ? [{ line_type: 'service', description: 'Assay', amount: fee }] : [])],
      })).body.data;
      assert.equal(inv.total_fine_weight_g, fine.toString(), `trial ${trial}: fine`);
      // 1 to 4 fixings that add up to the fine grams
      const k = 1 + Math.floor(rnd() * 4);
      const weights = [];
      let left = fine;
      for (let i = 1; i < k && left.gt(0.002); i += 1) { const w = D(left.mul(D(0.25 + rnd() * 0.4))).toDecimalPlaces(3); weights.push(w); left = left.minus(w); }
      weights.push(left);
      let fixedValue = D(0);
      for (const w of weights) {
        const rate = between(46000, 54000, 4);
        const f = await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: supplier.id, weight_g: w.toString(), rate_per_g: rate, fixed_at: '2027-04-12T09:00:00Z' });
        assert.equal(f.status, 201, `trial ${trial} fixing: ${JSON.stringify(f.body)}`);
        fixedValue = fixedValue.plus(money(w.mul(rate)));
      }
      // the premium (and the bars' own charges) is a lump worked out once on the whole invoice
      const premium = money(lines.reduce((s, l) => s.plus(l.fine.mul(l.premium ?? 0)).plus(l.charges ?? 0), D(0)));
      const total = fixedValue.plus(premium).minus(fee ?? 0).minus(discount ?? 0).plus(other ?? 0);
      const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
      assert.equal(done.fixing_status, 'fixed', `trial ${trial}`);
      assert.equal(done.total_amount, total.toString(), `trial ${trial}: total = the fixings + the premium - the fee - the discount + other charges`);
      assert.equal(await closing(supplier.id), total.neg().toString(), `trial ${trial}: the ledger agrees to the cent`);
      const stocks = await t.prisma.bullion_inventory.findMany({ where: { reception_item_id: { in: lines.map((l) => l.id) }, item_type: { not: 'sample' } } });
      assert.equal(stocks.reduce((s, x) => s.plus(x.cost_amount ?? 0), D(0)).toString(), fixedValue.plus(premium).plus(other ?? 0).minus(discount ?? 0).toString(), `trial ${trial}: the stock costs add up`);
      for (const part of splits(total)) assert.equal((await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: supplier.id, account_id: cash.id, amount: part.toString(), paid_at: '2027-04-14T09:00:00Z' })).status, 201);
      assert.equal(await closing(supplier.id), '0', `trial ${trial}: paid in full`);
    }
  });
});
