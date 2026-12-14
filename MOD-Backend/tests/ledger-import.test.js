// B17: import of the Gold Settlement Ledger's backup file (made-up data in the ledger's format).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let cash;

const backup = () => ({
  app: 'Gold Settlement Ledger',
  version: 1,
  at: '2026-12-10T09:00:00.000Z',
  data: {
    suppliers: [
      { id: 's1', name: 'Kone Or', code: 'S001', phone: '+223 7', city: 'Kayes' },
      { id: 's2', name: 'Client Pur', code: 'S002' },
    ],
    groups: [{ id: 'general', name: 'General', order: 1 }],
    labs: [{ id: 'lab1', name: 'Motiwala', city: 'Dubai' }],
    locations: [{ id: 'loc1', name: 'Bamako office', def: true }],
    parties: [{ id: 'pt1', name: 'Moussa', kind: 'by' }],
    receptions: [
      {
        id: 'r1', no: 'R-0001', date: '2026-11-02', supplierId: 's1', location: 'Bamako office',
        bars: [
          { id: 'b1', ref: 'Barre 1', weight: 1000, carat: 22, lotId: 'l1', labCarat: 22.5, labPpt: 937.5, labWeight: 1000, labRef: 'KKKK0001', labDate: '2026-11-05' },
          { id: 'b2', ref: 'Barre 2', weight: 500, carat: 21, lotId: 'l1', labCarat: 21, labPpt: 875, labWeight: 500, labRef: 'KKKK0002', labDate: '2026-11-05', deliveryId: 'd1' },
        ],
      },
      {
        id: 'r2', no: 'R-0002', date: '2026-11-03', supplierId: 's2',
        bars: [{ id: 'b1', ref: 'Barre 1', weight: 800, labPpt: 920.4, labCarat: 22.09, labRef: 'H1', labDate: '2026-11-06', finalWeight: 799.6 }],
      },
    ],
    lots: [{ id: 'l1', no: 'LOT-0001', date: '2026-11-03', lab: 'Motiwala', reportRef: 'C-68824207', reportDate: '2026-11-05', items: [{ rid: 'r1', bid: 'b1' }, { rid: 'r1', bid: 'b2' }] }],
    invoices: [
      { id: 'i1', no: 'F0001', kind: 'paid', paid: true, group: 'general', supplierId: 's1', date: '2026-11-02', base: 50000, engagement: true, reportSent: '2026-11-07', items: [{ rid: 'r1', bid: 'b1', carat: 22 }, { rid: 'r1', bid: 'b2', carat: 21 }] },
      { id: 'i2', no: 'P0001', kind: 'report', group: 'general', supplierId: 's2', date: '2026-11-03', agreedPurity: 0.92, reportSent: '2026-11-08', items: [{ rid: 'r2', bid: 'b1', carat: null }] },
    ],
    payments: [{ id: 'p1', invoiceId: 'i1', type: 'provisional', amount: 60000000, date: '2026-11-02', method: 'Cash' }],
    deliveries: [{ id: 'd1', no: 'LIV-0001', date: '2026-11-09', from: 'Bamako office', by: 'Moussa', to: 'Dubai Refinery', items: [{ rid: 'r1', bid: 'b2' }] }],
    settings: [{ id: 'company', name: 'MOD Gold' }],
    fileLog: [],
  },
});

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  cash = (await admin.post('/api/bullion/accounts').send({ location_id: bko.id, account_type: 'cash', name: 'BKO cash', opening_balance: '0' })).body.data;
});
after(() => t.stop());

