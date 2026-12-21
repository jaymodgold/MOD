import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let manager;

const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;

/** An unfixed purchase of one 985 g fine piece, premium -50/g, provisional 50,000, margin 10%. */
async function unfixed(party, day = '05', extra = {}) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at(day, '08'),
      items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
    })
  ).body.data;
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', invoice_date: at(day, '10'),
    party_id: party.id, margin_pct: '10', provisional_rate_per_g: '50000',
    lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-50' }],
    ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body.data, reception: r };
}

const fixing = (who, party, extra = {}) =>
  who.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, fixed_at: at('09', '09'), weight_g: '1500', rate_per_g: '51000', ...extra });
const invoice = async (id) => (await accounts.get(`/api/bullion/invoices/${id}`)).body.data;

describe('bullion fixing', () => {
  test("Accounts' fixing waits for Finance; approval allocates oldest invoices first", async () => {
    const party = await newParty('Fix Co A');
    const inv1 = await unfixed(party, '05');
    const inv2 = await unfixed(party, '06');

    const res = await fixing(accounts, party);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const fx = res.body.data;
    assert.match(fx.fixing_no, /^BKO-FX-2026-\d{5}$/);
    assert.equal(fx.status, 'pending');
    assert.equal(fx.amount, '76500000');
    assert.equal(fx.allocations.length, 0);
    assert.equal((await invoice(inv1.id)).fixed_weight_g, '0', 'a waiting fixing does nothing');

    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'approve' });
    const after = (await accounts.get(`/api/bullion/fixings/${fx.id}`)).body.data;
    assert.equal(after.status, 'allocated');
    assert.equal(after.free_weight_g, '0');
    assert.deepEqual(after.allocations.map((a) => [a.invoice.invoice_no, a.weight_g]), [[inv1.invoice_no, '985'], [inv2.invoice_no, '515']]);

    const i1 = await invoice(inv1.id);
    assert.equal(i1.fixing_status, 'fixed');
    assert.equal(i1.status, 'final');
    assert.equal(i1.total_amount, '50185750'); // 985 x (51,000 - 50)
    assert.equal(i1.provisional_amount, '0');
    assert.equal(i1.payment_limit_amount, '50185750');

    const i2 = await invoice(inv2.id);
    assert.equal(i2.fixing_status, 'partly_fixed');
    assert.equal(i2.status, 'provisional');
    assert.equal(i2.fixed_weight_g, '515');
    assert.equal(i2.total_amount, '26239250'); // 515 x 50,950
    // 470 g open: provisional 470 x 49,950 = 23,476,500; margin 2,347,650
    assert.equal(i2.provisional_amount, '23476500');
    assert.equal(i2.payment_limit_amount, '47368100');

    // Allocated: no edit; changes go through allocations or cancel.
    assert.equal((await accounts.patch(`/api/bullion/fixings/${fx.id}`).send({ rate_per_g: '1' })).body.error.code, 'FIXING_LOCKED');
  });

  test('allocations can be removed and added by hand; checks on grams and invoices', async () => {
    const party = await newParty('Fix Co B');
    const inv = await unfixed(party, '05');
    const fx = (await fixing(finance, party, { weight_g: '600', auto_allocate: false })).body.data;
    assert.equal(fx.status, 'open', 'Finance needs no approval');
    assert.equal(fx.allocations.length, 0);

    assert.equal((await accounts.post(`/api/bullion/fixings/${fx.id}/allocations`).send({ invoice_id: inv.id, weight_g: '700' })).body.error.code, 'FIXING_EXCEEDED');
    let res = await accounts.post(`/api/bullion/fixings/${fx.id}/allocations`).send({ invoice_id: inv.id, weight_g: '400' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.status, 'partly_allocated');
    res = await accounts.post(`/api/bullion/fixings/${fx.id}/allocations`).send({ invoice_id: inv.id, weight_g: '200' });
    assert.equal(res.body.data.allocations.length, 1, 'added to the same allocation');
    assert.equal(res.body.data.allocations[0].weight_g, '600');
    assert.equal((await invoice(inv.id)).fixed_weight_g, '600');

    // Wrong side and fixed-price invoices are refused.
    const sell = (await fixing(finance, party, { fixing_type: 'sell', weight_g: '10' })).body.data;
    assert.equal((await accounts.post(`/api/bullion/fixings/${sell.id}/allocations`).send({ invoice_id: inv.id, weight_g: '1' })).body.error.code, 'FIXING_MISMATCH');
    const other = await newParty('Fix Co Other');
    const otherInv = await unfixed(other, '05');
    const big = (await fixing(finance, party, { weight_g: '10', auto_allocate: false })).body.data;
    assert.equal((await accounts.post(`/api/bullion/fixings/${big.id}/allocations`).send({ invoice_id: otherInv.id, weight_g: '1' })).body.error.code, 'FIXING_MISMATCH');
    assert.equal((await accounts.post(`/api/bullion/fixings/${big.id}/allocations`).send({ invoice_id: inv.id, weight_g: '386' })).body.error.code, 'FIXING_EXCEEDED');

    // Remove it: the invoice is unfixed again and the fixing is open.
    const allocId = res.body.data.allocations[0].id;
    const removed = await accounts.delete(`/api/bullion/fixings/${fx.id}/allocations/${allocId}`);
    assert.equal(removed.body.data.status, 'open');
    const back = await invoice(inv.id);
    assert.equal(back.fixing_status, 'unfixed');
    assert.equal(back.total_amount, null);
    assert.equal(back.provisional_amount, '49200750');

    // Unallocated again: it can be edited.
    const edited = await accounts.patch(`/api/bullion/fixings/${fx.id}`).send({ rate_per_g: '50500' });
    assert.equal(edited.body.data.amount, '30300000');
  });

  test('a fixing made before the invoice is taken by the new invoice', async () => {
    const party = await newParty('Fix Co C');
    const fx = (await fixing(finance, party, { weight_g: '1000' })).body.data;
    assert.equal(fx.status, 'open');
    const inv = await unfixed(party, '10');
    assert.equal(inv.fixed_weight_g, '985');
    assert.equal(inv.status, 'final');
    const f = (await accounts.get(`/api/bullion/fixings/${fx.id}`)).body.data;
    assert.equal(f.status, 'partly_allocated');
    assert.equal(f.free_weight_g, '15');
  });

  test('cancelling an allocated fixing needs Finance and releases the invoices', async () => {
    const party = await newParty('Fix Co D');
    const inv = await unfixed(party, '05');
    const fx = (await fixing(finance, party, { weight_g: '985' })).body.data;
    assert.equal((await invoice(inv.id)).status, 'final');

    const asked = await accounts.post(`/api/bullion/fixings/${fx.id}/cancel`).send({ reason: 'wrong rate' });
    assert.equal(asked.status, 202);
    assert.equal(asked.body.data.status, 'allocated');
    assert.equal((await accounts.delete(`/api/bullion/fixings/${fx.id}/allocations/${asked.body.data.allocations[0].id}`)).body.error.code, 'APPROVAL_OPEN');
    await finance.post(`/api/approvals/${asked.body.data.approval_request.id}/decision`).send({ decision: 'approve' });
    const f = (await accounts.get(`/api/bullion/fixings/${fx.id}`)).body.data;
    assert.equal(f.status, 'cancelled');
    assert.equal(f.allocations.length, 0);
    const i = await invoice(inv.id);
    assert.equal(i.fixing_status, 'unfixed');
    assert.equal(i.status, 'provisional');
  });

  test('a rejected fixing never counts; an unallocated one is cancelled at once', async () => {
    const party = await newParty('Fix Co E');
    await unfixed(party, '05');
    const fx = (await fixing(accounts, party)).body.data;
    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'reject', note: 'no deal' });
    assert.equal((await accounts.get(`/api/bullion/fixings/${fx.id}`)).body.data.status, 'rejected');

    const open = (await fixing(finance, party, { auto_allocate: false })).body.data;
    const c = await accounts.post(`/api/bullion/fixings/${open.id}/cancel`).send({ reason: 'not needed' });
    assert.equal(c.status, 200);
    assert.equal(c.body.data.status, 'cancelled');
  });

  test('invoice side: cancel releases allocations; weights cannot drop below fixed grams', async () => {
    const party = await newParty('Fix Co F');
    const inv = await unfixed(party, '05');
    const fx = (await fixing(finance, party, { weight_g: '900' })).body.data;
    assert.equal((await invoice(inv.id)).fixed_weight_g, '900');

    const lower = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({
      party_id: party.id, invoice_date: at('05', '10'),
      lines: [{ id: inv.lines[0].id, line_type: 'gold', reception_item_id: inv.reception.items[0].id, value_source: 'manual', net_weight_g: '500', purity_pct: '99', premium_per_g: '-50' }],
    });
    assert.equal(lower.body.error.code, 'FIXED_ABOVE_FINE');
    const other = await newParty('Fix Co G');
    assert.equal((await accounts.put(`/api/bullion/invoices/${inv.id}`).send({ party_id: other.id, lines: [{ line_type: 'gold', reception_item_id: inv.reception.items[0].id }] })).body.error.code, 'INVOICE_FIXED');

    // A premium change re-prices the allocation: 900 x (51,000 + 0).
    const premium = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({
      party_id: party.id, invoice_date: at('05', '10'),
      lines: [{ id: inv.lines[0].id, line_type: 'gold', reception_item_id: inv.reception.items[0].id }],
    });
    assert.equal(premium.status, 200, JSON.stringify(premium.body));
    assert.equal(premium.body.data.total_amount, '45900000');

    await finance.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'redo' });
    const f = (await accounts.get(`/api/bullion/fixings/${fx.id}`)).body.data;
    assert.equal(f.status, 'open');
    assert.equal(f.free_weight_g, '900');
  });

  test('permissions, suggested rate and list', async () => {
    const party = await newParty('Fix Co H');
    assert.equal((await manager.get('/api/bullion/fixings')).status, 403);
    assert.equal((await manager.post('/api/bullion/fixings').send({})).status, 403);
    const sug = await accounts.get('/api/bullion/fixings/suggested-rate').query({ metal: 'gold', fixing_type: 'buy', location_id: bko.id });
    assert.equal(sug.status, 200);
    assert.equal(sug.body.data.currency_code, 'XOF');
    const customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Fix Buyer' })).body.data;
    assert.equal((await fixing(finance, customer)).body.error.code, 'PARTY_TYPE');
    await fixing(finance, party, { auto_allocate: false });
    const list = await accounts.get('/api/bullion/fixings').query({ party_id: party.id });
    assert.equal(list.body.total, 1);
    assert.equal(list.body.data[0].free_weight_g, '1500');
  });

  test('screen support: open invoices, typed allocations (also after approval), invoice filter', async () => {
    const party = await newParty('Fix Co Screen');
    const inv1 = await unfixed(party, '05');
    const inv2 = await unfixed(party, '06');
    const openOf = async (type = 'buy') => (await accounts.get('/api/bullion/fixings/open-invoices').query({ party_id: party.id, metal: 'gold', fixing_type: type })).body.data;
    assert.deepEqual((await openOf()).map((i) => [i.invoice_no, i.open_g]), [[inv1.invoice_no, '985'], [inv2.invoice_no, '985']]);
    assert.equal((await openOf('sell')).length, 0);

    // More typed than the fixing: refused.
    const over = await fixing(finance, party, { weight_g: '100', allocations: [{ invoice_id: inv2.id, weight_g: '101' }] });
    assert.equal(over.body.error.code, 'FIXING_EXCEEDED');
    // Typed allocations replace auto.
    const fx = (await fixing(finance, party, { weight_g: '300', allocations: [{ invoice_id: inv2.id, weight_g: '200' }] })).body.data;
    assert.deepEqual(fx.allocations.map((a) => [a.invoice.id, a.weight_g]), [[inv2.id, '200']]);
    assert.equal(fx.status, 'partly_allocated');
    assert.ok('city' in fx.location);
    assert.ok(fx.created_by.first_name);

    // Accounts: kept until Finance approves, then applied.
    const waiting = (await fixing(accounts, party, { weight_g: '50', allocations: [{ invoice_id: inv1.id, weight_g: '50' }] })).body.data;
    assert.equal(waiting.allocations.length, 0);
    await finance.post(`/api/approvals/${waiting.approval_request.id}/decision`).send({ decision: 'approve' });
    const approved = (await accounts.get(`/api/bullion/fixings/${waiting.id}`)).body.data;
    assert.deepEqual(approved.allocations.map((a) => [a.invoice.id, a.weight_g]), [[inv1.id, '50']]);

    assert.deepEqual((await openOf()).map((i) => i.open_g), ['935', '785']);
    const onInv2 = await accounts.get('/api/bullion/fixings').query({ invoice_id: inv2.id });
    assert.deepEqual(onInv2.body.data.map((f) => f.id), [fx.id]);
  });
});

