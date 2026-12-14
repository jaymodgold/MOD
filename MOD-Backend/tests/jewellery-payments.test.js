import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let finance;
let sales;
let customer;
let ring;
let cash;
let card;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'jewellery']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'jewellery']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Awa Customer' })).body.data;
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged', making_charge_type: 'per_gram', making_charge_value: '2500', currency_code: 'XOF' })).body.data;
  const piece = { category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5' };
  await admin.post('/api/jewellery/stock/opening').send({ location_id: bko.id, items: [piece, piece, piece] });
  await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
  cash = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO shop cash' })).body.data;
  card = (await accounts.post('/api/jewellery/accounts').send({ location_id: bko.id, account_type: 'card', name: 'BKO card terminal' })).body.data;
});
after(() => t.stop());

const tag = (n) => t.prisma.jewellery_stock.findUnique({ where: { tag_no: `BKO-RING-0000${n}` } });
const sell = async (body) => (await sales.post('/api/jewellery/invoices').send(body)).body.data;
const pay = (who, body) => who.post('/api/jewellery/payments').send({ method: 'cash', account_id: cash.id, ...body });
const invoice = (id) => t.prisma.jewellery_invoice.findUnique({ where: { id } });

describe('jewellery accounts and receipts', () => {
  test('accounts get office codes, card included; balance follows receipts', async () => {
    assert.deepEqual([cash.account_code, card.account_code, cash.currency_code], ['BKO-CASH-01', 'BKO-CARD-01', 'XOF']);
    assert.equal((await sales.post('/api/jewellery/accounts').send({ account_type: 'cash', name: 'x' })).status, 403);
    assert.equal((await sales.get(`/api/jewellery/accounts/${cash.id}`)).status, 200);
  });

  test('a customer receipt counts at once, oldest invoice first; the rest is an advance; delivery needs no approval', async () => {
    const a = await sell({ party_id: customer.id, items: [{ stock_id: (await tag(1)).id }] }); // 212,500
    const b = await sell({ party_id: customer.id, items: [{ stock_id: (await tag(2)).id }] }); // 212,500
    const res = await pay(sales, { party_id: customer.id, amount: '300000' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.match(p.payment_no, /^BKO-JRV-\d{4}-00001$/);
    assert.deepEqual([p.status, p.allocations.map((x) => x.amount), p.unallocated], ['approved', ['212500', '87500'], '0']);
    assert.deepEqual([(await invoice(a.id)).payment_status, (await invoice(b.id)).paid_amount.toString()], ['paid', '87500']);
    const [row] = await t.prisma.jewellery_party_ledger.findMany({ where: { source_type: 'payment', source_id: p.id } });
    assert.equal(row.money_credit.toString(), '300000');
    assert.equal((await accounts.get(`/api/jewellery/accounts/${cash.id}`)).body.data.balance, '300000');

    const d = await sales.post(`/api/jewellery/invoices/${a.id}/deliver`).send({});
    assert.deepEqual([d.body.data.pending, d.body.data.invoice.delivery_status], [false, 'delivered'], 'paid: delivered at once');

    // Card needs a card account; the method decides the account type.
    assert.equal((await pay(sales, { method: 'card', party_id: customer.id, amount: '1000' })).body.error.code, 'ACCOUNT_TYPE');
    const extra = (await pay(sales, { method: 'card', account_id: card.id, party_id: customer.id, amount: '200000' })).body.data;
    assert.deepEqual([extra.allocations.map((x) => x.amount), extra.unallocated], [['125000'], '75000'], 'the rest is an advance');
    assert.equal((await invoice(b.id)).payment_status, 'paid');
    assert.equal((await sales.post(`/api/jewellery/payments/${extra.id}/allocations`).send({ invoice_id: b.id, amount: '1' })).body.error.code, 'ABOVE_OWED');

    // Cancelling: Sales ask Finance; once approved the invoice is owed again.
    const c = await sales.post(`/api/jewellery/payments/${extra.id}/cancel`).send({ reason: 'card declined' });
    assert.equal(c.body.data.pending, true);
    await finance.post(`/api/approvals/${c.body.data.payment.approval_request.id}/decision`).send({ decision: 'approve' });
    assert.deepEqual([(await invoice(b.id)).paid_amount.toString(), (await invoice(b.id)).payment_status], ['87500', 'partly_paid']);
    assert.equal(await t.prisma.jewellery_party_ledger.count({ where: { source_type: 'payment', source_id: extra.id } }), 0);
  });

  test('walk-ins name their documents; orders take advances; repairs are paid when ready', async () => {
    const w = await sell({ walk_in_name: 'Moussa', items: [{ stock_id: (await tag(3)).id }] });
    assert.equal((await pay(sales, { walk_in_name: 'Moussa', amount: '1000' })).body.error.code, 'WALK_IN_ALLOCATE');
    assert.equal((await pay(sales, { walk_in_name: 'Moussa', amount: '300000', allocations: [{ invoice_id: w.id, amount: '300000' }] })).body.error.code, 'ABOVE_OWED');
    const wp = await pay(sales, { walk_in_name: 'Moussa', amount: '212500', allocations: [{ invoice_id: w.id, amount: '212500' }] });
    assert.equal(wp.status, 201, JSON.stringify(wp.body));
    assert.equal((await invoice(w.id)).payment_status, 'paid');

    const order = (await sales.post('/api/jewellery/orders').send({ party_id: customer.id, rate_type: 'locked', items: [{ category_id: ring.id, metal: 'gold', purity_name: '18K', estimated_weight_g: '5' }] })).body.data;
    const adv = await pay(sales, { party_id: customer.id, amount: '50000', allocations: [{ order_id: order.id, amount: '50000' }] });
    assert.equal(adv.status, 201, JSON.stringify(adv.body));
    assert.equal((await t.prisma.jewellery_order.findUnique({ where: { id: order.id } })).advance_amount.toString(), '50000');

    const repair = (await sales.post('/api/jewellery/repairs').send({ party_id: customer.id, repair_charge: '5000' })).body.data;
    assert.equal((await pay(sales, { party_id: customer.id, amount: '5000', allocations: [{ repair_id: repair.id, amount: '5000' }] })).body.error.code, 'REPAIR_STATUS');
    await sales.post(`/api/jewellery/repairs/${repair.id}/ready`).send({});
    await pay(sales, { party_id: customer.id, amount: '5000', allocations: [{ repair_id: repair.id, amount: '5000' }] });
    const r = (await sales.get(`/api/jewellery/repairs/${repair.id}`)).body.data;
    assert.deepEqual([r.paid_amount, r.payment_status], ['5000', 'paid']);
    const d = await sales.post(`/api/jewellery/repairs/${repair.id}/deliver`).send({});
    assert.equal(d.body.data.pending, false, 'paid: delivered at once');
  });
});
