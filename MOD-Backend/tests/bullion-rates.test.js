import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let admin;
let accounts;
let bko; // XOF office
let usdOffice;

before(async () => {
  t = await setup();
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  bko = await t.office('BKO'); // helper offices use XOF
  usdOffice = await t.prisma.location.create({ data: { code: 'DXB', name: 'Dubai', currency_code: 'USD' } });
});
after(() => t.stop());

const rate = (extra = {}) => ({
  metal: 'gold',
  currency_code: 'XOF',
  rate_unit: 'gram',
  rate_session: 'am',
  buy_rate: '45000',
  sell_rate: '45500',
  ...extra,
});

describe('bullion metal rates', () => {
  test('only Admin adds rates; per-gram values are worked out for every unit', async () => {
    assert.equal((await accounts.post('/api/bullion/metal-rates').send(rate())).status, 403);

    const oz = await admin
      .post('/api/bullion/metal-rates')
      .send(rate({ currency_code: 'USD', rate_unit: 'ounce', buy_rate: '2650.5', sell_rate: '2655', effective_at: '2026-12-08T07:00:00Z' }));
    assert.equal(oz.status, 201);
    assert.equal(oz.body.data.scope, 'company');
    // 2650.5 / 31.1034768 = 85.215553779...
    assert.equal(oz.body.data.buy_per_gram, '85.21555378');
    const tola = await admin
      .post('/api/bullion/metal-rates')
      .send(rate({ rate_unit: 'tola', buy_rate: '524871', sell_rate: '530703', effective_at: '2026-12-08T07:00:00Z' }));
    assert.equal(tola.body.data.buy_per_gram, '45000'); // 11.6638 x 45000 = 524871 exactly
  });

  test('rates are checked: positive, 4 decimals, known currency, office currency', async () => {
    assert.equal((await admin.post('/api/bullion/metal-rates').send(rate({ buy_rate: '0' }))).status, 400);
    assert.equal((await admin.post('/api/bullion/metal-rates').send(rate({ buy_rate: '1.12345' }))).status, 400);
    assert.equal((await admin.post('/api/bullion/metal-rates').send(rate({ currency_code: 'GBP' }))).body.error.code, 'UNKNOWN_CURRENCY');
    const wrong = await admin.post('/api/bullion/metal-rates').send(rate({ location_id: usdOffice.id, currency_code: 'XOF' }));
    assert.equal(wrong.body.error.code, 'RATE_CURRENCY');
  });

  test('rates cannot be edited or deleted; the same slot twice is refused', async () => {
    const r = (await admin.post('/api/bullion/metal-rates').send(rate({ effective_at: '2026-12-01T08:00:00Z' }))).body.data;
    assert.equal((await admin.patch(`/api/bullion/metal-rates/${r.id}`).send({ buy_rate: '1' })).status, 404);
    assert.equal((await admin.delete(`/api/bullion/metal-rates/${r.id}`)).status, 404);
    const dup = await admin.post('/api/bullion/metal-rates').send(rate({ effective_at: '2026-12-01T08:00:00Z' }));
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'RATE_EXISTS');
  });

  test('batch saves all rates or none', async () => {
    const bad = await admin.post('/api/bullion/metal-rates/batch').send({
      rates: [rate({ effective_at: '2026-12-02T08:00:00Z' }), rate({ currency_code: 'GBP', effective_at: '2026-12-02T08:00:00Z' })],
    });
    assert.equal(bad.status, 400);
    const none = await accounts.get('/api/bullion/metal-rates').query({ from: '2026-12-02T00:00:00Z', to: '2026-12-02T23:59:59Z' });
    assert.equal(none.body.total, 0);

    const ok = await admin.post('/api/bullion/metal-rates/batch').send({
      rates: [
        rate({ effective_at: '2026-12-02T08:00:00Z' }),
        rate({ metal: 'silver', buy_rate: '520', sell_rate: '530', effective_at: '2026-12-02T08:00:00Z' }),
      ],
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.data.length, 2);
  });

  test('lookup: office rate first, then company rate, same day only', async () => {
    await admin.post('/api/bullion/metal-rates').send(rate({ buy_rate: '44000', effective_at: '2026-12-08T08:00:00Z' }));
    await admin.post('/api/bullion/metal-rates').send(rate({ location_id: bko.id, buy_rate: '44100', effective_at: '2026-12-08T09:00:00Z' }));
    await admin.post('/api/bullion/metal-rates').send(rate({ rate_session: 'pm', buy_rate: '44200', effective_at: '2026-12-08T15:00:00Z' }));

    const q = (extra) => accounts.get('/api/bullion/metal-rates/lookup').query({ metal: 'gold', ...extra });

    // 08:30: only the company rate exists yet
    let r = (await q({ location_id: bko.id, at: '2026-12-08T08:30:00Z' })).body.data.rate;
    assert.equal(r.buy_rate, '44000');
    assert.equal(r.scope, 'company');
    // 10:00: the office's own AM rate wins over the company AM rate
    r = (await q({ location_id: bko.id, at: '2026-12-08T10:00:00Z' })).body.data.rate;
    assert.equal(r.buy_rate, '44100');
    assert.equal(r.scope, 'office');
    // asking for AM at 16:00 still gives the office AM rate
    r = (await q({ location_id: bko.id, at: '2026-12-08T16:00:00Z', rate_session: 'am' })).body.data.rate;
    assert.equal(r.buy_rate, '44100');
    // 16:00, no session: the office has no PM rate, so the company PM rate (newest) is used
    r = (await q({ location_id: bko.id, at: '2026-12-08T16:00:00Z' })).body.data.rate;
    assert.equal(r.buy_rate, '44200');
    assert.equal(r.scope, 'company');
    assert.equal(r.rate_session, 'pm');
    // asking for the PM session gives the company PM rate
    r = (await q({ location_id: bko.id, at: '2026-12-08T16:00:00Z', rate_session: 'pm' })).body.data.rate;
    assert.equal(r.buy_rate, '44200');
    // a USD office never gets an XOF company rate
    const usd = (await q({ location_id: usdOffice.id, at: '2026-12-08T16:00:00Z' })).body.data;
    assert.equal(usd.currency_code, 'USD');
    assert.equal(usd.rate.buy_rate, '2650.5');
    // the next morning before any rate: nothing (yesterday is not used)
    const next = (await q({ location_id: bko.id, at: '2026-12-09T06:00:00Z' })).body.data;
    assert.equal(next.rate, null);
  });

  test('swap fallback: the latest rate of the same session from an earlier day', async () => {
    const { lookup } = await import('../src/modules/bullion/rates/rates.service.js');
    const res = await lookup({ metal: 'gold', location_id: bko.id, at: new Date('2026-12-09T06:00:00Z'), rate_session: 'pm', fallbackToLatest: true });
    assert.equal(res.rate.buy_rate.toString(), '44200');
    assert.equal(res.from_earlier_day, true);
  });

  test('AM and PM are required daily: current() lists what is missing', async () => {
    const { current } = await import('../src/modules/bullion/rates/rates.service.js');
    const at = new Date('2026-12-08T16:00:00Z');
    const office = await current({ location_id: bko.id }, at);
    assert.equal(office.gold.am.buy_rate.toString(), '44100');
    assert.equal(office.gold.pm.buy_rate.toString(), '44200');
    assert.equal(office.gold.latest.rate_session, 'pm');
    // Silver has no rate on the 8th at all.
    assert.deepEqual(office.missing, [
      { metal: 'silver', rate_session: 'am' },
      { metal: 'silver', rate_session: 'pm' },
    ]);
    const nextDay = await current({ location_id: bko.id }, new Date('2026-12-09T10:00:00Z'));
    assert.equal(nextDay.missing.length, 4);
    const res = await accounts.get('/api/bullion/metal-rates/current').query({ location_id: bko.id });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.data.missing));
  });

  test('list filters: company only, by office, by session', async () => {
    const company = await accounts.get('/api/bullion/metal-rates').query({ location_id: 'company', page_size: 200 });
    assert.ok(company.body.data.every((r) => r.location_id === null));
    const office = await accounts.get('/api/bullion/metal-rates').query({ location_id: bko.id });
    assert.ok(office.body.data.every((r) => r.location_id === bko.id));
    const pm = await accounts.get('/api/bullion/metal-rates').query({ rate_session: 'pm' });
    assert.ok(pm.body.data.every((r) => r.rate_session === 'pm'));
  });

  test('a jewellery-only user cannot read bullion rates in bullion', async () => {
    const office = await t.office();
    const dep = await t.department(office.id);
    const sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: office.id, department_id: dep.id }));
    assert.equal((await sales.get('/api/bullion/metal-rates').set('X-Module', 'bullion')).status, 403);
  });
});

