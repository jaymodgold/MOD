import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let manager;
let cash;
let usdBank;
let agent;

const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  cash = (await finance.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Safe' })).body.data;
  usdBank = (await finance.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'bank', name: 'USD', currency_code: 'USD' })).body.data;
  agent = (await admin.post('/api/agents').send({ name: 'Ledger Agent', commission_per_gram: '10', commission_currency: 'XOF' })).body.data;
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;

/** One 985 g fine piece. Fixed at 50,000 → 49,250,000. */
async function purchase(party, { pricing = 'fixed', extra = {} } = {}) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('05', '08'),
      items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
    })
  ).body.data;
  const line = { line_type: 'gold', reception_item_id: r.items[0].id };
  const body = pricing === 'fixed'
    ? { lines: [{ ...line, rate_per_g: '50000' }] }
    : { lines: [{ ...line, premium_per_g: '-50' }], margin_pct: '10', provisional_rate_per_g: '50000' };
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: pricing, invoice_date: at('05', '10'), party_id: party.id, ...body, ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const statement = async (q) => (await accounts.get('/api/bullion/ledger/statement').query(q)).body.data;

describe('bullion ledger', () => {
  test('fixed purchase, payment and edit: rows follow their source', async () => {
    const party = await newParty('Ledger Co A');
    const inv = await purchase(party);
    let st = await statement({ party_id: party.id });
    assert.equal(st.rows.length, 1);
    assert.equal(st.rows[0].source_type, 'invoice');
    assert.equal(st.rows[0].money_credit, '49250000');
    assert.equal(st.closing.money.XOF, '-49250000', 'the company owes the supplier');

    await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: party.id, account_id: cash.id, amount: '30000000', paid_at: at('06', '09') });
    st = await statement({ party_id: party.id });
    assert.equal(st.rows[1].money_debit, '30000000');
    assert.equal(st.rows[1].balance.money.XOF, '-19250000');
    // Each row names and links its document.
    assert.deepEqual(st.rows[0].link, { type: 'invoice', id: inv.id });
    assert.equal(st.rows[0].number, inv.invoice_no);
    assert.equal(st.rows[1].link.type, 'payment');
    assert.match(st.rows[1].number, /^BKO-PV-/);

    // Editing the (paid) invoice rewrites its row: 985 x 49,000. Finance edits without approval.
    await finance.put(`/api/bullion/invoices/${inv.id}`).send({ party_id: party.id, invoice_date: at('05', '10'), lines: [{ id: inv.lines[0].id, line_type: 'gold', reception_item_id: inv.lines[0].reception_item_id, rate_per_g: '49000' }] });
    st = await statement({ party_id: party.id });
    assert.equal(st.rows.length, 2);
    assert.equal(st.rows[0].money_credit, '48265000');
    assert.equal(st.closing.money.XOF, '-18265000');

    // A statement from a later date starts with the balance before it.
    const later = await statement({ party_id: party.id, from: at('06', '00') });
    assert.equal(later.opening.money.XOF, '-48265000');
    assert.equal(later.rows.length, 1);

    // Cancelling the invoice removes its row; the payment stays as an advance.
    await finance.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'redo' });
    st = await statement({ party_id: party.id });
    assert.deepEqual(st.rows.map((r) => r.source_type), ['payment']);
    assert.equal(st.closing.money.XOF, '30000000', 'the supplier now owes the advance back');
  });

  test('unfixed: metal at invoice, money at fixing; fully fixed nets metal to 0', async () => {
    const party = await newParty('Ledger Co B');
    await admin.patch(`/api/parties/${party.id}`).send({ agent_id: agent.id }); // the invoice takes the party's own agent
    const inv = await purchase(party, { pricing: 'unfixed' });
    let st = await statement({ party_id: party.id });
    assert.equal(st.rows[0].metal_credit_g, '985');
    assert.equal(st.rows[0].money_debit, '49250', 'premium -50/g: the supplier gets less');
    assert.equal(st.closing.metal.gold, '-985');
    let ag = await statement({ agent_id: agent.id });
    assert.equal(ag.rows.length, 0, 'no commission until final');

    await finance.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, fixed_at: at('07', '09'), weight_g: '985', rate_per_g: '51000' });
    st = await statement({ party_id: party.id });
    assert.equal(st.rows[1].source_type, 'fixing');
    assert.equal(st.rows[1].metal_debit_g, '985');
    assert.equal(st.rows[1].money_credit, '50235000');
    assert.equal(st.closing.metal.gold, '0');
    const final = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(final.status, 'final');
    assert.equal(st.closing.money.XOF, `-${final.total_amount}`);
    ag = await statement({ agent_id: agent.id });
    assert.equal(ag.rows[0].money_credit, '10000', 'commission 10 x 1000 g net');

    // A pending fixing never posts.
    await accounts.post('/api/bullion/fixings').send({ location_id: bko.id, metal: 'gold', fixing_type: 'buy', party_id: party.id, weight_g: '5', rate_per_g: '1' });
    assert.equal((await statement({ party_id: party.id })).rows.length, 2);
    // Metal filter keeps money rows out of nothing: only gold-or-money rows.
    assert.equal((await statement({ party_id: party.id, metal: 'silver' })).rows.length, 0);
  });

  test('foreign currency payment: allocated part in the invoice currency, advance in its own', async () => {
    const party = await newParty('Ledger Co C');
    const inv = await purchase(party);
    await finance.post('/api/bullion/payments').send({
      location_id: bko.id, direction: 'out', method: 'bank_transfer', party_id: party.id, account_id: usdBank.id, amount: '1000', paid_at: at('06', '09'),
      allocations: [{ invoice_id: inv.id, amount: '500', exchange_rate: '600' }],
    });
    const st = await statement({ party_id: party.id });
    const pay = st.rows.filter((r) => r.source_type === 'payment');
    assert.deepEqual(pay.map((r) => [r.currency_code, r.money_debit]).sort(), [['USD', '500'], ['XOF', '300000']]);
    assert.equal(st.closing.money.USD, '500');
    assert.equal((await statement({ party_id: party.id, currency_code: 'USD' })).rows.length, 1);
  });

  test("opening balances: Accounts' wait for Finance; only Finance removes them", async () => {
    const party = await newParty('Ledger Co D');
    const asked = await accounts.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00'), money_credit: '1000000', metal: 'gold', metal_credit_g: '50' });
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    assert.equal((await statement({ party_id: party.id })).rows.length, 0);
    await finance.post(`/api/approvals/${asked.body.data.approval_request.id}/decision`).send({ decision: 'approve' });
    let st = await statement({ party_id: party.id });
    assert.equal(st.rows[0].source_type, 'opening');
    assert.equal(st.closing.money.XOF, '-1000000');
    assert.equal(st.closing.metal.gold, '-50');

    const direct = await finance.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00'), money_debit: '200' });
    assert.equal(direct.status, 201);
    assert.equal((await accounts.delete(`/api/bullion/ledger/openings/${direct.body.data.entry.id}`)).status, 403);
    assert.equal((await finance.delete(`/api/bullion/ledger/openings/${direct.body.data.entry.id}`)).status, 204);
    st = await statement({ party_id: party.id });
    assert.equal(st.rows.length, 1);

    assert.equal((await finance.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00') })).status, 400);
    assert.equal((await finance.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00'), metal_debit_g: '1' })).status, 400);

    const bal = await accounts.get('/api/bullion/ledger/balances').query({ search: 'Ledger Co D' });
    assert.equal(bal.body.data[0].money.XOF, '-1000000');
    assert.equal(bal.body.data[0].metal.gold, '-50');
    // The parties list asks only for the rows it shows.
    const only = await accounts.get('/api/bullion/ledger/balances').query({ ids: String(bal.body.data[0].id) });
    assert.deepEqual(only.body.data.map((r) => r.id), [bal.body.data[0].id]);
    assert.equal((await accounts.get('/api/bullion/ledger/balances').query({ ids: '1,x' })).status, 400);
    assert.equal((await manager.get('/api/bullion/ledger/balances')).status, 403);
  });
});

describe('an opening balance can be taken back', () => {
  test('an approved opening balance is removed again, and counted once when approved again; a rejected one can be re-opened', async () => {
    const party = await newParty('Ledger Co Reopen');
    const asked = await accounts.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00'), money_credit: '1000000' });
    const id = asked.body.data.approval_request.id;
    await finance.post(`/api/approvals/${id}/decision`).send({ decision: 'approve' });
    assert.equal((await statement({ party_id: party.id })).closing.money.XOF, '-1000000');
    const back = await finance.post(`/api/approvals/${id}/reopen`).send({ note: 'wrong party' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.data.status, 'pending');
    assert.equal((await statement({ party_id: party.id })).rows.length, 0, 'the opening balance is gone');
    await finance.post(`/api/approvals/${id}/decision`).send({ decision: 'approve' });
    assert.equal((await statement({ party_id: party.id })).closing.money.XOF, '-1000000', 'counted once');
    // a rejected one waits again
    const second = (await accounts.post('/api/bullion/ledger/openings').send({ party_id: party.id, location_id: bko.id, entry_date: at('01', '00'), money_debit: '5' })).body.data.approval_request.id;
    await finance.post(`/api/approvals/${second}/decision`).send({ decision: 'reject', note: 'no' });
    assert.equal((await finance.post(`/api/approvals/${second}/reopen`).send({ note: 'yes' })).status, 200);
  });
});
