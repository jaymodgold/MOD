import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let sales;
let salesManager;
let customer;
let cash;
let inv;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  salesManager = await t.login(await t.user({ roles: [['SALES_MANAGER', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  const ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }, { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' }] });
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash' })).body.data;
  const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: 'BKO-RING-00001' } });
  inv = (await sales.post('/api/jewellery/invoices').send({ party_id: customer.id, items: [{ stock_id: piece.id }] })).body.data; // 212,500
});
after(() => t.stop());

const pay = (amount) => sales.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, party_id: customer.id, amount, allocations: [{ invoice_id: inv.id, amount }] });
const plan = (who, body, id = inv.id) => who.post(`/api/jewellery/installments/invoice/${id}`).send(body);

describe('jewellery instalments', () => {
  test('equal monthly parts of what is still owed; payments fill the oldest first', async () => {
    await pay('12500'); // paid before the plan
    assert.equal((await plan(sales, { count: 3, first_due_date: '2027-01-15' })).status, 403, 'Sales do not make plans');
    const res = await plan(salesManager, { count: 3, first_due_date: '2027-01-15' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // 200,000 owed: 66,666 + 66,666 + 66,668
    assert.deepEqual(res.body.data.map((p) => [p.amount, p.due_date.slice(0, 10), p.status]), [
      ['66666', '2027-01-15', 'due'],
      ['66666', '2027-02-15', 'due'],
      ['66668', '2027-03-15', 'due'],
    ]);
    await pay('100000');
    const parts = (await sales.get(`/api/jewellery/installments/invoice/${inv.id}`)).body.data;
    assert.deepEqual(parts.map((p) => [p.paid_amount, p.status]), [['66666', 'paid'], ['33334', 'partly_paid'], ['0', 'due']]);
  });

  test('typed parts must add up; past due parts are overdue; cancelling the invoice drops the plan', async () => {
    assert.equal((await plan(accounts, { parts: [{ due_date: '2026-11-01', amount: '50000' }] })).body.error.code, 'PLAN_TOTAL');
    const res = await plan(accounts, { parts: [{ due_date: '2026-11-01', amount: '50000' }, { due_date: '2027-06-01', amount: '50000' }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.map((p) => p.status), ['overdue', 'due']);
    const overdue = (await salesManager.get('/api/jewellery/installments?status=overdue')).body;
    assert.deepEqual([overdue.total, overdue.data[0].jewellery_invoice.invoice_no], [1, inv.invoice_no]);

    const piece = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: 'BKO-RING-00002' } });
    const walk = (await sales.post('/api/jewellery/invoices').send({ walk_in_name: 'X', items: [{ stock_id: piece.id }] })).body.data;
    assert.equal((await plan(accounts, { count: 2, first_due_date: '2027-01-01' }, walk.id)).body.error.code, 'CUSTOMER_REQUIRED');

    await sales.post(`/api/jewellery/invoices/${inv.id}/cancel`).send({ reason: 'x' });
    assert.equal(await t.prisma.jewellery_installment.count({ where: { invoice_id: inv.id } }), 0);
  });
});
