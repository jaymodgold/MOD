// B1.5: what the Approvals screen needs from the API: a described subject per request, filters,
// filter choices, and cancelling one's own request.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let sales;
let kysSales;
let manager;
let customer;
let first;
let second;

const buy = (who, grams) =>
  who.post('/api/jewellery/old-gold').send({ transaction_type: 'buy', party_id: customer.id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: grams }] });

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id, first_name: 'Awa' }));
  kysSales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: kys.id }));
  manager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Moussa Client' })).body.data;
  await admin.post('/api/jewellery/rates').send({
    rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', old_gold_buy_rate_per_g: '30000', exchange_value_per_g: '32000', effective_at: '2026-12-01T00:00:00Z' }],
  });
  first = (await buy(sales, '10')).body.data;
  second = (await buy(kysSales, '2')).body.data;
  assert.ok(first.approval_request && second.approval_request);
});
after(() => t.stop());

describe('approvals screen API', () => {
  test('each request says what it is about: number, party, amount', async () => {
    const res = await admin.get('/api/approvals?view=inbox&in_module=jewellery');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.total, 2);
    const row = res.body.data.find((r) => r.id === first.approval_request.id);
    assert.equal(row.subject.number, first.receipt_no);
    assert.equal(row.subject.party, 'Moussa Client');
    assert.equal(row.subject.amount, '300000');
    assert.equal(row.subject.currency, 'XOF');
    assert.deepEqual(res.body.filters.types, ['jewellery_old_gold']);
    assert.equal(res.body.filters.requesters.length, 2);
    assert.deepEqual(res.body.filters.offices.map((o) => o.code).sort(), ['BKO', 'KYS']);
    const one = await admin.get(`/api/approvals/${first.approval_request.id}`);
    assert.equal(one.body.data?.subject?.number ?? one.body.subject?.number, first.receipt_no);
  });

  test('filters by office, requester, module and date', async () => {
    const q = (s) => admin.get(`/api/approvals?view=inbox&${s}`).then((r) => r.body.total);
    assert.equal(await q(`location_id=${kys.id}`), 1);
    assert.equal(await q(`requested_by=${second.created_by ?? (await t.prisma.approval_request.findUnique({ where: { id: second.approval_request.id } })).requested_by}`), 1);
    assert.equal(await q('in_module=bullion'), 0);
    assert.equal(await q('from=2099-01-01'), 0);
  });

  test('history filters by status; the requester can cancel their own pending request', async () => {
    const d = await manager.post(`/api/approvals/${first.approval_request.id}/decision`).send({ decision: 'reject', note: 'Weight looks wrong' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    const hist = (await admin.get('/api/approvals?view=history&status=rejected')).body;
    assert.equal(hist.total, 1);
    assert.equal(hist.data[0].decision_note, 'Weight looks wrong');

    const mine = (await kysSales.get(`/api/approvals/${second.approval_request.id}`)).body;
    assert.equal((mine.data ?? mine).can_cancel, true);
    const c = await kysSales.post(`/api/approvals/${second.approval_request.id}/cancel`).send({});
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal((await kysSales.get('/api/approvals?view=mine&status=cancelled')).body.total, 1);
  });
});
