import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let admin;
let accounts;
let usage;

before(async () => {
  process.env.APP_TIMEZONE = 'Africa/Bamako';
  t = await setup({ seedCurrencies: false });
  usage = await import('../src/utils/usage.js');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'all']] }));
});
after(() => t.stop());

describe('currencies', () => {
  test('the first currency becomes the base; codes are checked', async () => {
    const xof = await admin.post('/api/currencies').send({ code: 'xof', name: 'CFA franc' });
    assert.equal(xof.status, 201);
    assert.equal(xof.body.data.code, 'XOF');
    assert.equal(xof.body.data.is_base, true);
    const usd = await admin.post('/api/currencies').send({ code: 'USD', name: 'US dollar' });
    assert.equal(usd.body.data.is_base, false);
    assert.equal((await admin.post('/api/currencies').send({ code: 'USD', name: 'again' })).status, 409);
    assert.equal((await admin.post('/api/currencies').send({ code: 'US', name: 'bad' })).status, 400);
  });

  test('only Admin manages; everyone reads', async () => {
    assert.equal((await accounts.post('/api/currencies').send({ code: 'EUR', name: 'Euro' })).status, 403);
    const list = await accounts.get('/api/currencies');
    assert.equal(list.status, 200);
    assert.equal(list.body.data[0].is_base, true, 'base currency first');
  });

  test('base currency: cannot be made inactive; can change until rates exist', async () => {
    const list = (await admin.get('/api/currencies')).body.data;
    const xof = list.find((c) => c.code === 'XOF');
    const usd = list.find((c) => c.code === 'USD');
    assert.equal((await admin.patch(`/api/currencies/${xof.id}`).send({ is_active: false })).body.error.code, 'BASE_CURRENCY');

    // Switch to USD and back while nothing uses it.
    assert.equal((await admin.post(`/api/currencies/${usd.id}/make-base`)).body.data.is_base, true);
    assert.equal((await admin.post(`/api/currencies/${xof.id}/make-base`)).body.data.is_base, true);
    const bases = (await admin.get('/api/currencies')).body.data.filter((c) => c.is_base);
    assert.equal(bases.length, 1);
  });

  test('offices and agents must use an existing, active currency', async () => {
    const bad = await admin.post('/api/locations').send({ code: 'BKO', name: 'Bamako', currency_code: 'GBP' });
    assert.equal(bad.body.error.code, 'UNKNOWN_CURRENCY');
    assert.equal((await admin.post('/api/locations').send({ code: 'BKO', name: 'Bamako', currency_code: 'XOF' })).status, 201);
    const agent = await admin.post('/api/agents').send({ name: 'A', commission_per_gram: '1', commission_currency: 'GBP' });
    assert.equal(agent.body.error.code, 'UNKNOWN_CURRENCY');
  });
});

