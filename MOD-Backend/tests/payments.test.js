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

describe('bullion cash/bank accounts', () => {
  test('codes per office and type; balance; type, office and currency are fixed', async () => {
    assert.equal(cash.account_code, 'BKO-CASH-01');
    assert.equal(bank.account_code, 'BKO-BANK-01');
    assert.equal(usdBank.account_code, 'BKO-BANK-02');
    assert.equal(usdBank.currency_code, 'USD');
    assert.equal(cash.balance, '100000000');
    const upd = await accounts.patch(`/api/bullion/accounts/${bank.id}`).send({ name: 'BOA main', currency_code: 'USD' });
    assert.equal(upd.body.data.name, 'BOA main');
    assert.equal(upd.body.data.currency_code, 'XOF');
    assert.equal((await manager.get('/api/bullion/accounts')).status, 403);
  });
});

describe('bullion payments', () => {
  test("Accounts' payment waits for Finance; once approved it pays the oldest invoices and moves the balance", async () => {
    const party = await newParty('Pay Co A');
    const inv1 = await purchaseInvoice(party, { day: '05' });
    const inv2 = await purchaseInvoice(party, { day: '06' });
    const before = (await account(cash.id)).balance;

    const res = await pay(accounts, party, { amount: '60000000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.match(p.payment_no, /^BKO-PV-2026-\d{5}$/);
    assert.equal(p.status, 'pending');
    assert.deepEqual(p.allocations.map((a) => [a.invoice.invoice_no, a.amount]), [[inv1.invoice_no, '49250000'], [inv2.invoice_no, '10750000']]);
    assert.equal(p.unallocated_amount, '0');
    assert.equal((await invoice(inv1.id)).payment_status, 'unpaid', 'not counted until approved');
    assert.equal((await account(cash.id)).balance, before);

    await finance.post(`/api/approvals/${p.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await invoice(inv1.id)).payment_status, 'paid');
    const i2 = await invoice(inv2.id);
    assert.equal(i2.payment_status, 'partly_paid');
    assert.equal(i2.paid_amount, '10750000');
    assert.equal((await account(cash.id)).balance, String(Number(before) - 60000000));

    // Finance's own payment counts at once; what is left over is an advance.
    const rest = (await pay(finance, party, { amount: '40000000' })).body.data;
    assert.equal(rest.status, 'approved');
    assert.equal(rest.allocations[0].amount, '38500000');
    assert.equal(rest.unallocated_amount, '1500000');
    assert.equal((await invoice(inv2.id)).payment_status, 'paid');
  });

  test('unfixed purchase: auto stops at the limit; above it is flagged and only Finance decides', async () => {
    const party = await newParty('Pay Co B');
    const inv = await purchaseInvoice(party, { pricing: 'unfixed' });
    assert.equal(inv.payment_limit_amount, '44280675');

    const auto = (await pay(finance, party, { amount: '50000000' })).body.data;
    assert.equal(auto.allocations[0].amount, '44280675');
    assert.equal(auto.allocations[0].exceeds_limit, false);
    assert.equal(auto.unallocated_amount, '5719325');
    const i = await invoice(inv.id);
    assert.equal(i.payment_status, 'partly_paid', 'an unfixed invoice is never paid before it is fixed');

    // Finance adds more by hand from the advance: allowed, flagged.
    const more = await finance.post(`/api/bullion/payments/${auto.id}/allocations`).send({ invoice_id: inv.id, amount: '1000' });
    assert.equal(more.status, 201, JSON.stringify(more.body));
    assert.equal(more.body.data.allocations.at(-1).exceeds_limit, true);
    // Accounts cannot do the same on an approved payment.
    assert.equal((await accounts.post(`/api/bullion/payments/${auto.id}/allocations`).send({ invoice_id: inv.id, amount: '1000' })).body.error.code, 'LIMIT_NEEDS_FINANCE');

    // A new payment above the limit always goes to Finance, even from Finance.
    const over = (await pay(finance, party, { amount: '1000', allocations: [{ invoice_id: inv.id, amount: '1000' }] })).body.data;
    assert.equal(over.status, 'pending');
    assert.equal(over.exceeds_limit, true);
    const decided = await admin.post(`/api/approvals/${over.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal(decided.status, 200);
    assert.equal((await invoice(inv.id)).paid_amount, '44282675');
  });

  test('cancel: waiting is withdrawn at once, approved needs Finance; invoice cancel frees the money', async () => {
    const party = await newParty('Pay Co C');
    const inv = await purchaseInvoice(party);
    const waiting = (await pay(accounts, party)).body.data;
    const w = await accounts.post(`/api/bullion/payments/${waiting.id}/cancel`).send({ reason: 'typo' });
    assert.equal(w.status, 200);
    assert.equal(w.body.data.status, 'cancelled');

    const p = (await pay(finance, party)).body.data;
    assert.equal((await invoice(inv.id)).paid_amount, '30000000');
    const asked = await accounts.post(`/api/bullion/payments/${p.id}/cancel`).send({ reason: 'bounced' });
    assert.equal(asked.status, 202);
    await finance.post(`/api/approvals/${asked.body.data.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.equal((await invoice(inv.id)).payment_status, 'unpaid');

    const p2 = (await pay(finance, party)).body.data;
    await finance.post(`/api/bullion/invoices/${inv.id}/cancel`).send({ reason: 'redo' });
    const after = (await accounts.get(`/api/bullion/payments/${p2.id}`)).body.data;
    assert.equal(after.allocations.length, 0);
    assert.equal(after.unallocated_amount, '30000000');
  });

  test('currencies, accounts, agents and checks', async () => {
    const party = await newParty('Pay Co D');
    const inv = await purchaseInvoice(party);
    // USD payment on an XOF invoice: typed rate, or a same-day rate is needed.
    const usd = { method: 'bank_transfer', account_id: usdBank.id, amount: '1000', auto_allocate: false };
    assert.equal((await pay(finance, party, { ...usd, allocations: [{ invoice_id: inv.id, amount: '1000' }] })).body.error.code, 'EXCHANGE_RATE_REQUIRED');
    const fx = (await pay(finance, party, { ...usd, allocations: [{ invoice_id: inv.id, amount: '1000', exchange_rate: '600' }] })).body.data;
    assert.equal(fx.currency_code, 'USD');
    assert.equal(fx.allocations[0].invoice_amount, '600000');
    assert.equal((await invoice(inv.id)).paid_amount, '600000');

    assert.equal((await pay(finance, party, { method: 'bank_transfer' })).body.error.code, 'ACCOUNT_TYPE');
    assert.equal((await pay(finance, party, { amount: '10', allocations: [{ invoice_id: inv.id, amount: '20' }] })).body.error.code, 'ALLOCATION_ABOVE_PAYMENT');
    assert.equal((await pay(finance, party, { direction: 'in', allocations: [{ invoice_id: inv.id, amount: '1' }] })).body.error.code, 'INVOICE_MISMATCH');
    assert.equal((await pay(finance, party, { method: 'metal' })).status, 400, 'metal payments come with A8');

    const agent = (await admin.post('/api/agents').send({ name: 'Pay Agent', commission_per_gram: '5', commission_currency: 'XOF' })).body.data;
    const ap = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', agent_id: agent.id, account_id: cash.id, amount: '5000' });
    assert.equal(ap.status, 201, JSON.stringify(ap.body));
    assert.equal(ap.body.data.allocations.length, 0);
    assert.equal((await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: party.id, agent_id: agent.id, account_id: cash.id, amount: '1' })).status, 400);

    assert.equal((await manager.get('/api/bullion/payments')).status, 403);
    const list = await accounts.get('/api/bullion/payments').query({ party_id: party.id });
    assert.ok(list.body.total >= 1);
  });
});
