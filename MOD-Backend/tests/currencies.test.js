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
