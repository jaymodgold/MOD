import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let n = 0;

const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;
const stock = (extra = {}) =>
  t.prisma.bullion_inventory.create({
    data: { stock_code: `MP-${++n}`, metal: 'gold', location_id: bko.id, item_type: 'bar', gross_weight_g: '500', net_weight_g: '500', purity_pct: '100', fine_weight_g: '500', cost_amount: '25000000', cost_currency_code: 'XOF', status: 'in_stock', ...extra },
  });
const reload = (id) => t.prisma.bullion_inventory.findUnique({ where: { id } });
const invoice = async (id) => (await accounts.get(`/api/bullion/invoices/${id}`)).body.data;
const statement = async (party) => (await accounts.get('/api/bullion/ledger/statement').query({ party_id: party.id })).body.data;

/** Unfixed purchase of one 985 g fine piece, premium -50/g. */
async function unfixedPurchase(party) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('05', '08'),
      items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
    })
  ).body.data;
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', invoice_date: at('05', '10'), party_id: party.id,
    margin_pct: '10', provisional_rate_per_g: '50000', lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-50' }],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const metalOut = (who, party, ids, extra = {}) =>
  who.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'metal', metal: 'gold', party_id: party.id, inventory_ids: ids, paid_at: at('06', '09'), ...extra });
const metalIn = (who, party, extra = {}) =>
  who.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'in', method: 'metal', metal: 'gold', party_id: party.id, metal_weight_g: '300', purity_pct: '99.5', paid_at: at('06', '09'), ...extra });

describe('bullion metal payments', () => {
  test('metal out settles an unfixed purchase in fine grams once Finance approves; fixing finishes it', async () => {
    const party = await newParty('Metal Co A');
    const inv = await unfixedPurchase(party);
    const bar = await stock();

    const res = await metalOut(accounts, party, [bar.id]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.equal(p.status, 'pending');
    assert.equal(p.metal_fine_weight_g, '500');
    assert.equal(p.allocations[0].weight_g, '500');
    assert.equal(p.unallocated_weight_g, '0');
    assert.equal((await invoice(inv.id)).metal_settled_weight_g, '0', 'not before approval');
    assert.equal((await reload(bar.id)).status, 'in_stock');

    await finance.post(`/api/approvals/${p.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await reload(bar.id)).status, 'used_as_payment');
    let i = await invoice(inv.id);
    assert.equal(i.metal_settled_weight_g, '500');
    assert.equal(i.fixing_status, 'partly_fixed');
    // Provisional on 485 open grams: 485 x 49,950
    assert.equal(i.provisional_amount, '24225750');
    let st = await statement(party);
    assert.equal(st.closing.metal.gold, '-485');

    // Fixing the remaining 485 g makes the invoice final.
    await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, fixed_at: at('07', '09'), weight_g: '485', rate_per_g: '51000' });
    i = await invoice(inv.id);
    assert.equal(i.fixing_status, 'fixed');
    assert.equal(i.status, 'final');
    // 485 x (51,000 - 50) + 500 x (-50) premium on the metal-settled grams
    assert.equal(i.total_amount, '24685750');
    st = await statement(party);
    assert.equal(st.closing.metal.gold, '0');
    assert.equal(st.closing.money.XOF, '-24685750');
  });

  test('metal in on an unfixed sale makes a stock record; cancelling an approved one gives it back', async () => {
    const party = await newParty('Metal Co B');
    const sold = await stock();
    const sale = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'unfixed', invoice_date: at('05', '10'), party_id: party.id,
      margin_pct: '10', provisional_rate_per_g: '51000', lines: [{ line_type: 'gold', inventory_id: sold.id }],
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const p = (await metalIn(finance, party)).body.data;
    assert.equal(p.status, 'approved');
    assert.equal(p.metal_fine_weight_g, '298.5');
    assert.match(p.payment_no, /^BKO-RV-/);
    const received = await t.prisma.bullion_inventory.findFirst({ where: { remarks: { contains: p.payment_no } } });
    assert.equal(received.status, 'in_stock');
    assert.equal(received.fine_weight_g.toString(), '298.5');
    assert.equal(received.owner_party_id, null);
    assert.equal((await invoice(sale.body.data.id)).metal_settled_weight_g, '298.5');
    assert.equal((await statement(party)).closing.metal.gold, '201.5', 'customer still owes 500 - 298.5 g');

    const asked = await accounts.post(`/api/bullion/payments/${p.id}/cancel`).send({ reason: 'wrong customer' });
    await finance.post(`/api/approvals/${asked.body.data.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await reload(received.id)).status, 'returned');
    assert.equal((await invoice(sale.body.data.id)).metal_settled_weight_g, '0');
    assert.equal((await statement(party)).closing.metal.gold, '500');
  });

  test('a rejected metal payment never touches stock or invoices', async () => {
    const party = await newParty('Metal Co C');
    const inv = await unfixedPurchase(party);
    const bar = await stock();
    const p = (await metalOut(accounts, party, [bar.id])).body.data;
    assert.equal((await t.prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: bar.id, payment_id: p.id } })).status, 'pending');
    await finance.post(`/api/approvals/${p.approval_request.id}/decision`).send({ decision: 'reject', note: 'no' });
    assert.equal((await reload(bar.id)).status, 'in_stock');
    assert.equal((await t.prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: bar.id, payment_id: p.id } })).status, 'rejected');
    assert.equal((await invoice(inv.id)).metal_settled_weight_g, '0');
  });

  test('checks: unfixed only, grams, company stock, metal fields', async () => {
    const party = await newParty('Metal Co D');
    const inv = await unfixedPurchase(party);
    const bar = await stock();
    // A pending metal payment already takes the grams of the invoice.
    await metalOut(accounts, party, [bar.id], { auto_allocate: true });
    const bar2 = await stock({ fine_weight_g: '600', net_weight_g: '600', gross_weight_g: '600' });
    assert.equal((await metalOut(finance, party, [bar2.id], { allocations: [{ invoice_id: inv.id, weight_g: '600' }] })).body.error.code, 'INVOICE_EXCEEDED');

    const r = (await admin.post('/api/bullion/receptions').send({ location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, items: [{ item_type: 'bar', declared_gross_weight_g: '10', declared_purity_pct: '99' }] })).body.data;
    const fixed = (await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', party_id: party.id, lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '50000' }] })).body.data;
    assert.equal((await metalOut(finance, party, [bar2.id], { allocations: [{ invoice_id: fixed.id, weight_g: '1' }] })).body.error.code, 'INVOICE_NOT_UNFIXED');

    const held = await stock({ owner_party_id: party.id });
    assert.equal((await metalOut(finance, party, [held.id])).body.error.code, 'NOT_COMPANY_STOCK');
    assert.equal((await metalOut(finance, party, [])).status, 400);
    assert.equal((await metalIn(finance, party, { purity_pct: undefined })).status, 400);
    // Left-over grams are a metal advance.
    const adv = (await metalOut(finance, party, [bar2.id], { auto_allocate: false })).body.data;
    assert.equal(adv.unallocated_weight_g, '600');
  });
});