describe('exchange rates', () => {
  test('Admin adds "1 foreign = X base" rates with 8 decimals', async () => {
    const res = await admin
      .post('/api/exchange-rates')
      .send({ currency_code: 'USD', rate_to_base: '605.12345678', effective_at: '2026-12-08T08:00:00Z' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.rate_to_base, '605.12345678');
    assert.equal(res.body.data.used, false);

    const tooPrecise = await admin
      .post('/api/exchange-rates')
      .send({ currency_code: 'USD', rate_to_base: '1.123456789', effective_at: '2026-12-08T09:00:00Z' });
    assert.equal(tooPrecise.status, 400);
    const zero = await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '0', effective_at: '2026-12-08T09:00:00Z' });
    assert.equal(zero.status, 400);
    const forBase = await admin.post('/api/exchange-rates').send({ currency_code: 'XOF', rate_to_base: '1', effective_at: '2026-12-08T09:00:00Z' });
    assert.equal(forBase.body.error.code, 'BASE_RATE');
    const same = await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '600', effective_at: '2026-12-08T08:00:00Z' });
    assert.equal(same.status, 409, 'one rate per currency and start time');
    assert.equal((await accounts.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '600', effective_at: '2026-12-08T10:00:00Z' })).status, 403);
  });

  test('once rates exist the base currency is locked', async () => {
    const usd = (await admin.get('/api/currencies')).body.data.find((c) => c.code === 'USD');
    const res = await admin.post(`/api/currencies/${usd.id}/make-base`);
    assert.equal(res.body.error.code, 'BASE_LOCKED');
  });

  test('delete: only a currency nothing has ever used; otherwise deactivate', async () => {
    assert.equal((await admin.post('/api/currencies').send({ code: 'GBP', name: 'Pound sterling' })).status, 201);
    const list = (await admin.get('/api/currencies')).body.data;
    const by = (code) => list.find((c) => c.code === code);
    assert.equal(by('GBP').can_delete, true, 'never used');
    assert.equal(by('USD').can_delete, false, 'has exchange rates');
    assert.equal(by('XOF').can_delete, false, 'base (and used by an office)');

    assert.equal((await accounts.delete(`/api/currencies/${by('GBP').id}`)).status, 403);
    assert.equal((await admin.delete(`/api/currencies/${by('USD').id}`)).body.error.code, 'CURRENCY_USED');
    assert.equal((await admin.delete(`/api/currencies/${by('XOF').id}`)).body.error.code, 'BASE_CURRENCY');
    assert.equal((await admin.delete(`/api/currencies/${by('GBP').id}`)).status, 204);
    const after = (await admin.get('/api/currencies')).body.data;
    assert.ok(!after.some((c) => c.code === 'GBP'));
    assert.ok(after.some((c) => c.code === 'USD'), 'the dry run did not delete anything');
  });

  test('lookup: newest rate of the same business day, up to the document time', async () => {
    await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '610', effective_at: '2026-12-08T15:00:00Z' });
    await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '590', effective_at: '2026-12-07T15:00:00Z' });

    const morning = await accounts.get('/api/exchange-rates/lookup').query({ currency_code: 'USD', at: '2026-12-08T10:00:00Z' });
    assert.equal(morning.body.data.rate_to_base, '605.12345678');
    assert.equal(morning.body.data.day, '2026-12-08');

    const evening = await accounts.get('/api/exchange-rates/lookup').query({ currency_code: 'USD', at: '2026-12-08T20:00:00Z' });
    assert.equal(evening.body.data.rate_to_base, '610');

    // Early on the 8th, before any rate that day: yesterday's rate is NOT used.
    const early = await accounts.get('/api/exchange-rates/lookup').query({ currency_code: 'USD', at: '2026-12-08T07:00:00Z' });
    assert.equal(early.body.data.rate_to_base, null);

    const base = await accounts.get('/api/exchange-rates/lookup').query({ currency_code: 'XOF' });
    assert.equal(base.body.data.rate_to_base, '1');
  });

  test('a rate can be edited or deleted until a document uses it', async () => {
    const r = (await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '700', effective_at: '2026-12-09T08:00:00Z' })).body.data;
    const edited = await admin.patch(`/api/exchange-rates/${r.id}`).send({ rate_to_base: '607.5' });
    assert.equal(edited.body.data.rate_to_base, '607.5');
    const log = await t.prisma.audit_log.findFirst({ where: { table_name: 'exchange_rate', record_id: r.id, action: 'update' } });
    assert.ok(log.changes.rate_to_base);

    // Pretend a payment used it (later steps register real checks).
    usage.registerUsageCheck('exchange_rate', async (_db, rate) => rate.id === r.id);
    assert.equal((await admin.get(`/api/exchange-rates/${r.id}`)).body.data.used, true);
    assert.equal((await admin.patch(`/api/exchange-rates/${r.id}`).send({ rate_to_base: '1' })).body.error.code, 'RATE_USED');
    assert.equal((await admin.delete(`/api/exchange-rates/${r.id}`)).body.error.code, 'RATE_USED');

    const other = (await admin.post('/api/exchange-rates').send({ currency_code: 'USD', rate_to_base: '1', effective_at: '2026-12-10T08:00:00Z' })).body.data;
    assert.equal((await admin.delete(`/api/exchange-rates/${other.id}`)).status, 204);
  });

  test('list filters by currency and dates', async () => {
    const res = await accounts.get('/api/exchange-rates').query({ currency_code: 'USD', from: '2026-12-08T00:00:00Z', to: '2026-12-08T23:59:59Z' });
    assert.equal(res.body.total, 2);
    assert.ok(res.body.data[0].effective_at > res.body.data[1].effective_at, 'newest first');
  });
});

