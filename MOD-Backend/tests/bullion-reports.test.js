import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let invManager;
let party;
let account;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  invManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Gold Trader' })).body.data;
  account = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash', opening_balance: '1000' })).body.data;

  // Seeded documents: the flows that make them are tested elsewhere.
  const inv = (n, data) => t.prisma.bullion_invoice.create({ data: { invoice_no: n, invoice_date: new Date('2026-12-05T10:00:00Z'), party_id: party.id, location_id: bko.id, currency_code: 'XOF', metal: 'gold', status: 'final', ...data } });
  await inv('BKO-PI-1', { invoice_type: 'purchase', pricing_type: 'unfixed', total_fine_weight_g: '100', fixed_weight_g: '30', fixing_status: 'partly_fixed', total_amount: '500000', paid_amount: '200000' });
  await inv('BKO-SI-1', { invoice_type: 'sale', pricing_type: 'unfixed', total_fine_weight_g: '40', fixed_weight_g: '0', fixing_status: 'unfixed', total_amount: '0' });
  await inv('BKO-SI-2', { invoice_type: 'sale', pricing_type: 'fixed', total_fine_weight_g: '10', total_amount: '400000', status: 'cancelled' });
  const pay = (n, direction, amount, day) => t.prisma.bullion_payment.create({ data: { payment_no: n, direction, method: 'cash', location_id: bko.id, account_id: account.id, party_id: party.id, currency_code: 'XOF', amount, paid_at: new Date(`2026-12-${day}T10:00:00Z`), status: 'approved' } });
  await pay('RV-1', 'in', '5000', '01');
  await pay('PV-1', 'out', '2000', '05');
  await pay('RV-2', 'in', '3000', '06');
  const bar = (code, loc, owner, fine) => t.prisma.bullion_inventory.create({ data: { stock_code: code, metal: 'gold', location_id: loc, owner_party_id: owner, item_type: 'bar', gross_weight_g: fine, fine_weight_g: fine, cost_amount: owner ? null : '100', cost_currency_code: owner ? null : 'XOF', status: 'in_stock' } });
  await bar('S1', bko.id, null, '10');
  await bar('S2', bko.id, null, '5');
  await bar('S3', kys.id, party.id, '7');
});
after(() => t.stop());

describe('bullion reports', () => {
  test('invoices register: cancelled left out, totals per type and currency; CSV download', async () => {
    const r = (await accounts.get('/api/bullion/reports/invoices?from=2026-12-01')).body.data;
    assert.deepEqual(r.rows.map((x) => [x.invoice_no, x.open]), [['BKO-PI-1', '300000'], ['BKO-SI-1', '0']]);
    assert.deepEqual(r.totals['purchase XOF'], { fine_g: '100', amount: '500000', paid: '200000', open: '300000' });
    const csv = await accounts.get('/api/bullion/reports/invoices?format=csv');
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /Invoice,Date,Type,Party/);
    assert.match(csv.text, /BKO-PI-1,.*,purchase,Gold Trader,BKO/);
  });

  test('unfixed positions: open grams bought vs sold per party and metal', async () => {
    const r = (await accounts.get('/api/bullion/reports/unfixed')).body.data;
    assert.deepEqual(r.rows, [{ party: 'Gold Trader', party_id: party.id, metal: 'gold', invoices: 2, bought_g: '70', sold_g: '40', net_g: '30' }]);
  });

  test('stock: company and held stock; Inventory sees its office only', async () => {
    const all = (await accounts.get('/api/bullion/reports/stock')).body.data;
    assert.deepEqual(all.rows.map((x) => [x.office, x.owner, x.items, x.fine_g, x.cost]), [['BKO', 'Company', 2, '15', '200'], ['KYS', 'Gold Trader', 1, '7', null]]);
    const mine = (await invManager.get('/api/bullion/reports/stock')).body.data;
    assert.deepEqual(mine.rows.map((x) => x.office), ['KYS']);
    assert.equal((await invManager.get('/api/bullion/reports/invoices')).status, 403);
  });

  test('cash book: opening, running balance and closing', async () => {
    const r = (await accounts.get(`/api/bullion/reports/cash-book?account_id=${account.id}&from=2026-12-02`)).body.data;
    assert.equal(r.opening, '6000', '1,000 opening + 5,000 before the period');
    assert.deepEqual(r.rows.map((x) => [x.payment_no, x.money_in, x.money_out, x.balance]), [['PV-1', null, '2000', '4000'], ['RV-2', '3000', null, '7000']]);
    assert.deepEqual([r.closing, r.totals], ['7000', { money_in: '3000', money_out: '2000' }]);
    assert.ok(r.rows.every((x) => Number.isInteger(x.payment_id)), 'rows link to their payment');
  });
});
