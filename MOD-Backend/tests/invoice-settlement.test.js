// B3.1: ledger-style purchase invoices — bars from several receptions, engagement, and the
// settlement on the lab result (relicat).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let party;
let admin;
let accounts;

const at = (h) => `2026-12-11T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Ledger Supplier' })).body.data;
});
after(() => t.stop());

/** A reception of 500 g bars at 22 K agreed. */
async function reception(bars = 1) {
  const res = await admin.post('/api/bullion/receptions').send({
    location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('08'), agreed_karat: '22',
    items: Array.from({ length: bars }, () => ({ item_type: 'bar', declared_gross_weight_g: '500', declared_karat: '22' })),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

/** A fixed purchase at base 50,000 per fine gram, on the agreed carat. */
const invoice = (items, extra = {}) =>
  accounts.post('/api/bullion/invoices').send({
    location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('10'), party_id: party.id, currency_code: 'XOF',
    lines: items.map((i) => ({ line_type: 'gold', reception_item_id: i.id, value_source: 'declared', rate_per_g: '50000' })),
    ...extra,
  });

const labResult = (item, ppt) => admin.post('/api/bullion/lab/reports').send({ reception_item_id: item.id, test_method: 'fire_assay', purity_ppt: ppt });

describe('invoices settled on the lab result', () => {
  test('one invoice takes bars from several receptions of the supplier', async () => {
    const r1 = await reception(1);
    const r2 = await reception(1);
    const res = await invoice([r1.items[0], r2.items[0]]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.reception, null);
    assert.equal(res.body.data.lab_engagement, true);
    const list = await accounts.get(`/api/bullion/invoices?reception_id=${r2.id}`);
    assert.deepEqual(list.body.data.map((i) => i.id), [res.body.data.id]);
    const one = await admin.get(`/api/bullion/receptions/${r1.id}`);
    assert.equal(one.body.data.status, 'invoiced');
  });

  test('provisional on the agreed carat, then the relicat per bar and settling on the lab', async () => {
    const r = await reception(2);
    const inv = (await invoice(r.items)).body.data;
    // 500 g x 91.667% = 458.335 g fine x 50,000 = 22,916,750 per bar.
    assert.equal(inv.total_amount, '45833500');

    let st = (await accounts.get(`/api/bullion/invoices/${inv.id}/settlement`)).body.data;
    assert.equal(st.applies, true);
    assert.equal(st.ready, false);
    // The ledger rule: the report is sent before the relicat is settled.
    assert.equal((await accounts.post(`/api/bullion/invoices/${inv.id}/settle`)).body.error.code, 'REPORT_NOT_SENT');
    const sent = await accounts.post(`/api/bullion/invoices/${inv.id}/report-sent`);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.ok(sent.body.data.report_sent_at);
    assert.equal(sent.body.data.report_sent_by.id > 0, true);
    assert.equal((await accounts.post(`/api/bullion/invoices/${inv.id}/settle`)).body.error.code, 'LAB_PENDING');

    await labResult(r.items[0], '916.75'); // 91.675% → 458.375 g → 22,918,750 (+2,000)
    await labResult(r.items[1], '900'); //    90%     → 450 g     → 22,500,000 (−416,750)
    st = (await accounts.get(`/api/bullion/invoices/${inv.id}/settlement`)).body.data;
    assert.equal(st.ready, true);
    assert.equal(st.settled, false);
    assert.deepEqual(st.lines.map((l) => [l.lab.purity_pct, l.lab.fine_weight_g, l.difference]), [
      ['91.675', '458.375', '2000'],
      ['90', '450', '-416750'],
    ]);
    assert.equal(st.relicat, '-414750'); // the supplier owes us

    const settled = await accounts.post(`/api/bullion/invoices/${inv.id}/settle`);
    assert.equal(settled.status, 200, JSON.stringify(settled.body));
    assert.equal(settled.body.data.total_amount, '45418750');
    assert.deepEqual(settled.body.data.lines.map((l) => [l.value_source, l.rate_per_g]), [
      ['lab', '50000'],
      ['lab', '50000'],
    ]);
    st = (await accounts.get(`/api/bullion/invoices/${inv.id}/settlement`)).body.data;
    assert.equal(st.settled, true);
    assert.equal(st.relicat, '0');
    assert.equal((await accounts.post(`/api/bullion/invoices/${inv.id}/settle`)).body.error.code, 'ALREADY_SETTLED');
    // Once settled, the report stays sent.
    assert.equal((await accounts.delete(`/api/bullion/invoices/${inv.id}/report-sent`)).body.error.code, 'ALREADY_SETTLED');
  });

  test('report sent can be undone before settling; sales have no report', async () => {
    const r = await reception(1);
    const inv = (await invoice(r.items)).body.data;
    assert.equal(inv.report_sent_at, null);
    await accounts.post(`/api/bullion/invoices/${inv.id}/report-sent`);
    assert.equal((await accounts.post(`/api/bullion/invoices/${inv.id}/report-sent`)).body.error.code, 'REPORT_SENT');
    const undo = await accounts.delete(`/api/bullion/invoices/${inv.id}/report-sent`);
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
    assert.equal(undo.body.data.report_sent_at, null);
    assert.equal((await accounts.delete(`/api/bullion/invoices/${inv.id}/report-sent`)).body.error.code, 'NOT_SENT');
  });

  test('without engagement the agreed carat is final: nothing to settle', async () => {
    const r = await reception(1);
    const inv = (await invoice(r.items, { lab_engagement: false })).body.data;
    assert.equal(inv.lab_engagement, false);
    await labResult(r.items[0], '900');
    const st = (await accounts.get(`/api/bullion/invoices/${inv.id}/settlement`)).body.data;
    assert.equal(st.applies, false);
    const res = await accounts.post(`/api/bullion/invoices/${inv.id}/settle`);
    assert.equal(res.body.error.code, 'NO_SETTLEMENT');
    // Engagement can be switched on later by an edit.
    const edit = await accounts.put(`/api/bullion/invoices/${inv.id}`).send({
      party_id: party.id, currency_code: 'XOF', lab_engagement: true,
      lines: inv.lines.map((l) => ({ id: l.id, line_type: 'gold', reception_item_id: l.reception_item_id, value_source: 'declared' })),
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.data.lab_engagement, true);
  });

  test('open bars for the picker: grouped by reception, without bars on another invoice', async () => {
    const r1 = await reception(2);
    const r2 = await reception(1);
    await labResult(r2.items[0], '916.75');
    const inv = (await invoice([r1.items[0]])).body.data;
    const res = await accounts.get(`/api/bullion/invoices/open-bars?party_id=${party.id}&metal=gold&location_id=${bko.id}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const mine = res.body.data.filter((g) => [r1.id, r2.id].includes(g.id));
    assert.deepEqual(mine.map((g) => [g.reception_no, g.bars.map((b) => b.id)]), [
      [r1.reception_no, [r1.items[1].id]],
      [r2.reception_no, [r2.items[0].id]],
    ]);
    assert.equal(mine[1].bars[0].lab.purity_pct, '91.675');
    assert.equal(mine[0].agreed_karat, '22');
    const editing = await accounts.get(`/api/bullion/invoices/open-bars?party_id=${party.id}&metal=gold&location_id=${bko.id}&invoice_id=${inv.id}`);
    assert.ok(editing.body.data.find((g) => g.id === r1.id).bars.some((b) => b.id === r1.items[0].id));
  });

  test('a negative relicat is refunded: money in from the supplier on the overpaid purchase', async () => {
    const finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
    const cash = (await accounts.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'Relicat safe', opening_balance: '100000000' })).body.data;
    const r = await reception(1);
    const inv = (await invoice(r.items)).body.data; // 22,916,750 provisional
    const paid = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'out', method: 'cash', party_id: party.id, account_id: cash.id, amount: '22916750', allocations: [{ invoice_id: inv.id, amount: '22916750' }] });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    await labResult(r.items[0], '900'); // lab: 450 g fine → 22,500,000; relicat −416,750
    await finance.post(`/api/bullion/invoices/${inv.id}/report-sent`);
    const settled = await finance.post(`/api/bullion/invoices/${inv.id}/settle`);
    assert.equal(settled.status, 200, JSON.stringify(settled.body));
    let now = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(now.payment_status, 'overpaid');

    const open = await accounts.get(`/api/bullion/payments/open-invoices?party_id=${party.id}&direction=in&location_id=${bko.id}`);
    const row = open.body.data.find((i) => i.id === inv.id);
    assert.equal(row.refund, true);
    assert.equal(row.open_amount, '416750');

    const tooMuch = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'in', method: 'cash', party_id: party.id, account_id: cash.id, amount: '500000', allocations: [{ invoice_id: inv.id, amount: '500000' }] });
    assert.equal(tooMuch.body.error.code, 'REFUND_ABOVE_OVERPAID');
    // Auto-allocation finds the overpaid purchase too.
    const back = await finance.post('/api/bullion/payments').send({ location_id: bko.id, direction: 'in', method: 'cash', party_id: party.id, account_id: cash.id, amount: '416750' });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.deepEqual(back.body.data.allocations.map((a) => [a.invoice.id, a.amount]), [[inv.id, '416750']]);
    now = (await accounts.get(`/api/bullion/invoices/${inv.id}`)).body.data;
    assert.equal(now.paid_amount, '22500000');
    assert.equal(now.payment_status, 'paid');
    const forInvoice = await accounts.get(`/api/bullion/payments?invoice_id=${inv.id}`);
    assert.deepEqual(forInvoice.body.data.map((x) => x.direction).sort(), ['in', 'out']);
  });
});
