import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let finance;
let sales;
let kysSales;
let customer;
let ring;
let cash;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  kysSales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: kys.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
});
after(() => t.stop());

describe('jewellery ledger', () => {
  test('openings wait for Finance; the statement runs per currency and metal; offices limit what is seen', async () => {
    const res = await accounts.post('/api/jewellery/ledger/openings').send({ party_id: customer.id, location_id: bko.id, entry_date: '2026-11-30', money_debit: '50000', metal: 'gold', metal_credit_g: '2' });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await finance.post(`/api/approvals/${res.body.data.approval_request.id}/decision`).send({ decision: 'approve' });

    const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: { not: null } } });
    await sales.post('/api/jewellery/invoices').send({ party_id: customer.id, invoice_date: '2026-12-05', items: [{ stock_id: piece.id }] }); // 212,500
    await sales.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, party_id: customer.id, amount: '100000', paid_at: '2026-12-06' });

    const st = (await sales.get(`/api/jewellery/ledger/statement?party_id=${customer.id}`)).body.data;
    assert.deepEqual(st.rows.map((r) => r.source_type), ['opening', 'invoice', 'payment']);
    assert.deepEqual(st.closing, { money: { XOF: '162500' }, metal: { gold: '-2' } }, '50,000 + 212,500 - 100,000; we owe 2 g');

    const from = (await accounts.get(`/api/jewellery/ledger/statement?party_id=${customer.id}&from=2026-12-01`)).body.data;
    assert.deepEqual([from.opening.money.XOF, from.rows.length], ['50000', 2]);

    const bal = (await accounts.get('/api/jewellery/ledger/balances')).body.data;
    assert.deepEqual(bal.find((b) => b.id === customer.id).money, { XOF: '162500' });
    const only = (await accounts.get('/api/jewellery/ledger/balances').query({ ids: String(customer.id) })).body.data;
    assert.deepEqual(only.map((b) => b.id), [customer.id]);
    assert.equal((await kysSales.get(`/api/jewellery/ledger/statement?party_id=${customer.id}`)).body.data.rows.length, 0, 'another office sees nothing');
    assert.equal((await sales.post('/api/jewellery/ledger/openings').send({ party_id: customer.id, entry_date: '2026-11-30', money_debit: '1' })).status, 403);

    const opening = st.rows[0];
    assert.equal((await accounts.delete(`/api/jewellery/ledger/openings/${opening.id}`)).status, 403, 'only Finance removes');
    assert.equal((await finance.delete(`/api/jewellery/ledger/openings/${opening.id}`)).status, 204);
  });
});