describe('rates quoted for a weight type (B22)', () => {
  test('the rate is divided by the weight type grams; the grams are copied onto the rate', async () => {
    const bar = (await admin.post('/api/weight-types').send({ name: '100 g bar', weight_g: '100' })).body.data;
    const res = await admin.post('/api/bullion/metal-rates').send(rate({ weight_type_id: bar.id, buy_rate: '8500000', sell_rate: '8550000', effective_at: '2026-12-09T07:00:00Z' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const r = res.body.data;
    assert.equal(r.buy_per_gram, '85000');
    assert.equal(r.sell_per_gram, '85500');
    assert.equal(r.rate_weight_g, '100');
    assert.deepEqual(r.weight_type, { id: bar.id, name: '100 g bar' });
    // changing the weight type later never changes the saved rate
    await admin.patch('/api/weight-types/' + bar.id).send({ weight_g: '50' });
    const again = (await admin.get('/api/bullion/metal-rates?metal=gold&currency_code=XOF&page_size=50')).body.data.find((x) => x.id === r.id);
    assert.equal(again.buy_per_gram, '85000');
    assert.equal(again.rate_weight_g, '100');
  });

  test('a weight type rate feeds the day lookup per gram; old rates keep their unit', async () => {
    const kg = (await admin.post('/api/weight-types').send({ name: '1 kg bar', weight_g: '1000' })).body.data;
    await admin.post('/api/bullion/metal-rates').send(rate({ metal: 'silver', weight_type_id: kg.id, buy_rate: '1000000', sell_rate: '1100000', effective_at: '2026-12-10T07:00:00Z' }));
    await admin.post('/api/bullion/metal-rates').send(rate({ metal: 'silver', rate_session: 'pm', rate_unit: 'tola', buy_rate: '11663.8', sell_rate: '12830.18', effective_at: '2026-12-10T08:00:00Z' }));
    const am = (await admin.get('/api/bullion/metal-rates/lookup?metal=silver&currency_code=XOF&at=2026-12-10T07:30:00Z')).body.data;
    assert.equal(am.rate.buy_per_gram, '1000');
    assert.equal(am.rate.weight_type.name, '1 kg bar');
    const pm = (await admin.get('/api/bullion/metal-rates/lookup?metal=silver&currency_code=XOF&at=2026-12-10T09:00:00Z')).body.data;
    assert.equal(pm.rate.buy_per_gram, '1000');
    assert.equal(pm.rate.weight_type, null);
    assert.equal(pm.rate.rate_weight_g, null);
  });

  test('refuses an unknown or inactive weight type; no weight type behaves as before', async () => {
    assert.equal((await admin.post('/api/bullion/metal-rates').send(rate({ weight_type_id: 99999, effective_at: '2026-12-11T07:00:00Z' }))).body.error.code, 'BAD_REFERENCE');
    const off = (await admin.post('/api/weight-types').send({ name: 'Old bar', weight_g: '10' })).body.data;
    await admin.patch('/api/weight-types/' + off.id).send({ is_active: false });
    assert.equal((await admin.post('/api/bullion/metal-rates').send(rate({ weight_type_id: off.id, effective_at: '2026-12-11T07:00:00Z' }))).body.error.code, 'WEIGHT_TYPE_INACTIVE');
    const plain = await admin.post('/api/bullion/metal-rates').send(rate({ effective_at: '2026-12-11T07:00:00Z' }));
    assert.equal(plain.status, 201);
    assert.equal(plain.body.data.weight_type, null);
  });
});