describe('fixing quoted for a weight type', () => {
  test('keeps the weight type, its grams and the typed rate; the rate per gram follows', async () => {
    const party = await newParty('Fix Co WT');
    const bar = (await admin.post('/api/weight-types').send({ name: 'Fix 100 g bar', weight_g: '100' })).body.data;
    const res = await fixing(admin, party, { weight_g: '200', rate_per_g: '1', weight_type_id: bar.id, rate_typed: '5100000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const fx = res.body.data;
    assert.equal(fx.rate_per_g, '51000');
    assert.equal(fx.rate_typed, '5100000');
    assert.equal(fx.rate_weight_g, '100');
    assert.equal(fx.weight_type.name, 'Fix 100 g bar');
    assert.equal(fx.amount, '10200000');

    // A later change to the weight type does not change the saved fixing.
    await admin.patch('/api/weight-types/' + bar.id).send({ weight_g: '50' });
    assert.equal((await admin.get('/api/bullion/fixings/' + fx.id)).body.data.rate_weight_g, '100');

    // A rate per gram typed by hand later drops the weight type.
    const edited = await admin.patch('/api/bullion/fixings/' + fx.id).send({ rate_per_g: '52000' });
    assert.equal(edited.body.data.weight_type, null);
    assert.equal(edited.body.data.rate_typed, null);
  });

  test('refuses a weight type without a typed rate, and an unknown one', async () => {
    const party = await newParty('Fix Co WT2');
    const bar = (await admin.post('/api/weight-types').send({ name: 'Fix 10 g bar', weight_g: '10' })).body.data;
    assert.equal((await fixing(admin, party, { weight_type_id: bar.id })).status, 400);
    assert.equal((await fixing(admin, party, { weight_type_id: 99999, rate_typed: '510000' })).status, 400);
  });
});

describe('fixing in another currency', () => {
  test('suggested rate and the fixing follow the chosen currency', async () => {
    const party = await newParty('Fix Co USD');
    const sug = await accounts.get('/api/bullion/fixings/suggested-rate').query({ metal: 'gold', fixing_type: 'buy', location_id: bko.id, currency_code: 'USD' });
    assert.equal(sug.status, 200);
    assert.equal(sug.body.data.currency_code, 'USD');
    assert.equal(sug.body.data.rate_per_g, null); // no company rate in USD yet
    const res = await fixing(admin, party, { currency_code: 'USD', rate_per_g: '85' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.currency_code, 'USD');
    assert.equal(res.body.data.amount, '127500');
  });
});

describe('stock cost of an unfixed purchase', () => {
  const stockOf = (itemId) => t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: itemId, item_type: { not: 'sample' } } });

  test('the pieces take their cost when the invoice is fully fixed, and lose it when a fixing is removed', async () => {
    const party = await newParty('Fix Co Cost');
    const rec = (
      await admin.post('/api/bullion/receptions').send({
        location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('05', '08'),
        items: [{ item_type: 'bar', declared_gross_weight_g: '400', declared_karat: '22' }, { item_type: 'bar', declared_gross_weight_g: '300.5', declared_karat: '21.5' }],
      })
    ).body.data;
    const inv = (
      await accounts.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('06', '10'), party_id: party.id,
        lines: [{ line_type: 'gold', reception_item_id: rec.items[0].id, premium_per_g: '-60.5' }, { line_type: 'gold', reception_item_id: rec.items[1].id, premium_per_g: '-20' }],
      })
    ).body.data;
    const [a, b] = inv.lines;
    const fine = Number(inv.total_fine_weight_g);
    assert.equal((await stockOf(rec.items[0].id)).cost_amount, null, 'no cost while unfixed');

    // Fixed in two parts at different rates: nothing is costed until the last gram is fixed.
    await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, weight_g: '300', rate_per_g: '50123.4567', fixed_at: at('07', '09') });
    assert.equal((await stockOf(rec.items[0].id)).cost_amount, null, 'still partly fixed');
    const second = (await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, weight_g: String((fine - 300).toFixed(3)), rate_per_g: '50321.1111', fixed_at: at('08', '09') })).body.data;
    const done = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(done.fixing_status, 'fixed');

    const costs = [(await stockOf(rec.items[0].id)).cost_amount, (await stockOf(rec.items[1].id)).cost_amount].map(Number);
    // The pieces' costs add up to the invoice's metal value (sub-total, no fees here).
    assert.equal(costs.reduce((x, y) => x + y, 0).toFixed(2), Number(done.sub_total).toFixed(2));
    // Each piece: its fine grams at the average fixing rate, plus its own premium.
    const avg = (300 * 50123.4567 + (fine - 300) * 50321.1111) / fine;
    assert.ok(Math.abs(costs[0] - (Number(a.fine_weight_g) * (avg - 60.5))) < 0.02, `${costs[0]}`);
    assert.ok(Math.abs(costs[1] - (Number(b.fine_weight_g) * (avg - 20))) < 0.02, `${costs[1]}`);
    assert.equal((await stockOf(rec.items[0].id)).cost_currency_code, 'XOF');

    // Taking a fixing's grams off the invoice takes the costs away again.
    await finance.delete(`/api/bullion/fixings/${second.id}/allocations/${(await finance.get(`/api/bullion/fixings/${second.id}`)).body.data.allocations[0].id}`);
    assert.equal((await stockOf(rec.items[0].id)).cost_amount, null);
  });
});