describe('ledger import', () => {
  test('only an Admin imports', async () => {
    const res = await accounts.post('/api/ledger-import/preview').send({ location_id: bko.id, backup: backup() });
    assert.equal(res.status, 403);
  });

  test('a missing account is a problem, and a preview writes nothing', async () => {
    const res = await admin.post('/api/ledger-import/preview').send({ location_id: bko.id, backup: backup() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const p = res.body.data;
    assert.equal(p.imported, false);
    assert.ok(p.problems.some((x) => x.area === 'payments' && /cash account/.test(x.message)), JSON.stringify(p.problems));
    assert.equal(await t.prisma.bullion_reception.count({ where: { ledger_ref: { not: null } } }), 0);
    // refused: there are problems
    const run = await admin.post('/api/ledger-import').send({ location_id: bko.id, backup: backup() });
    assert.equal(run.body.data.imported, false);
    assert.equal(await t.prisma.party.count({ where: { name: 'Kone Or' } }), 0);
  });

  test('preview then import everything, then a second import skips it all', async () => {
    const body = { location_id: bko.id, accounts: { cash: cash.id }, backup: backup() };
    const pre = (await admin.post('/api/ledger-import/preview').send(body)).body.data;
    assert.deepEqual(pre.problems, []);
    assert.deepEqual(pre.created.suppliers.sort(), ['Client Pur', 'Kone Or']);
    assert.deepEqual(pre.created.labs, ['Motiwala']);
    assert.deepEqual(pre.created.delivery_parties.sort(), ['Dubai Refinery', 'Moussa']);
    assert.equal(pre.counts.receptions.imported, 2);

    const res = await admin.post('/api/ledger-import').send(body);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const r = res.body.data;
    assert.equal(r.imported, true, JSON.stringify(r.problems));
    for (const a of ['receptions', 'lots', 'invoices', 'payments', 'purity_reports', 'deliveries']) assert.equal(r.counts[a].imported, r.counts[a].in_file, a);

    const rec = await t.prisma.bullion_reception.findFirst({ where: { ledger_ref: 'R-0001' }, include: { bullion_reception_item: { orderBy: { line_no: 'asc' } } } });
    assert.match(rec.reception_no, /^BKO-RC-2026-\d{5}$/);
    assert.equal(rec.bullion_reception_item.length, 2);
    assert.equal(String(rec.bullion_reception_item[0].declared_karat), '22');
    assert.equal(rec.bullion_reception_item[0].ledger_ref, 'R-0001#b1');

    const lot = await t.prisma.bullion_lab_lot.findFirst({ where: { ledger_ref: 'LOT-0001' } });
    assert.equal(lot.status, 'completed');
    const reps = await t.prisma.bullion_lab_report.findMany({ where: { reception_item_id: rec.bullion_reception_item[0].id } });
    assert.equal(reps.length, 1);
    assert.equal(reps[0].lab_ref, 'KKKK0001');

    const inv = await t.prisma.bullion_invoice.findFirst({ where: { ledger_ref: 'F0001' }, include: { bullion_invoice_item: true } });
    assert.ok(inv.report_sent_at);
    assert.equal(inv.report_sent_at.toISOString().slice(0, 10), '2026-11-07');
    assert.ok(inv.bullion_invoice_item.every((l) => l.value_source === 'lab'), 'settled on the lab results');
    assert.equal(String(inv.bullion_invoice_item[0].rate_per_g), '50000');
    assert.equal(inv.payment_status, 'partly_paid');
    assert.ok(await t.prisma.bullion_payment.findFirst({ where: { ledger_ref: 'PAY-p1', status: 'approved' } }));

    const pr = await t.prisma.bullion_purity_report.findFirst({ where: { ledger_ref: 'P0001' }, include: { bullion_purity_report_item: true } });
    assert.ok(pr.report_sent_at);
    assert.equal(String(pr.bullion_purity_report_item[0].buyer_weight_g), '799.6');
    assert.equal((await t.prisma.party.findFirst({ where: { name: 'Client Pur' } })).party_type, 'both');

    const dl = await t.prisma.bullion_delivery.findFirst({ where: { ledger_ref: 'LIV-0001' }, include: { bullion_delivery_item: true } });
    assert.equal(dl.bullion_delivery_item.length, 1);

    // ledger refs are searchable
    const found = (await admin.get('/api/bullion/receptions?search=R-0001')).body.data;
    assert.equal(found.length, 1);
    assert.equal(found[0].ledger_ref, 'R-0001');
    assert.equal((await admin.get('/api/bullion/invoices?search=F0001')).body.data.length, 1);

    const again = (await admin.post('/api/ledger-import').send(body)).body.data;
    assert.equal(again.imported, true, JSON.stringify(again.problems));
    for (const a of ['receptions', 'lots', 'invoices', 'payments', 'purity_reports', 'deliveries']) {
      assert.equal(again.counts[a].imported, 0, a);
      assert.equal(again.counts[a].already, again.counts[a].in_file, a);
    }
    assert.equal(await t.prisma.bullion_reception.count({ where: { ledger_ref: 'R-0001' } }), 1);
  });
});
