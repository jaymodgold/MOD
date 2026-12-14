import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let sales;
let otherSales;
let customer;
let ring;
let chain;
let cash;
let inv1;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  otherSales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight', making_charge_type: 'per_gram', making_charge_value: '1500', currency_code: 'XOF' })).body.data;
  const piece = { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', cost_amount: '150000' };
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [piece, piece, { category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 20, cost_amount: '4000000' }] });
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-01-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
  const tag = (n) => t.prisma.jewellery_stock.findUnique({ where: { tag_no: `BKO-RING-0000${n}` } });
  inv1 = (await sales.post('/api/jewellery/invoices').send({ party_id: customer.id, invoice_date: '2026-10-01T10:00:00Z', items: [{ stock_id: (await tag(1)).id }] })).body.data; // 212,500
  await otherSales.post('/api/jewellery/invoices').send({ party_id: customer.id, invoice_date: '2026-12-01T10:00:00Z', items: [{ stock_id: (await tag(2)).id }] }); // 212,500
  await sales.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, party_id: customer.id, amount: '12500', paid_at: '2026-12-02T10:00:00Z', allocations: [{ invoice_id: inv1.id, amount: '12500' }] });
});
after(() => t.stop());

describe('jewellery reports', () => {
  test('sales register: Sales see their own; totals per currency; CSV', async () => {
    const mine = (await sales.get('/api/jewellery/reports/sales')).body.data;
    assert.deepEqual(mine.rows.map((r) => [r.invoice_no, r.amount, r.paid, r.open]), [[inv1.invoice_no, '212500', '12500', '200000']]);
    const all = (await accounts.get('/api/jewellery/reports/sales')).body.data;
    assert.deepEqual(all.totals.XOF, { net_g: '10', making: '25000', discount: '0', amount: '425000', old_gold: '0', paid: '12500', open: '412500' });
    const csv = await accounts.get('/api/jewellery/reports/sales?format=csv');
    assert.match(csv.text, /Invoice,Date,Office,Salesperson,Customer/);
    assert.match(csv.text, /Awa Customer,retail,money,5,XOF/);
  });

  test('stock valuation per category and karat, reserved pieces shown apart', async () => {
    const r = (await accounts.get('/api/jewellery/reports/stock')).body.data;
    assert.deepEqual(r.rows.map((x) => [x.category, x.karat, x.status, x.pieces, x.net_g, x.fine_g, x.cost]), [
      ['Chains', '22K', 'in_stock', 20, '100', '91.6', '4000000'],
      ['Rings', '18K', 'reserved', 2, '10', '7.5', '300000'],
    ]);
  });

  test('receivables are aged from the invoice date; Sales see only their own sales', async () => {
    const r = (await accounts.get('/api/jewellery/reports/receivables?as_of=2026-12-10')).body.data;
    assert.deepEqual(r.rows, [{ customer: 'Awa Customer', party_id: customer.id, currency: 'XOF', documents: 2, d0_30: '212500', d31_60: '0', d61_90: '200000', d90_plus: '0', total: '412500', overdue_installments: '0' }]);
    assert.equal((await sales.get('/api/jewellery/reports/receivables')).status, 200, 'Sales have payment view');
    assert.deepEqual((await sales.get('/api/jewellery/reports/receivables?as_of=2026-12-10')).body.data.rows[0].total, '200000', 'their own sale only');
  });

  test('cash book with running balance', async () => {
    const r = (await accounts.get(`/api/jewellery/reports/cash-book?account_id=${cash.id}`)).body.data;
    assert.deepEqual([r.opening, r.rows[0].payee, r.rows[0].money_in, r.closing], ['0', 'Awa Customer', '12500', '12500']);
  });
});