describe('profit and losses of a melted purchase', () => {
  test('the lost grams are expensed once: a sale of the melted output shows the true result', async () => {
    const party = await newParty('Fix Co Melt');
    const rec = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('05', '08'), items: [{ item_type: 'bar', declared_gross_weight_g: '100', declared_karat: '24' }] })).body.data;
    const buy = await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('06', '10'), party_id: party.id, lab_engagement: false, lines: [{ line_type: 'gold', reception_item_id: rec.items[0].id, rate_per_g: '50000' }] });
    assert.equal(buy.status, 201, JSON.stringify(buy.body));
    const stock = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: rec.items[0].id, item_type: { not: 'sample' } } });
    const p = (await admin.post('/api/bullion/processes').send({ process_type: 'melting', location_id: bko.id, inventory_ids: [stock.id] })).body.data;
    const done = await admin.post(`/api/bullion/processes/${p.id}/complete`).send({ completed_at: at('07', '10'), outputs: [{ metal: 'gold', item_type: 'bar', gross_weight_g: '98', purity_pct: '100', serial_no: 'MELT-1' }] });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const out = await t.prisma.bullion_inventory.findFirst({ where: { source_process_id: p.id } });
    assert.equal(String(out.cost_amount), '4900000', 'the output carries 98 g at 50,000; the 2 g lost (100,000) are not in its cost');
    assert.equal((await admin.get('/api/bullion/reports/profit-loss').query({ from: '2026-12-07T00:00:00Z', to: '2026-12-07T23:59:59Z' })).body.data.currencies[0].lines.weight_loss, '-100000');
    const sale = await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: at('08', '10'), party_id: party.id, lines: [{ line_type: 'gold', inventory_id: out.id, rate_per_g: '51000' }] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const lines = (await admin.get('/api/bullion/reports/profit-loss').query({ from: '2026-12-01', to: '2026-12-31' })).body.data.currencies[0].lines;
    // 98 g sold at 51,000 = 4,998,000 against 5,000,000 paid: the true result is -2,000, not -102,000.
    assert.equal(lines.trading, '98000');
    assert.equal(lines.weight_loss, '-100000');
    assert.equal(lines.net, '-2000');
  });
});

