import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let party;
let other;
let admin;
let accounts;
let finance;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Swap Co' })).body.data;
  other = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Setting Co' })).body.data;
  // PM rate from 30 Nov: buy 50,000 / sell 51,000 per gram.
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'pm', buy_rate: '50000', sell_rate: '51000', effective_at: '2026-11-30T15:00:00Z' });
  const r = await admin.post('/api/bullion/swap/rates').send({ metal: 'gold', long_pct: '12', short_pct: '6', effective_at: '2026-11-01T00:00:00Z' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
after(() => t.stop());

/** Unfixed purchase on `day`: 1000 g at 98.5% → 985 g fine. */
async function purchase(day, extra = {}, who = party, office = bko) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: office.id, metal: 'gold', entry_type: 'purchase', party_id: who.id, received_at: `${day}T08:00:00Z`,
      items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
    })
  ).body.data;
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: office.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', invoice_date: `${day}T10:00:00Z`,
    party_id: who.id, margin_pct: '10', provisional_rate_per_g: '50000',
    lines: [{ line_type: 'gold', reception_item_id: r.items[0].id }],
    ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
const run = async (day) => {
  const res = await admin.post('/api/bullion/swap/run').send({ day });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};
const charges = async (invoice_id, status) => (await finance.get('/api/bullion/swap/charges').query({ invoice_id, ...(status && { status }) })).body.data;
const decide = async (charge, decision) => {
  const res = await finance.post(`/api/approvals/${charge.approval_request.id}/decision`).send({ decision, note: 'x' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};

describe('swap', () => {
  test('terms come from the default rate; daily charges catch up and wait for Finance', async () => {
    const inv = await purchase('2026-12-01');
    assert.deepEqual([inv.swap_basis, inv.swap_pct, inv.swap_free_days, inv.swap_rate_session], ['invoice', '12', 0, 'pm']);

    assert.equal((await run('2026-12-03')).swap.charged, 3, '1, 2 and 3 December');
    assert.equal((await run('2026-12-03')).swap.charged, 0, 'nothing twice');
    const list = await charges(inv.id);
    assert.equal(list.length, 3);
    const c = list[0];
    // 985 g x 50,000 x 12% / 360 = 16,416.67
    assert.deepEqual([c.position, c.unfixed_weight_g, c.rate_per_g, c.value_amount, c.amount, c.status], ['long', '985', '50000', '49250000', '16416.67', 'pending']);
    assert.ok(c.approval_request);
    assert.equal((await accounts.post(`/api/approvals/${c.approval_request.id}/decision`).send({ decision: 'approve' })).status, 403, 'Finance decides');

    await decide(list[0], 'approve');
    await decide(list[1], 'reject');
    const after = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(after.swap_amount, '16416.67');
    // limit = provisional 49,250,000 - margin 4,925,000 - swap 16,416.67
    assert.equal(after.payment_limit_amount, '44308583.33');
    const ledger = await t.prisma.bullion_party_ledger.findMany({ where: { source_type: 'swap' } });
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].money_debit.toString(), '16416.67', 'the supplier owes the swap');

    assert.equal((await run('2026-12-03')).swap.charged, 0, 'a rejected day is not charged again');
    assert.equal((await run('2026-12-04')).swap.charged, 1);
  });

  test('party settings and typed terms; free days', async () => {
    assert.equal((await accounts.post('/api/bullion/swap/rates').send({ metal: 'gold', long_pct: '1', short_pct: '1' })).status, 403, 'Admin only');
    const set = await accounts.put(`/api/bullion/swap/parties/${other.id}/settings`).send({ metal: 'gold', swap_basis: 'invoice', free_days: 2, rate_session: 'pm', long_pct: '24' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const inv = await purchase('2026-12-01', {}, other);
    assert.deepEqual([inv.swap_pct, inv.swap_free_days], ['24', 2]);
    assert.equal((await run('2026-12-03')).swap.charged, 1, 'only 3 December after 2 free days');

    const none = await purchase('2026-12-01', { swap_pct: null }, other);
    assert.equal(none.swap_pct, null);
    assert.equal((await charges(none.id)).length, 0);
    await run('2026-12-03');
    assert.equal((await charges(none.id)).length, 0, 'no % → no swap');

    // Screen support: every active setting with its party; charges by metal.
    const all = (await accounts.get('/api/bullion/swap/settings')).body.data;
    const mine = all.find((x) => x.party.id === other.id);
    assert.deepEqual([mine.metal, mine.long_pct, mine.party.name], ['gold', '24', other.name]);
    assert.equal((await accounts.get('/api/bullion/swap/settings').query({ metal: 'silver' })).body.data.some((x) => x.party.id === other.id), false);
    const gold = (await finance.get('/api/bullion/swap/charges').query({ party_id: other.id, metal: 'gold' })).body;
    assert.ok(gold.total >= 1);
    assert.ok(gold.data[0].party.party_code);
    assert.equal((await finance.get('/api/bullion/swap/charges').query({ party_id: other.id, metal: 'silver' })).body.total, 0);
  });

  test('fixed invoices take no swap terms; a cancelled invoice cancels its charges', async () => {
    const fixed = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', party_id: party.id, swap_pct: '5',
      lines: [{ line_type: 'service', description: 'fee', amount: '100' }],
    });
    assert.equal(fixed.body.error.code, 'FIXED_NO_SWAP');

    const inv = await purchase('2026-12-05');
    await run('2026-12-05');
    const [c] = await charges(inv.id);
    assert.equal(c.status, 'pending');
    const cancel = await finance.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'wrong' });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal((await charges(inv.id))[0].status, 'cancelled');
    const req = await t.prisma.approval_request.findUnique({ where: { id: c.approval_request.id } });
    assert.equal(req.status, 'cancelled');
  });

  test('the daily job revalues open unfixed invoices at the latest rate', async () => {
    const inv = await purchase('2026-12-06');
    assert.equal(inv.provisional_rate_per_g, '50000');
    await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '52000', sell_rate: '53000', effective_at: '2026-12-07T08:00:00Z' });
    const out = await run('2026-12-06');
    assert.ok(out.valuation.revalued >= 1);
    const after = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(after.provisional_rate_per_g, '52000');
    const hist = (await accounts.get(`/api/bullion/invoices/${inv.id}/valuations`)).body.data;
    assert.equal(hist[0].remarks, 'daily revaluation');
  });
});