describe('currency fields, divide mode and the rate range (B26)', () => {
  let fcfa;
  let finance;

  test('symbol, decimals, mode and range are saved and checked', async () => {
    const res = await admin
      .post('/api/currencies')
      .send({ code: 'FCF', name: 'Coloni France Afrique', symbol: 'F', decimals: 0, rate_mode: 'divide', min_rate: '150', max_rate: '170' });
    assert.equal(res.status, 201);
    fcfa = res.body.data;
    assert.equal(fcfa.symbol, 'F');
    assert.equal(fcfa.decimals, 0);
    assert.equal(fcfa.rate_mode, 'divide');
    assert.equal(fcfa.min_rate, '150');
    const plain = (await admin.post('/api/currencies').send({ code: 'GBP', name: 'Pound' })).body.data;
    assert.equal(plain.decimals, 2);
    assert.equal(plain.rate_mode, 'multiply');
    assert.equal(plain.min_rate, null);
    assert.equal((await admin.post('/api/currencies').send({ code: 'JPY', name: 'Yen', min_rate: '9', max_rate: '5' })).status, 400);
    assert.equal((await admin.post('/api/currencies').send({ code: 'JPY', name: 'Yen', decimals: 9 })).status, 400);
    // an update is checked against what is saved
    assert.equal((await admin.patch(`/api/currencies/${fcfa.id}`).send({ min_rate: '180' })).body.error.code, 'BAD_RATE_RANGE');
    assert.equal((await admin.patch(`/api/currencies/${fcfa.id}`).send({ symbol: null })).body.data.symbol, null);
  });

  test('divide mode: a typed rate is turned around; a rate inside the range is approved at once', async () => {
    const res = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', typed_rate: '160', effective_at: '2026-12-11T08:00:00Z' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.rate_to_base, '0.00625');
    assert.equal(res.body.data.approval_status, 'approved');
    const both = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', typed_rate: '160', rate_to_base: '1', effective_at: '2026-12-11T09:00:00Z' });
    assert.equal(both.status, 400);
    const none = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', effective_at: '2026-12-11T09:00:00Z' });
    assert.equal(none.status, 400);
  });

  test('divide mode keeps 18 decimals, so a big amount converts to the cent', async () => {
    const res = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', typed_rate: '165', effective_at: '2026-12-11T08:30:00Z' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.rate_to_base, '0.006060606060606061');
    // 100,000,000 units at 165 = 606,060.606... in the base currency; 8 decimals gave 606,061.00
    const lookup = (await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'FCF', at: '2026-12-11T08:45:00Z' })).body.data;
    assert.equal((Number(lookup.rate_to_base) * 100000000).toFixed(2), '606060.61');
    await admin.delete(`/api/exchange-rates/${res.body.data.id}`);
  });

  test('a rate outside the range waits for Finance and is not used until approved', async () => {
    finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'all']] }));
    const res = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', typed_rate: '180', effective_at: '2026-12-11T10:00:00Z' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.approval_status, 'pending');
    const at = '2026-12-11T11:00:00Z';
    assert.equal((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'FCF', at })).body.data.rate_to_base, '0.00625');
    assert.equal((await admin.patch(`/api/exchange-rates/${res.body.data.id}`).send({ typed_rate: '160' })).body.error.code, 'RATE_PENDING');

    const waiting = (await finance.get('/api/approvals')).body.data.find((r) => r.table_name === 'exchange_rate' && r.record_id === res.body.data.id);
    assert.ok(waiting, 'Finance sees the request');
    assert.equal((await finance.post(`/api/approvals/${waiting.id}/decision`).send({ decision: 'approve' })).status, 200);
    assert.equal((await admin.get(`/api/exchange-rates/${res.body.data.id}`)).body.data.approval_status, 'approved');
    assert.equal((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'FCF', at })).body.data.rate_to_base, '0.005555555555555556');
  });

  test('a rejected rate is never used; a multiply currency checks the rate as typed', async () => {
    const low = await admin.post('/api/exchange-rates').send({ currency_code: 'FCF', typed_rate: '100', effective_at: '2026-12-12T10:00:00Z' });
    const req = (await finance.get('/api/approvals')).body.data.find((r) => r.record_id === low.body.data.id && r.table_name === 'exchange_rate');
    assert.equal((await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'reject', note: 'typo' })).status, 200);
    assert.equal((await admin.get(`/api/exchange-rates/${low.body.data.id}`)).body.data.approval_status, 'rejected');
    const look = await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'FCF', at: '2026-12-12T12:00:00Z' });
    assert.equal(look.body.data.rate_to_base, null);

    // taking the rejection back makes the rate wait again (still not used), and it can then be approved
    assert.equal((await finance.post(`/api/approvals/${req.id}/reopen`).send({ note: 'the rate is right' })).status, 200);
    assert.equal((await admin.get(`/api/exchange-rates/${low.body.data.id}`)).body.data.approval_status, 'pending');
    assert.equal((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'FCF', at: '2026-12-12T12:00:00Z' })).body.data.rate_to_base, null);
    assert.equal((await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'reject', note: 'typo after all' })).status, 200);
    const gbp = (await admin.get('/api/currencies')).body.data.find((c) => c.code === 'GBP');
    await admin.patch(`/api/currencies/${gbp.id}`).send({ min_rate: '700', max_rate: '800' });
    const ok = await admin.post('/api/exchange-rates').send({ currency_code: 'GBP', rate_to_base: '750', effective_at: '2026-12-12T08:00:00Z' });
    assert.equal(ok.body.data.approval_status, 'approved');
    const high = await admin.post('/api/exchange-rates').send({ currency_code: 'GBP', rate_to_base: '900', effective_at: '2026-12-12T09:00:00Z' });
    assert.equal(high.body.data.approval_status, 'pending');
  });
});