describe('invoice total and ledger agree to the cent', () => {
  const ledgerOwed = async (partyId) => -Number((await admin.get('/api/bullion/ledger/statement').query({ party_id: partyId })).body.data.closing.money.XOF ?? 0);

  test('12 accounts with odd weights, premiums and rates, fixed in three parts', async () => {
    for (let k = 0; k < 12; k++) {
      const p = await newParty(`Cents Co ${k}`);
      const r = (
        await admin.post('/api/bullion/receptions').send({
          location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: p.id, received_at: at('08', '08'),
          items: [{ item_type: 'bar', declared_gross_weight_g: (400 + k * 37.123).toFixed(3), declared_karat: '22' }, { item_type: 'bar', declared_gross_weight_g: (300 + k * 11.777).toFixed(3), declared_karat: '21.5' }],
        })
      ).body.data;
      const inv = (
        await admin.post('/api/bullion/invoices').send({
          location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('10', '10'), party_id: p.id,
          lines: r.items.map((i, x) => ({ line_type: 'gold', reception_item_id: i.id, premium_per_g: (-50.1234 - x * 7.3333).toFixed(4) })),
        })
      ).body.data;
      const fine = Number(inv.total_fine_weight_g);
      const parts = [(fine * 0.31).toFixed(3), (fine * 0.27).toFixed(3)];
      parts.push((fine - Number(parts[0]) - Number(parts[1])).toFixed(3));
      for (const [i, w] of parts.entries()) {
        const res = await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: w, rate_per_g: (49000 + k * 321.1234 + i * 77.7777).toFixed(4), fixed_at: at('11', '09') });
        assert.equal(res.status, 201, JSON.stringify(res.body));
      }
      const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
      assert.equal(done.fixing_status, 'fixed');
      assert.equal((await ledgerOwed(p.id)).toFixed(2), Number(done.total_amount).toFixed(2), `account ${k}`);
    }
  });

  test('one fixing shared by two invoices: the parts add up to the fixing and to the ledger, also after a removal', async () => {
    const p = await newParty('Shared Fixing Co');
    const bars = async (w) => (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: p.id, received_at: at('08', '08'), items: [{ item_type: 'bar', declared_gross_weight_g: w, declared_karat: '22' }] })).body.data;
    const unfixedInvoice = async (rec, day, prem) => (await admin.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at(day, '10'), party_id: p.id, lines: [{ line_type: 'gold', reception_item_id: rec.items[0].id, premium_per_g: prem }] })).body.data;
    const i1 = await unfixedInvoice(await bars('333.333'), '10', '-12.3456');
    const i2 = await unfixedInvoice(await bars('222.222'), '11', '-7.7777');
    const total = Number(i1.total_fine_weight_g) + Number(i2.total_fine_weight_g);
    const fx = await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: total.toFixed(3), rate_per_g: '50123.4567', fixed_at: at('12', '09') });
    assert.equal(fx.status, 201, JSON.stringify(fx.body));
    const d1 = (await admin.get(`/api/bullion/invoices/${i1.id}`)).body.data;
    const d2 = (await admin.get(`/api/bullion/invoices/${i2.id}`)).body.data;
    assert.equal(d1.fixing_status, 'fixed');
    assert.equal(d2.fixing_status, 'fixed');
    assert.equal((await ledgerOwed(p.id)).toFixed(2), (Number(d1.total_amount) + Number(d2.total_amount)).toFixed(2));
    // The fixing's allocations add up to its amount, and each invoice's metal value is its allocation.
    const f = (await admin.get(`/api/bullion/fixings/${fx.body.data.id}`)).body.data;
    assert.equal(f.allocations.length, 2);
    assert.equal(f.allocations.reduce((t, x) => t + Number(x.amount), 0).toFixed(2), (Number(d1.sub_total) + Number(d2.sub_total)).toFixed(2));

    // Take the second invoice's grams off: it is open again, the first stays fixed and the ledger follows both.
    await admin.delete(`/api/bullion/fixings/${fx.body.data.id}/allocations/${f.allocations[1].id}`);
    const again = (await admin.get(`/api/bullion/invoices/${i1.id}`)).body.data;
    const open2 = (await admin.get(`/api/bullion/invoices/${i2.id}`)).body.data;
    assert.equal(again.fixing_status, 'fixed');
    assert.equal(open2.fixing_status, 'unfixed');
    assert.equal((await admin.get(`/api/bullion/fixings/${fx.body.data.id}`)).body.data.allocations.length, 1);
  });
});

