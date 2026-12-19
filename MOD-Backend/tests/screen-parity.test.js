import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
// The invoice screen shows amounts worked out in the browser before saving; the server works out the saved
// ones. They must agree to the cent for any bars, rates, premiums, charges, fees, discount and other charges.
import { barRow, lineAmount, rowFine, totals } from '../../MOD-Frontend/src/pages/invoices/lines.js';

let t;
let bko;
let admin;
let accounts;
let party;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Parity Co' })).body.data;
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '50000', sell_rate: '51000', effective_at: '2026-12-10T07:00:00Z' });
});
after(() => t.stop());

// A small seeded generator so a failure can be reproduced.
let seed = 20261219;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const between = (a, b, d) => (a + rnd() * (b - a)).toFixed(d);
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const maybe = (p, f) => (rnd() < p ? f() : '');

describe('the invoice screen and the server agree', () => {
  test('60 random fixed purchases in a 2-decimal currency, then 60 in a currency without decimals: fine weight, every line amount and the total', async () => {
    for (let n = 0; n < 120; n++) {
      const places = n < 60 ? 2 : 0;
      if (n === 60) {
        const xof = (await admin.get('/api/currencies')).body.data.find((c) => c.code === 'XOF');
        assert.equal((await admin.patch(`/api/currencies/${xof.id}`).send({ decimals: 0 })).status, 200);
      }
      const bars = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({ weight: between(5, 1500, 3), karat: pick([between(18, 24, 3), '22', '21.5', '24', between(10, 24, 2)]) }));
      const r = (
        await admin.post('/api/bullion/receptions').send({
          location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: '2026-12-10T08:00:00Z',
          items: bars.map((b) => ({ item_type: 'bar', declared_gross_weight_g: b.weight, declared_karat: b.karat })),
        })
      ).body.data;
      const open = (await accounts.get('/api/bullion/invoices/open-bars').query({ party_id: party.id, metal: 'gold', location_id: bko.id })).body.data;
      const group = open.find((g) => g.id === r.id);
      const base = maybe(0.8, () => between(30000, 70000, pick([0, 2, 4])));
      const rows = group.bars.map((b) => barRow(b, group, { premium: maybe(0.5, () => between(-800, 800, 4)), charges: maybe(0.4, () => between(-9000, 9000, 2)), rate: maybe(0.2, () => between(30000, 70000, 2)) }));
      const fees = Array.from({ length: Math.floor(rnd() * 3) }, (_, i) => ({ key: `f${i}`, description: 'fee', amount: between(0, 90000, 2) }));
      const discount = maybe(0.4, () => between(0, 50000, 2));
      const other = maybe(0.4, () => between(-20000, 20000, 2));
      const res = await accounts.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: '2026-12-10T10:00:00Z', party_id: party.id,
        lab_engagement: false, discount_amount: discount || null, other_charges: other || null,
        lines: [
          ...rows.map((row) => ({ line_type: 'gold', reception_item_id: row.bar.id, value_source: 'declared', rate_per_g: row.rate || base || null, premium_per_g: row.premium || null, other_charges: row.charges || null })),
          ...fees.map((f) => ({ line_type: 'service', description: f.description, amount: f.amount })),
        ],
      });
      const ctx = JSON.stringify({ n, bars, base, rows: rows.map((x) => [x.premium, x.charges, x.rate]), fees: fees.map((f) => f.amount), discount, other });
      assert.equal(res.status, 201, `${ctx} ${JSON.stringify(res.body)}`);
      const inv = res.body.data;
      const gold = inv.lines.filter((l) => l.line_type !== 'service');
      rows.forEach((row, i) => {
        assert.equal(Number(rowFine(row)).toFixed(3), Number(gold[i].fine_weight_g).toFixed(3), `fine of bar ${i + 1} ${ctx}`);
        if (base || row.rate) assert.equal(lineAmount(row, base, places).toFixed(places), Number(gold[i].amount).toFixed(places), `amount of bar ${i + 1} ${ctx}`);
      });
      if (base || rows.every((x) => x.rate)) {
        const sum = totals(rows, fees, base, { discount, other, fixed: true, sale: false, places });
        assert.equal(sum.fine.toFixed(3), Number(inv.total_fine_weight_g).toFixed(3), `total fine ${ctx}`);
        assert.equal(sum.total.toFixed(places), Number(inv.total_amount).toFixed(places), `total ${ctx}`);
      }
    }
  });
});

describe('exact amounts on the screens', () => {
  test('200,000 random weight × rate products agree with the server to the cent (floats did not)', async () => {
    const { mulRound } = await import('../../MOD-Frontend/src/lib/exact.js');
    const { D } = await import('../src/utils/weights.js');
    let seed2 = 7;
    const r2 = () => ((seed2 = (seed2 * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const bad = [];
    for (let i = 0; i < 200000; i++) {
      const w = (r2() * 5000).toFixed(3);
      const rate = (r2() * 90000).toFixed(4);
      const server = D(w).mul(rate).toDecimalPlaces(2).toNumber();
      if (mulRound(w, rate) !== server) bad.push({ w, rate, server, screen: mulRound(w, rate) });
    }
    assert.deepEqual(bad.slice(0, 3), []);
  });

  test('negative premiums and charges round the way the server does', async () => {
    const { amountOf } = await import('../../MOD-Frontend/src/lib/exact.js');
    const { D } = await import('../src/utils/weights.js');
    let seed3 = 11;
    const r3 = () => ((seed3 = (seed3 * 1664525 + 1013904223) % 4294967296) / 4294967296);
    for (let i = 0; i < 50000; i++) {
      const fine = (r3() * 2000).toFixed(3);
      const rate = (30000 + r3() * 40000).toFixed(2);
      const prem = ((r3() - 0.5) * 1600).toFixed(4);
      const chg = ((r3() - 0.5) * 18000).toFixed(2);
      const server = D(fine).mul(D(rate).plus(prem)).plus(chg).toDecimalPlaces(2).toNumber();
      assert.equal(amountOf(fine, rate, prem, chg), server, JSON.stringify({ fine, rate, prem, chg }));
    }
  });
});
