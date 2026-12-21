import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let party;
let agent;
let admin;
let accounts;
let finance;
let manager;
let otherAccounts;

const DAY = '2026-12-09';
const at = (h) => `${DAY}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  otherAccounts = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Invoice Co' })).body.data;
  agent = (await admin.post('/api/agents').send({ name: 'Agent One', commission_per_gram: '10', commission_currency: 'XOF' })).body.data;
  // BKO office AM rate: buy 50,000 / sell 51,000 per gram; company PM rate 49,000 / 50,500.
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '50000', sell_rate: '51000', effective_at: at('07') });
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', currency_code: 'XOF', rate_unit: 'gram', rate_session: 'pm', buy_rate: '49000', sell_rate: '50500', effective_at: at('06') });
});
after(() => t.stop());

/** A purchase reception with tested pieces: 1000 g at 99% declared, 98.5% office. */
async function reception(pieces = 2) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id,
      metal: 'gold',
      entry_type: 'purchase',
      party_id: party.id,
      received_at: at('08'),
      items: Array.from({ length: pieces }, () => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' })),
    })
  ).body.data;
  return r;
}

const purchase = (r, extra = {}, lineExtra = {}) =>
  accounts.post('/api/bullion/invoices').send({
    location_id: bko.id,
    invoice_type: 'purchase',
    metal: 'gold',
    pricing_type: 'fixed',
    invoice_date: at('10'),
    party_id: party.id,
    lines: r.items.map((i) => ({ line_type: 'gold', reception_item_id: i.id, ...lineExtra })),
    ...extra,
  });

describe('bullion invoices', () => {
  test('a fixed purchase takes the office buy rate, is final, and invoices the reception', async () => {
    const r = await reception(2);
    await admin.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'fire_assay', purity_pct: '99.2' });
    // The agent is the supplier's own agent: an agent_id sent on the invoice is ignored.
    await admin.patch(`/api/parties/${party.id}`).send({ agent_id: agent.id });
    const res = await purchase(r, {
      agent_id: 999999,
      discount_amount: '1000',
      lines: [
        { line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-100' }, // best known: lab
        { line_type: 'gold', reception_item_id: r.items[1].id, value_source: 'declared' },
        { line_type: 'service', description: 'Assay fee', amount: '25000' },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.match(inv.invoice_no, /^BKO-PI-2026-\d{5}$/);
    assert.equal(inv.status, 'final');
    assert.equal(inv.currency_code, 'XOF');
    assert.equal(inv.reception.reception_no, r.reception_no);
    const [l1, l2] = inv.lines;
    assert.equal(l1.value_source, 'lab');
    assert.ok(l1.lab_report);
    assert.equal(l1.fine_weight_g, '992');
    assert.equal(l1.rate_per_g, '50000');
    assert.equal(l1.amount, '49500800'); // 992 x 49,900
    assert.equal(l2.fine_weight_g, '990');
    assert.equal(l2.amount, '49500000');
    // 99,000,800 - fee 25,000 (deducted on a purchase) - discount 1,000
    assert.equal(inv.sub_total, '98975800');
    assert.equal(inv.total_amount, '98974800');
    assert.equal(inv.total_fine_weight_g, '1982');
    assert.equal(inv.commission_per_gram, '10');
    assert.equal(inv.commission_amount, '20000'); // 10 x 2000 g net
    assert.equal(inv.agent.id, agent.id);
    await admin.patch(`/api/parties/${party.id}`).send({ agent_id: null }); // back to no agent for the other tests

    const rec = (await admin.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(rec.status, 'invoiced');
    assert.ok(rec.items.every((i) => i.status === 'invoiced'));
    const stock = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: r.items[1].id } });
    // The 1,000 discount of this invoice is spread over the two pieces by cost (500 each, the fee is not cost).
    assert.equal(stock.cost_amount.toString(), '49499500');
    // A piece cannot be on two invoices.
    assert.equal((await purchase(r)).body.error.code, 'PIECE_INVOICED');
  });

  test('a session and a typed rate; no rate at all is refused', async () => {
    const r = await reception(2);
    const res = await purchase(r, {
      rate_session: 'pm',
      lines: [
        { line_type: 'gold', reception_item_id: r.items[0].id }, // company PM rate (no office PM rate)
        { line_type: 'gold', reception_item_id: r.items[1].id, rate_per_g: '48000' },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.lines[0].rate_per_g, '49000');
    assert.equal(res.body.data.lines[1].rate_per_g, '48000');
    assert.equal(res.body.data.lines[1].metal_rate_id, null);

    const r2 = await reception(1);
    const none = await purchase(r2, { invoice_date: '2026-12-01T10:00:00Z' });
    assert.equal(none.body.error.code, 'RATE_REQUIRED');
    const usd = await purchase(r2, { currency_code: 'USD' });
    assert.equal(usd.body.error.code, 'RATE_REQUIRED', 'office rates are in XOF; USD needs a typed rate');
  });

  test('an unfixed purchase is provisional with no rate or amount', async () => {
    const r = await reception(1);
    assert.equal((await purchase(r, { pricing_type: 'unfixed' })).status, 400, 'margin % required');
    const res = await purchase(r, { pricing_type: 'unfixed', margin_pct: '10' }, { premium_per_g: '-50' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.equal(inv.status, 'provisional');
    assert.equal(inv.fixing_status, 'unfixed');
    assert.equal(inv.fixed_weight_g, '0');
    assert.equal(inv.total_amount, null);
    assert.equal(inv.lines[0].rate_per_g, null);
    assert.equal(inv.lines[0].premium_per_g, '-50');
    assert.equal((await purchase(await reception(1), { pricing_type: 'unfixed', margin_pct: '10' }, { rate_per_g: '1' })).body.error.code, 'RATE_ON_UNFIXED');
    assert.equal((await purchase(await reception(1), { margin_pct: '10' })).body.error.code, 'FIXED_NO_MARGIN');
  });

  test('valuation: provisional amount, margin and limit; revaluing adds history', async () => {
    const r = await reception(1);
    const inv = (
      await purchase(
        r,
        { pricing_type: 'unfixed', margin_pct: '10', provisional_rate_per_g: '50000', lines: [
          { line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-50' },
          { line_type: 'service', description: 'Assay fee', amount: '25000' },
        ] },
      )
    ).body.data;
    // 985 g x (50,000 - 50) = 49,200,750; margin 10% = 4,920,075; limit = 49,200,750 - 4,920,075 - 25,000
    assert.equal(inv.provisional_amount, '49200750');
    assert.equal(inv.margin_amount, '4920075');
    assert.equal(inv.payment_limit_amount, '44255675');

    const rv = await accounts.post(`/api/bullion/invoices/${inv.id}/revalue`).send({ provisional_rate_per_g: '52000', margin_pct: '5', remarks: 'market up' });
    assert.equal(rv.status, 200, JSON.stringify(rv.body));
    // 985 x 51,950 = 51,170,750; margin 2,558,537.50; limit 48,587,212.50
    assert.equal(rv.body.data.provisional_amount, '51170750');
    assert.equal(rv.body.data.margin_amount, '2558537.5');
    assert.equal(rv.body.data.payment_limit_amount, '48587212.5');

    // An edit with the same weights adds no row; history is newest first.
    const body = { party_id: party.id, invoice_date: at('10'), lines: inv.lines.map((l) => ({ id: l.id, line_type: l.line_type, reception_item_id: l.reception_item_id, premium_per_g: l.premium_per_g, description: l.description, amount: l.line_type === 'service' ? l.amount : undefined })) };
    assert.equal((await accounts.put(`/api/bullion/invoices/${inv.id}`).send(body)).status, 200);
    const hist = (await accounts.get(`/api/bullion/invoices/${inv.id}/valuations`)).body.data;
    assert.equal(hist.length, 2);
    assert.equal(hist[0].remarks, 'market up');
    assert.equal(hist[1].provisional_rate_per_g, '50000');
    assert.equal(hist[0].unfixed_weight_g, '985');

    // Fixed invoices are not valued.
    const fixed = (await purchase(await reception(1))).body.data;
    assert.equal((await accounts.post(`/api/bullion/invoices/${fixed.id}/revalue`).send({ margin_pct: '5' })).body.error.code, 'NOT_UNFIXED');
    assert.equal((await manager.post(`/api/bullion/invoices/${inv.id}/revalue`).send({})).status, 403);
  });

  test('limit formula matches the rules example for purchase and sale', async () => {
    const { valuationOf } = await import('../src/modules/bullion/invoices/invoices.service.js');
    const lines = [
      { line_type: 'gold', fine_weight_g: '2', premium_per_g: '0' },
      { line_type: 'service', amount: '250' },
    ];
    const base = { fixed_weight_g: '0', metal_settled_weight_g: '0', swap_amount: '16.67' };
    const p = valuationOf({ ...base, invoice_type: 'purchase' }, lines, '50000', '10');
    assert.equal(p.provisional_amount, '100000');
    assert.equal(p.margin_amount, '10000');
    assert.equal(p.payment_limit_amount, '89733.33'); // 100,000 - 10,000 - 16.67 - 250
    const sale = valuationOf({ ...base, invoice_type: 'sale' }, lines, '50000', '10');
    assert.equal(sale.payment_limit_amount, '110266.67');
    const partly = valuationOf({ ...base, invoice_type: 'purchase', fixed_weight_g: '1.5' }, lines, '50000', '10');
    assert.equal(partly.unfixed_weight_g, '0.5');
  });

  test('open stock for the sale picker: in-stock company stock, plus the invoice\'s own when editing', async () => {
    const r = await reception(1);
    await purchase(r);
    const stock = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: r.items[0].id } });
    const url = `/api/bullion/invoices/open-stock?metal=gold&location_id=${bko.id}`;
    const before = await accounts.get(url);
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.ok(before.body.data.some((x) => x.id === stock.id && x.fine_weight_g === '985'));
    const sale = (await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', party_id: party.id, lines: [{ line_type: 'gold', inventory_id: stock.id, rate_per_g: '51000' }] })).body.data;
    assert.ok(!(await accounts.get(url)).body.data.some((x) => x.id === stock.id));
    assert.ok((await accounts.get(`${url}&invoice_id=${sale.id}`)).body.data.some((x) => x.id === stock.id));
    assert.equal((await manager.get(url)).status, 403);
  });

  test('a sale takes company stock at the sell rate; cancelling by Finance returns it', async () => {
    const r = await reception(1);
    await purchase(r);
    const stock = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: r.items[0].id } });
    const sale = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id,
      invoice_type: 'sale',
      metal: 'gold',
      pricing_type: 'fixed',
      invoice_date: at('11'),
      party_id: party.id,
      lines: [
        { line_type: 'gold', inventory_id: stock.id, premium_per_g: '200' },
        { line_type: 'service', description: 'Handling', amount: '5000' },
      ],
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const inv = sale.body.data;
    assert.match(inv.invoice_no, /^BKO-SI-2026-\d{5}$/);
    assert.equal(inv.lines[0].rate_per_g, '51000');
    assert.equal(inv.lines[0].amount, '50432000'); // 985 x 51,200
    assert.equal(inv.total_amount, '50437000'); // fee added on a sale
    let s = await t.prisma.bullion_inventory.findUnique({ where: { id: stock.id } });
    assert.equal(s.status, 'sold');

    // Accounts' cancel waits for Finance; Finance approves and the stock comes back.
    const asked = await accounts.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'wrong customer' });
    assert.equal(asked.status, 202);
    assert.equal(asked.body.data.status, 'final');
    const reqId = asked.body.data.approval_request.id;
    assert.equal((await accounts.put(`/api/bullion/invoices/${inv.id}`).send({ party_id: party.id, lines: [] })).status, 400);
    assert.equal((await finance.post(`/api/approvals/${reqId}/decision`).send({ decision: 'approve' })).status, 200);
    assert.equal((await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data.status, 'cancelled');
    s = await t.prisma.bullion_inventory.findUnique({ where: { id: stock.id } });
    assert.equal(s.status, 'in_stock');
    const moves = await t.prisma.bullion_inventory_movement.findMany({ where: { inventory_id: stock.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(moves.map((m) => m.movement_type), ['in', 'sale_out', 'sale_return']);
  });

  test('editing replaces lines, keeps old rates, and a cancelled purchase frees the pieces', async () => {
    const r = await reception(2);
    const inv = (await purchase(r, { lines: [{ line_type: 'gold', reception_item_id: r.items[0].id }] })).body.data;
    assert.equal((await admin.get(`/api/bullion/receptions/${r.id}`)).body.data.status, 'received', 'one piece still open');
    // A newer office rate arrives; the existing line keeps 50,000, the new line takes 52,000.
    await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '52000', sell_rate: '53000', effective_at: at('09') });
    const edit = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({
      party_id: party.id,
      invoice_date: at('10'),
      lines: [
        { id: inv.lines[0].id, line_type: 'gold', reception_item_id: r.items[0].id, value_source: 'declared' },
        { line_type: 'gold', reception_item_id: r.items[1].id },
      ],
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.data.invoice_no, inv.invoice_no);
    assert.deepEqual(edit.body.data.lines.map((l) => l.rate_per_g), ['50000', '52000']);
    assert.equal(edit.body.data.lines[0].fine_weight_g, '990');
    assert.equal((await admin.get(`/api/bullion/receptions/${r.id}`)).body.data.status, 'invoiced');

    // Finance cancels directly; pieces go back and the reception reopens.
    const c = await finance.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'redo' });
    assert.equal(c.status, 200);
    assert.equal(c.body.data.status, 'cancelled');
    const rec = (await admin.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(rec.status, 'received');
    assert.ok(rec.items.every((i) => i.status === 'received'));
    assert.equal((await purchase(r)).status, 201, 'pieces can be invoiced again');
  });

  test('editing a paid invoice waits for Finance approval', async () => {
    const r = await reception(1);
    const inv = (await purchase(r)).body.data;
    const cash = (await finance.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Safe' })).body.data;
    const paid = await finance.post('/api/bullion/payments').send({
      location_id: bko.id, direction: 'out', method: 'cash', party_id: party.id, account_id: cash.id, amount: '1000',
      allocations: [{ invoice_id: inv.id, amount: '1000' }],
    });
    assert.equal(paid.body.data.status, 'approved', JSON.stringify(paid.body));
    const body = { party_id: party.id, invoice_date: at('10'), remarks: 'corrected', lines: [{ id: inv.lines[0].id, line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '49500' }] };
    // An invalid change is refused at once, not sent for approval.
    assert.equal((await accounts.put(`/api/bullion/invoices/${inv.id}`).send({ ...body, discount_amount: '999999999' })).body.error.code, 'TOTAL_NEGATIVE');
    const res = await accounts.put(`/api/bullion/invoices/${inv.id}`).send(body);
    assert.equal(res.status, 202);
    assert.equal(res.body.data.lines[0].rate_per_g, inv.lines[0].rate_per_g, 'unchanged until approved');
    await finance.post(`/api/approvals/${res.body.data.approval_request.id}/decision`).send({ decision: 'approve' });
    const after = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(after.lines[0].rate_per_g, '49500');
    assert.equal(after.remarks, 'corrected');
    assert.equal(after.paid_amount, '1000');
  });

  test('checks: party, metal, inventory-only, other office, permissions, list scope', async () => {
    const r = await reception(1);
    const silver = await purchase(r, { lines: [{ line_type: 'silver', reception_item_id: r.items[0].id }] });
    assert.equal(silver.body.error.code, 'METAL_MISMATCH');
    const other = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Buyer Only' })).body.data;
    assert.equal((await purchase(r, { party_id: other.id })).body.error.code, 'PARTY_TYPE');
    const inv = (
      await admin.post('/api/bullion/receptions').send({
        location_id: bko.id, metal: 'gold', entry_type: 'inventory_only', party_id: party.id, received_at: at('08'),
        items: [{ item_type: 'bar', declared_gross_weight_g: '100', declared_purity_pct: '99' }],
      })
    ).body.data;
    assert.equal((await purchase(inv)).body.error.code, 'INVENTORY_ONLY');
    assert.equal((await purchase(r, { location_id: kys.id })).body.error.code, 'BAD_REFERENCE');
    assert.equal((await purchase(r, { agent_id: undefined, commission_per_gram: '5' })).body.error.code, 'NO_AGENT');
    const owned = await t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: inv.items[0].id } });
    const sale = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10'), party_id: party.id,
      lines: [{ line_type: 'gold', inventory_id: owned.id }],
    });
    assert.equal(sale.body.error.code, 'NOT_COMPANY_STOCK');
    // Fee-only invoice.
    const fee = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', pricing_type: 'fixed', invoice_date: at('10'), party_id: party.id,
      lines: [{ line_type: 'service', description: 'Refinery fee', amount: '75000' }],
    });
    assert.equal(fee.status, 201, JSON.stringify(fee.body));
    assert.equal(fee.body.data.metal, null);
    assert.equal(fee.body.data.total_amount, '75000');
    assert.equal(fee.body.data.status, 'final');

    assert.equal((await manager.get('/api/bullion/invoices')).status, 403);
    assert.equal((await manager.post('/api/bullion/invoices').send({})).status, 403);
    assert.equal((await otherAccounts.get('/api/bullion/invoices')).status, 403);
    const list = await accounts.get('/api/bullion/invoices').query({ invoice_type: 'purchase', page_size: 200 });
    assert.ok(list.body.total >= 1);
    assert.ok(list.body.data.every((i) => i.invoice_type === 'purchase'));
  });
});

describe('the weight type a rate was typed for is kept on the invoice (B32)', () => {
  let bar;
  before(async () => {
    bar = (await admin.post('/api/weight-types').send({ name: '100 g bar', weight_g: '100' })).body.data;
  });

  test('a fixed purchase keeps the weight type, the grams and the typed rate; they are copied', async (tc) => {
    const r = await reception(1);
    // 5,000,000 for the 100 g bar is 50,000 per gram.
    const res = await purchase(r, { weight_type_id: bar.id, rate_typed: '5000000' }, { rate_per_g: '50000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.deepEqual([inv.weight_type.name, inv.rate_weight_g, inv.rate_typed, inv.lines[0].rate_per_g], ['100 g bar', '100', '5000000', '50000']);
    // changing the weight type later changes nothing on the invoice (it goes back to 100 g after this test)
    await admin.patch(`/api/weight-types/${bar.id}`).send({ weight_g: '120' });
    tc.after(() => admin.patch(`/api/weight-types/${bar.id}`).send({ weight_g: '100' }));
    const again = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.deepEqual([again.rate_weight_g, again.rate_typed], ['100', '5000000']);
    // saving it again as it is keeps the grams it was typed with
    const same = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({ party_id: party.id, invoice_date: at('10'), weight_type_id: bar.id, rate_typed: '5000000', lines: [{ id: inv.lines[0].id, line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '50000' }] });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(same.body.data.rate_weight_g, '100');
    // typing a gram rate takes the weight type away
    const plain = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({ party_id: party.id, invoice_date: at('10'), lines: [{ id: same.body.data.lines[0].id, line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '50000' }] });
    assert.equal(plain.status, 200, JSON.stringify(plain.body));
    assert.deepEqual([plain.body.data.weight_type, plain.body.data.rate_weight_g, plain.body.data.rate_typed], [null, null, null]);
  });

  test('the typed rate must be there, and must be the rate on the invoice', async () => {
    const r = await reception(1);
    assert.equal((await purchase(r, { weight_type_id: bar.id }, { rate_per_g: '50000' })).body.error.code, 'RATE_TYPED_REQUIRED');
    assert.equal((await purchase(r, { weight_type_id: bar.id, rate_typed: '5000000' }, { rate_per_g: '49999' })).body.error.code, 'RATE_MISMATCH');
    assert.equal((await purchase(r, { weight_type_id: 99999, rate_typed: '5000000' }, { rate_per_g: '50000' })).body.error.code, 'BAD_REFERENCE');
  });

  test('an unfixed purchase keeps it for the provisional rate; a new day\'s rate takes it away', async () => {
    const r = await reception(1);
    const res = await purchase(r, { pricing_type: 'unfixed', margin_pct: '10', provisional_rate_per_g: '50000', weight_type_id: bar.id, rate_typed: '5000000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.weight_type.name, res.body.data.rate_typed, res.body.data.provisional_rate_per_g], ['100 g bar', '5000000', '50000']);
    const mismatch = await accounts.post(`/api/bullion/invoices/${res.body.data.id}/revalue`).send({ provisional_rate_per_g: '51000', weight_type_id: bar.id, rate_typed: '5000000' });
    assert.equal(mismatch.status, 400, JSON.stringify(mismatch.body));
    const revalue = await accounts.post(`/api/bullion/invoices/${res.body.data.id}/revalue`).send({ provisional_rate_per_g: '51000' });
    assert.equal(revalue.status, 200, JSON.stringify(revalue.body));
    assert.deepEqual([revalue.body.data.weight_type, revalue.body.data.rate_typed], [null, null]);
  });
});

describe('a purchase brings its own bars', () => {
  const base = (extra = {}) => ({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10'), party_id: party.id, ...extra });

  test('the reception is made with the invoice, counted at once, with its bars on the invoice', async () => {
    const res = await accounts.post('/api/bullion/invoices').send(base({ new_bars: [{ weight_g: '500', karat: '22' }, { weight_g: '250.5', karat: '21.5' }] }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inv = res.body.data;
    assert.match(inv.created_reception.reception_no, /^BKO-RC-2026-\d{5}$/);
    assert.equal(inv.lines.length, 2);
    assert.equal(inv.reception.reception_no, inv.created_reception.reception_no);

    const rec = (await admin.get(`/api/bullion/receptions/${inv.created_reception.id}`)).body.data;
    assert.equal(rec.status, 'invoiced');
    assert.equal(rec.party.id, party.id);
    assert.deepEqual(rec.items.map((i) => [i.declared_gross_weight_g, i.declared_karat]), [['500', '22'], ['250.5', '21.5']]);
    assert.equal(rec.approval_request ?? null, null, 'no stock approval for the reception');
    // 500 g at 22 K = 458.333 fine g; the line carries it
    assert.equal(inv.lines[0].fine_weight_g, '458.335');
  });

  test('new bars mix with bars of an existing reception; they are for purchases and need a carat', async () => {
    const r = await reception(1);
    const res = await accounts.post('/api/bullion/invoices').send(base({ lines: [{ line_type: 'gold', reception_item_id: r.items[0].id }], new_bars: [{ weight_g: '100', karat: '24' }] }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.lines.length, 2);
    assert.equal(res.body.data.reception, null, 'two receptions: no single reception on the header');

    assert.equal((await accounts.post('/api/bullion/invoices').send(base({ new_bars: [{ weight_g: '100' }] }))).status, 400);
    assert.equal((await accounts.post('/api/bullion/invoices').send(base({ invoice_type: 'sale', new_bars: [{ weight_g: '100', karat: '24' }] }))).body.error.code, 'NEW_BARS_PURCHASE_ONLY');
    assert.equal((await accounts.post('/api/bullion/invoices').send(base({ lines: [] }))).status, 400);
  });

  test('nothing is kept when the invoice fails', async () => {
    const before = (await admin.get('/api/bullion/receptions').query({ page_size: 200 })).body.total;
    const bad = await accounts.post('/api/bullion/invoices').send(base({ currency_code: 'ZZZ', new_bars: [{ weight_g: '10', karat: '22' }] }));
    assert.ok(bad.status >= 400);
    assert.equal((await admin.get('/api/bullion/receptions').query({ page_size: 200 })).body.total, before, 'the reception was rolled back with the invoice');
  });
});

describe('a reception made from the invoice screen (bars read from files)', () => {
  const PDF = Buffer.from('%PDF-1.4\n%test\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const body = (extra = {}) => ({ location_id: bko.id, metal: 'gold', party_id: party.id, bars: [{ weight_g: '568.04', karat: '22.5' }, { weight_g: '203.77', karat: '22.6' }], ...extra });

  test('Accounts make it, its bars are then open to invoice, and the same user can attach the files', async () => {
    const res = await accounts.post('/api/bullion/invoices/receptions').send(body());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const rec = res.body.data;
    assert.match(rec.reception_no, /^BKO-RC-2026-\d{5}$/);

    const full = (await admin.get(`/api/bullion/receptions/${rec.id}`)).body.data;
    assert.equal(full.status, 'received');
    assert.equal(full.approval_request ?? null, null);
    assert.deepEqual(full.items.map((i) => [i.declared_gross_weight_g, i.declared_karat]), [['568.04', '22.5'], ['203.77', '22.6']]);

    const open = (await accounts.get('/api/bullion/invoices/open-bars').query({ party_id: party.id, metal: 'gold', location_id: bko.id })).body.data;
    assert.ok(open.some((g) => g.id === rec.id && g.bars.length === 2), 'the bars are open to invoice');

    const up = await accounts.post('/api/attachments').field('table_name', 'bullion_reception').field('record_id', String(rec.id)).attach('file', PDF, 'slip.pdf');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    // another user's reception is not theirs to attach to
    const other = (await manager.post('/api/bullion/receptions').send({ metal: 'gold', entry_type: 'purchase', party_id: party.id, items: [{ item_type: 'bar', declared_gross_weight_g: '10', declared_karat: '22' }] })).body.data;
    assert.equal((await accounts.post('/api/attachments').field('table_name', 'bullion_reception').field('record_id', String(other.id)).attach('file', PDF, 'x.pdf')).status, 403);
  });

  test('needs a supplier, at least one bar with a carat, and invoice rights', async () => {
    const customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Only Buyer' })).body.data;
    assert.equal((await accounts.post('/api/bullion/invoices/receptions').send(body({ party_id: customer.id }))).body.error.code, 'PARTY_TYPE');
    assert.equal((await accounts.post('/api/bullion/invoices/receptions').send(body({ bars: [] }))).status, 400);
    assert.equal((await accounts.post('/api/bullion/invoices/receptions').send(body({ bars: [{ weight_g: '10' }] }))).status, 400);
    assert.equal((await manager.post('/api/bullion/invoices/receptions').send(body())).status, 403);
  });
});