describe('per-bar charges on an unfixed invoice', () => {
  const setupInvoice = async (name, type = 'purchase') => {
    const p = await newParty(name);
    const r = (
      await admin.post('/api/bullion/receptions').send({
        location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: p.id, received_at: at('08', '08'),
        items: [{ item_type: 'bar', declared_gross_weight_g: '400', declared_karat: '22' }, { item_type: 'bar', declared_gross_weight_g: '300.5', declared_karat: '21.5' }],
      })
    ).body.data;
    const inv = (
      await admin.post('/api/bullion/invoices').send({
        location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('10', '10'), party_id: p.id,
        lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-60.5', other_charges: '1000' }, { line_type: 'gold', reception_item_id: r.items[1].id, premium_per_g: '-20', other_charges: '-250.5' }],
      })
    ).body.data;
    return { p, r, inv };
  };

  test('the charges are part of the money: total, ledger, valuation and stock cost all include them', async () => {
    const { p, r, inv } = await setupInvoice('Charges Co');
    const fine = Number(inv.total_fine_weight_g);
    // The unfixed valuation already counts the charges (749.5 on top of the premium) before anything is fixed.
    const premium = inv.lines.reduce((t0, l) => t0 + Number(l.fine_weight_g) * Number(l.premium_per_g), 0);
    const provisional = fine * 50000 + premium + 749.5;
    assert.ok(Math.abs(Number(inv.provisional_amount) - provisional) < 0.02, `${inv.provisional_amount} vs ${provisional.toFixed(2)}`);

    const parts = [(fine * 0.4).toFixed(3), null];
    parts[1] = (fine - Number(parts[0])).toFixed(3);
    let atRates = 0;
    for (const [i, w] of parts.entries()) {
      const rate = (50111.1111 + i * 222.2222).toFixed(4);
      atRates += Number((Number(w) * Number(rate)).toFixed(2));
      assert.equal((await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: w, rate_per_g: rate, fixed_at: at('11', '09') })).status, 201);
    }
    const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(done.fixing_status, 'fixed');
    // Total = what was fixed (at the fixing rates) + premium + the charges.
    assert.ok(Math.abs(Number(done.total_amount) - (atRates + premium + 749.5)) < 0.02, `${done.total_amount} vs ${(atRates + premium + 749.5).toFixed(2)}`);
    const st = (await admin.get('/api/bullion/ledger/statement').query({ party_id: p.id })).body.data;
    assert.equal((-Number(st.closing.money.XOF)).toFixed(2), Number(done.total_amount).toFixed(2));
    // Each piece's cost carries its own charges.
    const costs = [];
    for (const it of r.items) costs.push(Number((await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: it.id, item_type: { not: 'sample' } } })).cost_amount));
    assert.equal(costs.reduce((x, y) => x + y, 0).toFixed(2), Number(done.sub_total).toFixed(2));
  });
});

