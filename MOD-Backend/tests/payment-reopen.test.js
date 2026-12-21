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
let bank;
let usdBank;

const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  cash = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Main safe', opening_balance: '100000000' })).body.data;
  bank = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'bank', name: 'BOA', bank_name: 'Bank of Africa', account_no: '001' })).body.data;
  usdBank = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'bank', name: 'BOA USD', currency_code: 'USD' })).body.data;
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;

/** A purchase of one 985 g fine piece. Fixed: rate 50,000 → 49,250,000. Unfixed: limit 44,280,675. */
async function purchaseInvoice(party, { pricing = 'fixed', day = '05' } = {}) {
  const r = (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at(day, '08'),
      items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
    })
  ).body.data;
  const line = { line_type: 'gold', reception_item_id: r.items[0].id };
  const extra = pricing === 'fixed'
    ? { lines: [{ ...line, rate_per_g: '50000' }] }
    : { lines: [{ ...line, premium_per_g: '-50' }], margin_pct: '10', provisional_rate_per_g: '50000' };
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: pricing, invoice_date: at(day, '10'), party_id: party.id, ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const pay = (who, party, extra = {}) =>
  who.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: party.id, account_id: cash.id, amount: '30000000', paid_at: at('09', '09'), ...extra });

const invoice = async (id) => (await accounts.get(`/api/bullion/invoices/${id}`)).body.data;
const account = async (id) => (await accounts.get(`/api/bullion/accounts/${id}`)).body.data;

const reopen = (who, requestId, note = 'taking it back') => who.post(`/api/approvals/${requestId}/reopen`).send({ note });
const decide = (who, requestId, decision, note) => who.post(`/api/approvals/${requestId}/decision`).send({ decision, ...(note && { note }) });
const req = async (id) => (await finance.get(`/api/approvals/${id}`)).body.data;
const payment = async (id) => (await accounts.get(`/api/bullion/payments/${id}`)).body.data;

describe('taking back the decision on a bullion money payment', () => {
  test('an approved payment stops counting, and counts once, when it is approved again', async () => {
    const party = await newParty('Reopen Co A');
    const inv = await purchaseInvoice(party);
    const start = (await account(cash.id)).balance;
    const p = (await pay(accounts, party, { amount: '30000000' })).body.data;
    await decide(finance, p.approval_request.id, 'approve');
    assert.equal((await invoice(inv.id)).paid_amount, '30000000');
    assert.equal((await account(cash.id)).balance, String(Number(start) - 30000000));
    assert.equal((await req(p.approval_request.id)).can_reopen, true);

    const res = await reopen(finance, p.approval_request.id, 'wrong account');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.status, res.body.data.can_decide, res.body.data.can_reopen], ['pending', true, false]);
    const back = await payment(p.id);
    assert.deepEqual([back.status, back.approved_at ?? null], ['pending', null]);
    const afterInvoice = await invoice(inv.id);
    assert.deepEqual([afterInvoice.paid_amount, afterInvoice.payment_status], ['0', 'unpaid']);
    assert.equal((await account(cash.id)).balance, start, 'the cash book is back where it was');
    assert.equal(await t.prisma.bullion_party_ledger.count({ where: { source_type: 'payment', source_id: p.id } }), 0, 'the party ledger entry is gone');
    const reopened = res.body.data.history.find((h) => h.action === 'reopen');
    assert.deepEqual([reopened.changes.note, reopened.changes.previous_decision.status], ['wrong account', 'approved']);
    assert.ok(res.body.data.history.some((h) => h.action === 'approve'), 'the approval is still in the history');

    await decide(finance, p.approval_request.id, 'approve');
    assert.equal((await invoice(inv.id)).paid_amount, '30000000');
    assert.equal((await account(cash.id)).balance, String(Number(start) - 30000000), 'counted once, not twice');
    assert.equal(await t.prisma.bullion_party_ledger.count({ where: { source_type: 'payment', source_id: p.id } }), 1);
  });

  test('an approved payment can be rejected after it is re-opened', async () => {
    const party = await newParty('Reopen Co B');
    const inv = await purchaseInvoice(party);
    const p = (await pay(accounts, party)).body.data;
    await decide(finance, p.approval_request.id, 'approve');
    await reopen(finance, p.approval_request.id);
    assert.equal((await decide(finance, p.approval_request.id, 'reject', 'not ours')).status, 200);
    assert.equal((await payment(p.id)).status, 'rejected');
    assert.equal((await invoice(inv.id)).payment_status, 'unpaid');
  });

  test('a rejected payment waits again and can then be approved', async () => {
    const party = await newParty('Reopen Co C');
    const inv = await purchaseInvoice(party);
    const p = (await pay(accounts, party)).body.data;
    await decide(finance, p.approval_request.id, 'reject', 'wrong amount');
    assert.equal((await payment(p.id)).status, 'rejected');
    assert.equal((await reopen(finance, p.approval_request.id)).status, 200);
    assert.equal((await payment(p.id)).status, 'pending');
    await decide(finance, p.approval_request.id, 'approve');
    assert.equal((await invoice(inv.id)).paid_amount, '30000000');
  });

  test('not for the requester, not without a reason, not for a payment that was cancelled since or a metal payment', async () => {
    const party = await newParty('Reopen Co D');
    await purchaseInvoice(party);
    const p = (await pay(accounts, party)).body.data;
    await decide(finance, p.approval_request.id, 'approve');
    assert.equal((await reopen(accounts, p.approval_request.id)).status, 403, 'the requester cannot');
    assert.equal((await finance.post(`/api/approvals/${p.approval_request.id}/reopen`).send({})).status, 400, 'a reason is required');
    assert.equal((await manager.post(`/api/approvals/${p.approval_request.id}/reopen`).send({ note: 'x' })).status, 403);

    // cancelled since: the payment is gone, so its old approval cannot be taken back
    const asked = await accounts.post(`/api/bullion/payments/${p.id}/cancel`).send({ reason: 'bounced' });
    await decide(finance, asked.body.data.approval_request.id, 'approve');
    assert.equal((await payment(p.id)).status, 'cancelled');
    assert.equal((await req(p.approval_request.id)).can_reopen, false);
    assert.equal((await reopen(finance, p.approval_request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED');
    assert.equal((await reopen(finance, asked.body.data.approval_request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED', 'an approved cancellation is not undone yet');

    // a metal payment moves stock and grams on invoices: not undone yet
    const metal = (await accounts.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'in', method: 'metal', metal: 'gold', party_id: party.id, metal_weight_g: '300', purity_pct: '99.5', paid_at: at('06', '09') })).body.data;
    await decide(finance, metal.approval_request.id, 'approve');
    assert.equal((await req(metal.approval_request.id)).can_reopen, false);
    assert.equal((await reopen(finance, metal.approval_request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED');
  });
});