describe('an approved exchange rate can be taken back', () => {
  test('an approved rate that needed Finance stops being used until it is approved again', async () => {
    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'all']] }));
    const gbp = (await admin.get('/api/currencies')).body.data.find((c) => c.code === 'GBP');
    await admin.patch(`/api/currencies/${gbp.id}`).send({ min_rate: '700', max_rate: '800' });
    const high = await admin.post('/api/exchange-rates').send({ currency_code: 'GBP', rate_to_base: '900', effective_at: '2026-12-13T09:00:00Z' });
    const req = (await finance.get('/api/approvals')).body.data.find((r) => r.record_id === high.body.data.id && r.table_name === 'exchange_rate');
    await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    const at = '2026-12-13T12:00:00Z';
    assert.equal((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'GBP', at })).body.data.rate_to_base, '900');
    assert.equal((await finance.post(`/api/approvals/${req.id}/reopen`).send({ note: 'check the rate' })).status, 200);
    assert.equal((await admin.get(`/api/exchange-rates/${high.body.data.id}`)).body.data.approval_status, 'pending');
    assert.notEqual((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'GBP', at })).body.data.rate_to_base, '900', 'not used while waiting');
    await finance.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    assert.equal((await admin.get('/api/exchange-rates/lookup').query({ currency_code: 'GBP', at })).body.data.rate_to_base, '900');
  });
});