describe("an unfixed invoice's final total cannot be below zero", () => {
  test('the fixing that would make the total negative is refused and changes nothing', async () => {
    const party = await newParty('Negative Co');
    // 985 g fixed at 51,000 less the 50 premium is about 50.2 million; a discount of 60,000,000 is more.
    const inv = await unfixed(party, '11', { discount_amount: '60000000' });
    const res = await fixing(finance, party, { weight_g: '985' });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'TOTAL_NEGATIVE');
    const after = await invoice(inv.id);
    assert.equal(after.fixing_status, 'unfixed');
    assert.equal(after.total_amount, null);
    // part of it is fine: the total is only checked once the invoice is fully fixed
    assert.equal((await fixing(finance, party, { weight_g: '500' })).status, 201);
  });
});

describe('a rate per gram worked out from a weight type keeps 8 decimals', () => {
  test('100 for a 3 g weight type is 33.33333333 per gram and 300 g come to 10,000', async () => {
    const party = await newParty('Weight Rate Co');
    const wt = await admin.post('/api/weight-types').send({ name: 'Three grams', weight_g: '3' });
    assert.equal(wt.status, 201, JSON.stringify(wt.body));
    const res = await fixing(finance, party, { weight_g: '300', rate_per_g: '33.3333', weight_type_id: wt.body.data.id, rate_typed: '100', auto_allocate: false });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.rate_per_g, '33.33333333');
    assert.equal(res.body.data.amount, '10000', 'with 4 decimals it was 9,999.99');
    // an invoice line and a provisional rate take the same 8 decimals
    const r = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('12', '08'), items: [{ item_type: 'bar', declared_gross_weight_g: '300', declared_purity_pct: '100', office_purity_pct: '100' }] })).body.data;
    const inv = await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('12', '10'), party_id: party.id, lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '33.33333333' }] });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    assert.equal(inv.body.data.lines[0].rate_per_g, '33.33333333');
    assert.equal(inv.body.data.total_amount, '10000');
  });
});

