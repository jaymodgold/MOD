// B23: exchange rates assigned to a bullion party; no rate → the company same-day rate.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let manager;
let sales;
let usdBank;
let usdCode;

const at = (d, h) => `2026-12-${d}T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  usdBank = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'bank', name: 'BOA USD', currency_code: 'USD' })).body.data;
  usdCode = 'USD';
  // company rate: 1 USD = 550 XOF on 9 Dec
  assert.equal((await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '550', effective_at: at('09', '07') })).status, 201);
});
after(() => t.stop());

const newParty = async (name) => (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name })).body.data;
async function purchaseInvoice(party, day = '05') {
  const r = (await admin.post('/api/bullion/receptions').send({
    location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at(day, '08'),
    items: [{ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.5' }],
  })).body.data;
  const res = await accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at(day, '10'), party_id: party.id,
    lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, rate_per_g: '50000' }],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
const payUsd = (party, inv, paid_at, extra = {}) =>
  finance.post('/api/bullion/payments').send({
    location_id: bko.id, direction: 'out', method: 'bank_transfer', party_id: party.id, account_id: usdBank.id, amount: '1000', paid_at, auto_allocate: false,
    allocations: [{ invoice_id: inv.id, amount: '1000', ...extra }],
  });
const rate = (party, over = {}) => ({ party_id: party.id, currency_code: usdCode, rate_to_base: '600', effective_at: at('01', '00'), ...over });

describe('party exchange rates', () => {
  test('a party with its own rate uses it; others use the company same-day rate', async () => {
    const a = await newParty('Rate Co A');
    const b = await newParty('Rate Co B');
    const made = await accounts.post('/api/bullion/party-exchange-rates').send(rate(a));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.data.rate_to_base, '600');

    const invA = await purchaseInvoice(a);
    const invB = await purchaseInvoice(b);
    const payA = await payUsd(a, invA, at('09', '09'));
    assert.equal(payA.status, 201, JSON.stringify(payA.body));
    assert.equal(payA.body.data.allocations[0].exchange_rate, '600');
    assert.equal(payA.body.data.allocations[0].invoice_amount, '600000');
    const payB = await payUsd(b, invB, at('09', '09'));
    assert.equal(payB.body.data.allocations[0].exchange_rate, '550');
    assert.equal(payB.body.data.allocations[0].invoice_amount, '550000');
    // a typed rate on the payment still wins
    const typed = await payUsd(a, invA, at('09', '10'), { exchange_rate: '700' });
    assert.equal(typed.body.data.allocations[0].invoice_amount, '700000');
  });

  test('a party rate stays in force across days; the company rate is same-day only', async () => {
    const a = await newParty('Rate Co C');
    const b = await newParty('Rate Co D');
    await accounts.post('/api/bullion/party-exchange-rates').send(rate(a));
    const invA = await purchaseInvoice(a);
    const invB = await purchaseInvoice(b);
    const later = await payUsd(a, invA, at('20', '09'));
    assert.equal(later.body.data.allocations[0].invoice_amount, '600000');
    assert.equal((await payUsd(b, invB, at('20', '09'))).body.error.code, 'EXCHANGE_RATE_REQUIRED');
  });

  test('the newest rate on or before the time applies; an earlier time keeps the older rate', async () => {
    const a = await newParty('Rate Co E');
    await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { rate_to_base: '600', effective_at: at('01', '00') }));
    await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { rate_to_base: '610', effective_at: at('12', '00') }));
    const look = (when) => accounts.get(`/api/bullion/party-exchange-rates/lookup?party_id=${a.id}&currency_code=USD&at=${encodeURIComponent(when)}`);
    assert.equal((await look(at('11', '23'))).body.data.rate_to_base, '600');
    assert.equal((await look(at('12', '00'))).body.data.rate_to_base, '610');
    assert.equal((await look(at('12', '00'))).body.data.source, 'party');
    // before any party rate: the company rate of that day, or nothing
    assert.deepEqual(await look('2026-11-30T10:00:00Z').then((r) => [r.body.data.rate_to_base, r.body.data.source]), [null, null]);
  });

  test('lookup says where the rate came from; the base currency is always 1', async () => {
    const a = await newParty('Rate Co F');
    const lookup = async (q) => (await accounts.get(`/api/bullion/party-exchange-rates/lookup?${q}`)).body.data;
    const company = await lookup(`party_id=${a.id}&currency_code=USD&at=${encodeURIComponent(at('09', '12'))}`);
    assert.equal(company.source, 'company');
    assert.equal(company.rate_to_base, '550');
    const own = await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { rate_to_base: '590' }));
    assert.equal(own.status, 201);
    const mine = await lookup(`party_id=${a.id}&currency_code=USD&at=${encodeURIComponent(at('09', '12'))}`);
    assert.equal(mine.source, 'party');
    assert.equal(mine.rate_to_base, '590');
    const base = await lookup(`party_id=${a.id}&currency_code=XOF`);
    assert.deepEqual([base.source, base.rate_to_base], ['base', '1']);
    const noParty = await lookup(`currency_code=USD&at=${encodeURIComponent(at('09', '12'))}`);
    assert.equal(noParty.source, 'company');
  });

  test('list, edit and delete; checks on party, currency and the same time twice', async () => {
    const a = await newParty('Rate Co G');
    const r1 = (await accounts.post('/api/bullion/party-exchange-rates').send(rate(a))).body.data;
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate(a))).body.error.code, 'RATE_EXISTS');
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { currency_code: 'XOF' }))).body.error.code, 'BASE_RATE');
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { currency_code: 'ZZZ' }))).body.error.code, 'UNKNOWN_CURRENCY');
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { rate_to_base: '0' }))).status, 400);
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate({ id: 99999 }))).body.error.code, 'BAD_REFERENCE');
    await t.prisma.party.update({ where: { id: a.id }, data: { is_active: false } });
    assert.equal((await accounts.post('/api/bullion/party-exchange-rates').send(rate(a, { effective_at: at('02', '00') }))).body.error.code, 'PARTY_INACTIVE');
    await t.prisma.party.update({ where: { id: a.id }, data: { is_active: true } });

    const edited = await accounts.patch(`/api/bullion/party-exchange-rates/${r1.id}`).send({ rate_to_base: '605.5' });
    assert.equal(edited.body.data.rate_to_base, '605.5');
    assert.equal((await accounts.get(`/api/bullion/party-exchange-rates?party_id=${a.id}`)).body.total, 1);
    assert.equal((await accounts.delete(`/api/bullion/party-exchange-rates/${r1.id}`)).status, 204);
    assert.equal((await accounts.get(`/api/bullion/party-exchange-rates?party_id=${a.id}`)).body.total, 0);
    assert.equal((await accounts.patch(`/api/bullion/party-exchange-rates/${r1.id}`).send({ rate_to_base: '1' })).status, 404);
    const audit = await t.prisma.audit_log.findMany({ where: { table_name: 'bullion_party_exchange_rate' } });
    assert.ok(['create', 'update', 'delete'].every((x) => audit.some((a2) => a2.action === x)));
  });

  test('a saved payment keeps its rate when the party rate changes later', async () => {
    const a = await newParty('Rate Co H');
    const r1 = (await accounts.post('/api/bullion/party-exchange-rates').send(rate(a))).body.data;
    const inv = await purchaseInvoice(a);
    const pay = (await payUsd(a, inv, at('09', '09'))).body.data;
    await accounts.patch(`/api/bullion/party-exchange-rates/${r1.id}`).send({ rate_to_base: '999' });
    const again = (await accounts.get(`/api/bullion/payments/${pay.id}`)).body.data;
    assert.equal(again.allocations[0].invoice_amount, '600000');
  });

  test('Accounts, Finance and Admin change rates; Inventory and jewellery users cannot see them', async () => {
    const a = await newParty('Rate Co I');
    assert.equal((await finance.post('/api/bullion/party-exchange-rates').send(rate(a))).status, 201);
    assert.equal((await admin.post('/api/bullion/party-exchange-rates').send(rate(a, { effective_at: at('03', '00') }))).status, 201);
    assert.equal((await manager.post('/api/bullion/party-exchange-rates').send(rate(a, { effective_at: at('04', '00') }))).status, 403);
    assert.equal((await manager.get(`/api/bullion/party-exchange-rates?party_id=${a.id}`)).status, 403);
    assert.equal((await sales.get(`/api/bullion/party-exchange-rates?party_id=${a.id}`)).status, 403);
  });
});
