// B17: ledger import edge cases (made-up data in tests/fixtures/ledger-edge.json).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './helpers.js';

// Edge cases from the ledger's code: retest chosen for settlement, result without a lot, relicat
// the supplier pays back, old invoices holding their own bars, Gold/Mobile money payments, a report
// not sent yet, delivery of a bar that is only on a purity report.
describe('ledger import · edge cases', () => {
  let s;
  let body;
  const edge = () => JSON.parse(readFileSync(new URL('./fixtures/ledger-edge.json', import.meta.url), 'utf8'));

  before(async () => {
    s = await setup();
    const of = await s.office('KYS');
    const a = await s.login(await s.user({ roles: [['ADMIN', 'all']] }));
    const acc = async (account_type) => (await a.post('/api/bullion/accounts').send({ location_id: of.id, account_type, name: `KYS ${account_type}`, opening_balance: '0' })).body.data.id;
    body = { location_id: of.id, accounts: { cash: await acc('cash'), bank: await acc('bank'), mobile_money: await acc('mobile_money') } };
    s.admin = a;
  });
  after(() => s.stop());

  test('bad records are listed and block the import', async () => {
    const r = (await s.admin.post('/api/ledger-import').send({ ...body, backup: edge() })).body.data;
    assert.equal(r.imported, false);
    assert.deepEqual(r.problems.map((p) => [p.area, p.ref]).sort(), [['payments', '? provisional 1000'], ['receptions', 'R-0003 Barre 1']]);
    assert.equal(await s.prisma.bullion_reception.count(), 0);
  });

  test('imports the rest with the ledger meaning', async () => {
    const b = edge();
    b.data.receptions.find((r) => r.id === 'r3').bars.shift(); // the bar without a weight
    b.data.payments = b.data.payments.filter((p) => p.invoiceId !== 'gone');
    const r = (await s.admin.post('/api/ledger-import').send({ ...body, backup: b })).body.data;
    assert.equal(r.imported, true, JSON.stringify(r.problems));
    const P = s.prisma;
    const item = (ref) => P.bullion_reception_item.findFirst({ where: { ledger_ref: ref } });

    // retest chosen in the ledger counts for settlement
    const b1 = await item('R-0001#b1');
    const reps = await P.bullion_lab_report.findMany({ where: { reception_item_id: b1.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(reps.map((x) => x.lab_ref), ['KKKK0001', 'H100']);
    const f1 = await P.bullion_invoice.findFirst({ where: { ledger_ref: 'F0001' }, include: { bullion_invoice_item: { orderBy: { line_no: 'asc' } } } });
    assert.equal(f1.bullion_invoice_item[0].value_source, 'lab');
    assert.equal(f1.bullion_invoice_item[0].lab_report_id, reps[1].id);
    // lab below agreed: provisional overpaid, the supplier's relicat comes back in
    const pays = await P.bullion_payment.findMany({ where: { ledger_ref: { in: ['PAY-p1', 'PAY-p2'] } }, orderBy: { id: 'asc' } });
    assert.deepEqual(pays.map((p) => [p.direction, p.method, p.status]), [['out', 'cash', 'approved'], ['in', 'bank_transfer', 'approved']]);
    assert.ok(Number(f1.total_amount) < 67708333);

    // result entered without a lot → a direct lab report; buyer weight on the purity report
    const r2b1 = await item('R-0002#b1');
    assert.equal((await P.bullion_lab_report.findFirst({ where: { reception_item_id: r2b1.id } })).lab_ref, 'H1');
    const p1 = await P.bullion_purity_report.findFirst({ where: { ledger_ref: 'P0001' }, include: { bullion_purity_report_item: true } });
    assert.equal(p1.report_sent_at.toISOString().slice(0, 10), '2026-11-08');
    assert.equal(String(p1.agreed_purity_pct), '92');
    // not sent, no buyer weight yet
    const p2 = await P.bullion_purity_report.findFirst({ where: { ledger_ref: 'P0002' }, include: { bullion_purity_report_item: true } });
    assert.equal(p2.report_sent_at, null);
    assert.equal(p2.bullion_purity_report_item[0].buyer_weight_g, null);

    // old invoice with its own bars: a reception is made for them; no engagement → no settlement
    const old = await P.bullion_reception.findFirst({ where: { ledger_ref: 'F0002/bars' }, include: { bullion_reception_item: true } });
    assert.equal(old.bullion_reception_item.length, 2);
    const f2 = await P.bullion_invoice.findFirst({ where: { ledger_ref: 'F0002' }, include: { bullion_invoice_item: true } });
    assert.equal(f2.lab_engagement, false);
    assert.match(f2.remarks, /WhatsApp group: CFA/);
    const gold = await P.bullion_payment.findFirst({ where: { ledger_ref: 'PAY-p3' } });
    assert.equal(gold.method, 'cash');
    assert.match(gold.remarks, /Paid in ledger by Gold/);
    assert.equal((await P.bullion_payment.findFirst({ where: { ledger_ref: 'PAY-p4' } })).method, 'mobile_money');

    // report not sent → stays provisional
    const f3 = await P.bullion_invoice.findFirst({ where: { ledger_ref: 'F0003' }, include: { bullion_invoice_item: true } });
    assert.equal(f3.report_sent_at, null);
    assert.equal(f3.bullion_invoice_item[0].value_source, 'declared');

    // both deliveries, and the delivery parties from the ledger list
    assert.equal(await P.bullion_delivery.count({ where: { ledger_ref: { in: ['LIV-0001', 'LIV-0002'] } } }), 2);
    const kinds = Object.fromEntries((await P.delivery_party.findMany()).map((x) => [x.name, x.kind]));
    assert.deepEqual(kinds, { Moussa: 'carrier', 'Dubai Refinery': 'recipient' });
  });
});