describe('the invoice header (discount, other charges) in stock cost and profit', () => {
  const costOf = async (itemId) => Number((await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: itemId, item_type: { not: 'sample' } } })).cost_amount);

  test('a purchase discount lowers and other charges raise the stock cost, spread over the pieces; fees stay out', async () => {
    const p = await newParty('Header Cost Co');
    const r = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: p.id, received_at: at('05', '08'), items: [{ item_type: 'bar', declared_gross_weight_g: '100', declared_karat: '24' }, { item_type: 'bar', declared_gross_weight_g: '300', declared_karat: '24' }] })).body.data;
    const res = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('06', '10'), party_id: p.id, lab_engagement: false,
      discount_amount: '10000', other_charges: '2500',
      lines: [...r.items.map((i) => ({ line_type: 'gold', reception_item_id: i.id, rate_per_g: '50000' })), { line_type: 'service', description: 'Assay', amount: '4000' }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.equal(inv.total_amount, String(20000000 - 4000 - 10000 + 2500));
    const costs = [await costOf(r.items[0].id), await costOf(r.items[1].id)];
    // Metal 20,000,000; discount -10,000 and other charges +2,500 spread by cost (1:3); the 4,000 fee is not cost.
    assert.deepEqual(costs, [5000000 - 1875, 15000000 - 5625]);
    assert.equal(costs[0] + costs[1], 20000000 - 10000 + 2500);
  });

  test('an unfixed purchase fully fixed: the same, and a sale discount lowers the trading profit', async () => {
    const p = await newParty('Header Unfixed Co');
    const r = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: p.id, received_at: at('05', '08'), items: [{ item_type: 'bar', declared_gross_weight_g: '200', declared_karat: '24' }] })).body.data;
    const inv = (await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', margin_pct: '5', provisional_rate_per_g: '50000', invoice_date: at('06', '10'), party_id: p.id, discount_amount: '3000', other_charges: '1000', lines: [{ line_type: 'gold', reception_item_id: r.items[0].id }] })).body.data;
    await admin.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: p.id, weight_g: '200', rate_per_g: '50000', fixed_at: at('07', '09') });
    const done = (await admin.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(done.total_amount, String(10000000 - 3000 + 1000));
    assert.equal(await costOf(r.items[0].id), 10000000 - 3000 + 1000);

    // Sell it with a discount of 5,000 and other charges of +800: the profit is what the customer pays for the metal less the cost.
    const stock = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: r.items[0].id, item_type: { not: 'sample' } } });
    const sale = await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: at('20', '10'), party_id: p.id, discount_amount: '5000', other_charges: '800', lines: [{ line_type: 'gold', inventory_id: stock.id, rate_per_g: '51000' }, { line_type: 'service', description: 'Handling', amount: '1200' }] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const pl = (await admin.get('/api/bullion/reports/profit-loss').query({ from: '2026-12-20T00:00:00Z', to: '2026-12-20T23:59:59Z' })).body.data.currencies[0].lines;
    // 200 g x 51,000 = 10,200,000 - 5,000 + 800 = 10,195,800 for the metal; cost 9,998,000; fees 1,200 are their own line.
    assert.equal(pl.trading, String(10195800 - 9998000));
    assert.equal(pl.fees, '1200');
  });
});