describe('swap catch-up uses the grams open on each day', () => {
  test('a day missed before a fixing is charged on the grams open then, not on today' + "'s", async () => {
    const who = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Catch Co' })).body.data;
    const inv = await purchase('2026-12-06', {}, who);
    // 400 g are fixed on 8 December; the job did not run before.
    const fx = await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: who.id, fixed_at: '2026-12-08T09:00:00Z', weight_g: '400', rate_per_g: '51000' });
    assert.equal(fx.status, 201, JSON.stringify(fx.body));
    assert.equal((await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data.fixed_weight_g, '400');
    await run('2026-12-09');
    const byDay = Object.fromEntries((await charges(inv.id)).map((c) => [c.swap_date.slice(0, 10), c.unfixed_weight_g]));
    assert.equal(byDay['2026-12-06'], '985');
    assert.equal(byDay['2026-12-07'], '985');
    assert.equal(byDay['2026-12-08'], '585', 'fixed on the 8th: that day ends with 585 g open');
    assert.equal(byDay['2026-12-09'], '585');
  });
});

describe('swap on net position', () => {
  test('one charge per day across offices, after free days, split by office in the ledger', async () => {
    const kys = await t.office('KYS');
    await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', currency_code: 'XOF', rate_unit: 'gram', rate_session: 'pm', buy_rate: '50000', sell_rate: '51000', effective_at: '2026-11-30T15:00:00Z' });
    const net = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Net Co' })).body.data;
    const set = await accounts.put(`/api/bullion/swap/parties/${net.id}/settings`).send({ metal: 'gold', swap_basis: 'net_position', free_days: 1, rate_session: 'pm', long_pct: '12', short_pct: '6' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const a = await purchase('2026-12-01', {}, net, bko);
    assert.equal(a.swap_basis, 'net_position');
    await purchase('2026-12-02', {}, net, kys);

    const out = await run('2026-12-03');
    assert.equal(out.swap.net_position.charged, 2, '1 December is the free day');
    assert.equal((await charges(a.id)).length, 0, 'not charged per invoice');
    const list = (await finance.get('/api/bullion/swap/charges').query({ party_id: net.id })).body.data;
    assert.equal(list.length, 2);
    // 1,970 g x 50,000 x 12% / 360 = 32,833.33
    const c = list.find((x) => x.swap_date.startsWith('2026-12-02'));
    assert.deepEqual([c.swap_basis, c.position, c.unfixed_weight_g, c.amount], ['net_position', 'long', '1970', '32833.33']);

    await decide(c, 'approve');
    const rows = await t.prisma.bullion_party_ledger.findMany({ where: { source_type: 'swap', party_id: net.id }, orderBy: { location_id: 'asc' } });
    assert.deepEqual(rows.map((r) => [r.location_id, r.money_debit.toString()]), [[bko.id, '16416.67'], [kys.id, '16416.66']]);

    assert.equal((await run('2026-12-03')).swap.net_position.charged, 0, 'past days are not charged again');
    const pos = (await accounts.get('/api/bullion/swap/positions').query({ party_id: net.id })).body.data[0];
    assert.deepEqual([pos.position, pos.net_grams, pos.approved_swap_amount, pos.pending_swap_amount], ['long', '1970', '32833.33', '32833.33']);
  });
});

describe('a swap charge decision can be taken back', () => {
  test('an approved charge stops counting and the invoice swap amount follows; approving again counts it once', async () => {
    const who = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Swap Reopen Co' })).body.data;
    const inv = await purchase('2026-12-10', {}, who);
    await run('2026-12-10');
    const [c] = await charges(inv.id);
    await decide(c, 'approve');
    assert.equal((await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data.swap_amount, '16416.67');
    const back = await finance.post(`/api/approvals/${c.approval_request.id}/reopen`).send({ note: 'rate was wrong' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data.swap_amount, '0');
    assert.equal(await t.prisma.bullion_party_ledger.count({ where: { source_type: 'swap', source_id: c.id } }), 0);
    await decide(c, 'approve');
    assert.equal((await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data.swap_amount, '16416.67');
    assert.equal(await t.prisma.bullion_party_ledger.count({ where: { source_type: 'swap', source_id: c.id } }), 1);
  });
});