describe('a fixing decision can be taken back', () => {
  const reopen = (who, id, note = 'taking it back') => who.post(`/api/approvals/${id}/reopen`).send({ note });
  test('an approved fixing goes back to waiting and its allocations are released; approving again allocates again', async () => {
    const party = await newParty('Fix Reopen Co');
    const inv = await unfixed(party, '12');
    const fx = (await fixing(accounts, party, { weight_g: '500' })).body.data;
    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await invoice(inv.id)).fixed_weight_g, '500');
    const back = await reopen(finance, fx.approval_request.id, 'wrong rate');
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const waiting = (await finance.get(`/api/bullion/fixings/${fx.id}`)).body.data;
    assert.deepEqual([waiting.status, waiting.allocations.length], ['pending', 0]);
    const after = await invoice(inv.id);
    assert.deepEqual([after.fixed_weight_g, after.fixing_status], ['0', 'unfixed']);
    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await invoice(inv.id)).fixed_weight_g, '500', 'allocated again');
  });

  test('a rejected fixing waits again; an approved cancellation is undone by opening the fixing again', async () => {
    const party = await newParty('Fix Reopen Co B');
    await unfixed(party, '13');
    const fx = (await fixing(accounts, party, { weight_g: '300' })).body.data;
    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'reject', note: 'no' });
    assert.equal((await finance.get(`/api/bullion/fixings/${fx.id}`)).body.data.status, 'rejected');
    assert.equal((await reopen(finance, fx.approval_request.id)).status, 200);
    assert.equal((await finance.get(`/api/bullion/fixings/${fx.id}`)).body.data.status, 'pending');
    await finance.post(`/api/approvals/${fx.approval_request.id}/decision`).send({ decision: 'approve' });
    // Accounts asks to cancel the allocated fixing; Finance approves; then takes it back
    const asked = await accounts.post(`/api/bullion/fixings/${fx.id}/cancel`).send({ reason: 'mistake' });
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    const cancelId = (await finance.get('/api/approvals')).body.data.find((r) => r.record_id === fx.id && r.action === 'cancel').id;
    await finance.post(`/api/approvals/${cancelId}/decision`).send({ decision: 'approve' });
    assert.equal((await finance.get(`/api/bullion/fixings/${fx.id}`)).body.data.status, 'cancelled');
    assert.equal((await reopen(finance, cancelId)).status, 200);
    assert.notEqual((await finance.get(`/api/bullion/fixings/${fx.id}`)).body.data.status, 'cancelled', 'the fixing counts again');
  });
});
